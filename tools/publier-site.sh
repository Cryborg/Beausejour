#!/usr/bin/env bash
# Copie le jeu dans le dépôt du site de Wobblebot Studio, sous beausejour/
# (https://wobblebotstudio.com/beausejour/). Rien ne part en ligne ici : la mise en ligne se
# fait ensuite depuis le dépôt du site (python3 tools/deploy.py --dry-run, puis sans).
# Relançable à chaque mise à jour : la copie suit exactement le dossier du jeu.
set -euo pipefail

GAME="$(cd "$(dirname "$0")/.." && pwd)"
SITE="${SITE_DIR:-$HOME/projets/Mes sites/wobblebotstudio.com}"
DEST="$SITE/beausejour"

[[ -f "$SITE/tools/deploy.py" ]] || { echo "Dépôt du site introuvable : $SITE" >&2; exit 1; }

# Ce qui part est la copie de travail : signaler ce qui n'est pas commité, sans bloquer.
PUBLISHED=(index.html style.css src vendor assets)
pending="$(git -C "$GAME" status --porcelain -- "${PUBLISHED[@]}")"
if [[ -n "$pending" ]]; then
  echo "Attention : $(wc -l <<<"$pending") fichiers du jeu non commités, copiés tels quels" \
    "(git status -- ${PUBLISHED[*]})." >&2
fi

mkdir -p "$DEST"
# Seuls les fichiers servis au navigateur partent : ni outils, ni documentation, ni les
# prompts des textures générées. beausejour/.htaccess (revalidation du cache à chaque visite)
# vit dans le dépôt du site : rsync ne supprime que dans les dossiers qu'il copie, il le garde.
rsync -a --delete --exclude=/assets/textures/prompts/ \
  "${PUBLISHED[@]/#/$GAME/}" \
  "$DEST/"
echo "Jeu copié dans $DEST"
