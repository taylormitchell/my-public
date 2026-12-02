#!/usr/bin/env bash
set -euo pipefail

nvim_config="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

mkdir -p "$HOME/.config"
ln -sfn "$nvim_config" "$HOME/.config/nvim"

if ! command -v nvim >/dev/null 2>&1; then
  echo "ERROR: nvim is not installed" >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: npm is not installed; Mason's JavaScript tools need Node/npm" >&2
  exit 1
fi

nvim --headless -u "$nvim_config/init.lua" "+Lazy! restore" +qa
nvim --headless -u "$nvim_config/init.lua" "+MasonInstall typescript-language-server html-lsp css-lsp json-lsp lua-language-server prettier stylua eslint_d" "+sleep 90" +qa
