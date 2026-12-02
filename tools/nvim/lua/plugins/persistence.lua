return {
  "folke/persistence.nvim",
  lazy = false,
  opts = {
    need = 0,
  },
  keys = {
    { "<leader>qs", function() require("persistence").load() end, desc = "Restore session (cwd)" },
    { "<leader>ql", function() require("persistence").load({ last = true }) end, desc = "Restore last session" },
    { "<leader>qd", function() require("persistence").stop() end, desc = "Stop auto-saving session" },
  },
}
