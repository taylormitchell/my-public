return {
  "nvim-treesitter/nvim-treesitter",
  branch = "main",
  lazy = false,
  build = ":TSUpdate",
  dependencies = {
    "windwp/nvim-ts-autotag",
  },
  config = function()
    local treesitter = require("nvim-treesitter")
    local parsers = {
      "json",
      "javascript",
      "typescript",
      "tsx",
      "yaml",
      "html",
      "css",
      "markdown",
      "markdown_inline",
      "bash",
      "lua",
      "vim",
      "dockerfile",
      "gitignore",
      "query",
      "ruby",
      "vimdoc",
    }

    treesitter.setup()
    -- The main branch keeps bundled queries under runtime/ until parsers are installed.
    local runtime_dir = vim.fn.stdpath("data") .. "/lazy/nvim-treesitter/runtime"
    if vim.fn.isdirectory(runtime_dir) == 1 then
      vim.opt.runtimepath:prepend(runtime_dir)
    end
    -- Parser installs need tree-sitter-cli; avoid noisy startup failures without it.
    if vim.fn.executable("tree-sitter") == 1 then
      treesitter.install(parsers)
    end

    vim.api.nvim_create_autocmd("FileType", {
      callback = function(args)
        local parser = vim.treesitter.get_parser(args.buf, nil, { error = false })
        if parser and pcall(vim.treesitter.start, args.buf) then
          vim.bo[args.buf].indentexpr = "v:lua.require'nvim-treesitter'.indentexpr()"
        end
      end,
    })

    if vim.treesitter.select then
      vim.keymap.set({ "n", "x" }, "<C-space>", function()
        vim.treesitter.select("parent", vim.v.count1)
      end, { desc = "Increment treesitter selection" })
      vim.keymap.set("x", "<bs>", function()
        vim.treesitter.select("child", vim.v.count1)
      end, { desc = "Decrement treesitter selection" })
    end

    require("nvim-ts-autotag").setup()
  end,
}
