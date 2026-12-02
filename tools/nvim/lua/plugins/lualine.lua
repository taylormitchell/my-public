return {
  "nvim-lualine/lualine.nvim",
  dependencies = { "nvim-tree/nvim-web-devicons" },
  config = function()
    local lualine = require("lualine")
    local branch_cache = {}
    local branch_requests = {}

    local function current_tab_cwd()
      return vim.fn.getcwd(-1, vim.api.nvim_tabpage_get_number(0))
    end

    local function git_output(args, cwd, callback)
      vim.system(args, { cwd = cwd, text = true, timeout = 5000 }, vim.schedule_wrap(function(result)
        local output = result.code == 0 and result.stdout and vim.trim(result.stdout) or ""
        callback(output ~= "" and output or nil)
      end))
    end

    local function current_tab_branch()
      local cwd = current_tab_cwd()
      if cwd == "" then
        return ""
      end

      if branch_cache[cwd] ~= nil then
        return branch_cache[cwd]
      end

      if branch_requests[cwd] then
        return ""
      end

      local request = {}
      branch_requests[cwd] = request

      local function finish(branch)
        if branch_requests[cwd] ~= request then
          return
        end

        branch_requests[cwd] = nil
        branch_cache[cwd] = branch or ""
        lualine.refresh({ place = { "statusline" } })
      end

      git_output({ "git", "symbolic-ref", "--short", "HEAD" }, cwd, function(branch)
        if branch then
          finish(branch)
        elseif branch_requests[cwd] == request then
          git_output({ "git", "rev-parse", "--short", "HEAD" }, cwd, finish)
        end
      end)

      return ""
    end

    local function branch_component()
      local branch = current_tab_branch()
      if branch == "" then
        return ""
      end

      return " " .. branch
    end

    vim.api.nvim_create_autocmd({ "DirChanged", "FocusGained", "ShellCmdPost", "TermClose" }, {
      group = vim.api.nvim_create_augroup("LualineBranchCache", { clear = true }),
      callback = function()
        branch_cache = {}
        branch_requests = {}
      end,
    })

    local function project_name_for(cwd)
      local local_config = require("config.local")
      if type(local_config.project_name) == "function" then
        local name = local_config.project_name(cwd)
        if name then
          return name
        end
      end

      return vim.fn.fnamemodify(cwd, ":t")
    end

    local function project_label()
      local cwd = current_tab_cwd()
      if cwd == "" then
        return ""
      end
      return project_name_for(cwd)
    end

    local function tab_label(_, tab)
      local tabnr = tab.tabnr
      local buflist = vim.fn.tabpagebuflist(tabnr)
      local winnr = vim.fn.tabpagewinnr(tabnr)
      local bufnr = buflist[winnr]
      local bufname = vim.api.nvim_buf_get_name(bufnr)
      return bufname ~= "" and vim.fn.fnamemodify(bufname, ":t") or "[No Name]"
    end

    lualine.setup({
      options = {
        theme = "vscode",
        component_separators = { left = "", right = "" },
        section_separators = { left = "", right = "" },
      },
      tabline = {
        lualine_a = {
          {
            "tabs",
            mode = 2,
            max_length = function()
              return vim.o.columns
            end,
            fmt = tab_label,
            section_separators = { left = "", right = "" },
            component_separators = { left = "│", right = "" },
          },
        },
      },
      sections = {
        lualine_a = {},
        lualine_b = { branch_component },
        lualine_c = {
          project_label,
          { "filename", path = 1 },
        },
        lualine_x = {},
        lualine_y = {},
        lualine_z = { "location" },
      },
    })
  end,
}
