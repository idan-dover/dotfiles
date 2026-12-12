#!/usr/bin/env bash
# Step 1: Xcode Command Line Tools (provides git, make, clang).
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if xcode-select -p >/dev/null 2>&1; then
  ok "Xcode Command Line Tools already installed"
  exit 0
fi

log "Installing Xcode Command Line Tools (a macOS dialog will open)"
run xcode-select --install
if [ "$DRY_RUN" != 1 ]; then
  until xcode-select -p >/dev/null 2>&1; do sleep 5; done
  ok "Xcode Command Line Tools installed"
fi
