#!/bin/zsh
# Deploys the code as committed on this machine (HEAD, pushed or not) to the dev site,
# https://procerno-dev.vercel.app - a Vercel preview that reads the LIVE database.
# Live (procerno.vercel.app) and its share links keep running what is pushed to master.
# - Model keys are blanked for the deployment, so the dev site only reads saved results.
# - RUN_COLLECT_ONLY=1; Vercel runs no scheduled jobs on previews.
# - One fixed password (DEV_PASSWORD in .env.local, made on first run) opens it; email sign-in
#   is off there, and whoever holds the password is the owner of every tracker.
# - Edits made on the dev site (dictionary, playbook, sites) change live data.
# After a deploy that changes a view version: npx tsx scripts/warm_views.mts
set -e
REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)/devsite"
if ! grep -q '^DEV_PASSWORD=' "$REPO/.env.local"; then
  printf '\n# Dev site password (scripts/deploy_dev.sh). Change it here, then redeploy.\nDEV_PASSWORD=%s\n' "$(openssl rand -base64 18 | tr -d '/+=')" >> "$REPO/.env.local"
  echo "made a dev password - read it in .env.local (DEV_PASSWORD)"
fi
DEVPW="$(grep '^DEV_PASSWORD=' "$REPO/.env.local" | tail -1 | cut -d= -f2- | tr -d '"')"
git -C "$REPO" worktree add --detach "$WORK" HEAD >/dev/null
trap 'git -C "$REPO" worktree remove --force "$WORK" >/dev/null 2>&1' EXIT
cp -R "$REPO/.vercel" "$WORK/.vercel"
cd "$WORK"
URL="$(vercel deploy --yes \
  -e DEV_PASSWORD="$DEVPW" \
  -e RUN_COLLECT_ONLY=1 \
  -e OPENAI_API_KEY= -e ANTHROPIC_API_KEY= -e GEMINI_API_KEY= -e PERPLEXITY_API_KEY= \
  2>/dev/null | grep -o 'https://procerno-[a-z0-9]*-seniornearme.vercel.app' | head -1)"
[ -n "$URL" ] || { echo "deploy failed"; exit 1; }
vercel alias set "$URL" procerno-dev.vercel.app >/dev/null 2>&1
echo "dev site updated: https://procerno-dev.vercel.app ($(git -C "$REPO" rev-parse --short HEAD))"
