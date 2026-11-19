#!/bin/zsh
# Deploys the code as committed on this machine (HEAD, pushed or not) to the dev site,
# https://procerno-dev.vercel.app - a Vercel preview that reads the LIVE database.
# Live (procerno.vercel.app) and its share links keep running what is pushed to master.
# - Model keys are blanked for the deployment, so the dev site only reads saved results.
# - RUN_COLLECT_ONLY=1; Vercel runs no scheduled jobs on previews.
# - Sign-in is on (the Supabase URL is passed in; the preview environment does not hold it).
# - Edits made on the dev site (dictionary, playbook, sites) change live data.
# After a deploy that changes a view version: npx tsx scripts/warm_views.mts
set -e
REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)/devsite"
SUPA="$(grep '^NEXT_PUBLIC_SUPABASE_URL=' "$REPO/.env.local" | cut -d= -f2- | tr -d '"')"
git -C "$REPO" worktree add --detach "$WORK" HEAD >/dev/null
trap 'git -C "$REPO" worktree remove --force "$WORK" >/dev/null 2>&1' EXIT
cp -R "$REPO/.vercel" "$WORK/.vercel"
cd "$WORK"
URL="$(vercel deploy --yes \
  -b NEXT_PUBLIC_SUPABASE_URL="$SUPA" -e NEXT_PUBLIC_SUPABASE_URL="$SUPA" \
  -e RUN_COLLECT_ONLY=1 \
  -e OPENAI_API_KEY= -e ANTHROPIC_API_KEY= -e GEMINI_API_KEY= -e PERPLEXITY_API_KEY= \
  2>/dev/null | grep -o 'https://procerno-[a-z0-9]*-seniornearme.vercel.app' | head -1)"
[ -n "$URL" ] || { echo "deploy failed"; exit 1; }
vercel alias set "$URL" procerno-dev.vercel.app >/dev/null 2>&1
echo "dev site updated: https://procerno-dev.vercel.app ($(git -C "$REPO" rev-parse --short HEAD))"
