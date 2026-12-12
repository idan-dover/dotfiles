alias c=clear
alias nv=nvim

# npm scripts
alias nrun='npm run dev'
alias nbuild='npm run build'

# git shortcuts
alias gor='git remote -v | awk "/fetch/ {print \$2; exit}" | xargs open'

# zj         -> open this folder's project: re-attach if its session exists,
#               otherwise create it from the "dev" layout (editor + agent + shell)
# zj ARGS... -> plain zellij, e.g. `zj ls`, `zj a learn`, `zj da`
zj() {
  if (( $# )); then
    zellij "$@"
    return
  fi
  if [[ -n "$ZELLIJ" ]]; then
    echo "Already inside Zellij. Use Ctrl g o w to switch sessions."
    return 1
  fi
  local name="$(basename "$PWD")"
  # Zellij hides sessions whose name starts with "." (e.g. ~/.config), so strip leading dots
  while [[ "$name" == .* ]]; do name="${name#.}"; done
  if zellij ls -s 2>/dev/null | grep -qxF -- "$name"; then
    zellij attach "$name"
  elif [[ -f ~/.config/zellij/layouts/dev.kdl ]]; then
    zellij -n dev -s "$name"
  else
    zellij attach --create "$name"
  fi
}
# Tab-complete zj like zellij (zj a <Tab> lists sessions)
compdef zj=zellij 2>/dev/null
