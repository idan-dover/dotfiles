#!/usr/bin/env bash
# Step 4: oh-my-zsh itself. Plugins and the theme are cloned later (step 6), after linking.
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if [ -d "$HOME/.oh-my-zsh" ]; then
  ok "oh-my-zsh already installed"
  exit 0
fi

log "Installing oh-my-zsh (keeping your .zshrc, not switching shell)"
if [ "$DRY_RUN" = 1 ]; then
  printf '   [dry-run] run the official oh-my-zsh install script (RUNZSH=no KEEP_ZSHRC=yes CHSH=no)\n'
else
  RUNZSH=no KEEP_ZSHRC=yes CHSH=no \
    sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)"
fi
