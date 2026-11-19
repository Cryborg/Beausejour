"""Enregistre les répliques anglaises de src/lines.json avec Qwen3-TTS (GPU).

Qwen3-TTS a trois modèles : VoiceDesign invente une voix d'après une description en langage
naturel (timbre ET jeu), mais une autre à chaque appel ; Base clone la voix d'un extrait de
référence, sans consigne ; CustomVoice n'a que des voix préréglées. Essai de novembre 2026 :
docs/voix.md. Le générateur s'en sert ainsi :
- chaque personnage a une description (CHARACTERS), chaque ton une direction de jeu et un
  texte de référence écrit dans ce ton (TONES) ;
- pour chaque personnage et chaque ton, VoiceDesign enregistre REFERENCE_CANDIDATES
  extraits de référence (graines différentes). On garde ceux que Whisper entend juste
  (Base apprend la voix en lisant l'extrait avec son texte). Pour le ton d'ancrage du
  personnage (le premier de ses tons dans TONES_OF), on garde le plus proche de son
  registre ; pour ses autres tons, celui dont l'empreinte vocale (celle que Base extrait)
  est la plus proche de l'ancrage : c'est le même personnage qui change de ton ;
- Base clone l'extrait de référence du ton de la réplique : la voix ne bouge plus d'une
  réplique à l'autre, ni entre les deux enregistrements du code de Nina.

Découpage, contrôles (Whisper, mélodie des questions) et manifeste : voix_commun.py, comme
pour le français. Une question anglaise qui commence par un mot interrogatif (« Who's
there? ») descend à la fin : seules les autres doivent monter.

Écrit un MP3 par réplique dans assets/voix/en/ et son manifest.json. À lancer via
tools/generer-voix.sh en, qui prépare l'environnement (~/.cache/qwen3-tts).
"""

import json
import sys
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

from voix_commun import (MIN_SEGMENT_SIMILARITY, MIN_SIMILARITY, QUESTION_MIN_REGISTER, QUESTION_PEAK_TOLERANCE,
                         QUESTION_RISE, QUESTION_TAIL, QUESTION_WINDOW, SEGMENT_GAP, SHORT_QUESTION_WORDS, Ear, Take,
                         added_speech, check_lines, digest, generate, lines_in, normalize, question_failure, segments,
                         similarity, spoken_text, usual_pitch)

LANGUAGE = "en"
QWEN_LANGUAGE = "English"
DESIGN_MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
CLONE_MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-Base"
SAMPLE_RATE = 24000  # celui que rendent les modèles 12Hz
MAX_ATTEMPTS = 3  # prises complètes par réplique
SEGMENT_ATTEMPTS = 4  # prises par morceau : Qwen calcule 4 à 5 s par seconde de voix
REFERENCE_CANDIDATES = 4  # extraits de référence essayés par personnage et par ton
WH_WORDS = {"who", "what", "where", "when", "why", "how", "which", "whose", "whom"}

# Personnages : description donnée à VoiceDesign (en anglais, comme ses consignes d'exemple),
# `register` (demi-tons, 12 × log2 Hz) visé par la référence d'ancrage, `f0_range` (Hz) du
# détecteur de hauteur, `max_pause` (s) qui plafonne les silences du MP3.
CHARACTERS = {
    "sorel": {
        "description": "A French man in his fifties, native Parisian French accent, the night manager of a decaying "
                       "old hotel. Deep, smooth baritone voice, slightly nasal, very articulate. He talks down to the "
                       "listener with theatrical, condescending politeness and enjoys their misfortune.",
        "register": 84, "f0_range": (60, 300), "max_pause": 0.25,
    },
    "nina": {
        "description": "A young French woman in her twenties, native French accent, a hotel housekeeper hiding alone "
                       "in a dark room from blind monsters that hunt by sound. Light, clear voice.",
        "register": 98, "f0_range": (100, 500), "max_pause": 0.2,
    },
}

# Tons : `direction` (le jeu, ajouté à la description), `reference` (texte de l'extrait de
# référence, dit dans ce ton, avec une question qui monte).
TONES = {
    "sarcastique": {
        "direction": "He is dry and sarcastic: mock-polite, ironic, lingering on words he doesn't mean. His questions "
                     "rise clearly at the end, full of irony.",
        "reference": "Oh, wonderful. Another guest who thinks the rules don't apply to him. Did you really believe "
                     "nobody would notice? Please, go on. I'm absolutely fascinated.",
    },
    "moqueur": {
        "direction": "He is openly mocking and amused, a smirk audible in his voice, teasing the listener like a cat "
                     "playing with a mouse. His questions rise playfully at the end.",
        "reference": "Look at you, tiptoeing around in the dark like a frightened little mouse. Are you lost? Don't "
                     "worry, my other guests will be delighted to show you the way.",
    },
    "mielleux": {
        "direction": "He is honeyed and falsely warm: slow, soft, unctuous, a creepy concierge pretending to be kind. "
                     "His questions sound gently curious and rise at the end.",
        "reference": "Good evening, my dear guest. I do hope you're comfortable. Did you sleep well? Take your time, "
                     "there's no rush at all. We have all night, just the two of us.",
    },
    "menaçant": {
        "direction": "He is quietly menacing: low, slow and deliberate, every word a threat. His questions rise "
                     "softly at the end, like a trap closing.",
        "reference": "I can hear you breathing. Every step, every creak of the floor. Do you think you're alone up "
                     "there? You're not. You never were.",
    },
    "apeuré": {
        "direction": "She is terrified: whispering urgently into the phone, breathless, voice trembling, speaking "
                     "fast and hushed, close to tears. Her questions are anxious and rise sharply at the end.",
        "reference": "Please, please, keep your voice down. They're right outside, I can hear them scratching. Are "
                     "you still there? I don't know how much longer I can hide in here.",
    },
}

# Tons de chaque personnage, l'ancrage en premier : la voix des autres tons s'y accorde.
TONES_OF = {"sorel": ["sarcastique", "moqueur", "mielleux", "menaçant"], "nina": ["apeuré"]}

QUESTION_CHECK = [*QUESTION_RISE, QUESTION_PEAK_TOLERANCE, QUESTION_MIN_REGISTER, QUESTION_TAIL,
                  QUESTION_WINDOW, SHORT_QUESTION_WORDS, SEGMENT_ATTEMPTS]


def instruct(who: str, tone: str) -> str:
    return f"{CHARACTERS[who]['description']} {TONES[tone]['direction']}"


def reference_payload(who: str, tone: str) -> dict:
    """Tout ce dont dépend l'extrait de référence d'un ton : changer l'un le fait refaire."""
    anchor = TONES_OF[who][0]
    payload = {"model": DESIGN_MODEL, "instruct": instruct(who, tone), "text": TONES[tone]["reference"],
               "candidates": REFERENCE_CANDIDATES, "character": CHARACTERS[who]}
    if tone != anchor:
        payload["anchor"] = reference_payload(who, anchor)
    return payload


def expects_rise(part: str) -> bool:
    """Une question anglaise monte à la fin, sauf celle qui commence par un mot interrogatif."""
    last = part.rstrip().split("?")[-2].split(".")[-1].split("!")[-1]
    words = normalize(last, LANGUAGE)
    return bool(words) and words[0] not in WH_WORDS


def signature(line: dict) -> str:
    text = spoken_text(line)
    payload = {"engine": "qwen3-tts-design-clone", "model": CLONE_MODEL, "text": segments(text, LANGUAGE),
               "reference": reference_payload(line["who"], line["tone"]), "attempts": MAX_ATTEMPTS}
    if "?" in text:
        payload["question"] = QUESTION_CHECK
    return digest(payload)


def cosine(a: torch.Tensor, b: torch.Tensor) -> float:
    return float(torch.nn.functional.cosine_similarity(a.flatten().float(), b.flatten().float(), dim=0))


@dataclass
class Voice:
    """Un personnage dans un ton : ce que Base clone, et sa hauteur habituelle (demi-tons)."""
    who: str
    tone: str
    prompt: list
    usual: float


class Studio:
    """Prépare les extraits de référence, puis clone, enregistre et contrôle les prises."""

    def __init__(self, cache: Path, lines: dict):
        self.cache = cache
        self.sr = SAMPLE_RATE
        self.ear = Ear(LANGUAGE)
        self.doubtful = []
        self.designer = None
        needed = {(line["who"], line["tone"]) for line in lines.values()}
        needed |= {(who, TONES_OF[who][0]) for who, _ in needed}
        self.candidates = {key: self.design(*key) for key in sorted(needed)}
        # VoiceDesign et Base ne tiennent pas ensemble sur une carte de 8 Go.
        self.designer = None
        torch.cuda.empty_cache()
        self.model = Qwen3TTSModel.from_pretrained(CLONE_MODEL, device_map="cuda:0", dtype=torch.bfloat16)
        self.voices = {}
        for who in sorted({who for who, _ in needed}):
            for tone in TONES_OF[who]:
                if (who, tone) in needed:
                    self.voices[(who, tone)] = self.choose(who, tone)

    def design(self, who: str, tone: str) -> list[dict]:
        """Extraits de référence candidats d'un ton (gardés dans le cache), avec leur fidélité et leur hauteur."""
        folder = self.cache / "references" / f"{who}-{tone}-{digest(reference_payload(who, tone))}"
        report = folder / "candidats.json"
        if not report.exists():
            self.designer = self.designer or Qwen3TTSModel.from_pretrained(
                DESIGN_MODEL, device_map="cuda:0", dtype=torch.bfloat16)
            folder.mkdir(parents=True, exist_ok=True)
            found = []
            for seed in range(REFERENCE_CANDIDATES):
                torch.manual_seed(seed)
                wavs, sample_rate = self.designer.generate_voice_design(
                    text=TONES[tone]["reference"], language=QWEN_LANGUAGE, instruct=instruct(who, tone))
                path = folder / f"{seed}.wav"
                sf.write(str(path), wavs[0], sample_rate)
                heard = self.ear.transcribe(wavs[0], sample_rate)
                found.append({"file": path.name, "heard": heard,
                              "similarity": similarity(TONES[tone]["reference"], heard, LANGUAGE),
                              "usual": usual_pitch(wavs[0], sample_rate, CHARACTERS[who]["f0_range"])})
            report.write_text(json.dumps(found, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
            print(f"  références {who}/{tone} enregistrées : {folder.name}", flush=True)
        return [{**candidate, "path": folder / candidate["file"]}
                for candidate in json.loads(report.read_text(encoding="utf-8"))]

    def choose(self, who: str, tone: str) -> Voice:
        """L'extrait de référence d'un ton : fidèle, au registre visé (ancrage) ou à la voix de l'ancrage."""
        text = TONES[tone]["reference"]
        candidates = self.candidates[(who, tone)]
        faithful = [c for c in candidates if c["similarity"] >= MIN_SIMILARITY] or candidates
        for candidate in faithful:
            candidate["prompt"] = self.model.create_voice_clone_prompt(ref_audio=str(candidate["path"]), ref_text=text)
        anchor = TONES_OF[who][0]
        if tone == anchor:
            chosen = min(faithful, key=lambda c: abs(c["usual"] - CHARACTERS[who]["register"]))
            closeness = ""
        else:
            reference = self.voices[(who, anchor)].prompt[0].ref_spk_embedding
            for candidate in faithful:
                candidate["timbre"] = cosine(candidate["prompt"][0].ref_spk_embedding, reference)
            chosen = max(faithful, key=lambda c: c["timbre"])
            closeness = f", voix à {chosen['timbre']:.2f} de l'ancrage"
        print(f"  référence {who}/{tone} : {chosen['file']}, fidélité {chosen['similarity']:.2f}, "
              f"hauteur {chosen['usual']:.1f} demi-tons{closeness}", flush=True)
        if chosen["similarity"] < MIN_SIMILARITY:
            self.doubtful.append(f"  référence {chosen['path']} : entendu « {chosen['heard']} »")
        return Voice(who, tone, chosen["prompt"], chosen["usual"])

    def transcribe(self, wav: np.ndarray) -> str:
        return self.ear.transcribe(wav, self.sr)

    def segment(self, part: str, voice: Voice, seed: int) -> tuple[np.ndarray, list[str]]:
        """Meilleure prise d'un morceau : mélodie de question s'il doit monter, texte reconnu."""
        best = None
        for attempt in range(SEGMENT_ATTEMPTS):
            torch.manual_seed(seed * 1000 + attempt)
            wavs, sample_rate = self.model.generate_voice_clone(
                text=part, language=QWEN_LANGUAGE, voice_clone_prompt=voice.prompt)
            wav = librosa.resample(wavs[0], orig_sr=sample_rate, target_sr=self.sr) if sample_rate != self.sr else wavs[0]
            failures = []
            if part.endswith("?") and expects_rise(part):
                failure = question_failure(wav, self.sr, CHARACTERS[voice.who]["f0_range"], voice.usual)
                if failure:
                    failures.append(f"question « {part} » : {failure}")
            heard = self.transcribe(wav)
            score = similarity(part, heard, LANGUAGE)
            if score < MIN_SEGMENT_SIMILARITY or added_speech(part, heard, LANGUAGE):
                failures.append(f"morceau « {part} » entendu « {heard} »")
            if best is None or (-len(failures), score) > best[0]:
                best = ((-len(failures), score), wav, failures)
            if not failures:
                break
        return best[1], best[2]

    def take(self, line: dict, voice: Voice, seed: int) -> Take:
        failures = []
        pieces = []
        for part in segments(spoken_text(line), LANGUAGE):
            wav, part_failures = self.segment(part, voice, seed)
            pieces.append(wav)
            failures += part_failures
        gap = np.zeros(int(SEGMENT_GAP * self.sr), dtype=np.float32)
        wav = np.concatenate([x for piece in pieces for x in (piece, gap)][:-1])
        heard = self.transcribe(wav)
        score = similarity(line["text"], heard, LANGUAGE)
        if score < MIN_SIMILARITY:
            failures.append(f"entendu « {heard} »")
        return Take(wav, score, heard, failures)

    def record(self, line: dict, wav_path: Path) -> Take:
        """Garde la première prise sans défaut, sinon la meilleure sur MAX_ATTEMPTS."""
        voice = self.voices[(line["who"], line["tone"])]
        best = None
        for seed in range(MAX_ATTEMPTS):
            take = self.take(line, voice, seed)
            if best is None or take.rank > best.rank:
                best = take
            if not take.failures:
                break
        sf.write(str(wav_path), best.wav, self.sr)
        return best


def main(cache: Path) -> None:
    lines = lines_in(LANGUAGE)
    check_lines(lines, CHARACTERS, TONES)
    generate(LANGUAGE, lines, signature, lambda: Studio(cache, lines),
             lambda who: {"pitch": 1.0, "max_pause": CHARACTERS[who]["max_pause"]})


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage : generer_voix_qwen.py <dossier de cache des voix>")
    main(Path(sys.argv[1]))
