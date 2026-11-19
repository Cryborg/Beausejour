"""Ce que les deux moteurs de voix partagent : répliques, découpage, contrôles, encodage, manifeste.

Chaque langue du jeu a son moteur (LANGUAGES de generer-voix.sh) : Chatterbox pour le
français (generer_voix.py), Qwen3-TTS pour l'anglais (generer_voix_qwen.py). Ils tournent
dans deux environnements Python distincts (leurs versions de transformers s'excluent) et
importent ce module, qui ne dépend d'aucun des deux. Un moteur fournit un studio :
`record(line, wav_path) -> Take`, `sr`, et `doubtful` (extraits du cache à écouter).

Contrôles d'une prise, communs aux moteurs :
- Whisper la retranscrit : des mots avalés, une fin coupée ou des mots en trop (la fin
  d'une phrase redite) la font rejeter ;
- un morceau qui finit par « ? » peut devoir avoir une mélodie de question, mesurée par
  Praat sur toute sa courbe : montée franche sur la fin, fin au sommet sans retombée, et
  voix pas plus grave que la voix habituelle du personnage.
"""

import difflib
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import parselmouth
import torch
from transformers import pipeline

ROOT = Path(__file__).resolve().parent.parent
LINES_FILE = ROOT / "src" / "lines.json"

WHISPER_MODEL = "openai/whisper-large-v3-turbo"
WHISPER_LANGUAGES = {"fr": "french", "en": "english"}
# Silence (s) ajouté autour d'une prise avant de la transcrire : un extrait d'une seconde donné
# à nu, Whisper l'invente (« Sous-titrage Société Radio-Canada » pour « Quarante. »).
WHISPER_PADDING = 0.5
MIN_SIMILARITY = 0.9
MIN_SEGMENT_SIMILARITY = 0.8  # plus tolérant : le morceau lu peut être en graphie phonétique
ADDED_LETTERS = 4  # dès tant de lettres entendues en trop d'un seul tenant, c'est un mot ajouté, pas un homophone
SHORT_QUESTION_WORDS = 4
SEGMENT_GAP = 0.25  # silence (s) entre deux morceaux lus séparément

# Mélodie d'une question, en demi-tons. Montée : de son creux dans la dernière seconde
# jusqu'à la fin ; au-delà du plafond, c'est un couac ou un saut d'octave du détecteur.
# Sommet : de combien la fin peut rester sous le point le plus haut de la dernière seconde.
# Registre : hauteur médiane du morceau par rapport à la voix habituelle du personnage.
QUESTION_RISE = (5.0, 12.0)
QUESTION_PEAK_TOLERANCE = 1.5
QUESTION_MIN_REGISTER = 0.0
QUESTION_TAIL = 0.15  # s : la fin mesurée
QUESTION_WINDOW = 0.8  # s : la dernière seconde, ou presque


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


def segments(text: str, language: str = "fr") -> list[str]:
    """Morceaux lus séparément : chaque question a le sien.

    Lue seule, une phrase très courte sort mal : celle qui précède une question
    (« Chut. Tu entends ? ») la rejoint, et une question très courte qui en suit une autre
    (« Tu as oublié ta tasse ? Ou ta dignité ? ») s'y accole.
    """
    parts, pending = [], []
    for sentence in re.split(r"(?<=[.!?])\s+", text.strip()):
        if not sentence.endswith("?"):
            pending.append(sentence)
            continue
        if len(normalize(" ".join(pending), language)) >= SHORT_QUESTION_WORDS:
            parts.append(" ".join(pending))
            pending = []
        if (not pending and parts and parts[-1].endswith("?")
                and len(normalize(sentence, language)) < SHORT_QUESTION_WORDS):
            parts[-1] = f"{parts[-1]} {sentence}"
        else:
            parts.append(" ".join([*pending, sentence]))
        pending = []
    if pending:
        parts.append(" ".join(pending))
    return parts


def digest(payload) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


# Nombres en toutes lettres, sans accents ni traits d'union : Whisper écrit les nombres en
# chiffres, les répliques lues les écrivent en lettres.
FRENCH_UNITS = "zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize".split()
FRENCH_TENS = {2: "vingt", 3: "trente", 4: "quarante", 5: "cinquante", 6: "soixante"}
ENGLISH_UNITS = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
                 "sixteen seventeen eighteen nineteen").split()
ENGLISH_TENS = {2: "twenty", 3: "thirty", 4: "forty", 5: "fifty", 6: "sixty", 7: "seventy", 8: "eighty", 9: "ninety"}


def french_number(n: int) -> str:
    """Un nombre de 0 à 99 en toutes lettres ; au-delà, en chiffres."""
    if n < 17:
        return FRENCH_UNITS[n]
    if n < 20:
        return f"dix {FRENCH_UNITS[n - 10]}"
    if n < 70:
        tens, unit = divmod(n, 10)
        return FRENCH_TENS[tens] + ("" if unit == 0 else " et un" if unit == 1 else f" {FRENCH_UNITS[unit]}")
    if n < 80:
        return "soixante " + ("et onze" if n == 71 else french_number(n - 60))
    if n < 100:
        return "quatre vingts" if n == 80 else f"quatre vingt {french_number(n - 80)}"
    return str(n)


def english_number(n: int) -> str:
    """Un nombre de 0 à 999 en toutes lettres, les centaines lues comme un numéro de chambre
    (304 : « three oh four », 410 : « four ten ») ; au-delà, en chiffres."""
    if n < 20:
        return ENGLISH_UNITS[n]
    if n < 100:
        tens, unit = divmod(n, 10)
        return ENGLISH_TENS[tens] + ("" if unit == 0 else f" {ENGLISH_UNITS[unit]}")
    if n < 1000:
        hundreds, rest = divmod(n, 100)
        tail = "hundred" if rest == 0 else f"oh {ENGLISH_UNITS[rest]}" if rest < 10 else english_number(rest)
        return f"{ENGLISH_UNITS[hundreds]} {tail}"
    return str(n)


NUMBERS = {"fr": french_number, "en": english_number}


def spell_digits(token: str, language: str = "fr") -> list[str]:
    """« 07 » → zero sept (ou zero seven)."""
    spell = NUMBERS[language]
    words = []
    while len(token) > 1 and token.startswith("0"):
        words.append("zero")
        token = token[1:]
    return words + spell(int(token)).split()


def normalize(text: str, language: str = "fr") -> list[str]:
    """Mots en minuscules, sans accents ni ponctuation, nombres en lettres, pour comparer à la transcription."""
    plain = unicodedata.normalize("NFKD", text.lower().replace("œ", "oe").replace("æ", "ae"))
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    return [word for token in re.findall(r"[a-z0-9]+", plain)
            for word in (spell_digits(token, language) if token.isdigit() else [token])]


def similarity(expected: str, heard: str, language: str = "fr") -> float:
    return difflib.SequenceMatcher(None, normalize(expected, language), normalize(heard, language)).ratio()


def added_speech(expected: str, heard: str, language: str = "fr") -> list[str]:
    """Passages entendus en plus du texte, lettres collées.

    Un moteur redit parfois ses derniers mots (« … de nuit ? De nuit. ») : deux mots de trop
    sur vingt pèsent trop peu sur la fidélité pour faire rejeter la prise. On compare les
    lettres, pas les mots : Whisper découpe à sa façon (« Beau Séjour », « Par le tout bas »)
    et un mot voisin mal entendu noierait l'ajout dans un remplacement.
    """
    written, spoken = "".join(normalize(expected, language)), "".join(normalize(heard, language))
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


def usual_pitch(wav: np.ndarray, sample_rate: int, f0_range: tuple[int, int]) -> float:
    """Hauteur médiane (demi-tons) d'un extrait : la voix habituelle d'un personnage."""
    _, tones = melody(wav, sample_rate, f0_range)
    return float(np.median(tones))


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


class Ear:
    """Whisper, chargé une fois, qui retranscrit les prises dans la langue voulue."""

    def __init__(self, language: str):
        self.language = WHISPER_LANGUAGES[language]
        self.asr = pipeline("automatic-speech-recognition", model=WHISPER_MODEL, device=0, dtype=torch.float16)

    def transcribe(self, wav: np.ndarray, sample_rate: int) -> str:
        silence = np.zeros(int(WHISPER_PADDING * sample_rate), dtype=wav.dtype)
        result = self.asr({"raw": np.concatenate([silence, wav, silence]), "sampling_rate": sample_rate},
                          generate_kwargs={"language": self.language, "task": "transcribe"})
        return result["text"].strip()


def encode_mp3(wav_path: Path, mp3_path: Path, pitch: float, max_pause: float, sample_rate: int) -> None:
    """MP3 d'une prise : silences trop longs raccourcis, silence final coupé, hauteur réglée."""
    filters = ",".join([
        # Raccourcit les silences trop longs entre les phrases.
        f"silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=-1"
        f":stop_duration={max_pause}:stop_silence={max_pause}:stop_threshold=-40dB",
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


def check_lines(lines: dict, voices, tones) -> None:
    """Refuse un personnage ou un ton inconnu du moteur avant de charger quoi que ce soit."""
    errors = [f"{line_id} : personnage « {line['who']} » inconnu" for line_id, line in lines.items()
              if line["who"] not in voices]
    errors += [f"{line_id} : ton « {line.get('tone')} » inconnu (tons : {', '.join(tones)})"
               for line_id, line in lines.items() if line.get("tone") not in tones]
    if errors:
        sys.exit("\n".join(errors))


def lines_in(language: str) -> dict:
    """Les répliques dans `language`, à plat : qui parle, son ton, par où, et ses textes dans cette langue."""
    lines = json.loads(LINES_FILE.read_text(encoding="utf-8"))
    missing = [line_id for line_id, line in lines.items() if language not in line]
    if missing:
        sys.exit(f"Répliques sans texte « {language} » : {', '.join(missing)}")
    return {line_id: {key: value for key, value in line.items() if key in ("who", "tone", "via")} | line[language]
            for line_id, line in lines.items()}


def generate(language: str, lines: dict, signature, open_studio, encoding) -> None:
    """Enregistre les répliques de `language` dont la signature a changé, dans assets/voix/<langue>/.

    `signature(line)` dit tout ce dont une prise dépend ; `open_studio()` charge le moteur, au
    premier besoin seulement ; `encoding(who)` donne la hauteur (`pitch`) et la plus longue
    pause (`max_pause`) du MP3.
    """
    out_dir = ROOT / "assets" / "voix" / language
    manifest_file = out_dir / "manifest.json"

    def write_manifest(manifest: dict) -> None:
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    previous = json.loads(manifest_file.read_text(encoding="utf-8")) if manifest_file.exists() else {}
    out_dir.mkdir(parents=True, exist_ok=True)
    studio = None
    manifest = {}
    generated = 0
    doubtful = []

    for line_id, line in lines.items():
        file_name = f"{line_id}.mp3"
        sig = signature(line)
        entry = {"file": file_name, "who": line["who"], "text": line["text"], "signature": sig}
        if previous.get(line_id, {}).get("signature") == sig and (out_dir / file_name).exists():
            manifest[line_id] = entry
            continue
        studio = studio or open_studio()
        with tempfile.TemporaryDirectory() as tmp:
            wav_path = Path(tmp) / "ligne.wav"
            take = studio.record(line, wav_path)
            encode_mp3(wav_path, out_dir / file_name, **encoding(line["who"]), sample_rate=studio.sr)
        manifest[line_id] = entry
        # Manifeste tenu à jour à chaque réplique : un arrêt en route ne fait rien refaire
        # de ce qui est déjà enregistré.
        write_manifest({**previous, **manifest})
        generated += 1
        status = "ok" if not take.failures else f"{len(take.failures)} défaut(s)"
        print(f"  {line_id} ({line['who']}, {line['tone']}) : fidélité {take.similarity:.2f}, {status}", flush=True)
        if take.failures:
            doubtful.append(f"  {line_id} : " + " ; ".join(take.failures))

    kept = {entry["file"] for entry in manifest.values()} | {manifest_file.name}
    for orphan in out_dir.iterdir():
        if orphan.name not in kept:
            orphan.unlink()
            print(f"  supprimé : {orphan.name}")
    write_manifest(manifest)

    print(f"{language} : {generated} réplique(s) générée(s), {len(manifest) - generated} inchangée(s).")
    if studio and studio.doubtful:
        print("Extraits du cache à écouter, ils n'ont pas passé tous les contrôles :")
        print("\n".join(studio.doubtful))
    if doubtful:
        print("À écouter, aucune prise n'a passé tous les contrôles :")
        print("\n".join(doubtful))
