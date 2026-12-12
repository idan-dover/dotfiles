#!/usr/bin/env bash
# macOS preferences, captured from this machine's current settings (only values that
# were explicitly set). Safe to re-run. Some changes need the Dock/Finder restarted
# (done at the end) and a few need a log out to fully apply.
# shellcheck source=scripts/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib.sh"

d() { run defaults write "$@"; }

log "Appearance"
d NSGlobalDomain AppleInterfaceStyle -string Dark

log "Dock"
d com.apple.dock autohide -bool true
d com.apple.dock mru-spaces -bool false          # don't auto-rearrange Spaces
d com.apple.dock expose-group-apps -bool true    # group windows by app in Mission Control

log "Finder"
d com.apple.finder ShowPathbar -bool true
d com.apple.finder ShowStatusBar -bool false
d com.apple.finder FXPreferredViewStyle -string Nlsv   # list view

log "Keyboard"
d NSGlobalDomain KeyRepeat -int 2
d NSGlobalDomain InitialKeyRepeat -int 25
d NSGlobalDomain ApplePressAndHoldEnabled -bool false  # key repeat instead of accent popup

log "Trackpad and windows"
d com.apple.AppleMultitouchTrackpad Clicking -bool true
d com.apple.driver.AppleBluetoothMultitouch.trackpad Clicking -bool true
d NSGlobalDomain NSWindowShouldDragOnGesture -bool true   # ctrl+cmd drag moves windows

log "Touch ID for sudo (needs your password once)"
if grep -qs '^auth[[:space:]]\+sufficient[[:space:]]\+pam_tid.so' /etc/pam.d/sudo_local; then
  ok "Touch ID for sudo already enabled"
elif [ -f /etc/pam.d/sudo_local ]; then
  run sudo sh -c "printf 'auth       sufficient     pam_tid.so\n' >> /etc/pam.d/sudo_local"
else
  run sudo sh -c "sed 's/^#auth/auth/' /etc/pam.d/sudo_local.template > /etc/pam.d/sudo_local"
fi

log "Rosetta (for Intel-only apps)"
if [ -d /Library/Apple/usr/share/rosetta ]; then
  ok "Rosetta already installed"
else
  run sudo softwareupdate --install-rosetta --agree-to-license
fi

log "Restarting Dock and Finder"
run killall Dock Finder 2>/dev/null || true
