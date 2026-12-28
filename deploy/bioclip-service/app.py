import base64
import io
import os
import time
from typing import List, Optional

import torch
import open_clip
from fastapi import FastAPI, Header, HTTPException
from PIL import Image
from pydantic import BaseModel

MODEL_ID = os.environ.get("BIOCLIP_MODEL", "hf-hub:imageomics/bioclip")
INTERNAL_TOKEN = os.environ.get("BIOCLIP_INTERNAL_TOKEN", "").strip()

app = FastAPI(title="SCODI BioCLIP Local Service", version="1.0.0")

_model = None
_preprocess = None
_tokenizer = None


def load_bioclip():
    global _model, _preprocess, _tokenizer
    if _model is None:
        torch.set_num_threads(int(os.environ.get("BIOCLIP_THREADS", "4")))
        model, _, preprocess = open_clip.create_model_and_transforms(MODEL_ID)
        model.eval()
        _model = model
        _preprocess = preprocess
        _tokenizer = open_clip.get_tokenizer(MODEL_ID)
    return _model, _preprocess, _tokenizer


NEGATIVE_CLASSES = [
    "a photo with no animal, empty landscape, ground, road or wall",
    "a blurry dark unreadable photo without wildlife",
    "a photo of a smartphone screen, computer monitor, document or paper",
]


class CandidateSpecies(BaseModel):
    espece_id: Optional[int] = None
    species_fr: str
    scientific_name: str
    groupe: Optional[str] = None


class ClassifyRequest(BaseModel):
    image_base64: str
    image_mime: Optional[str] = "image/webp"
    include_negative_classes: bool = True
    candidates: List[CandidateSpecies]


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_ID, "loaded": _model is not None}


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

    model, preprocess, tokenizer = load_bioclip()
    image_tensor = preprocess(image).unsqueeze(0)

    prompts = [
        f"a photo of {c.scientific_name} ({c.species_fr}), wild fauna of Senegal"
        for c in req.candidates
    ]
    neg_start = len(prompts)
    if req.include_negative_classes:
        prompts.extend(NEGATIVE_CLASSES)

    with torch.no_grad():
        img_feat = model.encode_image(image_tensor)
        img_feat = img_feat / img_feat.norm(dim=-1, keepdim=True)
        txt_tokens = tokenizer(prompts)
        txt_feat = model.encode_text(txt_tokens)
        txt_feat = txt_feat / txt_feat.norm(dim=-1, keepdim=True)
        logits = (100.0 * img_feat @ txt_feat.T).squeeze(0)
        probs = logits.softmax(dim=-1).tolist()

    neg_prob = sum(probs[neg_start:]) if req.include_negative_classes else 0.0
    species_scores = [
        (probs[i], req.candidates[i]) for i in range(len(req.candidates))
    ]
    species_scores.sort(key=lambda pair: pair[0], reverse=True)

    top3 = [
        {
            "species_fr": cand.species_fr,
            "scientific_name": cand.scientific_name,
            "confidence_pct": int(round(prob * 100)),
        }
        for prob, cand in species_scores[:3]
    ]

    best_prob, best_cand = species_scores[0]
    has_animal = not (req.include_negative_classes and neg_prob > 0.45 and neg_prob > best_prob)
    elapsed_ms = int((time.time() - t0) * 1000)

    return {
        "model": MODEL_ID,
        "has_animal": has_animal,
        "is_fraud_or_screen": bool(req.include_negative_classes and probs[-1] > 0.40),
        "primary_species_fr": best_cand.species_fr if has_animal else "",
        "primary_scientific_name": best_cand.scientific_name if has_animal else "",
        "confidence_pct": int(round(best_prob * 100)) if has_animal else 0,
        "reasoning_fr": (
            f"Identification locale BioCLIP ({int(round(best_prob * 100))} % en {elapsed_ms} ms)."
            if has_animal
            else "Aucun animal clairement visible détecté par BioCLIP local."
        ),
        "top3": top3,
    }
