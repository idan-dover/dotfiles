#!/bin/sh
# Claude Code statusLine command
# Mirrors the p10k prompt: dir | git branch/status | context

input=$(cat)

cwd=$(echo "$input" | jq -r '.workspace.current_dir // .cwd // empty')
model=$(echo "$input" | jq -r '.model.display_name // empty')
input=$(echo "$input" | jq -r '.context_window.total_input_tokens // 0')
CAP=200000

used_int=$(( input * 100 / CAP ))


# Shorten home directory to ~
home="$HOME"
short_dir="${cwd/#$home/~}"

# Git info (skip optional locks to avoid blocking)
git_info=""
if git -C "$cwd" rev-parse --git-dir > /dev/null 2>&1; then
  branch=$(git -C "$cwd" -c gc.auto=0 symbolic-ref --short HEAD 2>/dev/null || git -C "$cwd" -c gc.auto=0 rev-parse --short HEAD 2>/dev/null)
  if [ -n "$branch" ]; then
    dirty=$(git -C "$cwd" -c gc.auto=0 status --porcelain 2>/dev/null)
    if [ -n "$dirty" ]; then
      git_info=" \033[33m($branch *)\033[0m"
    else
      git_info=" \033[32m($branch)\033[0m"
    fi
  fi
fi

ctx_info=""
if [ -n "$used_int" ]; then
  if [ "$used_int" -ge 80 ]; then
    ctx_info=" \033[31mctx:${used_int}%\033[0m"
  elif [ "$used_int" -ge 50 ]; then
    ctx_info=" \033[33mctx:${used_int}%\033[0m"
  else
    ctx_info=" \033[32mctx:${used_int}%\033[0m"
  fi
fi


printf "\033[34m%s\033[0m%b%b%b\n" "$short_dir" "$git_info" "$ctx_info"
