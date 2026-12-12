# dotfiles

My macOS setup: shell, terminal, editor, window manager and Claude Code config, plus an
installer that sets up a fresh Mac. Apple Silicon, macOS only. Nothing secret lives here;
logins are done by hand (see `SETUP-CHECKLIST.md`).

## Fresh Mac

```bash
curl -fsSL https://raw.githubusercontent.com/idand-boost/dotfiles/main/install.sh | bash
```

If the Xcode Command Line Tools are missing, it opens the installer and asks you to run the
same command again. Otherwise it clones this repo to `~/dotfiles` and runs every step.

## Already cloned

```bash
~/dotfiles/install.sh --dry-run        # see what would happen, change nothing
~/dotfiles/install.sh                  # run everything
~/dotfiles/install.sh --list           # show the steps
~/dotfiles/install.sh --only link      # run one step (or --only packages,link)
```

Steps, in order: `xcode`, `homebrew`, `packages` (Brewfile), `ohmyzsh`, `link`,
`omz-plugins`, `claude-cli`, `macos`, `logins`. Each is safe to re-run.

## How linking works

[GNU Stow](https://www.gnu.org/software/stow/) links the folders below into `$HOME`.
Stow turns a folder into one symlink when that folder doesn't exist yet in `$HOME`, so new
files added inside a whole-folder link show up automatically.

| Package | Linked into `$HOME` | How |
| --- | --- | --- |
| `zsh/` | `.zshrc`, `.p10k.zsh` | single files |
| `zsh/` | `.oh-my-zsh/custom` | whole folder (the 4 plugin/theme clones are git-ignored and re-cloned) |
| `git/` | `.gitconfig` | single file; your email goes in untracked `~/.gitconfig.local` |
| `config/` | `.config/{nvim,ghostty,aerospace,zellij,git}` | whole folders |
| `config/` | `.config/gh/config.yml` | single file (`hosts.yml` holds login state, never linked) |
| `claude/` | `.claude/{skills,hooks,agents,workflows}` | whole folders |
| `claude/` | `.claude/{settings.json,keybindings.json,statusline-command.sh}` | single files |

Nothing else in `~/.claude` or `~/.config` is linked. `install.sh` creates `~/.claude`,
`~/.config` and `~/.config/gh` first so Stow can't fold those into the repo, and moves
anything in the way to `~/.dotfiles-backup/<timestamp>/`.

- **New file in a per-file folder** (for example a new file directly in `~/.claude`):
  add it under the package, then `./install.sh --only link` or `stow -R claude`.
- **Undo the links:** `stow -D -d ~/dotfiles -t ~ zsh git config claude`.
- **Claude Code and `settings.json`:** if Claude Code ever replaces the symlink with a real
  file, copy it back into `claude/.claude/settings.json` and re-run the link step.

## Layout

```md
install.sh  Brewfile  macos.sh  SETUP-CHECKLIST.md  scripts/   (one file per step)
zsh/  git/  config/  claude/                                   (Stow packages)
```

The Brewfile also carries the global npm, Go and uv tools. Edit it, then
`brew bundle --file=~/dotfiles/Brewfile`.
