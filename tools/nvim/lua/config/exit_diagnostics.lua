local log_path = vim.fn.stdpath("state") .. "/exit.log"

local function append(event, args)
  local stat = vim.uv.fs_stat(log_path)
  if stat and stat.size > 1024 * 1024 then
    vim.uv.fs_rename(log_path, log_path .. ".1")
  end
  local file = io.open(log_path, "a")
  if not file then
    return
  end

  local context = {
    event = event,
    match = args and args.match or nil,
    time = os.date("!%Y-%m-%dT%H:%M:%SZ"),
    pid = vim.fn.getpid(),
    dying = vim.v.dying,
    exiting = vim.v.exiting,
    mode = vim.api.nvim_get_mode().mode,
    cwd = vim.fn.getcwd(),
    file = vim.api.nvim_buf_get_name(0),
    filetype = vim.bo.filetype,
    buftype = vim.bo.buftype,
    tabs = #vim.api.nvim_list_tabpages(),
    windows = #vim.api.nvim_list_wins(),
    command_hash = vim.fn.sha256(vim.fn.histget("cmd", -1)),
    stack = debug.traceback("", 2),
  }

  file:write(vim.json.encode(context), "\n")
  file:close()
  vim.uv.fs_chmod(log_path, 384)
end

local group = vim.api.nvim_create_augroup("exit_diagnostics", { clear = true })

for _, event in ipairs({ "QuitPre", "ExitPre", "VimLeavePre" }) do
  vim.api.nvim_create_autocmd(event, {
    group = group,
    callback = function(args)
      append(event, args)
    end,
  })
end

for _, event in ipairs({ "TabNew", "TabClosed" }) do
  vim.api.nvim_create_autocmd(event, {
    group = group,
    callback = function(args)
      append(event, args)
    end,
  })
end

vim.api.nvim_create_autocmd("User", {
  group = group,
  pattern = "Diffview*",
  callback = function(args)
    append("User:" .. args.match, args)
  end,
})
