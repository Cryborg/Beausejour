#!/usr/bin/env bash
# Prépare l'environnement de synthèse vocale (hors du dépôt) puis enregistre les répliques.
# À relancer après toute modification de src/lines.json. Il faut une carte NVIDIA et ffmpeg.
set -euo pipefail

# Environnement partagé avec Crunch : PyTorch, Chatterbox et Whisper ne sont installés qu'une fois.
CACHE="${VOIX_DIR:-$HOME/.cache/crunch-chatterbox}"
PIPER_MODELS=(fr_FR-tom-medium fr_FR-siwis-medium)

command -v ffmpeg >/dev/null || { echo "ffmpeg est requis (sudo apt install ffmpeg)." >&2; exit 1; }

if [[ ! -x "$CACHE/venv/bin/python" ]]; then
  echo "Installation de Chatterbox, Piper et PyTorch dans $CACHE/venv (plusieurs Go)"
  mkdir -p "$CACHE/tmp"
  python3 -m venv "$CACHE/venv"
  # /tmp est souvent un tmpfs trop petit pour décompresser PyTorch.
  # setuptools < 81 fournit encore pkg_resources, requis par le tatouage audio de Chatterbox.
  TMPDIR="$CACHE/tmp" "$CACHE/venv/bin/python" -m pip install --quiet --retries 10 \
    chatterbox-tts piper-tts praat-parselmouth "setuptools<81"
  rm -rf "$CACHE/tmp"
fi
# Praat mesure la mélodie des questions ; un environnement installé sans lui le reçoit ici.
"$CACHE/venv/bin/python" -c "import parselmouth" 2>/dev/null \
  || "$CACHE/venv/bin/python" -m pip install --quiet praat-parselmouth

mkdir -p "$CACHE/modeles"
for model in "${PIPER_MODELS[@]}"; do
  if [[ ! -f "$CACHE/modeles/$model.onnx" ]]; then
    echo "Téléchargement de la voix de référence $model"
    "$CACHE/venv/bin/python" -m piper.download_voices --download-dir "$CACHE/modeles" "$model"
  fi
done

export TRANSFORMERS_VERBOSITY=error
exec "$CACHE/venv/bin/python" -W ignore "$(dirname "$0")/generer_voix.py" "$CACHE"
