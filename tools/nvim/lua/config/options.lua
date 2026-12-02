-- Leader key (space is common choice)
vim.g.mapleader = " "
vim.g.maplocalleader = " "

-- Line numbers
vim.opt.number = true
vim.opt.relativenumber = false

-- Tabs and indentation
vim.opt.tabstop = 2
vim.opt.shiftwidth = 2
vim.opt.expandtab = true
vim.opt.autoindent = true
vim.opt.smartindent = true

-- Line wrapping (off by default, enabled for prose files)
vim.opt.wrap = false

vim.api.nvim_create_autocmd("FileType", {
  pattern = { "markdown", "text", "gitcommit" },
  callback = function()
    vim.opt_local.wrap = true
    vim.opt_local.linebreak = true
  end,
})

vim.api.nvim_create_autocmd("FileType", {
  pattern = { "json", "jsonc", "ruby", "typescript", "typescriptreact" },
  callback = function()
    vim.opt_local.foldmethod = "expr"
    vim.opt_local.foldexpr = "v:lua.vim.treesitter.foldexpr()"
    vim.opt_local.foldenable = true
    vim.opt_local.foldlevel = 99
  end,
})

-- Search settings
vim.opt.ignorecase = true
vim.opt.smartcase = true
vim.opt.hlsearch = true
vim.opt.incsearch = true

-- Appearance
local background = vim.env.TERMINAL_BACKGROUND
if vim.env.TMUX then
  background = vim.fn.system({ "tmux", "show-environment", "TERMINAL_BACKGROUND" }):match("^TERMINAL_BACKGROUND=(%a+)")
end
if background == "light" or background == "dark" then
  vim.opt.background = background
end
vim.opt.termguicolors = true
vim.opt.signcolumn = "yes"
vim.opt.cursorline = true
vim.opt.scrolloff = 0

-- Clipboard (keep your existing setting)
vim.opt.clipboard:append("unnamedplus")

-- Use OSC52 for remote clipboard over SSH (Neovim 0.10+)
local ok, osc52 = pcall(require, "vim.ui.clipboard.osc52")
if ok then
  vim.g.clipboard = {
    name = 'OSC 52',
    copy = {
      ['+'] = osc52.copy('+'),
      ['*'] = osc52.copy('*'),
    },
    paste = {
      ['+'] = osc52.paste('+'),
      ['*'] = osc52.paste('*'),
    },
  }
end

-- Split windows
vim.opt.splitright = true
vim.opt.splitbelow = true

-- Backspace
vim.opt.backspace = "indent,eol,start"

-- Folding defaults
vim.opt.foldmethod = "expr"
vim.opt.foldexpr = "v:lua.vim.treesitter.foldexpr()"
vim.opt.foldenable = false -- Don't fold by default
vim.opt.foldlevel = 99
vim.opt.foldcolumn = "0"

function _G.custom_foldtext()
  local first = vim.fn.getline(vim.v.foldstart):gsub("^%s*", "")
  return first .. " ···"
end

vim.opt.foldtext = "v:lua.custom_foldtext()"

-- Better completion experience
vim.opt.completeopt = "menu,menuone,noselect"

-- Suppress noisy messages (written, search wrap, file info, completion messages)
vim.opt.shortmess:append("aoOtTIcCF")

-- Session options (for persistence.nvim -- restore tabs, tab-local cwd, etc.)
vim.opt.sessionoptions = "buffers,curdir,folds,tabpages,winsize,localoptions"

-- Undo and backup
vim.opt.undofile = true
vim.opt.swapfile = false

-- Auto-reload files when changed externally
vim.opt.autoread = true
vim.api.nvim_create_autocmd({ "FocusGained", "BufEnter", "CursorHold", "CursorHoldI" }, {
  pattern = "*",
  command = "checktime",
})
