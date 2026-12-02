local keymap = vim.keymap

-- Clear search highlights
keymap.set("n", "<leader>nh", ":nohl<CR>", { desc = "Clear search highlights" })

-- Window management (matching tmux: | for vertical, - for horizontal)
keymap.set("n", "<leader>|", "<C-w>v", { desc = "Split window vertically" })
keymap.set("n", "<leader>-", "<C-w>s", { desc = "Split window horizontally" })
keymap.set("n", "<leader>,", "<cmd>vertical resize -5<CR>", { desc = "Shrink window width" })
keymap.set("n", "<leader>.", "<cmd>vertical resize +5<CR>", { desc = "Grow window width" })
keymap.set("n", "<leader>se", "<C-w>=", { desc = "Make splits equal size" })
keymap.set("n", "<leader>x", "<cmd>close<CR>", { desc = "Close current split" })

keymap.set("n", "<leader>eq", function()
  if not vim.env.TMUX_PANE then
    return
  end
  local helper = vim.fn.resolve(vim.fn.stdpath("config")) .. "/../terminal/editor-pane"
  if vim.fn.executable(helper) == 1 then
    local result = vim.system({ "tmux", "show-options", "-pqv", "-t", vim.env.TMUX_PANE, "@editor_home" }, { text = true }):wait()
    if vim.trim(result.stdout or "") == "" then
      vim.notify("Use tmux prefix e to open a persistent editor pane first.")
      return
    end
    vim.system({ helper, "hide", vim.env.TMUX_PANE })
  end
end, { desc = "Hide managed editor pane (keep LSPs warm)" })

-- Navigate between windows (leader+w+direction to avoid conflict with global bindings)
keymap.set("n", "<leader>wh", "<C-w>h", { desc = "Move to left window" })
keymap.set("n", "<leader>wj", "<C-w>j", { desc = "Move to bottom window" })
keymap.set("n", "<leader>wk", "<C-w>k", { desc = "Move to top window" })
keymap.set("n", "<leader>wl", "<C-w>l", { desc = "Move to right window" })

-- Tabs
local function close_tab()
  if #vim.api.nvim_list_tabpages() == 1 then
    vim.cmd.enew()
  else
    vim.cmd.tabclose()
  end
end

keymap.set("n", "<leader>to", "<cmd>tabnew<CR>", { desc = "Open new tab" })
keymap.set("n", "<leader>tx", close_tab, { desc = "Close current tab" })
keymap.set("n", "<leader>tn", "<cmd>tabn<CR>", { desc = "Go to next tab" })
keymap.set("n", "<leader>tp", "<cmd>tabp<CR>", { desc = "Go to previous tab" })

-- File explorer
keymap.set("n", "<leader>e", "<cmd>Neotree filesystem reveal left toggle<CR>", { desc = "Toggle file explorer" })

-- Better indenting
keymap.set("v", "<", "<gv")
keymap.set("v", ">", ">gv")

-- Move lines up and down
keymap.set("n", "<A-j>", ":m .+1<CR>==", { desc = "Move line down" })
keymap.set("n", "<A-k>", ":m .-2<CR>==", { desc = "Move line up" })
keymap.set("v", "<A-j>", ":m '>+1<CR>gv=gv", { desc = "Move selection down" })
keymap.set("v", "<A-k>", ":m '<-2<CR>gv=gv", { desc = "Move selection up" })

-- Better paste
keymap.set("v", "p", '"_dP')

-- Folding
keymap.set("n", "za", "za", { desc = "Toggle fold" })
keymap.set("n", "zM", "zM", { desc = "Close all folds" })
keymap.set("n", "zR", "zR", { desc = "Open all folds" })

-- Comment toggle (Cmd+/ on macOS)
keymap.set("n", "<D-/>", "<cmd>lua require('Comment.api').toggle.linewise.current()<CR>", { desc = "Toggle comment line" })
keymap.set("v", "<D-/>", "<esc><cmd>lua require('Comment.api').toggle.linewise(vim.fn.visualmode())<CR>", { desc = "Toggle comment selection" })
keymap.set("i", "<D-/>", "<esc><cmd>lua require('Comment.api').toggle.linewise.current()<CR>i", { desc = "Toggle comment line" })

-- Copy code references and links
local function run_git(cwd, args)
  local out = vim.fn.systemlist(vim.list_extend({ 'git', '-C', cwd }, args))
  if vim.v.shell_error ~= 0 or not out[1] then
    return nil
  end
  return out[1]
end

local function normalize_remote(remote)
  if not remote then
    return nil
  end

  remote = remote:gsub('%.git$', '')

  local host, path = remote:match('^git@([^:]+):(.+)$')
  if host and path then
    return ('https://%s/%s'):format(host, path)
  end

  host, path = remote:match('^ssh://git@([^/]+)/(.+)$')
  if host and path then
    return ('https://%s/%s'):format(host, path)
  end

  host, path = remote:match('^https://([^/]+)/(.+)$')
  if host and path then
    return ('https://%s/%s'):format(host, path)
  end

  host, path = remote:match('^http://([^/]+)/(.+)$')
  if host and path then
    return ('https://%s/%s'):format(host, path)
  end

  return nil
end

local function github_base_url(git_root)
  for _, remote_name in ipairs({ 'github', 'origin' }) do
    local remote = run_git(git_root, { 'config', '--get', 'remote.' .. remote_name .. '.url' })
    local base_url = normalize_remote(remote)
    if base_url and base_url:match('^https://github%.com/') then
      return base_url
    end
  end

  return nil
end

local function file_exists(path)
  local stat = vim.loop.fs_stat(path)
  return stat and stat.type == 'file'
end

local function current_tab_cwd()
  return vim.fn.getcwd(-1, vim.api.nvim_tabpage_get_number(0))
end

local function path_roots()
  local roots = {}
  local seen = {}

  local function add(path)
    if path and path ~= '' and not seen[path] then
      seen[path] = true
      table.insert(roots, path)
    end
  end

  local tab_cwd = current_tab_cwd()
  local cwd = vim.fn.getcwd()

  add(tab_cwd)
  add(cwd)
  add(run_git(tab_cwd, { 'rev-parse', '--show-toplevel' }))
  add(run_git(cwd, { 'rev-parse', '--show-toplevel' }))

  return roots
end

local function recover_file_from_buffer_name(name)
  if name == '' then
    return nil
  end

  if name:match('^file://') then
    local ok, path = pcall(vim.uri_to_fname, name)
    if ok and file_exists(path) then
      return path
    end
  end

  if not name:match('^%w[%w+.-]*://') and file_exists(name) then
    return name
  end

  local embedded_path = name:match('^%w[%w+.-]*://(/.*)$')
  if embedded_path and file_exists(embedded_path) then
    return embedded_path
  end

  local normalized = name:gsub('^%w[%w+.-]*:///*', '')
  local segments = {}
  for segment in normalized:gmatch('[^/]+') do
    table.insert(segments, segment)
  end

  for i = 1, #segments do
    local suffix = table.concat(segments, '/', i)
    for _, root in ipairs(path_roots()) do
      local candidate = root .. '/' .. suffix
      if file_exists(candidate) then
        return candidate
      end
    end
  end

  return nil
end

local function get_file_context()
  local file = recover_file_from_buffer_name(vim.api.nvim_buf_get_name(0))
  if not file then
    return nil, 'No file in current buffer'
  end

  local cwd = vim.fn.fnamemodify(file, ':h')
  local git_root = run_git(cwd, { 'rev-parse', '--show-toplevel' })
  local workspace = git_root or vim.fn.getcwd()
  local rel_path

  if git_root then
    rel_path = file:gsub('^' .. vim.pesc(git_root .. '/'), '')
  else
    if file == workspace then
      rel_path = '.'
    elseif file:sub(1, #workspace + 1) == workspace .. '/' then
      rel_path = file:sub(#workspace + 2)
    else
      rel_path = vim.fn.fnamemodify(file, ':.')
    end
  end

  return {
    absolute_path = file,
    git_root = git_root,
    relative_path = rel_path,
    workspace = workspace,
  }
end

local function get_line_range()
  local mode = vim.fn.mode()
  if mode == 'v' or mode == 'V' or mode == '\22' then
    local start_line = vim.fn.getpos('v')[2]
    local end_line = vim.api.nvim_win_get_cursor(0)[1]
    if start_line > end_line then
      start_line, end_line = end_line, start_line
    end
    return start_line, end_line
  end

  local line = vim.api.nvim_win_get_cursor(0)[1]
  return line, line
end

local function get_selected_text()
  local mode = vim.fn.mode()
  if mode ~= 'v' and mode ~= 'V' and mode ~= '\22' then
    return nil
  end

  local start_pos = vim.fn.getpos('v')
  local end_pos = vim.fn.getpos('.')
  local start_line, start_col = start_pos[2], start_pos[3]
  local end_line, end_col = end_pos[2], end_pos[3]

  if start_line > end_line or (start_line == end_line and start_col > end_col) then
    start_line, end_line = end_line, start_line
    start_col, end_col = end_col, start_col
  end

  if mode == 'V' or mode == '\22' then
    return table.concat(vim.api.nvim_buf_get_lines(0, start_line - 1, end_line, false), '\n')
  end

  return table.concat(vim.api.nvim_buf_get_text(0, start_line - 1, start_col - 1, end_line - 1, end_col, {}), '\n')
end

local function shorten_home_path(path)
  local home = vim.loop.os_homedir()
  if not home or home == '' then
    return path
  end

  if path == home then
    return '~'
  end

  if path:sub(1, #home + 1) == home .. '/' then
    return '~' .. path:sub(#home + 1)
  end

  return path
end

local function set_clipboard(text, message)
  vim.fn.setreg('+', text)
  vim.fn.setreg('"', text)
  vim.notify(message or ('Copied: ' .. text))
end

local function trim_ref_token(token)
  token = token:gsub("^[`\"'({%[]+", '')
  token = token:gsub("[`\"',.;:)}%]]+$", '')
  return token
end

local function parse_ref_token(token)
  local path, line, col = token:match('^(.-):(%d+):(%d+)$')
  if path then
    return { path = path, line = tonumber(line), col = tonumber(col) }
  end

  path, line = token:match('^(.-):(%d+)%-%d+$')
  if path then
    return { path = path, line = tonumber(line), col = 1 }
  end

  path, line = token:match('^(.-):(%d+)$')
  if path then
    return { path = path, line = tonumber(line), col = 1 }
  end

  path, line = token:match('^(.-)#L(%d+)%-%d+$')
  if path then
    return { path = path, line = tonumber(line), col = 1 }
  end

  path, line = token:match('^(.-)#L(%d+)$')
  if path then
    return { path = path, line = tonumber(line), col = 1 }
  end

  if token:match('^~/') or token:match('^/') or token:match('^%.?%.?/') or token:match('/') then
    return { path = token, line = 1, col = 1 }
  end

  return nil
end

local function parse_ref_text(text)
  for token in text:gmatch('%S+') do
    local ref = parse_ref_token(trim_ref_token(token))
    if ref then
      return ref
    end
  end

  return nil
end

local function add_candidate(candidates, seen, path)
  if not path or path == '' or seen[path] then
    return
  end

  seen[path] = true
  table.insert(candidates, path)
end

local function resolve_ref_path(path)
  local expanded = vim.fn.expand(path)
  local candidates = {}
  local seen = {}

  if vim.fn.fnamemodify(expanded, ':p') == expanded then
    add_candidate(candidates, seen, expanded)
  else
    local cwd = vim.fn.getcwd()
    local cwd_git_root = run_git(cwd, { 'rev-parse', '--show-toplevel' })
    local file = vim.api.nvim_buf_get_name(0)
    local file_dir = file ~= '' and vim.fn.fnamemodify(file, ':h') or nil
    local file_git_root = file_dir and run_git(file_dir, { 'rev-parse', '--show-toplevel' }) or nil

    add_candidate(candidates, seen, vim.fn.fnamemodify(expanded, ':p'))
    add_candidate(candidates, seen, cwd .. '/' .. expanded)
    if cwd_git_root then
      add_candidate(candidates, seen, cwd_git_root .. '/' .. expanded)
    end
    if file_git_root then
      add_candidate(candidates, seen, file_git_root .. '/' .. expanded)
    end
  end

  for _, candidate in ipairs(candidates) do
    if vim.loop.fs_stat(candidate) then
      return candidate
    end
  end

  return nil
end

local function open_ref(input)
  local text = input
  if not text or text == '' then
    text = vim.fn.getreg('+')
    if text == '' then
      text = vim.fn.getreg('"')
    end
  end

  if text == '' then
    vim.notify('Clipboard is empty', vim.log.levels.ERROR)
    return
  end

  local ref = parse_ref_text(text)
  if not ref then
    vim.notify('No file reference found', vim.log.levels.ERROR)
    return
  end

  local resolved_path = resolve_ref_path(ref.path)
  if not resolved_path then
    vim.notify('Could not resolve path: ' .. ref.path, vim.log.levels.ERROR)
    return
  end

  vim.cmd('edit ' .. vim.fn.fnameescape(resolved_path))
  vim.api.nvim_win_set_cursor(0, { ref.line, math.max((ref.col or 1) - 1, 0) })
end

vim.api.nvim_create_user_command('OpenRef', function(opts)
  open_ref(table.concat(opts.fargs, ' '))
end, { nargs = '*', desc = 'Open file reference from argument or clipboard' })

local function format_line_ref(path, start_line, end_line)
  if start_line == end_line then
    return ('%s:%d'):format(path, start_line)
  end
  return ('%s:%d-%d'):format(path, start_line, end_line)
end

local function copy_relative_path_with_lines()
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  local start_line, end_line = get_line_range()
  set_clipboard(format_line_ref(ctx.relative_path, start_line, end_line))
end

local function escape_xml_attribute(value)
  return value:gsub('&', '&amp;'):gsub('"', '&quot;'):gsub('<', '&lt;'):gsub('>', '&gt;')
end

local function get_tmux_context()
  if not vim.env.TMUX or not vim.env.TMUX_PANE or vim.fn.executable('tmux') ~= 1 then
    return nil
  end

  local result = vim.system({
    'tmux',
    'display-message',
    '-p',
    '-t',
    vim.env.TMUX_PANE,
    '#{session_name}:#{window_index}:#{window_name}.#{pane_index}',
  }, { text = true }):wait()
  local context = vim.trim(result.stdout or '')

  if result.code ~= 0 or context == '' then
    return nil
  end

  return context
end

local function format_snippet(ctx, start_line, end_line, text)
  local lines = tostring(start_line)
  if start_line ~= end_line then
    lines = ('%d-%d'):format(start_line, end_line)
  end

  local attributes = {
    ('workspace="%s"'):format(escape_xml_attribute(ctx.workspace)),
    ('path="%s"'):format(escape_xml_attribute(ctx.relative_path)),
    ('lines="%s"'):format(lines),
  }
  local tmux = get_tmux_context()
  if tmux then
    table.insert(attributes, ('tmux="%s"'):format(escape_xml_attribute(tmux)))
  end

  return ('<snippet %s>\n%s\n</snippet>'):format(table.concat(attributes, ' '), text)
end

local function copy_snippet()
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  local start_line, end_line = get_line_range()
  local ref = format_line_ref(ctx.relative_path, start_line, end_line)
  local selected_text = get_selected_text()

  if selected_text and selected_text ~= '' then
    set_clipboard(format_snippet(ctx, start_line, end_line, selected_text), 'Copied snippet: ' .. ref)
    return
  end

  set_clipboard(ref)
end

local function copy_relative_path()
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  set_clipboard(ctx.relative_path)
end

local function copy_relative_directory()
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  set_clipboard(vim.fn.fnamemodify(ctx.relative_path, ':h'))
end

local function copy_absolute_path_with_lines()
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  local start_line, end_line = get_line_range()
  set_clipboard(format_line_ref(shorten_home_path(ctx.absolute_path), start_line, end_line))
end

local function copy_absolute_path()
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  set_clipboard(shorten_home_path(ctx.absolute_path))
end

local function copy_github_link(ref_kind)
  local ctx, err = get_file_context()
  if not ctx then
    vim.notify(err, vim.log.levels.ERROR)
    return
  end

  local base_url = github_base_url(ctx.git_root)
  if not base_url then
    vim.notify('Could not determine GitHub URL', vim.log.levels.ERROR)
    return
  end

  local ref
  if ref_kind == 'permalink' then
    ref = run_git(ctx.git_root, { 'rev-parse', 'HEAD' })
  else
    ref = 'main'
  end

  if not ref then
    vim.notify('Could not determine git ref', vim.log.levels.ERROR)
    return
  end

  local start_line, end_line = get_line_range()
  local anchor = ('#L%d'):format(start_line)
  if start_line ~= end_line then
    anchor = ('#L%d-L%d'):format(start_line, end_line)
  end

  local url = ('%s/blob/%s/%s%s'):format(base_url, ref, ctx.relative_path, anchor)
  set_clipboard(url)
end

vim.api.nvim_create_user_command('CopyGithubMainLink', function()
  copy_github_link('main')
end, { desc = 'Copy GitHub link on main' })

vim.api.nvim_create_user_command('CopyGithubPermalink', function()
  copy_github_link('permalink')
end, { desc = 'Copy GitHub permalink at HEAD' })

keymap.set('n', '<leader>yp', copy_relative_path, { desc = 'Yank relative path' })
keymap.set('n', '<leader>yd', copy_relative_directory, { desc = 'Yank relative directory' })
keymap.set('n', '<leader>yP', copy_absolute_path, { desc = 'Yank absolute path' })
keymap.set({ 'n', 'x' }, '<leader>yl', copy_relative_path_with_lines, { desc = 'Yank relative path with lines' })
keymap.set({ 'n', 'x' }, '<leader>yL', copy_absolute_path_with_lines, { desc = 'Yank absolute path with lines' })
keymap.set({ 'n', 'x' }, '<leader>ys', copy_snippet, { desc = 'Yank snippet with path and lines' })
keymap.set('n', '<leader>jp', function()
  open_ref()
end, { desc = 'Jump to path from clipboard' })
keymap.set({ 'n', 'x' }, '<leader>yg', function()
  copy_github_link('main')
end, { desc = 'Yank GitHub link on main' })
keymap.set({ 'n', 'x' }, '<leader>yG', function()
  copy_github_link('permalink')
end, { desc = 'Yank GitHub permalink' })
