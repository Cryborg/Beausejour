"""Enregistre les répliques de l'essai avec Qwen3-TTS (modèles 1.7B, bf16, un à la fois sur le GPU).

- design : VoiceDesign, la voix ET le jeu décrits en consigne (repliques.json), plusieurs graines ;
  en français et en anglais. La voix étant redécrite à chaque appel, son timbre varie d'une
  prise à l'autre : le code de Nina y est dit d'une traite.
- custom : CustomVoice, une voix préréglée par personnage (aucune n'est française) et le jeu en
  consigne. Le code y est dit en deux enregistrements, comme dans le jeu.
- clone : Base, qui clone une voix de référence faite par VoiceDesign (la phrase de référence de
  generer_voix.py, dite sans effet) ; pas de consigne, le timbre est fixe.
- styles : extraits de style faits par VoiceDesign sur les phrases d'amorce de TONES, que
  hybride.py donne à Chatterbox.

Usage (environnement de Qwen3-TTS) : python generer.py <dossier de travail>
"""

import ast
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

from commun import DATA, add_takes, lines

HERE = Path(__file__).resolve().parent
MODELS = {"design": "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", "custom": "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
          "clone": "Qwen/Qwen3-TTS-12Hz-1.7B-Base"}
LANGUAGES = {"fr": "French", "en": "English"}
SEEDS = {("design", "fr"): 3, ("design", "en"): 2, ("custom", "fr"): 2, ("clone", "fr"): 2}
# Voix préréglées de CustomVoice : aucune n'est de langue maternelle française.
SPEAKERS = {"sorel": "Ryan", "nina": "Sohee"}
NEUTRAL = "Calm, neutral, natural delivery, as if reading a notice aloud."


def generator_constants() -> dict:
    """TONES et VOICES de tools/generer_voix.py, lus sans l'importer (il charge Chatterbox)."""
    tree = ast.parse((HERE.parent.parent / "generer_voix.py").read_text(encoding="utf-8"))
    return {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
            if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) in ("TONES", "VOICES")}


def instruct(line: dict) -> str:
    return " ".join(filter(None, [DATA["characters"][line["who"]], DATA["tones"][line["tone"]], line.get("number")]))


class Bench:
    def __init__(self, work: Path):
        self.work = work
        self.model = None
        self.takes = []

    def load(self, system: str) -> None:
        self.model = None
        torch.cuda.empty_cache()
        self.model = Qwen3TTSModel.from_pretrained(MODELS[system], device_map="cuda:0", dtype=torch.bfloat16)

    def save(self, wav: np.ndarray, sample_rate: int, path: Path) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(path), wav, sample_rate)
        return path

    def run(self, system: str, call, texts: list[tuple[str, str]], line: dict, lang: str, seed: int) -> None:
        """Enregistre une prise (un ou plusieurs morceaux) et note son temps de calcul."""
        torch.manual_seed(seed)
        started = time.perf_counter()
        files = []
        for part_id, text in texts:
            wavs, sample_rate = call(text)
            files.append(self.save(wavs[0], sample_rate, self.work / system / f"{part_id}-{lang}-{seed}.wav"))
        elapsed = time.perf_counter() - started
        audio = sum(sf.info(str(f)).duration for f in files)
        self.takes.append({"line": line["id"], "system": system, "lang": lang, "seed": seed,
                           "parts": [str(f) for f in files], "generation": elapsed, "notes": []})
        print(f"  {system} {line['id']} {lang} graine {seed} : {elapsed:.1f} s pour {audio:.1f} s de voix", flush=True)


def main(work: Path) -> None:
    constants = generator_constants()
    bench = Bench(work)

    bench.load("design")
    print("langues :", bench.model.get_supported_languages(), flush=True)
    for line in lines():
        for lang in ("fr", "en"):
            for seed in range(SEEDS[("design", lang)]):
                bench.run("design", lambda text, line=line, lang=lang: bench.model.generate_voice_design(
                    text=text, language=LANGUAGES[lang], instruct=instruct(line)),
                    [(line["id"], line[lang])], line, lang, seed)
    for who, character in DATA["characters"].items():
        torch.manual_seed(0)
        wavs, sample_rate = bench.model.generate_voice_design(
            text=constants["VOICES"][who]["reference"]["text"], language="French", instruct=f"{character} {NEUTRAL}")
        bench.save(wavs[0], sample_rate, work / "references" / f"{who}.wav")
    for who, tone in sorted({(line["who"], line["tone"]) for line in lines()}):
        for kind in ("statements", "questions"):
            torch.manual_seed(0)
            line = {"who": who, "tone": tone}
            wavs, sample_rate = bench.model.generate_voice_design(
                text=" ".join(constants["TONES"][tone][kind]), language="French", instruct=instruct(line))
            bench.save(wavs[0], sample_rate, work / "styles" / f"{who}-{tone}-{kind}.wav")
    add_takes(work, bench.takes)

    bench.takes = []
    bench.load("custom")
    print("voix :", bench.model.get_supported_speakers(), flush=True)
    for line in lines():
        parts = [(p["id"], p["fr"]) for p in line.get("parts", [{"id": line["id"], "fr": line["fr"]}])]
        for seed in range(SEEDS[("custom", "fr")]):
            bench.run("custom", lambda text, line=line: bench.model.generate_custom_voice(
                text=text, language="French", speaker=SPEAKERS[line["who"]],
                instruct=DATA["tones"][line["tone"]] + " " + line.get("number", "")), parts, line, "fr", seed)
    add_takes(work, bench.takes)

    bench.takes = []
    bench.load("clone")
    prompts = {who: bench.model.create_voice_clone_prompt(
        ref_audio=str(work / "references" / f"{who}.wav"), ref_text=constants["VOICES"][who]["reference"]["text"])
        for who in DATA["characters"]}
    for line in lines():
        parts = [(p["id"], p["fr"]) for p in line.get("parts", [{"id": line["id"], "fr": line["fr"]}])]
        for seed in range(SEEDS[("clone", "fr")]):
            bench.run("clone", lambda text, line=line: bench.model.generate_voice_clone(
                text=text, language="French", voice_clone_prompt=prompts[line["who"]]), parts, line, "fr", seed)
    add_takes(work, bench.takes)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
