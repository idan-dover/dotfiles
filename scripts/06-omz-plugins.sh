#!/usr/bin/env bash
# Step 6: clone oh-my-zsh plugins and the theme into ~/.oh-my-zsh/custom.
# After step 5, that folder is a symlink into the repo; the clones are .gitignore'd.
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

CUSTOM="$HOME/.oh-my-zsh/custom"
[ -d "$CUSTOM" ] || die "$CUSTOM missing. Run steps 'ohmyzsh' and 'link' first"

clone() { # clone URL DEST [extra git args]
  local url="$1" dest="$2"; shift 2
  if [ -d "$dest/.git" ]; then ok "$(basename "$dest") already cloned"; return; fi
  run mkdir -p "$(dirname "$dest")"
  run git clone --depth=1 "$@" "$url" "$dest"
}

clone https://github.com/zsh-users/zsh-autosuggestions      "$CUSTOM/plugins/zsh-autosuggestions"
clone https://github.com/zsh-users/zsh-syntax-highlighting  "$CUSTOM/plugins/zsh-syntax-highlighting"
clone https://github.com/matheusml/zsh-ai                   "$CUSTOM/plugins/zsh-ai"
clone https://github.com/romkatv/powerlevel10k              "$CUSTOM/themes/powerlevel10k"
