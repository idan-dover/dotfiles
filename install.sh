#!/usr/bin/env bash
# dotfiles bootstrap for macOS.
#
#   Fresh Mac:   curl -fsSL https://raw.githubusercontent.com/idand-boost/dotfiles/main/install.sh | bash
#   From clone:  ~/dotfiles/install.sh [--dry-run] [--only STEP] [--list]
#
# Every step is safe to re-run. Existing files are backed up to ~/.dotfiles-backup/<timestamp>/.
set -euo pipefail

REPO_URL="https://github.com/idand-boost/dotfiles.git"
export DOTFILES_DIR="${DOTFILES_DIR:-$HOME/dotfiles}"

# --- Bootstrap: when piped from curl there is no repo yet. Get git, clone, re-run from the clone.
SELF="${BASH_SOURCE[0]:-}"
if [ -z "$SELF" ] || [ ! -d "$(cd "$(dirname "$SELF")" && pwd)/scripts" ]; then
  if ! xcode-select -p >/dev/null 2>&1; then
    echo "==> Installing Xcode Command Line Tools (needed for git). Re-run this command when it finishes."
    xcode-select --install || true
    exit 0
  fi
  if [ ! -d "$DOTFILES_DIR/.git" ]; then
    echo "==> Cloning $REPO_URL into $DOTFILES_DIR"
    git clone "$REPO_URL" "$DOTFILES_DIR"
  fi
  # Reattach the terminal so the guided steps can ask questions even when piped from curl.
  if [ -r /dev/tty ]; then exec bash "$DOTFILES_DIR/install.sh" "$@" </dev/tty; fi
  exec bash "$DOTFILES_DIR/install.sh" "$@"
fi

DOTFILES_DIR="$(cd "$(dirname "$SELF")" && pwd)"
export DOTFILES_DIR
STEPS=(xcode homebrew packages ohmyzsh link omz-plugins claude-cli macos logins)
script_for() {
  case "$1" in
    xcode) echo 01-xcode.sh;; homebrew) echo 02-homebrew.sh;; packages) echo 03-packages.sh;;
    ohmyzsh) echo 04-ohmyzsh.sh;; link) echo 05-link.sh;; omz-plugins) echo 06-omz-plugins.sh;;
    claude-cli) echo 07-claude-cli.sh;; macos) echo 08-macos.sh;; logins) echo 09-logins.sh;;
    *) return 1;;
  esac
}

usage() {
  cat <<USAGE
Usage: install.sh [--dry-run] [--only STEP[,STEP...]] [--list] [--help]

  --dry-run   print what would change; run nothing that modifies the machine
  --only      run just these steps (e.g. --only link, or --only packages,link)
  --list      show the steps in order

Steps: ${STEPS[*]}
Re-link after adding a new file to a per-file folder:  ./install.sh --only link
USAGE
}

DRY_RUN=0
ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --only) shift; ONLY="${1:-}" ;;
    --only=*) ONLY="${1#--only=}" ;;
    --list) printf '%s\n' "${STEPS[@]}"; exit 0 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
  shift
done
export DRY_RUN
BACKUP_DIR="$HOME/.dotfiles-backup/$(date +%Y%m%d-%H%M%S)"
export BACKUP_DIR

if [ -n "$ONLY" ]; then
  IFS=',' read -r -a selected <<<"$ONLY"
  for s in "${selected[@]}"; do script_for "$s" >/dev/null || { echo "Unknown step: $s" >&2; exit 1; }; done
else
  selected=("${STEPS[@]}")
fi

[ "$(uname -s)" = Darwin ] || { echo "This installer is for macOS only." >&2; exit 1; }
[ "$DRY_RUN" = 1 ] && echo "DRY RUN: nothing will be changed."

for s in "${selected[@]}"; do
  printf '\n\033[1m[%s]\033[0m\n' "$s"
  bash "$DOTFILES_DIR/scripts/$(script_for "$s")"
done

echo
echo "Done. Open a new terminal. Remaining manual items: SETUP-CHECKLIST.md"
