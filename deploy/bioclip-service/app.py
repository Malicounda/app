import base64
import io
import os
import time
from contextlib import asynccontextmanager
from typing import Dict, List, Optional, Tuple

import torch
import open_clip
from fastapi import FastAPI, Header, HTTPException
from PIL import Image
from pydantic import BaseModel

BIOCLIP_MODEL_ID = os.environ.get("BIOCLIP_MODEL", "hf-hub:imageomics/bioclip")
GATEKEEPER_MODEL_NAME = os.environ.get("GATEKEEPER_MODEL", "ViT-B-32")
GATEKEEPER_PRETRAINED = os.environ.get("GATEKEEPER_PRETRAINED", "laion2b_s34b_b79k")
INTERNAL_TOKEN = os.environ.get("BIOCLIP_INTERNAL_TOKEN", "").strip()
EAGER_PRELOAD = os.environ.get("BIOCLIP_EAGER_PRELOAD", "1").strip() != "0"

_bioclip_model = None
_bioclip_preprocess = None
_bioclip_tokenizer = None
_bioclip_text_cache: Dict[Tuple[Tuple[str, ...], ...], torch.Tensor] = {}

_gate_model = None
_gate_preprocess = None
_gate_tokenizer = None
_gate_text_features = None


# Prompts Stage 1 (OpenCLIP ViT-B-32 LAION-2B : distingue avec haute fiabilité faune sauvage vs humain/objet/écran/vide)
WILDLIFE_PROMPTS = [
    "a photo of a wild bird, duck, goose, francolin, partridge, guinea fowl, dove or pigeon",
    "a photo of a wild mammal, antelope, gazelle, warthog, wild boar, hare or rabbit",
    "a close-up photo of a hunted wild bird or dead game animal held in hand or on the ground",
    "a wildlife photograph of an African animal or bird in savanna, forest, grass or wetland",
    "a photo of feathers, wings, horns, fur or beak of a wild animal or game bird",
]

INVALID_GROUPS: List[Tuple[str, str, List[str]]] = [
    (
        "human",
        "Personne / Humain (sans gibier)",
        [
            "a portrait or selfie photo of a human person or face without any wild animal",
            "a photo of people standing, sitting or talking indoors or outdoors with no animals",
            "a close-up photo of a human hand, arm, foot or person wearing clothes with no bird or animal",
        ],
    ),
    (
        "object",
        "Objet / Mobilier / Véhicule",
        [
            "a photo of an everyday household object, furniture, chair, table, bed, bottle, cup or tool",
            "a photo of a smartphone, laptop, keyboard, bag, shoes, clothing, food plate or electronics",
            "a photo of a car, motorcycle, bicycle, house, room interior, wall, door, floor or ceiling",
        ],
    ),
    (
        "screen_or_document",
        "Écran / Document / Texte",
        [
            "a photo of a smartphone screen, computer monitor, television screen or digital screenshot",
            "a photo of a paper document, identity card, book page, receipt, map or printed text",
        ],
    ),
    (
        "empty_scene",
        "Paysage vide / Photo floue ou noire",
        [
            "an empty landscape, bare dirt road, grass, trees, sky or water with no animal visible",
            "a completely blurry, out of focus, pitch black or unreadable photograph",
        ],
    ),
]


def load_gatekeeper():
    global _gate_model, _gate_preprocess, _gate_tokenizer, _gate_text_features
    if _gate_model is None:
        torch.set_num_threads(int(os.environ.get("BIOCLIP_THREADS", "3")))
        model, _, preprocess = open_clip.create_model_and_transforms(
            GATEKEEPER_MODEL_NAME, pretrained=GATEKEEPER_PRETRAINED
        )
        model.eval()
        tokenizer = open_clip.get_tokenizer(GATEKEEPER_MODEL_NAME)

        all_prompts = list(WILDLIFE_PROMPTS)
        for _, _, prompts in INVALID_GROUPS:
            all_prompts.extend(prompts)

        with torch.no_grad():
            tokens = tokenizer(all_prompts)
            txt_feat = model.encode_text(tokens)
            txt_feat = txt_feat / txt_feat.norm(dim=-1, keepdim=True)

        _gate_model = model
        _gate_preprocess = preprocess
        _gate_tokenizer = tokenizer
        _gate_text_features = txt_feat
    return _gate_model, _gate_preprocess, _gate_text_features


def load_bioclip():
    global _bioclip_model, _bioclip_preprocess, _bioclip_tokenizer
    if _bioclip_model is None:
        torch.set_num_threads(int(os.environ.get("BIOCLIP_THREADS", "3")))
        model, _, preprocess = open_clip.create_model_and_transforms(BIOCLIP_MODEL_ID)
        model.eval()
        _bioclip_model = model
        _bioclip_preprocess = preprocess
        _bioclip_tokenizer = open_clip.get_tokenizer(BIOCLIP_MODEL_ID)
    return _bioclip_model, _bioclip_preprocess, _bioclip_tokenizer


def preload_all():
    load_gatekeeper()
    load_bioclip()


def get_bioclip_ensemble_text_features(
    candidates: List["CandidateSpecies"],
) -> torch.Tensor:
    """
    Prompt Ensembling BioCLIP (4 formulations terrain et taxonomiques moyennées et normalisées L2).
    Mis en cache en RAM par signature de catalogue pour conserver ~180 ms en inférence chaude.
    """
    cache_key = tuple(
        (
            c.scientific_name.strip(),
            c.species_fr.strip(),
            (c.taxon_family or "").strip(),
            (c.taxon_class or "").strip(),
            (c.groupe or "").strip(),
        )
        for c in candidates
    )
    cached = _bioclip_text_cache.get(cache_key)
    if cached is not None:
        return cached

    model, _, tokenizer = load_bioclip()
    flat_prompts: List[str] = []
    prompts_per_species = 4
    for c in candidates:
        sci = c.scientific_name.strip() or c.species_fr.strip()
        fr = c.species_fr.strip() or sci
        tax_hint = " ".join(p for p in [(c.taxon_class or "").strip(), (c.taxon_family or "").strip()] if p)
        hint_suffix = f", {tax_hint}" if tax_hint else ""
        flat_prompts.extend(
            [
                f"a wildlife photograph of {sci} ({fr}){hint_suffix}",
                f"a field photo of {sci}, {fr}, wild fauna of West Africa and Senegal",
                f"a close-up photograph of a wild {sci} ({fr}) in savanna, wetland or forest",
                f"a field photo of a hunted or wild animal specimen of {sci} ({fr})",
            ]
        )

    # Encoder par lots de 128 prompts pour préserver la RAM CPU même avec 300+ espèces
    encoded_chunks: List[torch.Tensor] = []
    with torch.no_grad():
        for start in range(0, len(flat_prompts), 128):
            chunk_tokens = tokenizer(flat_prompts[start : start + 128])
            chunk_feat = model.encode_text(chunk_tokens)
            chunk_feat = chunk_feat / chunk_feat.norm(dim=-1, keepdim=True)
            encoded_chunks.append(chunk_feat)

    all_feat = torch.cat(encoded_chunks, dim=0)
    grouped = all_feat.view(len(candidates), prompts_per_species, -1).mean(dim=1)
    grouped = grouped / grouped.norm(dim=-1, keepdim=True)

    if len(_bioclip_text_cache) >= 8:
        _bioclip_text_cache.clear()
    _bioclip_text_cache[cache_key] = grouped
    return grouped


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if EAGER_PRELOAD:
        try:
            preload_all()
        except Exception as exc:
            print(f"[BioCLIP] Eager preload warning: {exc}", flush=True)
    yield


app = FastAPI(
    title="SCODI BioCLIP + Gatekeeper Local Service",
    version="2.2.0",
    lifespan=lifespan,
)


def run_gatekeeper_check(image: Image.Image) -> dict:
    model, preprocess, txt_feat = load_gatekeeper()
    img_tensor = preprocess(image).unsqueeze(0)
    with torch.no_grad():
        img_feat = model.encode_image(img_tensor)
        img_feat = img_feat / img_feat.norm(dim=-1, keepdim=True)
        sims = (img_feat @ txt_feat.T).squeeze(0)

    sims_list = sims.tolist()
    n_wild = len(WILDLIFE_PROMPTS)
    wild_sims = sims_list[:n_wild]
    max_wild_sim = max(wild_sims)

    group_scores: List[Tuple[str, str, float]] = []
    offset = n_wild
    for cat_key, cat_label, prompts in INVALID_GROUPS:
        g_sims = sims_list[offset : offset + len(prompts)]
        offset += len(prompts)
        group_scores.append((cat_key, cat_label, max(g_sims)))

    group_scores.sort(key=lambda item: item[2], reverse=True)
    best_invalid_key, best_invalid_label, max_invalid_sim = group_scores[0]

    # Softmax calibré entre le meilleur score Faune et le meilleur score de chaque catégorie Non-Faune
    group_logits = torch.tensor(
        [max_wild_sim * 35.0] + [g[2] * 35.0 for g in group_scores], dtype=torch.float32
    )
    group_probs = group_logits.softmax(dim=0).tolist()
    wild_prob = group_probs[0]
    invalid_prob_total = 1.0 - wild_prob
    best_invalid_prob = group_probs[1]

    # Rejeter toute photo où une catégorie non-faune domine ou où le signal faune brut est trop faible
    is_animal = not (
        invalid_prob_total >= 0.55
        or max_invalid_sim > max_wild_sim + 0.015
        or max_wild_sim < 0.19
    )

    return {
        "is_animal": is_animal,
        "wild_prob": wild_prob,
        "invalid_prob": invalid_prob_total,
        "best_invalid_key": best_invalid_key,
        "best_invalid_label": best_invalid_label,
        "best_invalid_confidence_pct": int(round(max(best_invalid_prob, invalid_prob_total) * 100)),
        "max_wild_sim": round(max_wild_sim, 4),
        "max_invalid_sim": round(max_invalid_sim, 4),
    }


class CandidateSpecies(BaseModel):
    espece_id: Optional[int] = None
    species_fr: str
    scientific_name: str
    groupe: Optional[str] = None
    taxon_family: Optional[str] = None
    taxon_class: Optional[str] = None


class ClassifyRequest(BaseModel):
    image_base64: str
    image_mime: Optional[str] = "image/webp"
    include_negative_classes: bool = True
    candidates: List[CandidateSpecies]


@app.get("/health")
def health():
    return {
        "ok": True,
        "version": "2.2.0",
        "prompt_ensemble": True,
        "model": BIOCLIP_MODEL_ID,
        "gatekeeper": f"{GATEKEEPER_MODEL_NAME}:{GATEKEEPER_PRETRAINED}",
        "loaded": _bioclip_model is not None and _gate_model is not None,
    }


@app.post("/classify")
def classify(
    req: ClassifyRequest,
    x_scodi_internal_key: Optional[str] = Header(default=None),
):
    if INTERNAL_TOKEN and x_scodi_internal_key != INTERNAL_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized")
    if not req.candidates:
        raise HTTPException(status_code=400, detail="candidates list is empty")

    t0 = time.time()
    try:
        raw_bytes = base64.b64decode(req.image_base64)
        image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image: {exc}")

    # Étape 1 : Filtre anti-objet / anti-humain / anti-écran / anti-paysage vide (OpenCLIP ViT-B-32 LAION-2B)
    if req.include_negative_classes:
        gate = run_gatekeeper_check(image)
        if not gate["is_animal"]:
            elapsed_ms = int((time.time() - t0) * 1000)
            cat_label = gate["best_invalid_label"]
            cat_conf = gate["best_invalid_confidence_pct"]
            return {
                "model": f"{GATEKEEPER_MODEL_NAME}+{BIOCLIP_MODEL_ID}",
                "has_animal": False,
                "is_fraud_or_screen": gate["best_invalid_key"] in ("screen_or_document", "human", "object"),
                "invalid_category": gate["best_invalid_key"],
                "invalid_label_fr": cat_label,
                "primary_species_fr": "",
                "primary_scientific_name": "",
                "confidence_pct": 0,
                "reasoning_fr": (
                    f"Photo non conforme signalée : {cat_label} détecté ({cat_conf} %) - "
                    f"Aucun animal sauvage identifiable ({elapsed_ms} ms)."
                ),
                "top3": [],
            }

    # Étape 2 : Identification taxonomique par BioCLIP avec Prompt Ensembling (4 prompts normalisés par espèce)
    model, preprocess, _ = load_bioclip()
    image_tensor = preprocess(image).unsqueeze(0)

    with torch.no_grad():
        img_feat = model.encode_image(image_tensor)
        img_feat = img_feat / img_feat.norm(dim=-1, keepdim=True)
        txt_feat = get_bioclip_ensemble_text_features(req.candidates)
        raw_sims = (img_feat @ txt_feat.T).squeeze(0)
        logits = 100.0 * raw_sims
        probs = logits.softmax(dim=-1).tolist()
        raw_sims_list = raw_sims.tolist()

    species_scores = [
        (probs[i], raw_sims_list[i], req.candidates[i]) for i in range(len(req.candidates))
    ]
    species_scores.sort(key=lambda item: item[0], reverse=True)

    best_prob, best_raw_sim, best_cand = species_scores[0]
    elapsed_ms = int((time.time() - t0) * 1000)

    # Garde-fou de similarité cosinus brute : empêcher une classification artificielle sur image hors-domaine
    if best_raw_sim < 0.20:
        return {
            "model": BIOCLIP_MODEL_ID,
            "has_animal": False,
            "is_fraud_or_screen": False,
            "invalid_category": "empty_scene",
            "invalid_label_fr": "Image non exploitable / hors faune",
            "primary_species_fr": "",
            "primary_scientific_name": "",
            "confidence_pct": 0,
            "reasoning_fr": (
                f"Photo non conforme signalée : aucun spécimen animal reconnu par BioCLIP "
                f"(similarité maximale {round(best_raw_sim, 2)}, {elapsed_ms} ms)."
            ),
            "top3": [],
        }

    top3 = [
        {
            "species_fr": cand.species_fr,
            "scientific_name": cand.scientific_name,
            "confidence_pct": int(round(prob * 100)),
        }
        for prob, _, cand in species_scores[:3]
    ]

    return {
        "model": BIOCLIP_MODEL_ID,
        "has_animal": True,
        "is_fraud_or_screen": False,
        "invalid_category": None,
        "invalid_label_fr": None,
        "primary_species_fr": best_cand.species_fr,
        "primary_scientific_name": best_cand.scientific_name,
        "confidence_pct": int(round(best_prob * 100)),
        "reasoning_fr": f"Identification locale BioCLIP ({int(round(best_prob * 100))} % en {elapsed_ms} ms).",
        "top3": top3,
    }
