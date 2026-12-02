return {
  'aimdevlee/herdr-nvim-nav',
  lazy = false,
  dependencies = { 'christoomey/vim-tmux-navigator' },
  config = function()
    require('herdr-nvim-nav').setup({
      keymaps = {
        left = { '<C-S-h>' },
        down = { '<C-S-j>' },
        up = { '<C-S-k>' },
        right = { '<C-S-l>' },
      },
    })

    vim.keymap.set('n', '<C-\\>', '<cmd><C-U>TmuxNavigatePrevious<CR>', { desc = 'Navigate previous pane' })
  end,
}
