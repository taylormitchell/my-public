return {
  "neovim/nvim-lspconfig",
  event = { "BufReadPre", "BufNewFile" },
  dependencies = {
    "hrsh7th/cmp-nvim-lsp",
    { "antosha417/nvim-lsp-file-operations", config = true },
    { "folke/neodev.nvim", opts = {} },
    "williamboman/mason.nvim",
    "williamboman/mason-lspconfig.nvim",
  },
  config = function()
    local cmp_nvim_lsp = require("cmp_nvim_lsp")
    local keymap = vim.keymap

    local function go_to_typescript_source_definition(client, bufnr)
      local params = vim.lsp.util.make_position_params(0, client.offset_encoding)
      client:exec_cmd({
        command = "_typescript.goToSourceDefinition",
        title = "Go to source definition",
        arguments = { params.textDocument.uri, params.position },
      }, { bufnr = bufnr }, function(err, result)
        if err or not result or vim.tbl_isempty(result) then
          vim.lsp.buf.definition()
          return
        end

        vim.lsp.util.show_document(result[1], client.offset_encoding, { focus = true })
      end)
    end

    vim.api.nvim_create_autocmd("LspAttach", {
      group = vim.api.nvim_create_augroup("UserLspConfig", {}),
      callback = function(ev)
        local opts = { buffer = ev.buf, silent = true }
        local client = vim.lsp.get_client_by_id(ev.data.client_id)

        -- Set keybinds
        opts.desc = "Show LSP references"
        keymap.set("n", "gR", "<cmd>Telescope lsp_references<CR>", opts)

        opts.desc = "Go to declaration"
        keymap.set("n", "gD", vim.lsp.buf.declaration, opts)

        opts.desc = "Go to definition"
        if client and client.name == "ts_ls" then
          keymap.set("n", "gd", function()
            go_to_typescript_source_definition(client, ev.buf)
          end, opts)
        else
          keymap.set("n", "gd", vim.lsp.buf.definition, opts)
        end

        opts.desc = "Show LSP implementations"
        keymap.set("n", "gi", "<cmd>Telescope lsp_implementations<CR>", opts)

        opts.desc = "Show LSP type definitions"
        keymap.set("n", "gy", "<cmd>Telescope lsp_type_definitions<CR>", opts)

        opts.desc = "See available code actions"
        keymap.set({ "n", "v" }, "<leader>ca", vim.lsp.buf.code_action, opts)

        opts.desc = "Smart rename"
        keymap.set("n", "<leader>rn", vim.lsp.buf.rename, opts)

        opts.desc = "Show buffer diagnostics"
        keymap.set("n", "<leader>D", "<cmd>Telescope diagnostics bufnr=0<CR>", opts)

        opts.desc = "Show line diagnostics"
        keymap.set("n", "<leader>d", vim.diagnostic.open_float, opts)

        opts.desc = "Go to previous diagnostic"
        keymap.set("n", "[d", vim.diagnostic.goto_prev, opts)

        opts.desc = "Go to next diagnostic"
        keymap.set("n", "]d", vim.diagnostic.goto_next, opts)

        opts.desc = "Show documentation for what is under cursor"
        keymap.set("n", "K", vim.lsp.buf.hover, opts)

        opts.desc = "Inspect type shape (TypeScript expansion)"
        keymap.set("n", "<leader>th", require("config.type_shape").show, opts)

        if client and client:supports_method("textDocument/signatureHelp", ev.buf) then
          opts.desc = "Show function parameters"
          keymap.set("n", "<leader>ts", vim.lsp.buf.signature_help, opts)
        end

        opts.desc = "Restart LSP"
        keymap.set("n", "<leader>rs", "<cmd>lsp restart<CR>", opts)
      end,
    })

    -- Used to enable autocompletion
    local capabilities = cmp_nvim_lsp.default_capabilities()

    -- Configure diagnostic signs
    local signs = { Error = " ", Warn = " ", Hint = "󰠠 ", Info = " " }
    for type, icon in pairs(signs) do
      local hl = "DiagnosticSign" .. type
      vim.fn.sign_define(hl, { text = icon, texthl = hl, numhl = "" })
    end

    vim.diagnostic.config({
      virtual_text = {
        source = "if_many",
        spacing = 2,
      },
      signs = true,
      underline = true,
      update_in_insert = false,
      severity_sort = true,
      float = {
        source = "if_many",
      },
    })

    -- Configure LSP servers using vim.lsp.config (Neovim 0.11+)
    vim.lsp.config("lua_ls", {
      capabilities = capabilities,
      settings = {
        Lua = {
          diagnostics = {
            globals = { "vim" },
          },
          completion = {
            callSnippet = "Replace",
          },
        },
      },
    })

    local typescript_root_markers = {
      "package-lock.json",
      "yarn.lock",
      "pnpm-lock.yaml",
      "bun.lockb",
      "bun.lock",
    }

    local function typescript_project_root(bufnr)
      return vim.fs.root(bufnr, typescript_root_markers) or vim.fs.root(bufnr, { ".git" })
    end

    local typescript_versions = {}
    local function has_native_typescript_lsp(root)
      if not root then
        return false
      end

      local tsc = root .. "/node_modules/.bin/tsc"
      if vim.fn.executable(tsc) ~= 1 then
        return false
      end
      local stat = vim.uv.fs_stat(tsc)
      local cached = typescript_versions[tsc]
      if cached and stat and cached.mtime == stat.mtime.sec then
        return cached.native
      end
      local result = vim.system({ tsc, "--version" }, { text = true, timeout = 3000 }):wait()
      local major = result.stdout and tonumber(result.stdout:match("Version (%d+)"))
      local native = result.code == 0 and major ~= nil and major >= 7
      typescript_versions[tsc] = { mtime = stat and stat.mtime.sec, native = native }
      return native
    end

    vim.lsp.config("tsc", {
      capabilities = vim.tbl_deep_extend("force", {}, capabilities, { experimental = { hoverVerbosityLevel = true } }),
      settings = { ["js/ts"] = { maximumHoverLength = 5000 } },
      cmd = function(dispatchers, config)
        local cmd = config.root_dir .. "/node_modules/.bin/tsc"
        return vim.lsp.rpc.start({ cmd, "--lsp", "--stdio" }, dispatchers, {
          cwd = config and config.root_dir,
        })
      end,
      filetypes = { "javascript", "javascriptreact", "typescript", "typescriptreact" },
      root_dir = function(bufnr, on_dir)
        local root = typescript_project_root(bufnr)
        if root and has_native_typescript_lsp(root) then
          on_dir(root)
        end
      end,
    })

    vim.lsp.config("ts_ls", {
      capabilities = capabilities,
      root_dir = function(bufnr, on_dir)
        local project_root = typescript_project_root(bufnr)
        if project_root and has_native_typescript_lsp(project_root) then
          return
        end

        local root = vim.fs.root(bufnr, { "tsconfig.json", "jsconfig.json" }) or vim.fs.root(bufnr, { "package.json" })
        if root then
          on_dir(root)
        end
      end,
    })

    for _, server in ipairs({ "html", "cssls", "jsonls" }) do
      vim.lsp.config(server, {
        capabilities = capabilities,
      })
    end

    vim.lsp.config("ruby_lsp", {
      capabilities = capabilities,
      root_dir = function(bufnr, on_dir)
        if not vim.uri_from_bufnr(bufnr):match("^file://") or vim.fn.executable("ruby-lsp") ~= 1 then
          return
        end
        local root = vim.fs.root(bufnr, { "Gemfile", ".git" })
        if root then
          on_dir(root)
        end
      end,
      reuse_client = function(client, config)
        return not client:is_stopped() and client.name == config.name and client.config.root_dir == config.root_dir
      end,
    })

    local local_config = require("config.local")
    if type(local_config.lsp) == "function" then
      local_config.lsp(capabilities)
    end

    vim.lsp.enable("lua_ls")
    vim.lsp.enable({ "tsc", "ts_ls", "html", "cssls", "jsonls" })
    vim.lsp.enable("ruby_lsp")
  end,
}
