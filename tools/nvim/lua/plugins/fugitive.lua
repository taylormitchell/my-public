return {
  'tpope/vim-fugitive',
  cmd = {
    'Git',
    'G',
    'Gclog',
    'Gedit',
    'Gvdiffsplit',
  },
  keys = {
    {
      '<leader>gh',
      '<cmd>0Gclog<CR>',
      desc = 'File history (Fugitive)',
    },
  },
}
