import io
import json
import sys
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"backend"))
from fastapi.testclient import TestClient
from pydantic import ValidationError
from main import app, authorize, recent, reserve_call
from providers import PROVIDERS
from schemas import ROWS, Proposal, validate_proposal

codes = {str(r["codigo"]) for r in ROWS}
def raw(**change):
    return json.dumps(dict({"valido":True,"transcripcion":"sube el brazo","codigo":"5","duracion_ms":500},**change))

class Validation(unittest.TestCase):
    def test_catalog(self):
        for r in ROWS:
            for phrase in r["frases"]:
                self.assertTrue(validate_proposal(raw(transcripcion=phrase,codigo=str(r["codigo"])),codes).valido)
    def test_natural_proposals(self):
        for text, code in [("levantar brazo","5"),("haz lo opuesto de girar a la derecha","4")]:
            self.assertTrue(validate_proposal(raw(transcripcion=text,codigo=code),codes).valido)
    def test_rejections(self):
        for change in ({"codigo":"90"},{"duracion_ms":1001},{"duracion_ms":-1},{"transcripcion":"no subas el brazo"},
                       {"transcripcion":"gira"},{"transcripcion":"avanza y detente"},{"transcripcion":""}):
            self.assertFalse(validate_proposal(raw(**change),codes).valido)
        for change in ({"valido":1},{"codigo":5},{"duracion_ms":"500"},{"sql":"datos"}):
            with self.assertRaises(ValidationError):
                validate_proposal(raw(**change),codes)
        self.assertFalse(validate_proposal(raw(),{"1"}).valido)

class RateLimit(unittest.TestCase):
    def test_provider_quota_guidance(self):
        from main import provider_limit
        problem = Exception()
        details = [{"@type":"google.rpc.RetryInfo","retryDelay":"12.3s"}]
        problem.details = {"error":{"details":details}}
        self.assertEqual(provider_limit("gemini",problem).headers,{"Retry-After":"13"})
        details.append({"violations":[{"quotaId":"RequestsPerDayPerProject"}]})
        self.assertIn("diario",provider_limit("gemini",problem).detail)
        self.assertIsNone(provider_limit("gemini",Exception()).headers)

    def test_separate_buckets_and_expiry(self):
        from fastapi import HTTPException
        recent.clear()
        with patch("main.time.monotonic",return_value=100):
            for _ in range(16):
                reserve_call(1,True)
            for _ in range(8):
                reserve_call(1,False)
            for transcription in (True, False):
                with self.assertRaises(HTTPException) as caught:
                    reserve_call(1,transcription)
                self.assertEqual(caught.exception.status_code,429)
                self.assertEqual(caught.exception.headers["Retry-After"],"60")
            reserve_call(2,False)
        with patch("main.time.monotonic",return_value=160):
            reserve_call(1,False)
            reserve_call(1,True)

def wav(seconds,silent=False):
    data=io.BytesIO()
    with wave.open(data,"wb") as f:
        f.setparams((1,2,16000,0,"NONE",""))
        f.writeframes((b'\x00\x00' if silent else b'\x00\x04')*int(16000*seconds))
    return data.getvalue()

class Endpoint(unittest.TestCase):
    def test_transcription_never_proposes_motion(self):
        async def heard(audio):
            return "Alexa, avanza"
        with patch("main.transcribir",heard):
            response=self.client.post("/voice/interpret",data={"proveedor":"gemini","solo_transcribir":"true"},
                                      files={"audio":("voz.wav",wav(.4),"audio/wav")})
            self.assertEqual(response.json(),{"valido":False,"transcripcion":"Alexa, avanza","codigo":None,"duracion_ms":0})

    def test_dialog_turn_with_history(self):
        from schemas import DialogReply
        history=[{"rol":"usuario","texto":"¿Qué giros hay?"}]
        async def answer(text,previous,catalog):
            self.assertEqual(previous,history)
            self.assertEqual(text,"¿Y hacia dónde?")
            return DialogReply(respuesta="A izquierda o derecha.",propuesta=None)
        with patch("main.conversar",answer):
            response=self.client.post("/voice/interpret",data={"proveedor":"gemini",
                "texto":"¿Y hacia dónde?","historial":json.dumps(history)})
            self.assertEqual(response.json(),{"respuesta":"A izquierda o derecha.","propuesta":None})
    def setUp(self):
        self.client=TestClient(app)
        recent.clear()
        app.dependency_overrides[authorize]=lambda: (1,codes)
    def tearDown(self):
        app.dependency_overrides.clear()
        self.client.close()
    def post(self,contents,mime="audio/wav"):
        return self.client.post("/voice/interpret",data={"proveedor":"groq"},files={"audio":("clip",contents,mime)})
    def test_short_word(self):
        async def fake(audio, text, catalog):
            with wave.open(io.BytesIO(audio),"rb") as clip:
                self.assertEqual(clip.getnframes(),16000)
                self.assertNotEqual(clip.readframes(1),bytes(2))
            return validate_proposal(raw(transcripcion="luz",codigo="15"),catalog)
        with patch.dict(PROVIDERS,gemini=fake):
            response=self.client.post("/voice/interpret",data={"proveedor":"gemini"},files={"audio":("clip",wav(.23),"audio/wav")})
            self.assertEqual(response.json()["codigo"],"15")
            self.assertFalse(self.post(wav(.05)).json()["valido"])

    def test_inputs(self):
        self.assertFalse(self.post(wav(.5,silent=True)).json()["valido"])
        self.assertEqual(self.post(wav(61)).status_code,413)
        self.assertEqual(self.post(b"bad").status_code,422)
        self.assertEqual(self.post(b"bad","text/html").status_code,415)
        self.assertEqual(self.post(bytes(2000001)).status_code,413)
    def test_auth(self):
        app.dependency_overrides.clear()
        self.assertIn(self.post(wav(.2)).status_code,(401,403))
    def test_valid_audio_and_noise_rejection(self):
        async def fake(w,t,c):
            self.assertEqual(w[:4],b'RIFF')
            return Proposal(valido=False,transcripcion="",codigo=None,duracion_ms=0)
        with patch.dict(PROVIDERS,groq=fake):
            response=self.post(wav(.5))
            self.assertEqual(response.status_code,200,response.text)
            self.assertFalse(response.json()["valido"])
    def test_provider_failures(self):
        for code in (429,504,502):
            async def failure(*args):
                if code==504:raise TimeoutError()
                if code==502:raise ValueError()
                problem=Exception();problem.status_code=429;raise problem
            with patch.dict(PROVIDERS,groq=failure):
                self.assertEqual(self.post(wav(.2)).status_code,code)
