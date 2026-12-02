# Emacs-style key bindings (ctrl+a, ctrl+e, etc.)
bindkey -e

# Lazy load nvm to keep open times fast
nvm() {
    unset -f nvm
    export NVM_DIR="$HOME/.nvm"
    [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"  # This loads nvm
    nvm use v20.17.0 > /dev/null 2>&1
    nvm "$@"
}

# bun completions
[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"

source "$HOME/my/tools/terminal/fzf-helpers"
source "$HOME/my/tools/terminal/git-helpers"
source "$HOME/my/tools/terminal/cli-helpers"

# This needs to be in .zshrc, not .zprofile, because otherwise /etc/zshrc will override it
precmd_git_branch() { git_prompt_branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) }
precmd_functions+=( precmd_git_branch )
setopt prompt_subst
prompt_host=${${(L)HOST}%%.*}
export PROMPT=$'\n%F{magenta}${prompt_host}%f %F{blue}%~%f %F{green}${git_prompt_branch}%f\n%# '

# Render a markdown file to dark-themed HTML and open it in terminal-browser in the current pane
mdb() {
  [[ -z "$1" ]] && { echo "usage: mdb <file.md>" >&2; return 1; }
  [[ -f "$1" ]] || { echo "mdb: no such file: $1" >&2; return 1; }
  local src="${1:A}" out="${${1:A}%.md}.html"
  pandoc -s --metadata title="${src:t}" -H ~/.config/pandoc/dark.html -o "$out" "$src" &&
    terminal-browser open "file://$out"
}
