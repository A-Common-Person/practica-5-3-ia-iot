import asyncio
import json
import math
import re
import io
import time
import wave
from array import array
from collections import defaultdict, deque
from typing import Annotated, Literal

import av
import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import ValidationError
from starlette.responses import JSONResponse

from providers import PROVIDERS, conversar, transcribir
from schemas import DialogReply, Proposal, ROWS

load_dotenv()
API = "https://vehiculo-iot-erik.duckdns.org"
LIMIT = 2_000_000
app = FastAPI(title="Intérprete de voz · Práctica 5.3")

class UploadLimit:
    """Bound the full multipart body before the framework parses upload parts."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("method") != "POST":
            return await self.app(scope, receive, send)
        body = bytearray()
        while True:
            chunk = await receive()
            if chunk["type"] == "http.disconnect":
                return
            if len(body) + len(chunk.get("body", b"")) > LIMIT + 16384:
                return await JSONResponse({"detail":"Máximo 2 MB de audio"},413)(scope,receive,send)
            body.extend(chunk.get("body", b""))
            if not chunk.get("more_body"):
                break
        async def bounded_receive():
            nonlocal body
            if body is None:
                return await receive()
            message = {"type":"http.request", "body":bytes(body), "more_body":False}
            body = None
            return message
        await self.app(scope,bounded_receive,send)

app.add_middleware(UploadLimit)
app.add_middleware(CORSMiddleware, allow_origins=["https://a-common-person.github.io",
    "http://localhost:5500", "http://127.0.0.1:5500"], allow_methods=["POST"],
    allow_headers=["Authorization", "Content-Type"])
recent = defaultdict(deque)
formats = {"audio/webm":"matroska,webm", "audio/ogg":"ogg", "audio/mp4":"mov,mp4,m4a,3gp,3g2,mj2",
           "audio/wav":"wav"}

async def authorize(credentials: Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())],
                    id_vehiculo: Annotated[int, Query(gt=0, le=2**31-1)] = 1):
    headers = {"Authorization": "Bearer " + credentials.credentials}
    try:
        async with httpx.AsyncClient(base_url=API, headers=headers, timeout=5) as client:
            me, commands = await asyncio.gather(client.get("/auth/me"), client.get(f"/vehiculos/{id_vehiculo}/comandos"))
            for reply in (me, commands):
                if reply.status_code in (401,403):
                    raise HTTPException(reply.status_code, "Se requiere acceso a la unidad seleccionada")
                reply.raise_for_status()
            user = me.json()["id_usuario"]
            catalog = {str(item["codigo"]) for item in commands.json()
                       if item["activo"] is True and item["id_vehiculo"] == id_vehiculo}
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        raise HTTPException(503, "No se pudo verificar la sesión y el catálogo")
    return user, catalog & {str(r["codigo"]) for r in ROWS}


def reserve_call(user, transcription):
    bucket = "transcripciones" if transcription else "turnos"
    limit = 16 if transcription else 8
    now = time.monotonic()
    for key in list(recent):
        if not recent[key] or recent[key][-1] <= now-60:
            del recent[key]
    history = recent[(user,bucket)]
    while history and history[0] <= now-60:
        history.popleft()
    if len(history) >= limit:
        wait = max(1, math.ceil(history[0] + 60 - now))
        raise HTTPException(429, f"Límite local de {limit} {bucket} por minuto. Espera {wait} s y vuelve a habilitar.",
                            headers={"Retry-After":str(wait)})
    history.append(now)

def provider_limit(provider, exc):
    name = "Gemini" if provider == "gemini" else "Groq"
    headers = getattr(getattr(exc, "response", None), "headers", {})
    delay = headers.get("retry-after", "")
    payload = getattr(exc, "details", None)
    error = payload.get("error", payload) if isinstance(payload, dict) else {}
    daily = False
    details = error.get("details") if isinstance(error, dict) else None
    for item in details if isinstance(details, list) else []:
        if not isinstance(item, dict):
            continue
        if item.get("@type", "").endswith("RetryInfo") and not delay:
            delay = item.get("retryDelay", "")
        violations = item.get("violations")
        if isinstance(violations, list):
            daily |= any("perday" in str(v.get("quotaId", "")).lower()
                         for v in violations if isinstance(v, dict))
    if daily:
        return HTTPException(429, f"{name}: alcanzaste el límite diario. Revisa la cuota de tu proyecto.")
    if re.fullmatch(r"\d{1,8}(?:\.\d+)?s?", str(delay)):
        seconds = max(1, math.ceil(float(str(delay).rstrip("s"))))
        return HTTPException(429, f"{name} pide esperar {seconds} s antes de volver a habilitar.",
                             headers={"Retry-After": str(seconds)})
    return HTTPException(429, f"{name} ha limitado las solicitudes. Consulta las cuotas del proyecto.")

def decode(data, mime):
    pcm = io.BytesIO()
    with av.open(io.BytesIO(data), options={"protocol_whitelist":"file,pipe"}, format={"audio/webm":"webm",
            "audio/ogg":"ogg","audio/mp4":"mp4","audio/wav":"wav"}[mime]) as source:
        if len(source.streams)!=1 or not source.streams.audio:
            raise ValueError()
        duration = 0
        convert = av.AudioResampler(format="s16", layout="mono", rate=16000)
        with wave.open(pcm,"wb") as output:
            output.setparams((1,2,16000,0,"NONE",""))
            for frame in source.decode(audio=0):
                duration += frame.samples/frame.sample_rate
                if duration > 60.00001:
                    raise HTTPException(413, "La grabación supera los 60 segundos")
                for chunk in convert.resample(frame):
                    output.writeframes(bytes(chunk.planes[0])[:chunk.samples*2])
            if duration < 0.12:
                return None
            for chunk in convert.resample(None):
                output.writeframes(bytes(chunk.planes[0])[:chunk.samples*2])
            # Preserve short words while providing a full second of input to the provider.
            remaining = 16000 - output.getnframes()
            if remaining > 0:
                output.writeframes(bytes(remaining * 2))
    decoded = pcm.getvalue()
    with wave.open(io.BytesIO(decoded),"rb") as checked:
        samples = array("h", checked.readframes(checked.getnframes()))
    if not samples or max(map(abs,samples)) < 96:
        return None
    return decoded

@app.post("/voice/interpret", response_model=Proposal | DialogReply)
async def interpret(session: Annotated[tuple, Depends(authorize)],
                    proveedor: Annotated[Literal["gemini","groq"], Form()],
                    solo_transcribir: Annotated[bool, Form()] = False,
                    historial: Annotated[str | None, Form(max_length=5000)] = None,
                    audio: Annotated[UploadFile | None, File()] = None,
                    texto: Annotated[str | None, Form(max_length=400)] = None):
    user, catalog = session
    if solo_transcribir and (proveedor != "gemini" or audio is None or historial is not None):
        raise HTTPException(422, "Solo se transcribe audio con Gemini")
    if (audio is None) == (not texto or not texto.strip()):
        raise HTTPException(422, "Envía audio o una frase de prueba")
    if historial is not None:
        try:
            turns = json.loads(historial)
        except ValueError:
            raise HTTPException(422, "Historial inválido")
        if (proveedor != "gemini" or audio or not isinstance(turns,list) or len(turns)>8 or
            any(not isinstance(t,dict) or set(t)!={"rol","texto"} or t["rol"] not in ("usuario","asistente")
                or not isinstance(t["texto"],str) or len(t["texto"])>400 for t in turns)):
            raise HTTPException(422, "Turno de conversación inválido")
    wav = None
    if audio:
        mime = (audio.content_type or "").split(";")[0].lower()
        if mime not in formats:
            raise HTTPException(415, "Formato de audio no admitido")
        data = await audio.read(LIMIT+1)
        if len(data)>LIMIT:
            raise HTTPException(413,"Máximo 2 MB")
        try:
            wav = await asyncio.to_thread(decode,data,mime)
            if wav is None:
                return Proposal(valido=False,transcripcion="",codigo=None,duracion_ms=0)
        except (av.error.FFmpegError, ValueError, EOFError):
            raise HTTPException(422,"Audio ilegible o incompleto")
    reserve_call(user, solo_transcribir)
    try:
        if solo_transcribir:
            text = await asyncio.wait_for(transcribir(wav),timeout=25)
            return Proposal(valido=False,transcripcion=text,codigo=None,duracion_ms=0)
        if historial is not None:
            return await asyncio.wait_for(conversar(texto,turns,catalog),timeout=25)
        return await asyncio.wait_for(PROVIDERS[proveedor](wav,texto,catalog), timeout=25)
    except (TimeoutError, httpx.TimeoutException):
        raise HTTPException(504, "El proveedor tardó demasiado")
    except (ValidationError, ValueError, TypeError):
        raise HTTPException(502, "Respuesta IA inválida")
    except RuntimeError:
        raise HTTPException(503, "Revisa la configuración del proveedor")
    except Exception as exc:
        if 429 in (getattr(exc,"status_code",None), getattr(exc,"code",None)):
            raise provider_limit(proveedor, exc)
        raise HTTPException(502,"No se obtuvo respuesta válida del proveedor")
