#!/usr/bin/env bash
# Step 5: back up anything in the way, then link the repo into $HOME with GNU Stow.
#
# Stow folds a folder into ONE symlink only when that folder is missing in $HOME.
# So the parent folders are created first, and each link target below is moved
# out of the way (into ~/.dotfiles-backup/<timestamp>/) so Stow can link it:
#   - whole-folder links: nvim, ghostty, aerospace, zellij, git, oh-my-zsh/custom,
#     and ~/.claude/{skills,hooks,agents,workflows}
#   - single-file links: ~/.config/gh/config.yml and the ~/.claude files
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

load_brew || true
have stow || die "stow not found. Run: ./install.sh --only packages"

PACKAGES=(zsh git config claude)

# Paths (relative to $HOME) that end up as symlinks into the repo.
LINK_TARGETS=(
  .zshrc .p10k.zsh .gitconfig
  .oh-my-zsh/custom
  .config/aerospace .config/ghostty .config/nvim .config/zellij .config/git
  .config/gh/config.yml
  .claude/settings.json .claude/keybindings.json .claude/statusline-command.sh
  .claude/hooks .claude/agents .claude/workflows .claude/skills
)

# 1. Identity: keep the email out of the public repo, in ~/.gitconfig.local.
if [ ! -f "$HOME/.gitconfig.local" ]; then
  email="$(git config --global user.email 2>/dev/null || true)"
  if [ -z "$email" ] && [ "$DRY_RUN" != 1 ] && [ -t 0 ]; then
    read -r -p "Git email for this machine: " email
  fi
  if [ -n "$email" ]; then
    log "Writing ~/.gitconfig.local (git email, not tracked in the repo)"
    if [ "$DRY_RUN" = 1 ]; then
      printf '   [dry-run] write [user] email = %s to ~/.gitconfig.local\n' "$email"
    else
      printf '[user]\n\temail = %s\n' "$email" > "$HOME/.gitconfig.local"
    fi
  else
    warn "No git email set. Create ~/.gitconfig.local with [user] email = you@example.com"
  fi
fi

# 2. Parent folders must be real folders so Stow doesn't fold them into the repo.
for d in .claude .config .config/gh .oh-my-zsh; do
  [ -d "$HOME/$d" ] || { [ "$d" = .oh-my-zsh ] && warn "$HOME/.oh-my-zsh missing; run step ohmyzsh first"; run mkdir -p "$HOME/$d"; }
done

# 3. Move conflicting real files/folders (or foreign symlinks) into the backup.
for rel in "${LINK_TARGETS[@]}"; do
  target="$HOME/$rel"
  if [ -L "$target" ]; then
    case "$(readlink "$target")" in
      *"/dotfiles/"*|"$DOTFILES_DIR"/*) continue ;;  # already ours
    esac
    backup_path "$target"
  elif [ -e "$target" ]; then
    backup_path "$target"
  fi
done

# 4. Link. -R re-stows, so running this again is safe. -n only simulates.
log "stow: ${PACKAGES[*]}"
if [ "$DRY_RUN" = 1 ]; then
  stow -n -v -R -d "$DOTFILES_DIR" -t "$HOME" "${PACKAGES[@]}" || warn "stow simulation found conflicts (expected before backups run)"
else
  stow -v -R -d "$DOTFILES_DIR" -t "$HOME" "${PACKAGES[@]}"
  [ -L "$HOME/.claude/settings.json" ] || warn "$HOME/.claude/settings.json is not a symlink"
  ok "linked. Backups (if any): $BACKUP_DIR"
fi
