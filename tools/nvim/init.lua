-- Bootstrap lazy.nvim
local lazypath = vim.fn.stdpath("data") .. "/lazy/lazy.nvim"
if not vim.loop.fs_stat(lazypath) then
  vim.fn.system({
    "git",
    "clone",
    "--filter=blob:none",
    "https://github.com/folke/lazy.nvim.git",
    "--branch=stable",
    lazypath,
  })
end
vim.opt.rtp:prepend(lazypath)

-- Load core settings
require("config.options")
require("config.keymaps")
require("config.exit_diagnostics")
require("config.lsp_diagnostics").setup()
require("config.lsp_warm").setup()

local local_config = require("config.local")
if type(local_config.setup) == "function" then
  local_config.setup()
end

-- Setup plugins
require("lazy").setup("plugins", {
  checker = { enabled = false },
  change_detection = { notify = false },
  performance = { rtp = { paths = local_config.directory and { local_config.directory } or {} } },
})
