local directory = vim.fn.stdpath("config") .. "-local"
local entry = directory .. "/init.lua"

if not vim.uv.fs_stat(entry) then
  return {}
end

vim.opt.rtp:append(directory)
local ok, config = pcall(dofile, entry)
if not ok or type(config) ~= "table" then
  vim.notify("Could not load optional Neovim config: " .. entry, vim.log.levels.WARN)
  return {}
end
config.directory = directory
return config
