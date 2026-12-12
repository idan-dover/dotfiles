#!/usr/bin/env bash
# Step 8: macOS defaults (see macos.sh at the repo root).
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
exec "$DOTFILES_DIR/macos.sh"
