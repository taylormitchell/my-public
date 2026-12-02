local M = {}
local path = vim.fn.stdpath("state") .. "/lsp-context.jsonl"
local recent = {}
local clients_by_id = {}
local started = false
local metadata_keys = {}
local fields_path = vim.api.nvim_get_runtime_file("lsp-context-fields.json", false)[1]
local fields_file = fields_path and io.open(fields_path, "r")
if fields_file then
  local ok, fields = pcall(vim.json.decode, fields_file:read("*a"))
  fields_file:close()
  if ok and type(fields) == "table" and type(fields.metadata) == "table" then
    for _, key in ipairs(fields.metadata) do
      if type(key) == "string" then metadata_keys[key] = true end
    end
  end
end

function M.record(event, data)
  if vim.in_fast_event() then
    vim.schedule(function() M.record(event, data) end)
    return
  end
  local stat = vim.uv.fs_stat(path)
  if stat and stat.size > 1024 * 1024 then
    vim.uv.fs_rename(path, path .. ".1")
  end
  local file = io.open(path, "a")
  if not file then
    return
  end
  local entry = {
    event = event,
    time = os.date("!%Y-%m-%dT%H:%M:%SZ"),
    pid = vim.fn.getpid(),
    cwd = vim.fn.getcwd(),
  }
  for key, value in pairs(data or {}) do
    if metadata_keys[key] then
      entry[key] = value
    end
  end
  local ok, encoded = pcall(vim.json.encode, entry)
  if ok then
    file:write(encoded, "\n")
  end
  file:close()
  vim.uv.fs_chmod(path, 384)
end

function M.context(bufnr)
  local clients = {}
  for _, client in ipairs(vim.lsp.get_clients({ bufnr = bufnr })) do
    clients[#clients + 1] = {
      id = client.id,
      name = client.name,
      root = client.config.root_dir,
      initialized = client.initialized,
      definition = client:supports_method("textDocument/definition", bufnr),
      hover = client:supports_method("textDocument/hover", bufnr),
      type_definition = client:supports_method("textDocument/typeDefinition", bufnr),
      signature_help = client:supports_method("textDocument/signatureHelp", bufnr),
    }
  end
  return {
    file = vim.api.nvim_buf_get_name(bufnr),
    filetype = vim.bo[bufnr].filetype,
    buftype = vim.bo[bufnr].buftype,
    clients = clients,
  }
end

function M.setup()
  if started then
    return
  end
  started = true
  vim.lsp.config("*", {
    on_init = function(client)
      clients_by_id[client.id] = { client_id = client.id, client = client.name, root = client.config.root_dir }
      M.record("server-init", clients_by_id[client.id])
    end,
    on_exit = function(code, signal, id)
      local context = clients_by_id[id] or { client_id = id }
      context.exit_code = code
      context.signal = signal
      M.record("server-exit", context)
      clients_by_id[id] = nil
    end,
  })
  local group = vim.api.nvim_create_augroup("LspContextDiagnostics", { clear = true })
  local notify = vim.notify
  vim.notify = function(message, level, opts)
    if vim.in_fast_event() then
      vim.schedule(function() vim.notify(message, level, opts) end)
      return
    end
    if type(message) == "string" and (level or 0) >= vim.log.levels.WARN then
      local hash = vim.fn.sha256(message)
      local now = os.time()
      if not recent[hash] or now - recent[hash] > 60 then
        recent[hash] = now
        if vim.tbl_count(recent) > 100 then
          recent = { [hash] = now }
        end
        local context = M.context(vim.api.nvim_get_current_buf())
        context.level = level
        context.message_hash = hash
        M.record("notification", context)
      end
    end
    return notify(message, level, opts)
  end

  vim.api.nvim_create_autocmd({ "LspAttach", "LspDetach" }, {
    group = group,
    callback = function(ev)
      local client = vim.lsp.get_client_by_id(ev.data.client_id)
      local context = M.context(ev.buf)
      context.client_id = ev.data.client_id
      context.client = client and client.name
      context.root = client and client.config.root_dir
      M.record(ev.event, context)
      if ev.event ~= "LspAttach" or not client or client._context_instrumented then
        return
      end
      client._context_instrumented = true
      clients_by_id[client.id] = { client_id = client.id, client = client.name, root = client.config.root_dir }
      local request = client.rpc.request
      client.rpc.request = function(method, params, callback, notify_reply)
        local tracked = method == "textDocument/definition" or method == "textDocument/typeDefinition"
          or method == "textDocument/hover" or method == "textDocument/signatureHelp" or method == "workspace/executeCommand"
        if not tracked then
          return request(method, params, callback, notify_reply)
        end
        local start = vim.uv.hrtime()
        local bufnr = vim.api.nvim_get_current_buf()
        local uri = params and params.textDocument and params.textDocument.uri
        local position = params and params.position
        if params and type(params.arguments) == "table" then
          if params.command == "typescript.tsserverRequest" and type(params.arguments[2]) == "table" then
            local info = params.arguments[2]
            uri = info.file
            if type(info.line) == "number" and type(info.offset) == "number" then
              position = { line = info.line - 1, character = info.offset - 1 }
            end
          elseif params.command == "_typescript.goToSourceDefinition" then
            uri = params.arguments[1]
            position = params.arguments[2]
          end
        end
        if type(uri) == "string" and uri:match("^file://") then
          local found = vim.fn.bufnr(vim.uri_to_fname(uri))
          if found >= 0 then
            bufnr = found
          end
        end
        local context = M.context(bufnr)
        context.client = client.name
        context.client_id = client.id
        context.root = client.config.root_dir
        context.method = method
        if type(position) == "table" and type(position.line) == "number" and type(position.character) == "number" then
          context.position = { line = position.line, character = position.character }
        end
        if params and (params.command == "_typescript.goToSourceDefinition" or params.command == "typescript.tsserverRequest") then
          context.command = params.command
        end
        M.record("request", context)
        local success, id = request(method, params, function(err, result, request_id)
          context.duration_ms = math.floor((vim.uv.hrtime() - start) / 1000000)
          if type(err) == "table" and (type(err.code) == "number" or type(err.code) == "string") then
            context.error_code = err.code
          end
          context.empty = result == nil or result == vim.NIL or (type(result) == "table" and next(result) == nil)
          M.record("response", context)
          if callback then
            return callback(err, result, request_id)
          end
        end, notify_reply)
        if not success then
          M.record("request-rejected", context)
        end
        return success, id
      end
    end,
  })

  vim.api.nvim_create_autocmd("FileType", {
    group = group,
    pattern = { "ruby", "eruby", "typescript", "typescriptreact", "javascript", "javascriptreact" },
    callback = function(ev)
      vim.keymap.set("n", "gd", function()
        if #vim.lsp.get_clients({ bufnr = ev.buf }) == 0 then
          M.record("definition-unavailable", M.context(ev.buf))
          vim.notify("No language server attached. See :LspContext.", vim.log.levels.WARN)
          return
        end
        vim.lsp.buf.definition()
      end, { buffer = ev.buf, desc = "Go to definition / diagnose missing LSP" })
      vim.defer_fn(function()
        if vim.api.nvim_buf_is_valid(ev.buf) and vim.api.nvim_buf_is_loaded(ev.buf) then
          M.record("attachment-check", M.context(ev.buf))
        end
      end, 10000)
    end,
  })

  vim.api.nvim_create_user_command("LspContext", function()
    local context = M.context(vim.api.nvim_get_current_buf())
    M.record("snapshot", context)
    vim.notify(vim.inspect(context))
  end, {})
  local last_error = ""
  vim.api.nvim_create_autocmd({ "CmdlineLeave", "CursorHold", "InsertLeave" }, {
    group = group,
    callback = function()
      vim.schedule(function()
        local message = vim.v.errmsg
        if message ~= "" and message ~= last_error then
          last_error = message
          local context = M.context(vim.api.nvim_get_current_buf())
          context.message_hash = vim.fn.sha256(message)
          context.error_code = message:match("E%d+")
          M.record("editor-error-state", context)
        end
      end)
    end,
  })
  M.record("startup", { version = tostring(vim.version()) })
end

return M
