local M = {}
local path = vim.fn.stdpath("state") .. "/recent-lsp-projects.json"
local explicit = false

local function recent()
  local file = io.open(path, "r")
  if not file then
    return {}
  end
  local text = file:read(32768)
  file:close()
  local ok, data = pcall(vim.json.decode, text or "")
  if not ok or type(data) ~= "table" then
    return {}
  end
  return vim.tbl_filter(function(item)
    return type(item) == "table" and type(item.file) == "string" and type(item.root) == "string" and type(item.filetype) == "string"
  end, data)
end

function M.warm(file)
  file = vim.fn.fnamemodify(vim.fn.expand(file), ":p")
  if vim.fn.filereadable(file) ~= 1 then
    vim.notify("Cannot prewarm: file is unavailable", vim.log.levels.WARN)
    return
  end
  local bufnr = vim.fn.bufadd(file)
  vim.fn.bufload(bufnr)
  require("config.lsp_diagnostics").record("prewarm-requested", { file = file, filetype = vim.bo[bufnr].filetype })
end

function M.last(typescript_only)
  local cwd = vim.fn.getcwd()
  local repository = vim.fs.root(cwd, { ".git" })
  for _, item in ipairs(recent()) do
    local matches = cwd == item.root or cwd:sub(1, #item.root + 1) == item.root .. "/"
      or (cwd == repository and item.root:sub(1, #cwd + 1) == cwd .. "/")
    local typescript = item.filetype == "typescript" or item.filetype == "typescriptreact" or item.filetype == "javascript" or item.filetype == "javascriptreact"
    if matches and (not typescript_only or typescript) and vim.fn.filereadable(item.file) == 1 then
      M.warm(item.file)
      return
    end
  end
end

function M.setup()
  vim.api.nvim_create_user_command("LspWarm", function(opts)
    explicit = true
    M.warm(opts.args)
  end, { nargs = 1, complete = "file", desc = "Prewarm an exact project/worktree file in a hidden buffer" })
  vim.api.nvim_create_user_command("LspWarmLast", function()
    explicit = true
    M.last(false)
  end, { desc = "Prewarm last project matching this directory" })
  vim.api.nvim_create_autocmd("LspAttach", {
    group = vim.api.nvim_create_augroup("RecentLspProjects", { clear = true }),
    callback = function(ev)
      local client = vim.lsp.get_client_by_id(ev.data.client_id)
      local file = vim.api.nvim_buf_get_name(ev.buf)
      local filetype = vim.bo[ev.buf].filetype
      local supported = filetype == "ruby" or filetype == "typescript" or filetype == "typescriptreact" or filetype == "javascript" or filetype == "javascriptreact"
      if not supported or not client or not client.config.root_dir or not vim.uri_from_bufnr(ev.buf):match("^file://") then
        return
      end
      local data = vim.tbl_filter(function(item) return item.root ~= client.config.root_dir end, recent())
      table.insert(data, 1, { file = file, root = client.config.root_dir, filetype = filetype })
      while #data > 10 do
        table.remove(data)
      end
      local handle = io.open(path, "w")
      if handle then
        handle:write(vim.json.encode(data))
        handle:close()
        vim.uv.fs_chmod(path, 384)
      end
    end,
  })
  vim.api.nvim_create_autocmd("VimEnter", {
    once = true,
    callback = function()
      if vim.fn.argc() == 0 and vim.g.lsp_prewarm ~= false and not explicit then
        vim.schedule(function()
          if not explicit then M.last(true) end
        end)
      end
    end,
  })
end

return M
