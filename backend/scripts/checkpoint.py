"""Lossless public ledger checkpoints with fixed-size Git blobs and integrity checks."""

import argparse
import hashlib
import json
import sqlite3
from pathlib import Path

SIZE = 24 * 1024**2


def check(db):
    if not db.is_file():
        raise FileNotFoundError(db.name)
    connection = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("damaged database")
        tables = {
            r[0]
            for r in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        if tables - {"macro_cache"} != {"calls", "outcomes", "training"}:
            raise ValueError("unexpected tables in public checkpoint")
    finally:
        connection.close()


def pack(folder, db, chunk=SIZE):
    check(db)
    hashes = []
    with db.open("rb") as f:
        while part := f.read(chunk):
            dest = folder / f"journal.part-{len(hashes):06d}"
            if dest.is_symlink():
                raise ValueError("unexpected link")
            dest.write_bytes(part)
            hashes.append(hashlib.sha256(part).hexdigest())
    manifest = folder / "journal.json"
    if manifest.is_symlink():
        raise ValueError("unexpected link")
    manifest.write_text(json.dumps(hashes))
    for old in folder.glob("journal.part-*"):
        if int(old.name.split("-")[-1]) >= len(hashes):
            old.unlink()
    # The original first generation remains recoverable through Git history.
    (folder / "journal.sqlite").unlink(missing_ok=True)


def unpack(folder, db):
    manifest = folder / "journal.json"
    tmp = db.with_suffix(".restoring")
    if db.exists():
        raise FileExistsError("restore to a fresh destination")
    with tmp.open("wb") as f:
        if manifest.is_file():
            for i, expected in enumerate(json.loads(manifest.read_text())):
                part = (folder / f"journal.part-{i:06d}").read_bytes()
                if hashlib.sha256(part).hexdigest() != expected:
                    raise ValueError("checkpoint checksum mismatch")
                f.write(part)
        else:
            f.write((folder / "journal.sqlite").read_bytes())
    check(tmp)
    tmp.replace(db)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["pack", "unpack"])
    parser.add_argument("folder", type=Path)
    parser.add_argument("database", type=Path)
    args = parser.parse_args()
    (pack if args.mode == "pack" else unpack)(args.folder, args.database)
