#!/usr/bin/env bash
# Step 3: Everything in the Brewfile: formulae, casks, npm/go/uv globals.
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

load_brew || die "Homebrew not found. Run: ./install.sh --only homebrew"
log "brew bundle (Brewfile)"
run brew bundle --file="$DOTFILES_DIR/Brewfile"
