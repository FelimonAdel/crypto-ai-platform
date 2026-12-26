"""Optional loopback-only constrained language router. No wallet access and no free-text output."""

import os
import hashlib
from pathlib import Path
from threading import Lock

from fastapi import FastAPI, Request, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

MODEL_SHA = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"
LABELS = ["profit", "risk", "learning", "radar", "change", "decision"]
PROMPT = """Classify a user question. Reply with exactly one English label.
profit = personal earnings or losses, how much I made, حساب المكسب
risk = exposure, downside, volatility, stop or drawdown, الخطر
learning = historical predictions, accuracy or mistakes, صحة التوقعات
radar = momentum or a faster alternative, حركة سريعة
change = previous decision or a change of mind, تغيير الرأي
decision = what action to take now, including buying, holding, selling
Return one label only."""
EXAMPLES = [
    ("How did my investments perform?", "profit"),
    ("أبيع ولا أستنى؟", "decision"),
    ("Did the forecast come true?", "learning"),
    ("هل المركز آمن؟", "risk"),
    ("Which asset is gaining speed?", "radar"),
    ("ليه رجعت في كلامك؟", "change"),
]
_lock = Lock()
_model = None
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"]
)
allow = [
    "https://felimonadel.github.io",
    "http://127.0.0.1:4178",
    "http://localhost:5173",
    "http://127.0.0.1:8000",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allow,
    allow_methods=["POST"],
    allow_headers=["Content-Type"],
)


class Input(BaseModel):
    question: str = Field(min_length=1, max_length=240)


def classify(q):
    global _model
    from llama_cpp import Llama, LlamaGrammar

    with _lock:
        if _model is None:
            path = Path(os.environ["FELO_GGUF"])
            with path.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != MODEL_SHA:
                    raise ValueError("unexpected model")
            _model = Llama(
                model_path=str(path),
                verbose=False,
                n_ctx=1024,
                n_threads=3,
                chat_format="chatml",
                seed=3,
            )
        messages = [{"role": "system", "content": PROMPT}]
        for example, label in EXAMPLES:
            messages.extend(
                [
                    dict(role="user", content=example),
                    dict(role="assistant", content=label),
                ]
            )
        messages.append(dict(role="user", content=q))
        grammar = LlamaGrammar.from_string(
            "root ::= " + " | ".join('"' + x + '"' for x in LABELS), verbose=False
        )
        r = _model.create_chat_completion(
            messages=messages, temperature=0, max_tokens=6, grammar=grammar
        )
        out = r["choices"][0]["message"]["content"]
        if out not in LABELS:
            raise ValueError("invalid result")
        return out


@app.post("/intent")
def intent(x: Input, request: Request):
    if (
        request.headers.get("origin") not in allow
        or request.headers.get("content-type", "").split(";")[0] != "application/json"
    ):
        raise HTTPException(403)
    try:
        return {"intent": classify(x.question)}
    except Exception:
        raise HTTPException(503, "Local language model unavailable") from None
