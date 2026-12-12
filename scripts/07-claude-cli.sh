#!/usr/bin/env bash
# Step 7: Claude Code CLI via Anthropic's native installer (installs to ~/.local/bin).
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if have claude || [ -x "$HOME/.local/bin/claude" ]; then
  ok "Claude Code already installed"
  exit 0
fi

log "Installing Claude Code (native installer)"
if [ "$DRY_RUN" = 1 ]; then
  printf '   [dry-run] curl -fsSL https://claude.ai/install.sh | bash\n'
else
  curl -fsSL https://claude.ai/install.sh | bash
fi
