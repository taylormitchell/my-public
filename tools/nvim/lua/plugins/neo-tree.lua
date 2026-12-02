return {
  "nvim-neo-tree/neo-tree.nvim",
  branch = "v3.x",
  cmd = "Neotree",
  keys = {
    { "<leader>e", "<cmd>Neotree filesystem reveal left toggle<CR>", desc = "Toggle file explorer" },
  },
  dependencies = {
    "nvim-lua/plenary.nvim",
    "nvim-tree/nvim-web-devicons",
    "MunifTanjim/nui.nvim",
  },
  opts = {
    default_component_configs = {
      indent = {
        expander_collapsed = "▸",
        expander_expanded = "▾",
      },
      icon = {
        folder_closed = "▸",
        folder_open = "▾",
        folder_empty = " ",
        folder_empty_open = " ",
        default = " ",
        provider = function(icon, node)
          if node.type == "file" or node.type == "terminal" then
            icon.text = " "
            icon.highlight = "NeoTreeFileIcon"
          end
        end,
      },
      git_status = {
        symbols = {
          added = "+",
          deleted = "x",
          modified = "*",
          renamed = "r",
          untracked = "?",
          ignored = "i",
          unstaged = "u",
          staged = "s",
          conflict = "!",
        },
      },
    },
    commands = {
      open_keepfocus = function(state)
        local tree_win = vim.api.nvim_get_current_win()
        state.commands.open(state)
        vim.api.nvim_set_current_win(tree_win)
      end,
    },
    filesystem = {
      follow_current_file = { enabled = true },
      hijack_netrw_behavior = "open_default",
      use_libuv_file_watcher = true,
      window = {
        mappings = {
          ["/"] = { "fuzzy_finder", config = { keep_filter_on_submit = true } },
          ["f"] = "filter_on_submit",
          ["<C-x>"] = "clear_filter",
        },
        fuzzy_finder_mappings = {
          ["<Esc>"] = "close_keep_filter",
          ["<C-c>"] = "close_clear_filter",
        },
      },
    },
    window = {
      mappings = {
        ["<tab>"] = "open_keepfocus",
      },
      position = "left",
      width = 32,
    },
  },
}
