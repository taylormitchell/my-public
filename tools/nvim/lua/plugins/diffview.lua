local function diff_windows_in_tab()
  local wins = {}

  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.wo[win].diff then
      table.insert(wins, win)
    end
  end

  return wins
end

local function current_tab_cwd()
  return vim.fn.getcwd(-1, vim.api.nvim_tabpage_get_number(0))
end

local function run_command_result(cmd, cwd)
  if vim.fn.executable(cmd[1]) == 0 then
    return nil
  end

  return vim.system(cmd, { cwd = cwd, text = true }):wait()
end

local function run_command(cmd, cwd)
  local result = run_command_result(cmd, cwd)
  if not result or result.code ~= 0 then
    return nil
  end

  return vim.split(result.stdout, '\n', { plain = true, trimempty = true })
end

local function first_line(cmd, cwd)
  local output = run_command(cmd, cwd)
  if not output or not output[1] or output[1] == '' then
    return nil
  end

  return output[1]
end

local function remote_ref(remote, branch)
  return remote .. '/' .. branch
end

local function resolve_ref(ref, cwd, preferred_remote, allow_local)
  if preferred_remote then
    local preferred_ref = remote_ref(preferred_remote, ref)
    if first_line({ 'git', 'rev-parse', '--verify', '--quiet', preferred_ref }, cwd) then
      return preferred_ref
    end
  end

  if allow_local and first_line({ 'git', 'rev-parse', '--verify', '--quiet', ref }, cwd) then
    return ref
  end

  return nil
end

local function has_remote(cwd, remote)
  return first_line({ 'git', 'remote', 'get-url', remote }, cwd) ~= nil
end

local function github_remote(cwd)
  if has_remote(cwd, 'github') then
    return 'github'
  end

  local origin = first_line({ 'git', 'remote', 'get-url', 'origin' }, cwd)
  if origin and origin:match('github%.com') then
    return 'origin'
  end

  return nil
end

local function current_pr_base_branch(cwd)
  local current_branch = first_line({ 'git', 'branch', '--show-current' }, cwd)
  if not current_branch then
    return nil, nil, false
  end

  local remote = github_remote(cwd)
  if not remote then
    return nil, nil, false
  end

  local result = run_command_result({ 'gh', 'pr', 'list', '--head', current_branch, '--json', 'baseRefName', '--limit', '2' }, cwd)
  if not result or result.code ~= 0 then
    vim.notify('Could not query GitHub PRs for the current branch', vim.log.levels.ERROR)
    return nil, nil, true
  end

  local ok, prs = pcall(vim.json.decode, result.stdout)
  if not ok or not prs or #prs > 1 then
    vim.notify('GitHub returned an ambiguous PR result for the current branch', vim.log.levels.ERROR)
    return nil, nil, true
  end
  if #prs == 1 and prs[1].baseRefName and prs[1].baseRefName ~= '' then
    return prs[1].baseRefName, remote, false, false
  end

  return nil, nil, false
end

local function current_stack_parent(cwd)
  for _, line in ipairs(run_command({ 'gt', 'branch', 'info' }, cwd) or {}) do
    local parent = line:match('^Parent:%s*(%S+)')
    if parent then
      local remote = github_remote(cwd)
      if not remote then
        vim.notify('Could not resolve a GitHub remote for the Graphite stack', vim.log.levels.ERROR)
        return nil, nil, true, false
      end
      return parent, remote, false, true
    end
  end

  return nil, nil, false
end

local function review_refs(cwd)
  local base_branch, remote, failed, allow_local = current_pr_base_branch(cwd)
  if failed then
    return nil, nil
  end
  if not base_branch then
    base_branch, remote, failed, allow_local = current_stack_parent(cwd)
    if failed then
      return nil, nil
    end
  end

  base_branch = base_branch or 'main'
  remote = remote or 'origin'
  local base_ref = resolve_ref(base_branch, cwd, remote, allow_local)
  if not base_ref then
    vim.notify('Could not resolve review base: ' .. base_branch, vim.log.levels.ERROR)
    return nil, nil
  end

  return base_ref, 'HEAD'
end

local function diffopt_items()
  return vim.split(vim.api.nvim_get_option_value('diffopt', { scope = 'global' }), ',', {
    plain = true,
    trimempty = true,
  })
end

local function current_diff_context()
  local wins = diff_windows_in_tab()
  if #wins == 0 then
    return nil
  end

  for _, item in ipairs(diffopt_items()) do
    local context = item:match('^context:(%d+)$')
    if context then
      return tonumber(context)
    end
  end

  return 6
end

local function set_diff_context(context)
  local wins = diff_windows_in_tab()

  if #wins == 0 then
    vim.notify('No diff windows in current tab', vim.log.levels.WARN)
    return
  end

  local items = {}
  for _, item in ipairs(diffopt_items()) do
    if not item:match('^context:%d+$') then
      table.insert(items, item)
    end
  end

  table.insert(items, 'context:' .. math.max(0, context))

  local value = table.concat(items, ',')
  vim.api.nvim_set_option_value('diffopt', value, { scope = 'global' })

  for _, win in ipairs(wins) do
    vim.api.nvim_win_call(win, function()
      vim.cmd('diffupdate')
    end)
  end

  vim.notify('Diff context: ' .. math.max(0, context))
end

local function adjust_diff_context(delta)
  local context = current_diff_context()

  if context == nil then
    vim.notify('No diff windows in current tab', vim.log.levels.WARN)
    return
  end

  set_diff_context(context + delta)
end

local function open_diffview(args, layout)
  if not layout then
    vim.cmd.DiffviewOpen({ args = args })
    return
  end

  local config = require('diffview.config').get_config()
  local previous_layout = config.view.default.layout
  config.view.default.layout = layout
  vim.cmd.DiffviewOpen({ args = args })
  config.view.default.layout = previous_layout
end

local function branch_review_args(imply_local)
  local cwd = current_tab_cwd()
  local base_ref, head_ref = review_refs(cwd)

  if not base_ref or not head_ref then
    vim.notify('Could not determine a resolvable review base', vim.log.levels.ERROR)
    return nil
  end

  local args = { ('-C%s'):format(cwd), base_ref .. '...' .. head_ref }
  if imply_local then
    table.insert(args, '--imply-local')
  end

  return args
end

local function open_branch_review(imply_local)
  local args = branch_review_args(imply_local)
  if args then
    open_diffview(args)
  end
end

local function open_local_changes()
  vim.cmd.DiffviewOpen()
end

return {
  'sindrets/diffview.nvim',
  cmd = {
    'DiffviewOpen',
    'DiffviewFileHistory',
    'DiffviewClose',
    'DiffviewFocusFiles',
    'DiffviewToggleFiles',
  },
  dependencies = {
    'nvim-lua/plenary.nvim',
  },
  init = function()
    vim.api.nvim_create_user_command('DiffviewPr', function()
      open_branch_review(false)
    end, { desc = 'Review PR diff', force = true })

    vim.api.nvim_create_user_command('DiffviewPrLocal', function()
      open_branch_review(true)
    end, { desc = 'Review PR diff plus local changes', force = true })

    vim.api.nvim_create_user_command('DiffviewLocal', open_local_changes, { desc = 'Review local changes', force = true })
  end,
  keys = {
    {
      '<leader>gd',
      '<cmd>DiffviewPr<CR>',
      desc = 'Review PR diff',
    },
    {
      '<leader>gD',
      '<cmd>DiffviewPrLocal<CR>',
      desc = 'Review PR diff plus local',
    },
    {
      '<leader>gc',
      '<cmd>DiffviewClose<CR>',
      desc = 'Close branch review',
    },
    {
      '<leader>gf',
      '<cmd>DiffviewFileHistory %<CR>',
      desc = 'File history (current)',
    },
    {
      '<leader>gF',
      '<cmd>DiffviewFileHistory<CR>',
      desc = 'File history (repo)',
    },
    {
      '<leader>gw',
      '<cmd>DiffviewOpen<CR>',
      desc = 'Review working tree changes',
    },
    {
      '<leader>gl',
      '<cmd>DiffviewLocal<CR>',
      desc = 'Review local changes',
    },
    {
      '<leader>g+',
      function()
        adjust_diff_context(3)
      end,
      desc = 'Increase diff context',
    },
    {
      '<leader>g-',
      function()
        adjust_diff_context(-3)
      end,
      desc = 'Decrease diff context',
    },
  },
  opts = {
    enhanced_diff_hl = true,
    use_icons = true,
    view = {
      default = {
        layout = 'diff2_horizontal',
        winbar_info = true,
        disable_diagnostics = false,
      },
      file_history = {
        winbar_info = true,
        disable_diagnostics = false,
      },
    },
  },
}
