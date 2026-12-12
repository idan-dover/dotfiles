#!/usr/bin/env bash
# Step 9: guided logins. Each one is optional; answer n to skip. Nothing is stored in the repo.
# SSH keys are deliberately NOT handled here (see SETUP-CHECKLIST.md).
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

load_brew || true

login() { # login "label" "command to run" [check command]
  local label="$1" cmd="$2" check="${3:-}"
  if [ -n "$check" ] && eval "$check" >/dev/null 2>&1; then ok "$label already logged in"; return; fi
  if confirm "Log in to $label now?"; then
    log "$label: $cmd"
    eval "$cmd" || warn "$label login did not finish; re-run: ./install.sh --only logins"
  else
    warn "skipped $label ($cmd)"
  fi
}

log "Guided logins (answer n to skip any)"
echo "GitHub: run it once per account. Work: idand-boost. Personal: idan-dover."
login "GitHub (first account)"  "gh auth login"
login "GitHub (second account)" "gh auth login"
login "Claude Code"             "claude"                          "have claude && claude auth status"
login "AWS"                     "aws configure"                   "aws sts get-caller-identity"
login "ngrok"                   "read -r -p 'ngrok authtoken: ' t && ngrok config add-authtoken \"\$t\""
login "Cloudflare (wrangler)"   "wrangler login"                  "wrangler whoami"
login "Docker Desktop"          "open -a Docker"

echo
echo "Manual items (App Store, Slack, Chrome, Raycast, SSH keys): see SETUP-CHECKLIST.md"
