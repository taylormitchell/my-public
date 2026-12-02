return {
  "Mofiqul/vscode.nvim",
  priority = 1000,
  config = function()
    require("vscode").setup({
      transparent = false,
      terminal_colors = true,
      italic_comments = true,
      disable_nvimtree_bg = true,
    })

    vim.cmd("colorscheme vscode")
  end,
}
