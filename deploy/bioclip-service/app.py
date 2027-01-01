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
_bioclip_kingdom_text_features = None

_gate_model = None
_gate_preprocess = None
_gate_tokenizer = None
_gate_text_features = None
_recapture_text_features = None


# Prompts Stage 1 (OpenCLIP ViT-B-32 LAION-2B : distingue avec haute fiabilité faune sauvage vs flore/humain/objet/écran/vide)
# Note : ne pas inclure de mots de décor seul ("savanna, forest, grass") afin qu'un arbre mort ou une savane vide ne déclenche pas la faune.
WILDLIFE_PROMPTS = [
    "a photo clearly showing a wild bird, duck, goose, francolin, partridge, guinea fowl, dove or pigeon",
    "a photo clearly showing a wild mammal, African buffalo, antelope, gazelle, warthog, wild boar, hare, rabbit or wildcat",
    "a close-up photo of a hunted wild bird or dead game animal held in hand or lying on the ground",
    "a wildlife photograph with a clearly visible animal, feathers, wings, beak, horns, hooves or fur",
    "a photo of a live or hunted animal body, head, plumage or carcass",
]

INVALID_GROUPS: List[Tuple[str, str, List[str]]] = [
    (
        "domestic_animal",
        "Animal domestique / d'élevage (hors faune sauvage)",
        [
            "a photo of a domestic pet dog, puppy, house cat or kitten indoors, on a leash or in a yard",
            "a photo of domestic farm livestock: cow, dairy cattle, sheep, lamb, domestic goat, horse, donkey or camel",
            "a photo of a domestic chicken, farm hen, rooster or backyard poultry in a coop or farmyard",
            "a photo of a pink domestic farm pig or livestock animal in a barn, pen or urban street",
        ],
    ),
    (
        "flora_vegetation",
        "Végétation / Arbre / Plante (sans animal)",
        [
            "a photo of a dead tree, dry tree trunk, bare tree branches or tree stump with no animal",
            "a photo of a tree, baobab, acacia, bush, shrub, foliage, leaves or green plant with no animal",
            "a photo of savanna grass, forest trees, flowers, bark, wood logs or vegetation only",
            "a botanical or nature photograph of plants, branches, roots or trees without any wildlife",
        ],
    ),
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
            "an empty landscape, savanna horizon, bare dirt road, sky, clouds, rocks or water with no animal visible",
            "a completely blurry, out of focus, pitch black or unreadable photograph",
        ],
    ),
]

# Prompts Stage 2A (BioCLIP TreeOfLife-10M natif : format taxonomique exact Animalia vs Plantae / Fungi)
BIOCLIP_ANIMALIA_PROMPTS = [
    "a photo of Animalia Chordata Mammalia",
    "a photo of Animalia Chordata Aves",
    "a photo of Animalia Chordata Reptilia",
    "a photo of Animalia",
]

BIOCLIP_FLORA_PROMPTS = [
    "a photo of Plantae Tracheophyta Magnoliopsida",
    "a photo of Plantae Tracheophyta Liliopsida Poaceae",
    "a photo of Plantae Tracheophyta Pinopsida",
    "a photo of Plantae",
    "a photo of Fungi",
]

# Prompts Stage 1.5 (Anti-interposition orthogonal : Prise directe terrain vs Photo d'écran vs Photo imprimée/papier)
DIRECT_FIELD_PROMPTS = [
    "a direct real-life outdoor camera photograph of a real wild animal or hunted game in nature",
    "an authentic field photograph taken directly outdoors on grass, dirt or savanna with natural lighting",
    "a real three-dimensional wild bird or mammal photographed directly outdoors, not on any screen or paper",
    "a natural daylight wildlife photo with authentic fur or feathers and realistic outdoor depth of field",
]

SCREEN_RECAPTURE_PROMPTS = [
    "a photograph taken of a smartphone screen, tablet screen or computer monitor displaying an animal photo",
    "a photo of a digital LCD or OLED screen showing a wildlife picture with screen glare, reflections or moire stripes",
    "a camera photo of a mobile phone display with black screen bezels, gallery interface, status bar or visible RGB pixels",
    "a picture of a laptop monitor or television screen displaying an animal image from Google Images or WhatsApp",
    "a re-photographed screen showing a photo of a wild animal with blueish backlight and pixel grid",
]

PRINT_RECAPTURE_PROMPTS = [
    "a photograph of a printed paper photograph or magazine page showing an animal picture",
    "a photo of a printed sheet of paper, book page or poster with an animal image lying on a table or held in hand",
    "a flat printed animal picture on paper with white paper margins, borders, creases, ink grain or glossy reflection",
    "a camera photo of a printed photograph or brochure showing a bird or mammal instead of a real animal",
]


def compute_image_dhash(image: Image.Image) -> str:
    """Empreinte visuelle perceptuelle dHash 64 bits (16 caractères hexadécimaux) tolérante au redimensionnement/recompression."""
    gray = image.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
    pixels = list(gray.getdata())
    bits = 0
    for row in range(8):
        offset = row * 9
        for col in range(8):
            bits = (bits << 1) | (1 if pixels[offset + col] > pixels[offset + col + 1] else 0)
    return f"{bits:016x}"


def compute_moire_fft_score(image: Image.Image) -> float:
    """
    Analyse spectrale FFT 2D sur l'image native (sans réduction de résolution) pour détecter
    les pics périodiques hors-axes caractéristiques d'un écran photographié (moiré et grille RGB).
    Retourne un score borné dans [0.0, 1.0].
    """
    w, h = image.size
    side = min(w, h, 512)
    if side < 160:
        return 0.0

    # Extraire un carré centré à résolution native 1:1 (sans downscale)
    left = (w - side) // 2
    top = (h - side) // 2
    crop = image.crop((left, top, left + side, top + side)).convert("RGB")

    # Convertir en tenseur float32 [H, W, 3] dans [0, 1]
    raw = torch.frombuffer(bytearray(crop.tobytes()), dtype=torch.uint8).view(side, side, 3).float() / 255.0
    lum = 0.299 * raw[:, :, 0] + 0.587 * raw[:, :, 1] + 0.114 * raw[:, :, 2]
    chroma = raw[:, :, 0] - raw[:, :, 2]  # R - B sensible aux sous-pixels LCD/OLED

    # Fenêtre de Hann 2D pour éviter les fuites spectrales dues aux bords du crop
    hann1d = torch.hann_window(side, periodic=False)
    win2d = hann1d.unsqueeze(1) * hann1d.unsqueeze(0)

    # Masque fréquentiel : exclure DC/basses fréquences, axes stricts (horizon/troncs) et harmoniques blocs 8x8
    half = side // 2
    coords = torch.arange(side, dtype=torch.float32) - half
    yy, xx = torch.meshgrid(coords, coords, indexing="ij")
    rr = torch.sqrt(xx * xx + yy * yy) / float(side)
    mask = (rr >= 0.09) & (rr <= 0.46) & (xx.abs() > 3.5) & (yy.abs() > 3.5)

    # Exclure les harmoniques exactes de quantification 8x8 JPEG/WebP (multiples de side/8)
    step8 = side / 8.0
    for k in (1, 2, 3):
        fx_dist = (xx.abs() - k * step8).abs()
        fy_dist = (yy.abs() - k * step8).abs()
        mask = mask & ~((fx_dist <= 2.0) & (fy_dist <= 2.0))

    def channel_peak_z(plane: torch.Tensor) -> float:
        centered = (plane - plane.mean()) * win2d
        spec = torch.fft.fftshift(torch.fft.fft2(centered))
        mag = torch.log1p(spec.abs())
        vals = mag[mask]
        if vals.numel() < 64:
            return 0.0
        med = vals.median()
        mad = (vals - med).abs().median().clamp(min=1e-4)
        robust_sigma = 1.4826 * mad
        # Moyenne des 6 pics les plus forts (le moiré crée des paires conjuguées très nettes)
        top_vals = torch.topk(vals, k=min(6, vals.numel())).values
        z_top = float(((top_vals.mean() - med) / robust_sigma).item())
        return z_top

    z_lum = channel_peak_z(lum)
    z_chr = channel_peak_z(chroma)
    z_best = max(z_lum, z_chr * 1.12)
    # Calibrage conservateur : photo naturelle typique z ~ 3.2-5.4 ; moiré écran net z >= 6.8-11+
    score = max(0.0, min(1.0, (z_best - 5.6) / 4.2))
    return round(score, 4)


def load_gatekeeper():
    global _gate_model, _gate_preprocess, _gate_tokenizer, _gate_text_features, _recapture_text_features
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

        recap_prompts = list(DIRECT_FIELD_PROMPTS) + list(SCREEN_RECAPTURE_PROMPTS) + list(PRINT_RECAPTURE_PROMPTS)

        with torch.no_grad():
            tokens = tokenizer(all_prompts)
            txt_feat = model.encode_text(tokens)
            txt_feat = txt_feat / txt_feat.norm(dim=-1, keepdim=True)

            recap_tokens = tokenizer(recap_prompts)
            recap_feat = model.encode_text(recap_tokens)
            recap_feat = recap_feat / recap_feat.norm(dim=-1, keepdim=True)

        _gate_model = model
        _gate_preprocess = preprocess
        _gate_tokenizer = tokenizer
        _gate_text_features = txt_feat
        _recapture_text_features = recap_feat
    return _gate_model, _gate_preprocess, _gate_text_features, _recapture_text_features


def load_bioclip():
    global _bioclip_model, _bioclip_preprocess, _bioclip_tokenizer, _bioclip_kingdom_text_features
    if _bioclip_model is None:
        torch.set_num_threads(int(os.environ.get("BIOCLIP_THREADS", "3")))
        model, _, preprocess = open_clip.create_model_and_transforms(BIOCLIP_MODEL_ID)
        model.eval()
        tokenizer = open_clip.get_tokenizer(BIOCLIP_MODEL_ID)
        with torch.no_grad():
            kingdom_tokens = tokenizer(list(BIOCLIP_ANIMALIA_PROMPTS) + list(BIOCLIP_FLORA_PROMPTS))
            kingdom_feat = model.encode_text(kingdom_tokens)
            kingdom_feat = kingdom_feat / kingdom_feat.norm(dim=-1, keepdim=True)
        _bioclip_model = model
        _bioclip_preprocess = preprocess
        _bioclip_tokenizer = tokenizer
        _bioclip_kingdom_text_features = kingdom_feat
    return _bioclip_model, _bioclip_preprocess, _bioclip_tokenizer


def run_bioclip_kingdom_check(img_feat: torch.Tensor, best_animal_cand_sim: float) -> dict:
    """
    Stage 2A (BioCLIP TreeOfLife-10M natif, < 1 ms, réutilise img_feat déjà calculé) :
    Vérifie si l'image appartient au règne végétal / champignon (Plantae / Fungi) plutôt qu'au règne animal (Animalia).
    """
    if _bioclip_kingdom_text_features is None:
        return {"is_flora": False, "flora_prob": 0.0, "flora_pct": 0, "animal_sim": best_animal_cand_sim, "flora_sim": 0.0}
    with torch.no_grad():
        sims = (img_feat @ _bioclip_kingdom_text_features.T).squeeze(0).tolist()
    n_anim = len(BIOCLIP_ANIMALIA_PROMPTS)
    max_animal_sim = max(sims[:n_anim])
    max_flora_sim = max(sims[n_anim:])

    logits = torch.tensor([max_animal_sim * 35.0, max_flora_sim * 35.0], dtype=torch.float32)
    probs = logits.softmax(dim=0).tolist()
    flora_prob = probs[1]
    # Rejeter uniquement si Plantae/Fungi domine nettement Animalia ET qu'aucune espèce animale n'a une similarité forte
    is_flora = (max_flora_sim > max_animal_sim + 0.020) and (best_animal_cand_sim < 0.27)
    return {
        "is_flora": is_flora,
        "flora_prob": flora_prob,
        "flora_pct": int(round(flora_prob * 100)),
        "animal_sim": round(max_animal_sim, 4),
        "flora_sim": round(max_flora_sim, 4),
    }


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
    title="SCODI BioCLIP + Gatekeeper + Anti-Recapture Local Service",
    version="2.5.0",
    lifespan=lifespan,
)


def run_gatekeeper_check(image: Image.Image) -> dict:
    model, preprocess, txt_feat, _ = load_gatekeeper()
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

    # Softmax binaire calibré (invariant au nombre de catégories négatives K) entre Faune et la catégorie Non-Faune dominante
    binary_logits = torch.tensor([max_wild_sim * 35.0, max_invalid_sim * 35.0], dtype=torch.float32)
    binary_probs = binary_logits.softmax(dim=0).tolist()
    wild_prob = binary_probs[0]
    best_invalid_prob = binary_probs[1]

    # Seuil légèrement plus strict pour domestic_animal afin d'éviter tout faux rejet de buffles ou phacochères sauvages
    reject_threshold = 0.62 if best_invalid_key == "domestic_animal" else 0.56
    is_animal = not (
        best_invalid_prob >= reject_threshold
        or max_invalid_sim > max_wild_sim + 0.015
        or max_wild_sim < 0.19
    )

    return {
        "is_animal": is_animal,
        "wild_prob": wild_prob,
        "invalid_prob": best_invalid_prob,
        "best_invalid_key": best_invalid_key,
        "best_invalid_label": best_invalid_label,
        "best_invalid_confidence_pct": int(round(best_invalid_prob * 100)),
        "max_wild_sim": round(max_wild_sim, 4),
        "max_invalid_sim": round(max_invalid_sim, 4),
    }


def run_recapture_check(image: Image.Image) -> dict:
    """
    Stage 1.5 Anti-Interposition (Photo d'écran / Photo imprimée sur papier) :
    - Test CLIP orthogonal multi-vues (image globale + 4 coins + centre natif 1:1 non réduit)
    - Analyse fréquentielle FFT 2D (moiré et grille RGB sous-pixels)
    Retourne status = 'confirmed' | 'suspect' | 'clean' avec scores détaillés.
    """
    model, preprocess, _, recap_txt_feat = load_gatekeeper()
    w, h = image.size
    views: List[Tuple[str, Image.Image]] = [("full", image)]

    min_dim = min(w, h)
    if min_dim >= 320:
        crop_s = max(224, int(round(min_dim * 0.56)))
        crop_s = min(crop_s, w, h)
        views.extend(
            [
                ("tl", image.crop((0, 0, crop_s, crop_s))),
                ("tr", image.crop((w - crop_s, 0, w, crop_s))),
                ("bl", image.crop((0, h - crop_s, crop_s, h))),
                ("br", image.crop((w - crop_s, h - crop_s, w, h))),
            ]
        )
    if min_dim >= 360:
        c224 = 224
        cx = (w - c224) // 2
        cy = (h - c224) // 2
        views.append(("center_1to1", image.crop((cx, cy, cx + c224, cy + c224))))

    batch = torch.stack([preprocess(v_img) for _, v_img in views], dim=0)
    n_dir = len(DIRECT_FIELD_PROMPTS)
    n_scr = len(SCREEN_RECAPTURE_PROMPTS)

    with torch.no_grad():
        img_feats = model.encode_image(batch)
        img_feats = img_feats / img_feats.norm(dim=-1, keepdim=True)
        sims_all = (img_feats @ recap_txt_feat.T).tolist()

    view_metrics: Dict[str, Dict[str, float]] = {}
    for idx, (v_name, _) in enumerate(views):
        row = sims_all[idx]
        s_dir = max(row[:n_dir])
        s_scr = max(row[n_dir : n_dir + n_scr])
        s_prt = max(row[n_dir + n_scr :])
        probs = torch.tensor([s_dir * 32.0, s_scr * 32.0, s_prt * 32.0], dtype=torch.float32).softmax(dim=0).tolist()
        view_metrics[v_name] = {
            "direct": probs[0],
            "screen": probs[1],
            "print": probs[2],
            "recap": probs[1] + probs[2],
            "raw_scr": s_scr,
            "raw_prt": s_prt,
            "raw_dir": s_dir,
        }

    full_m = view_metrics["full"]
    corner_keys = [k for k in ("tl", "tr", "bl", "br") if k in view_metrics]
    best_corner_recap = max((view_metrics[k]["recap"] for k in corner_keys), default=0.0)
    best_corner_scr = max((view_metrics[k]["screen"] for k in corner_keys), default=0.0)
    best_corner_prt = max((view_metrics[k]["print"] for k in corner_keys), default=0.0)
    center_m = view_metrics.get("center_1to1", {"recap": 0.0, "screen": 0.0, "print": 0.0})

    moire_score = compute_moire_fft_score(image)

    screen_evidence = max(full_m["screen"], best_corner_scr * 0.92, center_m["screen"] * 0.95) + moire_score * 0.25
    print_evidence = max(full_m["print"], best_corner_prt * 0.92, center_m["print"] * 0.95)
    dominant_type = "recapture_screen" if screen_evidence >= print_evidence else "recapture_print"
    dominant_label_fr = (
        "Photo d'écran détectée (interposition)"
        if dominant_type == "recapture_screen"
        else "Photo imprimée / papier détectée (interposition)"
    )

    full_recap = full_m["recap"]
    center_recap = center_m["recap"]
    combined_score = min(
        1.0,
        max(
            full_recap,
            0.55 * full_recap + 0.30 * best_corner_recap + 0.15 * center_recap + 0.20 * moire_score,
        ),
    )

    confirmed = (
        full_recap >= 0.78
        or (full_recap >= 0.60 and (best_corner_recap >= 0.72 or center_recap >= 0.72 or moire_score >= 0.58))
        or (best_corner_recap >= 0.85 and full_recap >= 0.48)
        or (moire_score >= 0.78 and max(full_m["screen"], center_m["screen"]) >= 0.45)
    )

    suspect = (
        not confirmed
        and (
            full_recap >= 0.52
            or (best_corner_recap >= 0.68 and full_recap >= 0.36)
            or (center_recap >= 0.68 and full_recap >= 0.36)
            or (moire_score >= 0.58 and max(full_m["screen"], center_m["screen"]) >= 0.30)
        )
    )

    score_pct = int(round(combined_score * 100))
    moire_pct = int(round(moire_score * 100))
    status = "confirmed" if confirmed else ("suspect" if suspect else "clean")

    reason_fr = None
    if status == "confirmed":
        extra = f" (moiré spectral {moire_pct} %)" if dominant_type == "recapture_screen" and moire_pct >= 45 else ""
        reason_fr = (
            f"Photo non conforme signalée : {dominant_label_fr} "
            f"(indice interposition {score_pct} %{extra})."
        )
    elif status == "suspect":
        kind_txt = "un écran" if dominant_type == "recapture_screen" else "un tirage papier"
        extra = f", moiré {moire_pct} %" if moire_pct >= 45 else ""
        reason_fr = (
            f"Suspicion d'interposition : cette photo présente des indices de prise sur {kind_txt} "
            f"({score_pct} %{extra}) - vérification visuelle recommandée."
        )

    return {
        "status": status,
        "type": dominant_type,
        "label_fr": dominant_label_fr,
        "score_pct": score_pct,
        "moire_score_pct": moire_pct,
        "reason_fr": reason_fr,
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


class DhashRequest(BaseModel):
    image_base64: str


@app.get("/health")
def health():
    return {
        "ok": True,
        "version": "2.5.0",
        "prompt_ensemble": True,
        "anti_recapture": True,
        "flora_guard": True,
        "domestic_guard": True,
        "model": BIOCLIP_MODEL_ID,
        "gatekeeper": f"{GATEKEEPER_MODEL_NAME}:{GATEKEEPER_PRETRAINED}",
        "loaded": _bioclip_model is not None and _gate_model is not None,
    }


@app.post("/dhash")
def dhash_endpoint(
    req: DhashRequest,
    x_scodi_internal_key: Optional[str] = Header(default=None),
):
    if INTERNAL_TOKEN and x_scodi_internal_key != INTERNAL_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        raw_bytes = base64.b64decode(req.image_base64)
        image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        return {"ok": True, "image_dhash": compute_image_dhash(image)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image: {exc}")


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

    image_dhash = compute_image_dhash(image)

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
                "invalid_confidence_pct": cat_conf,
                "primary_species_fr": "",
                "primary_scientific_name": "",
                "confidence_pct": 0,
                "reasoning_fr": (
                    f"Photo non conforme signalée : {cat_label} détecté ({cat_conf} %) - "
                    f"Aucun animal sauvage identifiable ({elapsed_ms} ms)."
                ),
                "top3": [],
                "image_dhash": image_dhash,
                "recapture_suspect": False,
                "recapture_type": None,
                "recapture_score_pct": 0,
                "recapture_reason_fr": None,
                "moire_score_pct": 0,
            }

    # Étape 1.5 : Détecteur dédié Anti-Interposition (photo d'écran / photo imprimée sur papier + FFT 2D moiré)
    recapture = run_recapture_check(image) if req.include_negative_classes else {
        "status": "clean",
        "type": None,
        "label_fr": None,
        "score_pct": 0,
        "moire_score_pct": 0,
        "reason_fr": None,
    }
    if recapture["status"] == "confirmed":
        elapsed_ms = int((time.time() - t0) * 1000)
        return {
            "model": f"{GATEKEEPER_MODEL_NAME}+AntiRecapture+{BIOCLIP_MODEL_ID}",
            "has_animal": False,
            "is_fraud_or_screen": True,
            "invalid_category": recapture["type"],
            "invalid_label_fr": recapture["label_fr"],
            "invalid_confidence_pct": recapture["score_pct"],
            "primary_species_fr": "",
            "primary_scientific_name": "",
            "confidence_pct": 0,
            "reasoning_fr": f"{recapture['reason_fr']} ({elapsed_ms} ms).",
            "top3": [],
            "image_dhash": image_dhash,
            "recapture_suspect": True,
            "recapture_type": recapture["type"],
            "recapture_score_pct": recapture["score_pct"],
            "recapture_reason_fr": recapture["reason_fr"],
            "moire_score_pct": recapture["moire_score_pct"],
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

    # Étape 2A : Contrôle taxonomique BioCLIP Animalia vs Plantae (rejette arbres morts, plantes, végétation sans animal)
    if req.include_negative_classes:
        kingdom_check = run_bioclip_kingdom_check(img_feat, best_raw_sim)
        if kingdom_check["is_flora"]:
            return {
                "model": BIOCLIP_MODEL_ID,
                "has_animal": False,
                "is_fraud_or_screen": False,
                "invalid_category": "flora_vegetation",
                "invalid_label_fr": "Végétation / Arbre / Plante (sans animal)",
                "invalid_confidence_pct": kingdom_check["flora_pct"],
                "primary_species_fr": "",
                "primary_scientific_name": "",
                "confidence_pct": 0,
                "reasoning_fr": (
                    f"Photo non conforme signalée : espèce végétale / arbre détecté "
                    f"({kingdom_check['flora_pct']} %) - Aucun animal sauvage identifiable ({elapsed_ms} ms)."
                ),
                "top3": [],
                "image_dhash": image_dhash,
                "recapture_suspect": False,
                "recapture_type": None,
                "recapture_score_pct": 0,
                "recapture_reason_fr": None,
                "moire_score_pct": 0,
            }

    # Garde-fou de similarité cosinus brute : empêcher une classification artificielle sur image hors-domaine
    if best_raw_sim < 0.20:
        return {
            "model": BIOCLIP_MODEL_ID,
            "has_animal": False,
            "is_fraud_or_screen": False,
            "invalid_category": "empty_scene",
            "invalid_label_fr": "Image non exploitable / hors faune",
            "invalid_confidence_pct": max(0, min(100, int(round((1.0 - best_raw_sim) * 100)))),
            "primary_species_fr": "",
            "primary_scientific_name": "",
            "confidence_pct": 0,
            "reasoning_fr": (
                f"Photo non conforme signalée : aucun spécimen animal reconnu par BioCLIP "
                f"(similarité maximale {round(best_raw_sim, 2)}, {elapsed_ms} ms)."
            ),
            "top3": [],
            "image_dhash": image_dhash,
            "recapture_suspect": recapture["status"] == "suspect",
            "recapture_type": recapture["type"] if recapture["status"] == "suspect" else None,
            "recapture_score_pct": recapture["score_pct"],
            "recapture_reason_fr": recapture["reason_fr"],
            "moire_score_pct": recapture["moire_score_pct"],
        }

    top3 = [
        {
            "species_fr": cand.species_fr,
            "scientific_name": cand.scientific_name,
            "confidence_pct": int(round(prob * 100)),
        }
        for prob, _, cand in species_scores[:3]
    ]

    is_suspect = recapture["status"] == "suspect"
    base_reasoning = f"Identification locale BioCLIP ({int(round(best_prob * 100))} % en {elapsed_ms} ms)."
    if is_suspect and recapture["reason_fr"]:
        base_reasoning = f"{base_reasoning} {recapture['reason_fr']}"

    return {
        "model": BIOCLIP_MODEL_ID,
        "has_animal": True,
        "is_fraud_or_screen": False,
        "invalid_category": None,
        "invalid_label_fr": None,
        "primary_species_fr": best_cand.species_fr,
        "primary_scientific_name": best_cand.scientific_name,
        "confidence_pct": int(round(best_prob * 100)),
        "reasoning_fr": base_reasoning,
        "top3": top3,
        "image_dhash": image_dhash,
        "recapture_suspect": is_suspect,
        "recapture_type": recapture["type"] if is_suspect else None,
        "recapture_score_pct": recapture["score_pct"],
        "recapture_reason_fr": recapture["reason_fr"],
        "moire_score_pct": recapture["moire_score_pct"],
    }
