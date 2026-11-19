"""Enregistre les répliques de src/lines.json avec Chatterbox Multilingual (GPU).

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

Chaque prise est contrôlée avant d'être gardée, et refaite avec une autre graine
sinon (jusqu'à MAX_ATTEMPTS, la meilleure prise l'emporte) :
- Whisper la retranscrit : des mots avalés, une fin coupée ou des mots en trop (la fin
  d'une phrase redite) la font rejeter ;
- un morceau qui finit par « ? » doit avoir une mélodie de question, mesurée par Praat
  sur toute sa courbe : montée franche sur la fin, fin au sommet sans retombée, et voix
  pas plus grave que la voix habituelle du personnage ;
- un champ `pronounce` (expression régulière sur les phonèmes API reconnus par
  wav2vec2) impose un son, là où Whisper corrige de lui-même une prononciation fausse.

Champs d'une réplique : `who`, `tone` (clé de TONES), `via`, puis un texte par langue du
jeu (`fr`, `en`…) : `text` (sous-titre), `say` (texte lu, en graphie phonétique quand
l'orthographe trompe la synthèse : « sprinnte » pour « sprint »), `pronounce`.

N'enregistre que la langue LANGUAGE (le français : timbres Piper, tons et contrôles sont
faits pour lui). Écrit un MP3 par réplique dans assets/voix/<langue>/ et un manifest.json
que le jeu lit au démarrage. Une réplique n'est régénérée que si son texte ou ses réglages
ont changé. À lancer via tools/generer-voix.sh, qui prépare l'environnement.
"""

import difflib
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import unicodedata
import wave
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import parselmouth
import soundfile as sf
import torch
from chatterbox.models.s3tokenizer import S3_SR
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
from piper import PiperVoice, SynthesisConfig
from transformers import AutoModelForCTC, AutoProcessor, pipeline

ROOT = Path(__file__).resolve().parent.parent
LINES_FILE = ROOT / "src" / "lines.json"
LANGUAGE = "fr"
OUT_DIR = ROOT / "assets" / "voix" / LANGUAGE
MANIFEST = OUT_DIR / "manifest.json"

WHISPER_MODEL = "openai/whisper-large-v3-turbo"
# Silence (s) ajouté autour d'une prise avant de la transcrire : un extrait d'une seconde donné
# à nu, Whisper l'invente (« Sous-titrage Société Radio-Canada » pour « Quarante. »).
WHISPER_PADDING = 0.5
PHONEME_MODEL = "facebook/wav2vec2-lv-60-espeak-cv-ft"
MAX_ATTEMPTS = 4  # prises complètes par réplique
SEGMENT_ATTEMPTS = 10  # prises par morceau
MIN_SIMILARITY = 0.9
MIN_SEGMENT_SIMILARITY = 0.8  # plus tolérant : le morceau lu peut être en graphie phonétique
ADDED_LETTERS = 4  # dès tant de lettres entendues en trop d'un seul tenant, c'est un mot ajouté, pas un homophone
SHORT_QUESTION_WORDS = 4
SEGMENT_GAP = 0.25  # silence (s) entre deux morceaux lus séparément, et entre les phrases d'un style
STYLE_SECONDS = 6  # Chatterbox n'écoute que le début de l'extrait de style

# Mélodie d'une question, en demi-tons. Montée : de son creux dans la dernière seconde
# jusqu'à la fin ; au-delà du plafond, c'est un couac ou un saut d'octave du détecteur.
# Sommet : de combien la fin peut rester sous le point le plus haut de la dernière seconde.
# Registre : hauteur médiane du morceau par rapport à la voix habituelle du personnage.
QUESTION_RISE = (5.0, 12.0)
QUESTION_PEAK_TOLERANCE = 1.5
QUESTION_MIN_REGISTER = 0.0
QUESTION_TAIL = 0.15  # s : la fin mesurée
QUESTION_WINDOW = 0.8  # s : la dernière seconde, ou presque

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


@dataclass
class Take:
    wav: np.ndarray
    similarity: float
    heard: str
    failures: list[str]

    @property
    def rank(self):
        return (-len(self.failures), self.similarity)


def spoken_text(line: dict) -> str:
    return line.get("say", line["text"])


def segments(text: str) -> list[str]:
    """Morceaux lus séparément : chaque question a le sien, lu dans le style des questions.

    Lue seule, une phrase très courte sort mal : celle qui précède une question
    (« Chut. Tu entends ? ») la rejoint, et une question très courte qui en suit une autre
    (« Tu as oublié ta tasse ? Ou ta dignité ? ») s'y accole.
    """
    parts, pending = [], []
    for sentence in re.split(r"(?<=[.!?])\s+", text.strip()):
        if not sentence.endswith("?"):
            pending.append(sentence)
            continue
        if len(normalize(" ".join(pending))) >= SHORT_QUESTION_WORDS:
            parts.append(" ".join(pending))
            pending = []
        if not pending and parts and parts[-1].endswith("?") and len(normalize(sentence)) < SHORT_QUESTION_WORDS:
            parts[-1] = f"{parts[-1]} {sentence}"
        else:
            parts.append(" ".join([*pending, sentence]))
        pending = []
    if pending:
        parts.append(" ".join(pending))
    return parts


def model_text(part: str) -> str:
    """Texte donné à Chatterbox : un « ?? » final lui fait monter la voix plus franchement qu'un « ? »."""
    return f"{part}?" if part.endswith("?") else part


def digest(payload) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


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


UNITS = "zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize".split()
TENS = {2: "vingt", 3: "trente", 4: "quarante", 5: "cinquante", 6: "soixante"}


def french_number(n: int) -> str:
    """Un nombre de 0 à 99 en toutes lettres, sans accents ni traits d'union ; au-delà, en chiffres."""
    if n < 17:
        return UNITS[n]
    if n < 20:
        return f"dix {UNITS[n - 10]}"
    if n < 70:
        tens, unit = divmod(n, 10)
        return TENS[tens] + ("" if unit == 0 else " et un" if unit == 1 else f" {UNITS[unit]}")
    if n < 80:
        return "soixante " + ("et onze" if n == 71 else french_number(n - 60))
    if n < 100:
        return "quatre vingts" if n == 80 else f"quatre vingt {french_number(n - 80)}"
    return str(n)


def spell_digits(token: str) -> list[str]:
    """« 07 » → zero sept : Whisper écrit les nombres en chiffres, les répliques en lettres."""
    words = []
    while len(token) > 1 and token.startswith("0"):
        words.append("zero")
        token = token[1:]
    return words + french_number(int(token)).split()


def normalize(text: str) -> list[str]:
    """Mots en minuscules, sans accents ni ponctuation, nombres en lettres, pour comparer à la transcription."""
    plain = unicodedata.normalize("NFKD", text.lower().replace("œ", "oe").replace("æ", "ae"))
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    return [word for token in re.findall(r"[a-z0-9]+", plain)
            for word in (spell_digits(token) if token.isdigit() else [token])]


def similarity(expected: str, heard: str) -> float:
    return difflib.SequenceMatcher(None, normalize(expected), normalize(heard)).ratio()


def added_speech(expected: str, heard: str) -> list[str]:
    """Passages entendus en plus du texte, lettres collées.

    Chatterbox redit parfois ses derniers mots (« … de nuit ? De nuit. ») : deux mots de trop
    sur vingt pèsent trop peu sur la fidélité pour faire rejeter la prise. On compare les
    lettres, pas les mots : Whisper découpe à sa façon (« Beau Séjour », « Par le tout bas »)
    et un mot voisin mal entendu noierait l'ajout dans un remplacement.
    """
    written, spoken = "".join(normalize(expected)), "".join(normalize(heard))
    matcher = difflib.SequenceMatcher(None, written, spoken, autojunk=False)
    return [spoken[start:end] for _, at, until, start, end in matcher.get_opcodes()
            if (end - start) - (until - at) >= ADDED_LETTERS]


def melody(wav: np.ndarray, sample_rate: int, f0_range: tuple[int, int]):
    """Instants (s) et hauteurs (demi-tons) des trames voisées, selon le détecteur de Praat."""
    sound = parselmouth.Sound(wav.astype(np.float64), sampling_frequency=sample_rate)
    pitch = sound.to_pitch_ac(time_step=0.01, pitch_floor=f0_range[0], pitch_ceiling=f0_range[1],
                              octave_jump_cost=0.6, voicing_threshold=0.5)
    hz = pitch.selected_array["frequency"]
    voiced = hz > 0
    return pitch.xs()[voiced], 12 * np.log2(hz[voiced])


def question_failure(wav: np.ndarray, sample_rate: int, f0_range: tuple[int, int], usual: float) -> str | None:
    """Ce qui manque à la mélodie pour sonner comme une question, ou None."""
    times, tones = melody(wav, sample_rate, f0_range)
    if len(times) < 10:
        return "trop peu de voix pour juger la mélodie"
    end = times[-1]
    tail = float(np.median(tones[times > end - QUESTION_TAIL]))
    window = tones[(times > end - QUESTION_WINDOW) & (times <= end - QUESTION_TAIL)]
    if len(window) == 0:
        return "fin trop brève pour juger la montée"
    rise = tail - float(window.min())
    if not QUESTION_RISE[0] <= rise <= QUESTION_RISE[1]:
        return f"montée finale de {rise:.1f} demi-tons"
    if window.max() - tail > QUESTION_PEAK_TOLERANCE:
        return f"retombe de {window.max() - tail:.1f} demi-tons à la fin"
    register = float(np.median(tones)) - usual
    if register < QUESTION_MIN_REGISTER:
        return f"voix plus grave que d'habitude ({register:.1f} demi-tons)"
    return None


def reference_clip(cache: Path, who: str, reference: dict) -> Path:
    reference_digest = hashlib.sha256(json.dumps(reference, sort_keys=True).encode()).hexdigest()[:10]
    path = cache / "references" / f"{who}-{reference_digest}.wav"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        voice = PiperVoice.load(str(cache / "modeles" / f"{reference['model']}.onnx"))
        with wave.open(str(path), "wb") as wav_file:
            voice.synthesize_wav(reference["text"], wav_file, syn_config=SynthesisConfig(length_scale=0.9))
    return path


def encode_mp3(wav_path: Path, mp3_path: Path, voice: dict, sample_rate: int) -> None:
    pitch = voice["pitch"]
    pause = voice["max_pause"]
    filters = ",".join([
        # Raccourcit les silences trop longs entre les phrases.
        f"silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=-1"
        f":stop_duration={pause}:stop_silence={pause}:stop_threshold=-40dB",
        # Coupe le silence de la fin, qui varie de 0 à 0,4 s d'une prise à l'autre : c'est le jeu
        # qui pose les pauses, entre deux répliques comme entre les morceaux d'une phrase.
        "areverse,silenceremove=start_periods=1:start_threshold=-40dB,areverse",
        # asetrate change la hauteur ET la vitesse ; atempo rend la vitesse d'origine.
        f"asetrate={round(sample_rate * pitch)},aresample={sample_rate},atempo={1 / pitch:.4f}",
    ])
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav_path), "-af", filters,
         "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "64k", str(mp3_path)],
        check=True,
    )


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
        self.asr = pipeline("automatic-speech-recognition", model=WHISPER_MODEL, device=0, dtype=torch.float16)
        self.phoneme_processor = None
        self.phoneme_model = None
        self.conditioned = None
        self.voices = {}
        self.styles = {}
        self.doubtful_styles = []

    @property
    def sr(self) -> int:
        return self.tts.sr

    def voice(self, who: str) -> Voice:
        if who not in self.voices:
            settings = VOICES[who]
            timbre = reference_clip(self.cache, who, settings["reference"])
            wav, sample_rate = librosa.load(str(timbre), sr=None)
            _, tones = melody(wav, sample_rate, settings["f0_range"])
            self.voices[who] = Voice(who, settings, timbre, float(np.median(tones)))
        return self.voices[who]

    def transcribe(self, wav: np.ndarray) -> str:
        silence = np.zeros(int(WHISPER_PADDING * self.sr), dtype=wav.dtype)
        result = self.asr({"raw": np.concatenate([silence, wav, silence]), "sampling_rate": self.sr},
                          generate_kwargs={"language": "french", "task": "transcribe"})
        return result["text"].strip()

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
                    self.doubtful_styles.append(f"  style {voice.who}/{tone_name}/{kind} : " + " ; ".join(failures))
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


def check_lines(lines: dict) -> None:
    """Refuse un personnage ou un ton inconnu avant de charger quoi que ce soit."""
    errors = [f"{line_id} : personnage « {line['who']} » inconnu" for line_id, line in lines.items()
              if line["who"] not in VOICES]
    errors += [f"{line_id} : ton « {line.get('tone')} » inconnu (tons : {', '.join(TONES)})"
               for line_id, line in lines.items() if line.get("tone") not in TONES]
    if errors:
        sys.exit("\n".join(errors))


def lines_in(language: str, lines: dict) -> dict:
    """Les répliques dans `language`, à plat : qui parle, son ton, par où, et ses textes dans cette langue."""
    missing = [line_id for line_id, line in lines.items() if language not in line]
    if missing:
        sys.exit(f"Répliques sans texte « {language} » : {', '.join(missing)}")
    return {line_id: {key: value for key, value in line.items() if key in ("who", "tone", "via")} | line[language]
            for line_id, line in lines.items()}


def write_manifest(manifest: dict) -> None:
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main(cache: Path) -> None:
    lines = lines_in(LANGUAGE, json.loads(LINES_FILE.read_text(encoding="utf-8")))
    check_lines(lines)
    previous = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    studio = None
    manifest = {}
    generated = 0
    doubtful = []

    for line_id, line in lines.items():
        file_name = f"{line_id}.mp3"
        sig = signature(line)
        entry = {"file": file_name, "who": line["who"], "text": line["text"], "signature": sig}
        if previous.get(line_id, {}).get("signature") == sig and (OUT_DIR / file_name).exists():
            manifest[line_id] = entry
            continue
        studio = studio or Studio(cache)
        with tempfile.TemporaryDirectory() as tmp:
            wav_path = Path(tmp) / "ligne.wav"
            take = studio.record(line, wav_path)
            encode_mp3(wav_path, OUT_DIR / file_name, VOICES[line["who"]], studio.sr)
        manifest[line_id] = entry
        # Manifeste tenu à jour à chaque réplique : un arrêt en route ne fait rien refaire
        # de ce qui est déjà enregistré.
        write_manifest({**previous, **manifest})
        generated += 1
        status = "ok" if not take.failures else f"{len(take.failures)} défaut(s)"
        print(f"  {line_id} ({line['who']}, {line['tone']}) : fidélité {take.similarity:.2f}, {status}", flush=True)
        if take.failures:
            doubtful.append(f"  {line_id} : " + " ; ".join(take.failures))

    kept = {entry["file"] for entry in manifest.values()} | {MANIFEST.name}
    for orphan in OUT_DIR.iterdir():
        if orphan.name not in kept:
            orphan.unlink()
            print(f"  supprimé : {orphan.name}")
    write_manifest(manifest)

    print(f"{generated} réplique(s) générée(s), {len(manifest) - generated} inchangée(s).")
    if studio and studio.doubtful_styles:
        print("Extraits de style à écouter (dans le cache), une phrase d'amorce n'a pas passé les contrôles :")
        print("\n".join(studio.doubtful_styles))
    if doubtful:
        print("À écouter, aucune prise n'a passé tous les contrôles :")
        print("\n".join(doubtful))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage : generer_voix.py <dossier de cache des voix>")
    main(Path(sys.argv[1]))
