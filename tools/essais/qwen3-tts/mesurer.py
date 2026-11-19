"""Assemble les prises de l'essai en MP3 dans ce dossier, les mesure et écrit la page de comparaison.

Pour chaque prise de prises.json (et la prise Chatterbox actuelle de chaque réplique) :
- assemblage : morceaux mis bout à bout avec la pause de virgule du jeu (BREATH de voice.js),
  silences trop longs raccourcis comme par le générateur ;
- fidélité : Whisper (le même modèle que le générateur) et `similarity` / `added_speech` ;
- mélodie de chaque question, localisée par les horodatages de Whisper : montée finale et
  retombée en demi-tons, mesurées par Praat comme `question_failure`.

Usage (environnement de Chatterbox, qui a Whisper et Praat) :
python mesurer.py <dossier des prises Qwen>
"""

import difflib
import html
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch
from transformers import pipeline

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent.parent
sys.path.insert(0, str(HERE.parent.parent))
import generer_voix as gv  # noqa: E402

from commun import DATA, lines, load_takes  # noqa: E402

BREATH = 0.2  # s, la pause de voice.js entre deux enregistrements d'une même phrase
SR = 24000
# Whisper écrit les nombres en chiffres ; en anglais, on remet en lettres les deux du code.
ENGLISH_NUMBERS = {"22": "twenty two", "30": "thirty"}

SYSTEMS = {
    "chatterbox": "Chatterbox, la prise du jeu",
    "design": "Qwen3-TTS VoiceDesign (voix décrite et jeu en consigne)",
    "custom": "Qwen3-TTS CustomVoice (voix préréglée, non française, et jeu en consigne)",
    "clone": "Qwen3-TTS Base (clone d'une voix décrite, sans consigne)",
    "hybride": "Chatterbox avec extraits de style Qwen",
}


def decode(path: Path) -> np.ndarray:
    wav, _ = librosa.load(str(path), sr=SR, mono=True)
    return wav


def assemble(parts: list[Path], out: Path, pitch: float = 1.0) -> None:
    """Met les morceaux bout à bout (pause de virgule entre eux) et encode le MP3, silences raccourcis."""
    gap = np.zeros(int(BREATH * SR), dtype=np.float32)
    pieces = [decode(part) for part in parts]
    joined = np.concatenate([x for piece in pieces for x in (piece, gap)][:-1])
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "prise.wav"
        sf.write(str(wav), joined, SR)
        gv.encode_mp3(wav, out, {"pitch": pitch, "max_pause": 0.25}, SR)


class Judge:
    def __init__(self):
        self.asr = pipeline("automatic-speech-recognition", model=gv.WHISPER_MODEL, device=0, dtype=torch.float16)

    def words(self, wav: np.ndarray, lang: str) -> tuple[str, list[tuple[str, float]]]:
        """Transcription et, pour chaque mot normalisé, l'instant où il finit (s, dans la prise)."""
        silence = np.zeros(int(gv.WHISPER_PADDING * SR), dtype=np.float32)
        result = self.asr({"raw": np.concatenate([silence, wav, silence]), "sampling_rate": SR},
                          return_timestamps="word",
                          generate_kwargs={"language": "french" if lang == "fr" else "english", "task": "transcribe"})
        timed = []
        for chunk in result["chunks"]:
            end = (chunk["timestamp"][1] or chunk["timestamp"][0]) - gv.WHISPER_PADDING
            timed += [(word, end) for word in normalized(chunk["text"], lang)]
        return result["text"].strip(), timed


def normalized(text: str, lang: str) -> list[str]:
    if lang == "en":
        text = " ".join(ENGLISH_NUMBERS.get(word.strip(".,?!"), word) for word in text.split())
    return gv.normalize(text)


def question_ends(text: str, lang: str, timed: list[tuple[str, float]]) -> list[tuple[str, float | None]]:
    """Chaque question du texte et l'instant où Whisper l'entend finir (None s'il ne l'a pas reconnue)."""
    expected = normalized(text, lang)
    heard = [word for word, _ in timed]
    matcher = difflib.SequenceMatcher(None, expected, heard, autojunk=False)
    found = {}
    for a, b, size in matcher.get_matching_blocks():
        for i in range(size):
            found[a + i] = timed[b + i][1]
    ends, count = [], 0
    for sentence in gv.re.split(r"(?<=[.!?])\s+", text.strip()):
        count += len(normalized(sentence, lang))
        if sentence.endswith("?"):
            ends.append((sentence, found.get(count - 1)))
    return ends


def question_melody(wav: np.ndarray, end: float, f0_range) -> dict:
    """Montée finale et retombée (demi-tons) d'une question qui finit à `end`, comme `question_failure`."""
    clip = wav[: int((end + 0.15) * SR)]
    times, tones = gv.melody(clip, SR, f0_range)
    if len(times) < 10:
        return {"error": "trop peu de voix"}
    last = times[-1]
    tail = float(np.median(tones[times > last - gv.QUESTION_TAIL]))
    window = tones[(times > last - gv.QUESTION_WINDOW) & (times <= last - gv.QUESTION_TAIL)]
    if len(window) == 0:
        return {"error": "fin trop brève"}
    rise, drop = tail - float(window.min()), float(window.max()) - tail
    ok = gv.QUESTION_RISE[0] <= rise <= gv.QUESTION_RISE[1] and drop <= gv.QUESTION_PEAK_TOLERANCE
    return {"rise": round(rise, 1), "drop": round(drop, 1), "ok": bool(ok)}


def measure(judge: Judge, mp3: Path, text: str, lang: str, who: str) -> dict:
    wav = decode(mp3)
    heard, timed = judge.words(wav, lang)
    expected = normalized(text, lang)
    score = difflib.SequenceMatcher(None, expected, [w for w, _ in timed]).ratio()
    added = gv.added_speech(text, heard) if lang == "fr" else []
    questions = []
    for sentence, end in question_ends(text, lang, timed):
        melody = question_melody(wav, end, gv.VOICES[who]["f0_range"]) if end else {"error": "question non reconnue"}
        questions.append({"text": sentence, **melody})
    return {"heard": heard, "similarity": round(score, 2), "added": added, "questions": questions,
            "duration": round(len(wav) / SR, 2)}


def main(work: Path) -> None:
    out = HERE / "sons"
    out.mkdir(exist_ok=True)
    takes = load_takes(work)
    for line in lines():
        parts = [part["id"] for part in line.get("parts", [{"id": line["id"]}])]
        takes[f"{line['id']}-chatterbox-fr-0"] = {
            "line": line["id"], "system": "chatterbox", "lang": "fr", "seed": 0, "generation": None,
            "parts": [str(ROOT / "assets" / "voix" / "fr" / f"{part}.mp3") for part in parts], "notes": []}
    judge = Judge()
    results = []
    for name, take in sorted(takes.items()):
        line = next(item for item in lines() if item["id"] == take["line"])
        mp3 = out / f"{name}.mp3"
        assemble([Path(p) for p in take["parts"]], mp3)
        text = line[take["lang"]]
        result = {**take, "file": f"sons/{mp3.name}", **measure(judge, mp3, text, take["lang"], line["who"])}
        result.pop("parts")
        results.append(result)
        q = " ; ".join(f"{x.get('rise', '?')}/{x.get('drop', '?')}" for x in result["questions"])
        print(f"  {name} : fidélité {result['similarity']}, questions (montée/retombée) {q}", flush=True)
    (HERE / "mesures.json").write_text(json.dumps(results, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    extras = []
    for folder in ("references", "styles"):
        for wav in sorted((work / folder).glob("*.wav")):
            mp3 = out / folder / f"{wav.stem}.mp3"
            mp3.parent.mkdir(exist_ok=True)
            assemble([wav], mp3)
            extras.append(f"sons/{folder}/{mp3.name}")
    write_page(results, extras)


def cell(result: dict) -> str:
    seconds = f"{result['generation']:.1f} s de calcul pour {result['duration']} s" if result["generation"] else f"{result['duration']} s"
    questions = "".join(
        f"<li>« {html.escape(q['text'])} » : "
        + (html.escape(q["error"]) if "error" in q else
           f"<b class='{'ok' if q['ok'] else 'ko'}'>montée {q['rise']:+.1f}, retombée {q['drop']:.1f}</b>")
        + "</li>" for q in result["questions"])
    notes = "".join(f"<li class='ko'>{html.escape(n)}</li>" for n in result.get("notes", []))
    added = f"<li class='ko'>en trop : {html.escape(', '.join(result['added']))}</li>" if result["added"] else ""
    return (f"<div class='take'><div class='head'>graine {result['seed']} · fidélité "
            f"<b class='{'ok' if result['similarity'] >= gv.MIN_SIMILARITY else 'ko'}'>{result['similarity']:.2f}</b> · {seconds}</div>"
            f"<audio controls preload='none' src='{result['file']}'></audio>"
            f"<div class='heard'>Whisper : « {html.escape(result['heard'])} »</div><ul>{questions}{added}{notes}</ul></div>")


def write_page(results: list[dict], extras: list[str]) -> None:
    sections = [
        "<section><h2>Faits par Qwen pour les autres pistes</h2>"
        "<p>Voix de référence (VoiceDesign, ton neutre) que Base clone, et extraits de style (VoiceDesign, "
        "phrases d'amorce de <code>TONES</code>) dont Chatterbox imite la prosodie dans la piste hybride.</p>"
        "<div class='takes'>"
        + "".join(f"<div class='take'><div class='head'>{html.escape(Path(path).stem)}</div>"
                  f"<audio controls preload='none' src='{path}'></audio></div>" for path in extras)
        + "</div></section>"]
    for line in lines():
        rows = []
        for lang in ("fr", "en"):
            for system, label in SYSTEMS.items():
                mine = [r for r in results if r["line"] == line["id"] and r["system"] == system and r["lang"] == lang]
                if mine:
                    rows.append(f"<h3>{html.escape(label)}{' · anglais' if lang == 'en' else ''}</h3>"
                                f"<div class='takes'>{''.join(cell(r) for r in sorted(mine, key=lambda r: r['seed']))}</div>")
        instruct = f"{DATA['characters'][line['who']]} {DATA['tones'][line['tone']]} {line.get('number', '')}".strip()
        sections.append(
            f"<section><h2>{line['id']} · {line['who']}, {line['tone']}</h2>"
            f"<p class='line'>« {html.escape(line['fr'])} »<br><i>« {html.escape(line['en'])} »</i></p>"
            f"<details><summary>Consigne donnée à Qwen</summary><p>{html.escape(instruct)}</p></details>"
            f"{''.join(rows)}</section>")
    page = (HERE / "modele.html").read_text(encoding="utf-8").replace("<!-- SECTIONS -->", "\n".join(sections))
    (HERE / "index.html").write_text(page, encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
