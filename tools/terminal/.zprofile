if [[ -x /opt/homebrew/bin/brew ]]; then
  eval "$(/opt/homebrew/bin/brew shellenv)"
fi

export PATH="$HOME/.cargo/bin:$PATH"

export PATH="/Users/taylormitchell/opt/anaconda3/bin:$PATH"  # commented out by conda initialize
export PATH="/Users/taylormitchell/.nvm/versions/node/v20.3.1/bin:$PATH"
export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"
export PATH="$HOME/.bun/bin:$PATH"
export PATH="$HOME/.local/bin:$PATH"
if [[ -z "${__TAYLOR_ENV_SOURCED:-}" && -f "$HOME/.env" ]]; then
  source "$HOME/.env"
  export __TAYLOR_ENV_SOURCED=1
fi

# opencode
export OPENCODE_ENABLE_EXA=true

export OPENCODE_BROWSER_AUTOSTART=0
