"""Piste hybride : Chatterbox garde le timbre Piper, la prosodie vient d'extraits de style faits par Qwen3-TTS.

Même chaîne que tools/generer_voix.py (morceaux, « ?? », contrôles Whisper et Praat, meilleure
de MAX_ATTEMPTS prises) : seuls les extraits de style changent. On remplit le cache de styles du
Studio avec ceux de Qwen (styles/<qui>-<ton>-<statements|questions>.wav, faits par generer.py).

Usage (environnement de Chatterbox) : python hybride.py <cache chatterbox> <dossier des prises Qwen>
"""

import json
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
import generer_voix as gv  # noqa: E402

from commun import add_takes, lines  # noqa: E402


def main(cache: Path, work: Path) -> None:
    studio = gv.Studio(cache)
    takes = []
    for line in lines():
        for kind in ("statements", "questions"):
            studio.styles[(line["who"], line["tone"], kind)] = work / "styles" / f"{line['who']}-{line['tone']}-{kind}.wav"
        parts = line.get("parts", [{"id": line["id"], "fr": line["fr"]}])
        files = []
        started = time.perf_counter()
        failures = []
        for part in parts:
            record = {"who": line["who"], "tone": line["tone"], "text": part["fr"]}
            with tempfile.TemporaryDirectory() as tmp:
                wav = Path(tmp) / "prise.wav"
                take = studio.record(record, wav)
                mp3 = work / "hybride" / f"{part['id']}.mp3"
                mp3.parent.mkdir(parents=True, exist_ok=True)
                gv.encode_mp3(wav, mp3, gv.VOICES[line["who"]], studio.sr)
            failures += take.failures
            files.append(mp3)
        takes.append({"line": line["id"], "system": "hybride", "lang": "fr", "seed": 0,
                      "parts": [str(f) for f in files], "generation": time.perf_counter() - started,
                      "notes": failures})
        print(f"  {line['id']} : {time.perf_counter() - started:.0f} s, {len(failures)} défaut(s)", flush=True)
    add_takes(work, takes)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
