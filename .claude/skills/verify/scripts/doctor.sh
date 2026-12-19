#!/usr/bin/env bash
# Read-only: is this machine ready to verify, and is a given instance ours?
# Usage: doctor.sh [app-url]
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
ok=0
say()  { printf '%-6s %s\n' "$1" "$2"; }
need() { if eval "$2" >/dev/null 2>&1; then say ok "$1"; else say FAIL "$1"; ok=1; fi; }

need "node >= 22 with built-in WebSocket ($(node -v 2>/dev/null))" "node -e 'process.exit(typeof WebSocket===\"function\"?0:1)'"
CHROME=${CHROME_PATH:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
need "Chrome at $CHROME" "test -x \"$CHROME\""
need "tmux (provisioning journey)" "command -v tmux"
need "node_modules installed (run npm ci)" "test -x \"$REPO/node_modules/.bin/vite\""
say info "repo $REPO at $(git -C "$REPO" rev-parse --short HEAD 2>/dev/null) on $(git -C "$REPO" branch --show-current 2>/dev/null)"
if [[ -f "$REPO/src/lib/persistence.ts" ]]; then say info "autosave present: the autosave journey runs"
else say info "no src/lib/persistence.ts: the autosave journey will SKIP"; fi

leftovers=$(pgrep -f 'litrato-verify-chrome-' | wc -l | tr -d ' ')
[[ "$leftovers" == 0 ]] && say ok "no leftover verify Chrome processes" || say warn "$leftovers leftover verify Chrome process(es): pgrep -fl litrato-verify-chrome-"

if [[ -n "${1:-}" ]]; then
  port=$(node -e "console.log(new URL(process.argv[1]).port || 80)" "$1")
  need "$1 serves the Litrato app" "curl -fsS '$1' | grep -q '<title>litratocalculator</title>'"
  owner=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | head -1)
  if [[ -n "$owner" ]]; then
    say info "port $port owned by pid $owner, cwd $(lsof -a -p "$owner" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
  else
    say FAIL "nothing listening on port $port"; ok=1
  fi
fi
exit $ok
