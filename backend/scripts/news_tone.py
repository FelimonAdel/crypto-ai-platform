"""Opt-in local English headline sentiment. Never imports the account client."""
import argparse
import asyncio
import hashlib
import json
import re
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx
import numpy as np
from defusedxml import ElementTree

from backend.app.intelligence import SOURCES, parse

REVISION = "8f269abebfdd9009d7d9b5e96af7e5c6bfe50b20"
URL = f"https://huggingface.co/Xenova/finbert/resolve/{REVISION}/"
FILES = {
    "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
    "onnx/model_quantized.onnx": "56cd19c7068ca5670c326816845bb7d7edda508b68a228697a1460d0e821ce76",
}
OUT = Path(__file__).resolve().parents[2] / "data" / "tone.json"


def model(folder, download=False):
    from tokenizers import Tokenizer
    from onnxruntime import InferenceSession, SessionOptions
    folder.mkdir(exist_ok=True, parents=True)
    for name, digest in FILES.items():
        dest = folder / Path(name).name
        if not dest.exists() and download:
            response = httpx.get(URL + name, timeout=120, follow_redirects=True)
            response.raise_for_status()
            if response.url.scheme != "https" or hashlib.sha256(response.content).hexdigest() != digest:
                raise ValueError("Artifact verification failed")
            dest.write_bytes(response.content)
        if hashlib.sha256(dest.read_bytes()).hexdigest() != digest:
            raise ValueError("Unexpected local model")
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=128)
    options = SessionOptions()
    options.intra_op_num_threads = 2
    session = InferenceSession(str(folder / "model_quantized.onnx"), options, providers=["CPUExecutionProvider"])

    def classify(title):
        # The model accepts a single string as data. No prompts, tools or output code.
        item = tokenizer.encode(title[:512])
        batch = {key: np.asarray([value], dtype=np.int64) for key, value in
                 [("input_ids", item.ids), ("attention_mask", item.attention_mask), ("token_type_ids", item.type_ids)]}
        logits = session.run(None, {row.name: batch[row.name] for row in session.get_inputs()})[0][0]
        if len(logits) != 3 or not np.isfinite(logits).all():
            raise ValueError("Unexpected model output")
        return ("positive", "negative", "neutral")[int(np.argmax(logits))]
    return classify


async def run(classify):
    now = int(time.time())
    tones = {}
    async with httpx.AsyncClient(timeout=20, follow_redirects=False) as client:
        for source, (url, kind, _) in SOURCES.items():
            if kind not in {"project", "research", "macro"}:
                continue
            try:
                res = await client.get(url)
                res.raise_for_status()
                if len(res.content) > 5000000:
                    raise ValueError("oversized feed")
                verified = {(r["link"], r["fingerprint"]): r["time"] for r in parse(source, res, now)}
                for item in ElementTree.fromstring(res.content).findall(".//item")[:16]:
                    link = (item.findtext("link") or "").strip().split("?")[0]
                    title = (item.findtext("title") or "").strip()
                    fp = re.sub(r"\W", "", title.lower())[:150]
                    stamp = verified.get((link, fp))
                    if stamp and urlparse(link).netloc == urlparse(url).netloc:
                        tones[link] = dict(time=stamp, label=classify(title))
            except Exception as exc:
                print(source, type(exc).__name__)
    if not tones:
        raise RuntimeError("No current verifiable headlines")
    OUT.parent.mkdir(exist_ok=True, parents=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(dict(generated=now, tones=tones, revision=REVISION)), encoding="utf-8")
    tmp.replace(OUT)
    print("Local headline labels:", len(tones))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Personal, noncommercial research only. Read AI_MODELS.md first.")
    parser.add_argument("--model-dir", type=Path, default=Path.home()/".cache"/"felo"/REVISION)
    parser.add_argument("--download", action="store_true", help="Download and verify the two pinned artifacts")
    args = parser.parse_args()
    asyncio.run(run(model(args.model_dir, args.download)))
