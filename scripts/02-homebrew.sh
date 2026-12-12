#!/usr/bin/env bash
# Step 2: Homebrew.
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if load_brew; then
  ok "Homebrew already installed ($(command -v brew))"
  exit 0
fi

log "Installing Homebrew"
if [ "$DRY_RUN" = 1 ]; then
  printf '   [dry-run] run the official Homebrew install script\n'
else
  NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  load_brew || die "Homebrew installed but brew was not found on PATH"
fi
