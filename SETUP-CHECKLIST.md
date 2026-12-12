# After install.sh: manual setup

`install.sh` ends with guided logins for GitHub (both accounts), Claude Code, AWS, ngrok and
wrangler. Anything it can't script is here.

- [ ] **SSH keys**: restore them from your backup, or create new ones and add the public
      keys to both GitHub accounts. `~/.ssh/config` is not tracked; recreate the host
      aliases (`github.com-personal`, `github.com-moveoboost`) by hand.
- [ ] **Git email**: check `~/.gitconfig.local` has the right `[user] email`.
- [ ] **Mac App Store** apps and sign-in to your Apple ID.
- [ ] **Slack, Chrome, Spotify, Obsidian, WhatsApp, Zoom**: sign in.
- [ ] **Raycast**: import your settings or sign in.
- [ ] **Docker Desktop**: open it once and accept the prompts.
- [ ] **AeroSpace, AltTab, Scroll Reverser, Raycast**: grant Accessibility permission in
      System Settings → Privacy & Security.
- [ ] **Company-managed apps** (VPN, device management): install from IT.
- [ ] **Terminal font**: Ghostty uses a Nerd Font from the Brewfile; check it applied.
- [ ] Open a new terminal and run `p10k configure` only if the prompt looks wrong.
- [ ] **Keyboard and language**: add the Hebrew input source (System Settings → Keyboard →
      Input Sources) and set the preferred languages (English (Israel), Hebrew) if needed.
- [ ] **Firewall**: it is on today (possibly set by device management); check it on a new Mac.
