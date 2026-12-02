return {
  "nvim-telescope/telescope.nvim",
  dependencies = {
    "nvim-lua/plenary.nvim",
    { "nvim-telescope/telescope-fzf-native.nvim", build = "make" },
    "nvim-tree/nvim-web-devicons",
    "jvgrootveld/telescope-zoxide",
  },
  config = function()
    local telescope = require("telescope")
    local actions = require("telescope.actions")
    local builtin = require("telescope.builtin")

    telescope.setup({
      defaults = {
        path_display = { "smart" },
        mappings = {
          i = {
            ["<C-k>"] = actions.move_selection_previous,
            ["<C-j>"] = actions.move_selection_next,
            ["<C-q>"] = actions.send_selected_to_qflist + actions.open_qflist,
          },
        },
      },
      extensions = {
        zoxide = {
          mappings = {
            default = {
              action = function(selection)
                vim.cmd("tcd " .. vim.fn.fnameescape(selection.path))
              end,
              after_action = function(selection)
                vim.notify("tcd " .. selection.path)
              end,
            },
          },
        },
      },
    })

    telescope.load_extension("fzf")
    telescope.load_extension("zoxide")

    local function track_directory(path)
      if path ~= "" and vim.fn.executable("zoxide") == 1 then
        vim.system({ "zoxide", "add", path })
      end
    end

    track_directory(vim.fn.getcwd())
    vim.api.nvim_create_autocmd("DirChanged", {
      group = vim.api.nvim_create_augroup("ZoxideDirectoryTracking", { clear = true }),
      pattern = { "global", "tabpage" },
      callback = function()
        if not vim.v.event.changed_window then
          track_directory(vim.v.event.cwd)
        end
      end,
    })

    -- Set keymaps
    local keymap = vim.keymap

    keymap.set("n", "<leader>ff", "<cmd>Telescope find_files<cr>", { desc = "Fuzzy find files in cwd" })
    keymap.set("n", "<leader>fp", function()
      telescope.extensions.zoxide.list()
    end, { desc = "Find recent directories" })
    keymap.set("n", "<leader>fr", "<cmd>Telescope oldfiles<cr>", { desc = "Fuzzy find recent files" })
    keymap.set("n", "<leader>fs", "<cmd>Telescope live_grep<cr>", { desc = "Find string in cwd" })
    keymap.set("n", "<leader>fS", function()
      builtin.live_grep({
        additional_args = function()
          return {
            "--glob", "!*.test.ts",
            "--glob", "!*.test.tsx",
            "--glob", "!*.spec.ts",
            "--glob", "!*.spec.tsx",
            "--glob", "!*.stories.tsx",
          }
        end,
      })
    end, { desc = "Find string in cwd excluding tests" })
    keymap.set("n", "<leader>fc", "<cmd>Telescope grep_string<cr>", { desc = "Find string under cursor in cwd" })
    keymap.set("n", "<leader>fC", "<cmd>Telescope commands<cr>", { desc = "Find commands" })
    keymap.set("n", "<leader>fb", "<cmd>Telescope buffers<cr>", { desc = "Find buffers" })
    keymap.set("n", "<leader>fh", "<cmd>Telescope help_tags<cr>", { desc = "Find help tags" })
    
    -- Search in specific directories
    keymap.set("n", "<leader>fm", function()
      require('telescope.builtin').find_files({
        cwd = "~/my",
        prompt_title = "Find Files in ~/my"
      })
    end, { desc = "Find files in ~/my" })
    
  end,
}
