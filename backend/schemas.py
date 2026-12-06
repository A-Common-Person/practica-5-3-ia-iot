import json
import re
import unicodedata
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field

ROWS = json.loads((Path(__file__).resolve().parents[1] / "frontend/catalogo.json").read_text("utf-8"))

def normalize(text):
    value = "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c))
    value = re.sub(r"[.,!¡]+", " ", value)
    value = " ".join(value.split())
    return re.sub(r"^por favor | por favor$", "", value).strip()

PHRASES = {normalize(phrase): str(row["codigo"]) for row in ROWS for phrase in row["frases"]}

class Proposal(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    valido: bool
    transcripcion: str = Field(max_length=400)
    codigo: str | None
    duracion_ms: int

class DialogReply(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    respuesta: str = Field(min_length=1, max_length=400)
    propuesta: Proposal | None

def validate_proposal(raw, catalog, transcript=None):
    value = Proposal.model_validate_json(raw)
    if transcript is not None:
        value.transcripcion = transcript
    words = normalize(value.transcripcion)
    words = re.sub(r"^alexa(?:[\s:;-]+|$)", "", words).strip()
    actual = PHRASES.get(words)
    blocked = (not words or words == "gira" or
               re.search(r"\b(no|nunca|tampoco|quizas|tal vez|luego|despues)\b|[¿?]", words) or
               re.search(r"\b(?:y|e)\s+(?:avanz|retroced|gir|sub|baj|det|par|levant|mov|muev)", words))
    if (not value.valido or blocked or value.codigo not in catalog or (actual is not None and actual != value.codigo)
            or not 500 <= value.duracion_ms <= 1000):
        return Proposal(valido=False, transcripcion=value.transcripcion, codigo=None, duracion_ms=0)
    return value
