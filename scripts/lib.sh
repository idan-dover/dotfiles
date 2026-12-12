#!/usr/bin/env bash
# Shared helpers. Sourced by install.sh and every scripts/NN-*.sh step.

DOTFILES_DIR="${DOTFILES_DIR:-$HOME/dotfiles}"
DRY_RUN="${DRY_RUN:-0}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/.dotfiles-backup/$(date +%Y%m%d-%H%M%S)}"
export DOTFILES_DIR DRY_RUN BACKUP_DIR

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m ok\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mwarn\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31merror\033[0m %s\n' "$*" >&2; exit 1; }

have() { command -v "$1" >/dev/null 2>&1; }

# run CMD...: run a command that changes the machine; only print it under --dry-run.
run() {
  if [ "$DRY_RUN" = 1 ]; then
    printf '   [dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

# confirm "question": yes/no prompt, default no. Returns 1 without a terminal or under --dry-run.
confirm() {
  [ "$DRY_RUN" = 1 ] && { printf '   [dry-run] would ask: %s\n' "$1"; return 1; }
  [ -t 0 ] || return 1
  local reply
  read -r -p "$1 [y/N] " reply
  [[ "$reply" =~ ^[Yy]$ ]]
}

# Put brew on PATH for this script (Apple Silicon first, then Intel).
load_brew() {
  local p
  for p in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [ -x "$p" ]; then eval "$("$p" shellenv)"; return 0; fi
  done
  return 1
}

# backup_path ABS_PATH: move a path under $HOME into the timestamped backup folder.
backup_path() {
  local src="$1" rel dest
  rel="${src#"$HOME"/}"
  dest="$BACKUP_DIR/$rel"
  log "backup: $src -> $dest"
  run mkdir -p "$(dirname "$dest")"
  run mv "$src" "$dest"
}
