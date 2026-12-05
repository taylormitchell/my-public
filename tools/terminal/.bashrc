source "$HOME/my/tools/terminal/fzf-helpers"
source "$HOME/my/tools/terminal/git-helpers"
source "$HOME/my/tools/terminal/cli-helpers"

opencode() (
  local api_key
  api_key="$(bun "$HOME/my/tools/secrets/src/cli.ts" get OPENAI_API_KEY)" || return
  local background="${TERMINAL_BACKGROUND:-}"
  if [[ -n "${TMUX:-}" ]]; then
    background="$(tmux show-environment TERMINAL_BACKGROUND 2>/dev/null)"
    background="${background#TERMINAL_BACKGROUND=}"
  fi
  if [[ "$background" == light || "$background" == dark ]]; then
    OPENCODE_CLI_CONFIG_CONTENT="$(bun -e '
      const config = JSON.parse(process.env.OPENCODE_CLI_CONFIG_CONTENT || "{}");
      console.log(JSON.stringify({ ...config, theme: { ...config.theme, mode: process.argv[1] } }));
    ' "$background")" || return
    export OPENCODE_CLI_CONFIG_CONTENT
  fi
  OPENAI_API_KEY="$api_key" command opencode "$@"
)

__my_prompt_host=$(hostname -s | tr '[:upper:]' '[:lower:]')
__my_terminal_prompt() {
  __my_prompt_branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null)
}

PROMPT_COMMAND=__my_terminal_prompt
PS1='\n\[\e[35m\]${__my_prompt_host}\[\e[0m\] \[\e[34m\]\w\[\e[0m\] \[\e[32m\]${__my_prompt_branch}\[\e[0m\]\n% '

export OPENCODE_BROWSER_AUTOSTART=0
