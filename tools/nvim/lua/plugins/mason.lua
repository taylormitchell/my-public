return {
  "williamboman/mason.nvim",
  dependencies = {
    "williamboman/mason-lspconfig.nvim",
    "WhoIsSethDaniel/mason-tool-installer.nvim",
  },
  config = function()
    local mason = require("mason")
    local mason_lspconfig = require("mason-lspconfig")
    local mason_tool_installer = require("mason-tool-installer")

    mason.setup({
      ui = {
        icons = {
          package_installed = "✓",
          package_pending = "➜",
          package_uninstalled = "✗",
        },
      },
    })

    mason_lspconfig.setup({
      automatic_enable = { exclude = { "marksman" } },
      -- List of servers for Mason to install
      ensure_installed = {
        "ts_ls", -- TypeScript/JavaScript fallback for projects before TypeScript 7
        "html",
        "cssls",
        "lua_ls",
        "jsonls",
      },
    })

    mason_tool_installer.setup({
      ensure_installed = {
        "prettier", -- Formatter
        "stylua", -- Lua formatter
        "eslint_d", -- JS linter
      },
    })
  end,
}
