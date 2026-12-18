#!/usr/bin/env bash
# Envoie le projet GoldSniperPro vers un dépôt GitHub déjà créé (vide).
#
# Usage :
#   ./push_to_github.sh https://github.com/<compte>/goldsniperpro.git
#
# Le jeton est lu dans $GITHUB_TOKEN ; il n'est jamais écrit dans le dépôt.
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage : $0 https://github.com/<compte>/<dépôt>.git" >&2
  exit 1
fi

REMOTE_URL="$1"
AUTH_URL="https://x-access-token:${GITHUB_TOKEN:?GITHUB_TOKEN manquant}@${REMOTE_URL#https://}"

cd "$(dirname "$0")"
git remote remove origin 2>/dev/null || true
git remote add origin "$AUTH_URL"
git push -u origin main
git remote set-url origin "$REMOTE_URL"

echo "Poussé vers $REMOTE_URL (branche main)."
