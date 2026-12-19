#!/usr/bin/env bash
# Drives scripts/provision.sh in a private tmux session with fake values.
# `open` is shimmed so no browser launches, and ENV_FILE points into the
# evidence dir so the real .env.local is never read or written.
# Usage: provision-drive.sh <app-dir> <evidence-dir>
set -euo pipefail
APP_DIR=$(cd "$1" && pwd)
OUT=$(mkdir -p "$2" && cd "$2" && pwd)
SESSION="litrato-verify-provision-$$"
SHIM="$OUT/shim"
ENV_FILE="$OUT/env.local"
RESULTS="$OUT/results.txt"
: > "$RESULTS"
real_env_sig() { [[ -e "$APP_DIR/.env.local" ]] && shasum "$APP_DIR/.env.local" || echo absent; }
REAL_ENV_BEFORE=$(real_env_sig)
rm -f "$ENV_FILE" "$OUT/opened-urls.txt"
mkdir -p "$SHIM"
for cmd in open xdg-open wslview; do
  printf '#!/bin/sh\necho "$1" >> "%s/opened-urls.txt"\n' "$OUT" > "$SHIM/$cmd"
  chmod +x "$SHIM/$cmd"
done

pass() { echo "PASS $1" | tee -a "$RESULTS"; }
fail() { echo "FAIL $1" | tee -a "$RESULTS"; }
cleanup() { tmux kill-session -t "$SESSION" 2>/dev/null || true; }
trap cleanup EXIT

screen() { tmux capture-pane -p -J -t "$SESSION" -S -200; }
# wait_for "text": block until the pane shows text, or fail after 10s.
wait_for() {
  for _ in $(seq 1 100); do
    screen | grep -qF -- "$1" && return 0
    sleep 0.1
  done
  echo "--- pane when waiting for: $1" >> "$OUT/transcript.txt"; screen >> "$OUT/transcript.txt"
  fail "prompt appeared: $1"; return 1
}
# answer "prompt" "value": typed answers are not logged; the pane capture is
# the transcript, so a hidden secret must never show up in it.
answer() { wait_for "$1" && tmux send-keys -t "$SESSION" -l -- "$2" && tmux send-keys -t "$SESSION" Enter; }

run_wizard() {
  tmux new-session -d -s "$SESSION" -x 120 -y 50 -c "$APP_DIR" \
    "env PATH='$SHIM:$PATH' ENV_FILE='$ENV_FILE' TERM=xterm-256color bash scripts/provision.sh; echo WIZARD_EXIT=\$?; sleep 30"
}

: > "$OUT/transcript.txt"
echo "=== first run (fresh env file) ===" >> "$OUT/transcript.txt"
run_wizard
answer "Ready to start?" ""
answer "Paste the Neon connection string:" "postgresql://verify:fake@ep-verify.aws.neon.tech/litrato"
answer "Paste the Neon Project ID:" "verify-project-123"
answer "Paste the Data API base URL:" "https://ep-verify.data.aws.neon.tech/rest/v1"
answer "redirect URI to register for local dev:" "http://localhost:5173/auth/callback"
answer "redirect URI to register for production:" "https://litrato-calculator.vercel.app/auth/callback"
answer "Paste the Neon Auth project ID:" "auth-verify-123"
answer "publishable client key:" "pk_verify_fake"
answer "secret/server key (optional):" ""
answer "Paste the Google OAuth Client ID:" "verify.apps.googleusercontent.com"
answer "Paste the Google OAuth Client secret:" "GOCSPX-verify-fake"
answer "tested working in Neon Auth before?" "n"
wait_for "WIZARD_EXIT=0" && pass "first run exits 0 and shows the closing summary" || true
screen | grep -qF "Setup complete" && pass "first run shows 'Setup complete'" || fail "first run shows 'Setup complete'"
screen >> "$OUT/transcript.txt"
tmux kill-session -t "$SESSION"

expect_env() { grep -qxF "$1=$2" "$ENV_FILE" && pass "env file has $1" || fail "env file has $1=$2"; }
expect_env DATABASE_URL "postgresql://verify:fake@ep-verify.aws.neon.tech/litrato"
expect_env NEON_PROJECT_ID verify-project-123
expect_env VITE_NEON_DATA_API_URL "https://ep-verify.data.aws.neon.tech/rest/v1"
expect_env VITE_NEON_AUTH_PUBLISHABLE_KEY pk_verify_fake
expect_env GOOGLE_OAUTH_CLIENT_SECRET GOCSPX-verify-fake
grep -q '^NEON_AUTH_SECRET_KEY=' "$ENV_FILE" && fail "blank optional secret is not written" || pass "blank optional secret is not written"
grep -qF "GOCSPX-verify-fake" "$OUT/transcript.txt" && fail "hidden secret never echoed to the terminal" || pass "hidden secret never echoed to the terminal"
grep -qF "console.neon.tech" "$OUT/opened-urls.txt" && grep -qF "console.cloud.google.com" "$OUT/opened-urls.txt" \
  && pass "wizard opened the Neon and Google consoles (captured by the open shim)" || fail "wizard opened the Neon and Google consoles"
[[ "$(real_env_sig)" == "$REAL_ENV_BEFORE" ]] && pass "real .env.local untouched" || fail "real .env.local untouched"
cp "$ENV_FILE" "$OUT/env-after-first-run.txt"
LINES_BEFORE=$(wc -l < "$ENV_FILE")

echo "=== second run (re-run keeps existing values) ===" >> "$OUT/transcript.txt"
run_wizard
answer "Ready to start?" ""
answer "keep it and skip creating a new Neon project?" "y"
answer "Paste the Data API base URL:" ""
answer "redirect URI to register for local dev:" ""
answer "redirect URI to register for production:" ""
answer "Paste the Neon Auth project ID:" ""
answer "publishable client key:" ""
answer "secret/server key (optional):" ""
answer "keep it and skip creating a new Google OAuth client?" "y"
answer "tested working in Neon Auth before?" "y"
wait_for "WIZARD_EXIT=0" && pass "re-run exits 0" || true
screen >> "$OUT/transcript.txt"
# write_env re-appends each key it rewrites, so line order may change; the
# promise is the same set of KEY=VALUE pairs.
[[ "$(sort "$ENV_FILE")" == "$(sort "$OUT/env-after-first-run.txt")" ]] \
  && pass "re-run with Enter/keep leaves the same KEY=VALUE pairs (idempotent)" \
  || fail "re-run with Enter/keep leaves the same KEY=VALUE pairs"
[[ $(wc -l < "$ENV_FILE") -eq $LINES_BEFORE ]] && pass "no duplicate keys after re-run" || fail "no duplicate keys after re-run"

for f in "$ENV_FILE" "$OUT/env-after-first-run.txt"; do
  sed -i.bak 's/=.*/=<redacted>/' "$f" && rm -f "$f.bak"
done
! grep -q '^FAIL' "$RESULTS"
