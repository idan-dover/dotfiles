# zsh-ai: tell the model which of my tools are installed.
# Only tools found on this machine are added to the prompt.
_ai_tools=()
for t in \
  jq rg fd fzf gh git tmux zellij lazygit nvim zoxide tree \
  ffmpeg pandoc wget terraform kubectl minikube uv go node python3 hugo ollama \
  wrangler tsx nx mapps kill-port; do
  command -v "$t" >/dev/null 2>&1 && _ai_tools+=("$t")
done
export ZSH_AI_PROMPT_EXTEND="Installed tools: ${(j:, :)_ai_tools}. Prefer these over alternatives. This is macOS with zsh and BSD userland."
unset t
