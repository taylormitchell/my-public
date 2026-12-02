return {
  "MeanderingProgrammer/render-markdown.nvim",
  enabled = true,
  ft = { "markdown" },
  dependencies = {
    "nvim-treesitter/nvim-treesitter",
    "nvim-tree/nvim-web-devicons",
  },
  opts = {},
  init = function()
    vim.api.nvim_create_autocmd("FileType", {
      group = vim.api.nvim_create_augroup("MarkdownRenderToggle", { clear = true }),
      pattern = "markdown",
      callback = function(ev)
        vim.keymap.set("n", "<leader>mr", "<cmd>RenderMarkdown toggle<CR>", { buffer = ev.buf, desc = "Toggle markdown rendering" })
      end,
    })
  end,
}
