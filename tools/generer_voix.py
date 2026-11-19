"""Enregistre les répliques françaises de src/lines.json avec Chatterbox Multilingual (GPU).

Chatterbox ne prend ni consigne d'émotion ni consigne d'intonation. Il copie le timbre
d'un extrait de référence et imite la prosodie (mélodie, débit, émotion) des six
premières secondes d'un extrait de style. Un seul réglage, `exaggeration`, dose
l'intensité du jeu. Le générateur s'en sert ainsi :
- le timbre d'un personnage vient d'un court extrait synthétisé par Piper ;
- chaque ton (`tone` d'une réplique) a, par personnage, deux extraits de style que
  Chatterbox enregistre lui-même avec ce timbre : des affirmations d'amorce écrites dans
  ce ton (TONES), puis des questions d'amorce dites sur ce style, dont la mélodie a passé
  le contrôle des questions. Ils sont faits une fois et gardés dans le cache ;
- une réplique est lue morceau par morceau, coupée après chaque « ? » ; chaque morceau
  prend le style « question » ou « affirmation » de son ton, et une fin de question lui
  est donnée avec « ?? », qui fait monter la voix plus franchement.

Chaque prise passe les contrôles de voix_commun.py (Whisper, mélodie de chaque question),
et refaite avec une autre graine sinon (jusqu'à MAX_ATTEMPTS, la meilleure prise
l'emporte). En plus, un champ `pronounce` (expression régulière sur les phonèmes API
reconnus par wav2vec2) impose un son, là où Whisper corrige de lui-même une prononciation
fausse.

Champs d'une réplique : `who`, `tone` (clé de TONES), `via`, puis un texte par langue du
jeu (`fr`, `en`…) : `text` (sous-titre), `say` (texte lu, en graphie phonétique quand
l'orthographe trompe la synthèse : « sprinnte » pour « sprint »), `pronounce`.

N'enregistre que le français (timbres Piper, tons et contrôles sont faits pour lui) ;
l'anglais passe par generer_voix_qwen.py. Écrit un MP3 par réplique dans assets/voix/fr/ et
un manifest.json que le jeu lit au démarrage. Une réplique n'est régénérée que si son texte
ou ses réglages ont changé. À lancer via tools/generer-voix.sh, qui prépare l'environnement.
"""

import hashlib
import json
import re
import sys
import wave
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch
from chatterbox.models.s3tokenizer import S3_SR
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
from piper import PiperVoice, SynthesisConfig
from transformers import AutoModelForCTC, AutoProcessor

from voix_commun import (MIN_SEGMENT_SIMILARITY, MIN_SIMILARITY, QUESTION_MIN_REGISTER, QUESTION_PEAK_TOLERANCE,
                         QUESTION_RISE, QUESTION_TAIL, QUESTION_WINDOW, SEGMENT_GAP, SHORT_QUESTION_WORDS, Ear, Take,
                         added_speech, check_lines, digest, generate, lines_in, question_failure, segments,
                         similarity, spoken_text, usual_pitch)

LANGUAGE = "fr"
PHONEME_MODEL = "facebook/wav2vec2-lv-60-espeak-cv-ft"
MAX_ATTEMPTS = 4  # prises complètes par réplique
SEGMENT_ATTEMPTS = 10  # prises par morceau
STYLE_SECONDS = 6  # Chatterbox n'écoute que le début de l'extrait de style

# Réglages par personnage :
# - `reference` : extrait Piper dont Chatterbox copie le timbre ;
# - `f0_range` (Hz) : bornes du détecteur de hauteur ;
# - `pitch` < 1 grave la voix sans changer son débit ; `max_pause` (s) plafonne les silences.
VOICES = {
    "sorel": {
        "reference": {
            "model": "fr_FR-tom-medium",
            "text": "Bonsoir, et bienvenue à l'hôtel Beauséjour. Votre chambre est prête, au troisième étage. "
                    "Le petit déjeuner est servi de sept à dix heures. Je vous souhaite une excellente nuit, "
                    "et surtout, ne faites pas de bruit dans les couloirs.",
        },
        "f0_range": (60, 300), "pitch": 0.9, "max_pause": 0.25,
    },
    "nina": {
        "reference": {
            "model": "fr_FR-siwis-medium",
            "text": "Bonjour, c'est Nina, la gouvernante. Les chambres du troisième sont prêtes, j'ai changé "
                    "les draps et remonté les serviettes. Si un client appelle, dites-lui que je passe dans "
                    "dix minutes, je suis à la lingerie du quatrième.",
        },
        "f0_range": (100, 500), "pitch": 1.0, "max_pause": 0.2,
    },
}

# Tons, communs aux personnages :
# - `exaggeration` (0 à 1+) : intensité du jeu ; `cfg_weight` : plus bas, débit plus posé et expressif ;
# - `statements`, `questions` : phrases d'amorce des extraits de style, écrites dans ce ton
#   (Chatterbox joue d'après le sens du texte autant que d'après la ponctuation).
TONES = {
    "sarcastique": {
        "exaggeration": 0.7, "cfg_weight": 0.4, "temperature": 0.8,
        "statements": ["Oh, bravo. Quelle surprise.", "Encore en retard, comme d'habitude.",
                       "Vraiment, je suis impressionné.", "Formidable. Un vrai professionnel."],
        "questions": ["Tu crois vraiment ?", "Et tu es fier de toi ?", "Tu pensais partir comme ça ?",
                      "C'est tout ?", "Tu veux une médaille ?"],
    },
    "moqueur": {
        "exaggeration": 0.8, "cfg_weight": 0.4, "temperature": 0.8,
        "statements": ["Ha ! Regarde-toi, tout tremblant.", "C'est presque mignon.",
                       "Allez, encore un petit effort.", "Toujours aussi maladroit."],
        "questions": ["Tu as peur du noir ?", "Encore toi ?", "Tu as fini ta pause ?",
                      "Tu es perdu ?", "On joue à cache-cache ?"],
    },
    "menaçant": {
        "exaggeration": 0.6, "cfg_weight": 0.3, "temperature": 0.8,
        "statements": ["Je t'entends.", "Je sais exactement où tu es.",
                       "Personne ne viendra te chercher.", "Ils arrivent. Doucement."],
        "questions": ["Tu m'entends ?", "Tu es seul, là ?", "Tu veux jouer ?",
                      "Tu as entendu ce bruit ?", "Tu crois qu'ils dorment ?"],
    },
    "mielleux": {
        "exaggeration": 0.6, "cfg_weight": 0.3, "temperature": 0.8,
        "statements": ["Mon petit, comme tu m'as manqué.", "Approche, n'aie pas peur.",
                       "On était une si belle famille.", "Tout ira bien, je te le promets."],
        "questions": ["Tu te souviens de nous ?", "Tu reviens déjà ?", "Tu as besoin d'aide ?",
                      "Tu restes un peu ?", "Tu as bien dormi ?"],
    },
    "apeuré": {
        "exaggeration": 0.9, "cfg_weight": 0.5, "temperature": 0.8,
        "statements": ["Vite, ils arrivent !", "Je t'en supplie, pas un bruit.",
                       "J'ai tellement peur.", "Ne me laisse pas ici !"],
        "questions": ["Tu es là ?", "Ils sont partis ?", "Tu m'attends ?",
                      "Tu as entendu ?", "On peut y aller ?"],
    },
}


def model_text(part: str) -> str:
    """Texte donné à Chatterbox : un « ?? » final lui fait monter la voix plus franchement qu'un « ? »."""
    return f"{part}?" if part.endswith("?") else part


QUESTION_CHECK = [*QUESTION_RISE, QUESTION_PEAK_TOLERANCE, QUESTION_MIN_REGISTER, QUESTION_TAIL,
                  QUESTION_WINDOW, SHORT_QUESTION_WORDS, SEGMENT_ATTEMPTS]


def style_payload(who: str, tone: str, kind: str) -> dict:
    """Tout ce dont dépend un extrait de style : changer l'un le fait refaire."""
    payload = {"voice": VOICES[who], "tone": TONES[tone], "kind": kind, "seconds": STYLE_SECONDS,
               "text": [model_text(sentence) for sentence in TONES[tone][kind]]}
    if kind == "questions":
        payload["check"] = QUESTION_CHECK
    return payload


def signature(line: dict) -> str:
    payload = {"engine": "chatterbox-mtl-styles", "text": [model_text(part) for part in segments(spoken_text(line))],
               "voice": VOICES[line["who"]], "tone": TONES[line["tone"]]}
    if "?" in spoken_text(line):
        payload["question"] = QUESTION_CHECK
    if "pronounce" in line:
        payload["pronounce"] = line["pronounce"]
    return digest(payload)


def reference_clip(cache: Path, who: str, reference: dict) -> Path:
    reference_digest = hashlib.sha256(json.dumps(reference, sort_keys=True).encode()).hexdigest()[:10]
    path = cache / "references" / f"{who}-{reference_digest}.wav"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        voice = PiperVoice.load(str(cache / "modeles" / f"{reference['model']}.onnx"))
        with wave.open(str(path), "wb") as wav_file:
            voice.synthesize_wav(reference["text"], wav_file, syn_config=SynthesisConfig(length_scale=0.9))
    return path


@dataclass
class Voice:
    """Un personnage prêt à jouer : timbre et hauteur habituelle (demi-tons)."""
    who: str
    settings: dict
    timbre: Path
    usual: float


class Studio:
    """Charge les modèles une seule fois, enregistre et contrôle les prises."""

    def __init__(self, cache: Path):
        self.cache = cache
        self.tts = ChatterboxMultilingualTTS.from_pretrained(device=torch.device("cuda"))
        self.ear = Ear(LANGUAGE)
        self.phoneme_processor = None
        self.phoneme_model = None
        self.conditioned = None
        self.voices = {}
        self.styles = {}
        self.doubtful = []

    @property
    def sr(self) -> int:
        return self.tts.sr

    def voice(self, who: str) -> Voice:
        if who not in self.voices:
            settings = VOICES[who]
            timbre = reference_clip(self.cache, who, settings["reference"])
            wav, sample_rate = librosa.load(str(timbre), sr=None)
            self.voices[who] = Voice(who, settings, timbre, usual_pitch(wav, sample_rate, settings["f0_range"]))
        return self.voices[who]

    def transcribe(self, wav: np.ndarray) -> str:
        return self.ear.transcribe(wav, self.sr)

    def phonemes(self, wav: np.ndarray) -> str:
        if self.phoneme_model is None:
            self.phoneme_processor = AutoProcessor.from_pretrained(PHONEME_MODEL)
            self.phoneme_model = AutoModelForCTC.from_pretrained(PHONEME_MODEL).to("cuda")
        wav16 = librosa.resample(wav, orig_sr=self.sr, target_sr=16000)
        inputs = self.phoneme_processor(wav16, sampling_rate=16000, return_tensors="pt").input_values.to("cuda")
        with torch.no_grad():
            ids = self.phoneme_model(inputs).logits.argmax(-1)
        return self.phoneme_processor.batch_decode(ids)[0]

    def condition(self, voice: Voice, style: Path) -> None:
        """Timbre du personnage, prosodie de l'extrait de style."""
        if self.conditioned == (voice.timbre, style):
            return
        self.tts.prepare_conditionals(str(voice.timbre))
        wav16, _ = librosa.load(str(style), sr=S3_SR)
        tokens, _ = self.tts.s3gen.tokenizer.forward([wav16[:self.tts.ENC_COND_LEN]],
                                                     max_len=self.tts.t3.hp.speech_cond_prompt_len)
        self.tts.conds.t3.cond_prompt_speech_tokens = torch.atleast_2d(tokens).to(self.tts.device)
        self.conditioned = (voice.timbre, style)

    def segment(self, part: str, voice: Voice, tone: dict, style: Path, seed: int) -> tuple[np.ndarray, list[str]]:
        """Meilleure prise d'un morceau : mélodie de question s'il finit par « ? », texte reconnu."""
        self.condition(voice, style)
        best = None
        crashes = []
        for attempt in range(SEGMENT_ATTEMPTS):
            torch.manual_seed(seed * 1000 + attempt)
            try:
                wav = self.tts.generate(
                    model_text(part), language_id="fr", exaggeration=tone["exaggeration"],
                    cfg_weight=tone["cfg_weight"], temperature=tone["temperature"],
                ).squeeze(0).cpu().numpy()
            except IndexError as error:
                # L'analyseur d'alignement de Chatterbox plante parfois sur un texte très court
                # (« Un. ») : une autre graine peut passer. Le plantage reste dans le message final.
                crashes.append(str(error))
                continue
            failures = []
            if part.endswith("?"):
                failure = question_failure(wav, self.sr, voice.settings["f0_range"], voice.usual)
                if failure:
                    failures.append(f"question « {part} » : {failure}")
            heard = self.transcribe(wav)
            score = similarity(part, heard)
            if score < MIN_SEGMENT_SIMILARITY or added_speech(part, heard):
                failures.append(f"morceau « {part} » entendu « {heard} »")
            if best is None or (-len(failures), score) > best[0]:
                best = ((-len(failures), score), wav, failures)
            if not failures:
                break
        if best is None:
            raise RuntimeError(f"Chatterbox a planté sur « {part} » à chaque prise : {crashes[-1]}")
        return best[1], best[2]

    def style(self, voice: Voice, tone_name: str, kind: str) -> Path:
        """Extrait de style d'un ton (`statements` ou `questions`), enregistré au premier besoin.

        Les affirmations sont dites sur le timbre seul, les questions sur le style des
        affirmations du même ton : elles en gardent l'émotion.
        """
        key = (voice.who, tone_name, kind)
        if key in self.styles:
            return self.styles[key]
        payload = style_payload(voice.who, tone_name, kind)
        path = self.cache / "styles" / f"{voice.who}-{tone_name}-{kind}-{digest(payload)}.wav"
        if not path.exists():
            tone = TONES[tone_name]
            base = voice.timbre if kind == "statements" else self.style(voice, tone_name, "statements")
            gap = np.zeros(int(SEGMENT_GAP * self.sr), dtype=np.float32)
            pieces = []
            for sentence in tone[kind]:
                wav, failures = self.segment(sentence, voice, tone, base, seed=0)
                if failures:
                    self.doubtful.append(f"  style {voice.who}/{tone_name}/{kind} : " + " ; ".join(failures))
                pieces += [librosa.effects.trim(wav, top_db=35)[0], gap]
            path.parent.mkdir(parents=True, exist_ok=True)
            sf.write(str(path), np.concatenate(pieces)[: STYLE_SECONDS * self.sr], self.sr)
            print(f"  style {voice.who}/{tone_name}/{kind} enregistré : {path.name}", flush=True)
        self.styles[key] = path
        return path

    def take(self, line: dict, voice: Voice, seed: int) -> Take:
        tone = TONES[line["tone"]]
        failures = []
        pieces = []
        for part in segments(spoken_text(line)):
            style = self.style(voice, line["tone"], "questions" if part.endswith("?") else "statements")
            wav, part_failures = self.segment(part, voice, tone, style, seed)
            pieces.append(wav)
            failures += part_failures
        gap = np.zeros(int(SEGMENT_GAP * self.sr), dtype=np.float32)
        wav = np.concatenate([x for piece in pieces for x in (piece, gap)][:-1])
        heard = self.transcribe(wav)
        score = similarity(line["text"], heard)
        if score < MIN_SIMILARITY:
            failures.append(f"entendu « {heard} »")
        if "pronounce" in line:
            sounds = self.phonemes(wav)
            if not re.search(line["pronounce"], sounds):
                failures.append(f"prononciation « {sounds} »")
        return Take(wav, score, heard, failures)

    def record(self, line: dict, wav_path: Path) -> Take:
        """Garde la première prise sans défaut, sinon la meilleure sur MAX_ATTEMPTS."""
        voice = self.voice(line["who"])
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
    check_lines(lines, VOICES, TONES)
    generate(LANGUAGE, lines, signature, lambda: Studio(cache),
             lambda who: {"pitch": VOICES[who]["pitch"], "max_pause": VOICES[who]["max_pause"]})


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage : generer_voix.py <dossier de cache des voix>")
    main(Path(sys.argv[1]))
