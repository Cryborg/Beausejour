#!/usr/bin/env bash
# Prépare les environnements de synthèse vocale (hors du dépôt) puis enregistre les répliques.
# À relancer après toute modification de src/lines.json. Il faut une carte NVIDIA et ffmpeg.
# Sans argument : toutes les langues ; sinon les langues données (fr, en).
# Un moteur par langue, chacun dans son environnement (leurs versions de transformers s'excluent) :
# - fr : Chatterbox Multilingual (tools/generer_voix.py), environnement partagé avec Crunch ;
# - en : Qwen3-TTS (tools/generer_voix_qwen.py).
set -euo pipefail

TOOLS="$(dirname "$0")"
CHATTERBOX="${VOIX_DIR:-$HOME/.cache/crunch-chatterbox}"
QWEN="${QWEN_DIR:-$HOME/.cache/qwen3-tts}"
PIPER_MODELS=(fr_FR-tom-medium fr_FR-siwis-medium)
LANGUAGES=("$@")
[[ ${#LANGUAGES[@]} -gt 0 ]] || LANGUAGES=(fr en)

command -v ffmpeg >/dev/null || { echo "ffmpeg est requis (sudo apt install ffmpeg)." >&2; exit 1; }
export TRANSFORMERS_VERBOSITY=error

# Crée l'environnement $1/venv avec les paquets suivants s'il n'existe pas.
install_env() {
  local dir="$1"
  shift
  [[ -x "$dir/venv/bin/python" ]] && return
  echo "Installation de $* dans $dir/venv (plusieurs Go)"
  mkdir -p "$dir/tmp"
  python3 -m venv "$dir/venv"
  # /tmp est souvent un tmpfs trop petit pour décompresser PyTorch.
  TMPDIR="$dir/tmp" "$dir/venv/bin/python" -m pip install --quiet --retries 10 "$@"
  rm -rf "$dir/tmp"
}

french() {
  # setuptools < 81 fournit encore pkg_resources, requis par le tatouage audio de Chatterbox.
  install_env "$CHATTERBOX" chatterbox-tts piper-tts praat-parselmouth "setuptools<81"
  # Praat mesure la mélodie des questions ; un environnement installé sans lui le reçoit ici.
  "$CHATTERBOX/venv/bin/python" -c "import parselmouth" 2>/dev/null \
    || "$CHATTERBOX/venv/bin/python" -m pip install --quiet praat-parselmouth
  mkdir -p "$CHATTERBOX/modeles"
  for model in "${PIPER_MODELS[@]}"; do
    if [[ ! -f "$CHATTERBOX/modeles/$model.onnx" ]]; then
      echo "Téléchargement de la voix de référence $model"
      "$CHATTERBOX/venv/bin/python" -m piper.download_voices --download-dir "$CHATTERBOX/modeles" "$model"
    fi
  done
  "$CHATTERBOX/venv/bin/python" -W ignore "$TOOLS/generer_voix.py" "$CHATTERBOX"
}

english() {
  install_env "$QWEN" qwen-tts torch torchaudio praat-parselmouth
  "$QWEN/venv/bin/python" -W ignore "$TOOLS/generer_voix_qwen.py" "$QWEN"
}

for language in "${LANGUAGES[@]}"; do
  case "$language" in
    fr) french ;;
    en) english ;;
    *) echo "Langue inconnue : $language (fr, en)" >&2; exit 1 ;;
  esac
done
