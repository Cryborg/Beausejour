# Essai Qwen3-TTS contre Chatterbox (novembre 2026)

Écouter : `./jouer.sh` à la racine du dépôt, puis http://localhost:8765/tools/essais/qwen3-tts/
(`index.html` : chaque réplique, sa consigne, ses prises et leurs mesures). Le verdict est dans
`docs/voix.md`, section « Si Chatterbox ne suffit plus ».

Dossier d'essai, pas d'outil du jeu : à supprimer une fois la décision prise (ou à garder pour
ses scripts seulement, sans `sons/`).

- `repliques.json` : les huit répliques, en français et en anglais, et les consignes de jeu
  (personnage, ton) données à Qwen.
- `generer.py` (environnement de Qwen3-TTS) : prises VoiceDesign, CustomVoice et Base, voix de
  référence et extraits de style, dans un dossier de travail hors du dépôt.
- `hybride.py` (environnement de Chatterbox) : la chaîne de `tools/generer_voix.py`, avec les
  extraits de style faits par Qwen.
- `mesurer.py` (environnement de Chatterbox) : assemble les MP3 de `sons/`, les passe dans
  Whisper et Praat, écrit `mesures.json` et `index.html` (d'après `modele.html`).

Pour refaire l'essai :

```bash
python3 -m venv ~/.cache/qwen3-tts/venv
```

```bash
~/.cache/qwen3-tts/venv/bin/python -m pip install qwen-tts torch torchaudio
```

```bash
~/.cache/qwen3-tts/venv/bin/python tools/essais/qwen3-tts/generer.py ~/.cache/qwen3-tts/prises
```

```bash
~/.cache/crunch-chatterbox/venv/bin/python tools/essais/qwen3-tts/hybride.py ~/.cache/crunch-chatterbox ~/.cache/qwen3-tts/prises
```

```bash
~/.cache/crunch-chatterbox/venv/bin/python tools/essais/qwen3-tts/mesurer.py ~/.cache/qwen3-tts/prises
```
