local M = {}

function M.show()
  local bufnr = vim.api.nvim_get_current_buf()
  local source_win = vim.api.nvim_get_current_win()
  local client
  for _, candidate in ipairs(vim.lsp.get_clients({ bufnr = bufnr })) do
    if candidate.name == "tsc" or candidate.name == "ts_ls" or candidate.name == "vtsls" then
      client = candidate
      break
    end
  end
  if not client then
    vim.lsp.buf.hover()
    return
  end
  local params = vim.lsp.util.make_position_params(source_win, client.offset_encoding)
  local source_cursor = vim.api.nvim_win_get_cursor(source_win)
  local depth = 1
  local float_buf, float_win
  local pending = false
  local request_id
  local closed = false
  local can_expand = true
  local request
  request = function()
    if pending or closed or not vim.api.nvim_buf_is_valid(bufnr) then
      return
    end
    pending = true
    local function render(err, result)
      pending = false
      if closed or not vim.api.nvim_win_is_valid(source_win) or not vim.api.nvim_buf_is_valid(bufnr) then
        return
      end
      if vim.api.nvim_win_get_buf(source_win) ~= bufnr then
        closed = true
        return
      end
      if float_win and not vim.api.nvim_win_is_valid(float_win) then
        closed = true
        return
      end
      if not vim.deep_equal(vim.api.nvim_win_get_cursor(source_win), source_cursor) then
        closed = true
        return
      end
      if not float_win and vim.api.nvim_get_current_win() ~= source_win then
        return
      end
      if err or type(result) ~= "table" then
        vim.notify("Expanded type inspection is unavailable from " .. client.name .. "; showing ordinary hover.", vim.log.levels.INFO)
        vim.api.nvim_win_call(source_win, vim.lsp.buf.hover)
        return
      end
      local lines
      if client.name == "tsc" then
        if type(result.contents) ~= "string" and type(result.contents) ~= "table" then
          vim.notify("No type information at this position")
          return
        end
        lines = vim.lsp.util.convert_input_to_markdown_lines(result.contents)
        can_expand = result.canIncreaseVerbosity == true
      else
        local info = result.body
        if type(info) ~= "table" or type(info.displayString) ~= "string" then
          vim.api.nvim_win_call(source_win, vim.lsp.buf.hover)
          return
        end
        lines = { "```typescript" }
        vim.list_extend(lines, vim.split(info.displayString, "\n"))
        lines[#lines + 1] = "```"
        can_expand = info.canIncreaseVerbosityLevel == true
      end
      if #lines == 0 then
        vim.notify("No type information at this position")
        return
      end
      lines[#lines + 1] = ""
      lines[#lines + 1] = string.format("Depth %d%s | + expand | - collapse | q close", depth, can_expand and "" or " (max)")
      if float_win and vim.api.nvim_win_is_valid(float_win) then
        vim.bo[float_buf].modifiable = true
        vim.api.nvim_buf_set_lines(float_buf, 0, -1, false, lines)
        vim.bo[float_buf].modifiable = false
        vim.api.nvim_win_set_height(float_win, math.min(#lines, math.max(5, math.floor(vim.o.lines * 0.7))))
        return
      end
      vim.api.nvim_win_call(source_win, function()
        float_buf, float_win = vim.lsp.util.open_floating_preview(lines, "markdown", {
          border = "rounded",
          max_width = math.max(40, math.floor(vim.o.columns * 0.8)),
          max_height = math.max(5, math.floor(vim.o.lines * 0.7)),
          focus_id = "type-shape",
          close_events = { "CursorMoved", "InsertEnter", "BufHidden" },
        })
      end)
      vim.api.nvim_set_current_win(float_win)
      local function invalidate()
        if closed then return end
        closed = true
        if pending and request_id then client:cancel_request(request_id) end
      end
      vim.api.nvim_create_autocmd("WinClosed", {
        pattern = tostring(float_win),
        once = true,
        callback = invalidate,
      })
      vim.api.nvim_create_autocmd("BufWipeout", {
        buffer = float_buf,
        once = true,
        callback = invalidate,
      })
      vim.keymap.set("n", "+", function()
        if can_expand and depth < 10 and not pending then
          depth = depth + 1
          request()
        end
      end, { buffer = float_buf, desc = "Expand concrete type" })
      vim.keymap.set("n", "-", function()
        if depth > 0 and not pending then
          depth = depth - 1
          request()
        end
      end, { buffer = float_buf, desc = "Collapse type" })
      for _, key in ipairs({ "q", "<Esc>" }) do
        vim.keymap.set("n", key, function()
          invalidate()
          if vim.api.nvim_win_is_valid(float_win) then
            vim.api.nvim_win_close(float_win, true)
          end
          if vim.api.nvim_win_is_valid(source_win) then
            vim.api.nvim_set_current_win(source_win)
          end
        end, { buffer = float_buf, desc = "Close type inspection" })
      end
    end
    local started, id
    if client.name == "tsc" then
      started, id = client:request("textDocument/hover", vim.tbl_extend("force", params, { verbosityLevel = depth }), render, bufnr)
    else
      started, id = client:request("workspace/executeCommand", {
        command = "typescript.tsserverRequest",
        arguments = {
          "quickinfo",
          {
            file = params.textDocument.uri,
            line = params.position.line + 1,
            offset = params.position.character + 1,
            verbosityLevel = depth,
          },
          { executionTarget = 0 },
        },
      }, render, bufnr)
    end
    request_id = pending and id or nil
    if not started then pending = false end
  end
  request()
end

return M
