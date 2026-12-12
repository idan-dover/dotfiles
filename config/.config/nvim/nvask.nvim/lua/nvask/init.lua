-- nvask: a small chat window (top-right) to ask about *this* Neovim config, answered by a local Ollama model.
-- The model is given EVERY keymap of your live Neovim, so it answers from your real setup.
local M = {}

M.config = {
  model = nil, -- default: $ZSH_AI_OLLAMA_MODEL, else "qwen3:1.7b"
  ollama_url = "http://localhost:11434",
  max_tokens = 500,
  num_ctx = 16384, -- must fit the full keymap list (~6-7k tokens) plus the conversation
  width = 68,
  height = 18,
}

local state = {
  history = {}, -- { {role="user"|"assistant", content=...}, ... }
  pending = nil, -- assistant text being streamed
  job = nil,
  gen = 0, -- bumped on cancel/reset so a stale answer is ignored
  busy = false,
  buf = nil, -- transcript buffer
  inbuf = nil, -- input buffer
  win = nil,
  inwin = nil,
  origin_buf = nil, -- buffer you were in when you opened it (its buffer-local keys, e.g. LSP, are included)
}
local ns = vim.api.nvim_create_namespace("nvask")

local function model()
  return M.config.model or vim.env.ZSH_AI_OLLAMA_MODEL or "qwen3:1.7b"
end

local function valid_buf(b)
  return b and vim.api.nvim_buf_is_valid(b)
end
local function valid_win(w)
  return w and vim.api.nvim_win_is_valid(w)
end

---------------------------------------------------------------------------
-- Every keymap of this very Neovim
---------------------------------------------------------------------------
local function keymaps()
  local rows, seen = {}, {}
  local function add(mode, lhs, desc)
    if not desc or desc == "" or not lhs then
      return
    end
    if lhs:find("<Plug>", 1, true) or lhs:find("<Ignore>", 1, true) or desc:find("^which_key") or desc:find("^:help") then
      return
    end
    lhs = lhs:gsub("<leader>", "Space "):gsub("^ ", "Space "):gsub("<[Cc]%-(.)>", "Ctrl %1"):gsub("<[Cc][Rr]>", "Enter")
    lhs = lhs:gsub("<[Ss]%-(.)>", "Shift %1"):gsub("<[MmAa]%-(.)>", "Alt %1"):gsub("<[Ss]pace>", "Space")
    local rest = lhs:match("^Space (.+)$") -- "Space bd" -> "Space b d" (one key per word, easy to read)
    if rest then
      local parts, i = {}, 1
      while i <= #rest do
        local tok = rest:match("^<[^>]+>", i) or rest:sub(i, i)
        parts[#parts + 1] = tok
        i = i + #tok
      end
      lhs = "Space " .. table.concat(parts, " ")
    end
    -- skip noisy single-key modes (textobjects, pairs, snippets) unless it's a Space/g/z/[/] style key
    if mode ~= "n" and not (lhs:match("^Space") or lhs == "jk") then
      return
    end
    if not mode:match("^[nxvi]$") then
      return
    end
    local k = mode .. lhs
    if seen[k] then
      return
    end
    seen[k] = true
    rows[#rows + 1] = { mode = mode, lhs = lhs, desc = desc }
  end
  local ok, cfg = pcall(require, "lazy.core.config") -- keys of plugins that are not loaded yet
  if ok then
    for _, p in pairs(cfg.plugins) do
      local keys = p._ and p._.handlers and p._.handlers.keys
      for _, k in pairs(keys or {}) do
        local modes = type(k.mode) == "table" and k.mode or { k.mode or "n" }
        for _, m in ipairs(modes) do
          add(m, k.lhs, k.desc)
        end
      end
    end
  end
  for _, m in ipairs({ "n", "x", "v", "i" }) do
    for _, map in ipairs(vim.api.nvim_get_keymap(m)) do
      add(m, map.lhs, map.desc)
    end
    if valid_buf(state.origin_buf) then -- buffer-local (LSP: gd, gr, K ...)
      for _, map in ipairs(vim.api.nvim_buf_get_keymap(state.origin_buf, m)) do
        add(m, map.lhs, map.desc)
      end
    end
  end
  table.sort(rows, function(a, b)
    if a.lhs ~= b.lhs then
      return a.lhs < b.lhs
    end
    return a.mode < b.mode
  end)
  return rows
end

local MODE = { i = "insert mode", x = "visual mode", v = "visual mode" }
local function fmt(r)
  return ("%s: %s%s"):format(r.lhs, r.desc, MODE[r.mode] and (" (" .. MODE[r.mode] .. ")") or "")
end

local STOP = {}
for w in
  ("the how can what does with for and you that this from into are way get use make vim neovim nvim key keys which when where why command file files open please need want all"):gmatch("%S+")
do
  STOP[w] = true
end
local SYN = { close = "delete", undo = "reset", search = "grep", quit = "exit", find = "search", references = "references", format = "format" }

local function words_of(text)
  local out = {}
  for w in text:lower():gmatch("[a-z0-9]+") do
    if #w >= 3 and not STOP[w] then
      out[#out + 1] = w
      if SYN[w] then
        out[#out + 1] = SYN[w]
      end
    end
  end
  return out
end

--- keymaps whose key or description share words with the question, rare words counting more
local function shortlist(text, n)
  local words = words_of(text)
  local rows = keymaps()
  local df = {}
  local function hay(r)
    return (r.lhs .. " " .. r.desc):lower()
  end
  for _, r in ipairs(rows) do
    local h = hay(r)
    for _, w in ipairs(words) do
      if h:find(w, 1, true) then
        df[w] = (df[w] or 0) + 1
      end
    end
  end
  for _, r in ipairs(rows) do
    local h, sc = hay(r), 0
    for _, w in ipairs(words) do
      if h:find(w, 1, true) then
        sc = sc + 1 / df[w]
      end
    end
    r.score = sc
  end
  table.sort(rows, function(a, b)
    if a.score ~= b.score then
      return a.score > b.score
    end
    return #a.desc < #b.desc -- on ties the simpler description first ("Delete Buffer" before "Delete Buffer and Window")
  end)
  local out = {}
  for i = 1, math.min(n, #rows) do
    if rows[i].score > 0 then
      out[#out + 1] = fmt(rows[i])
    end
  end
  return out
end

local function system_prompt()
  local extras = {}
  local f = io.open(vim.fn.stdpath("config") .. "/lazyvim.json")
  if f then
    for e in f:read("*a"):gmatch("extras%.([%w_.]+)") do
      extras[#extras + 1] = e
    end
    f:close()
  end
  local lines = {}
  for _, r in ipairs(keymaps()) do
    lines[#lines + 1] = fmt(r)
  end
  local b = state.origin_buf
  local file = valid_buf(b) and vim.api.nvim_buf_get_name(b) or ""
  local ft = valid_buf(b) and vim.bo[b].filetype or ""
  return table.concat({
    "You are a terse helper inside the user's Neovim (LazyVim). The leader key is Space.",
    "Below is the COMPLETE list of this Neovim's keymaps (normal mode unless a mode is shown in parentheses). Answer from it. Never invent keys.",
    "For plain built-in Vim commands that are not in the list, answer from your Vim knowledge.",
    "If you are unsure, say so and suggest `Space s k` (search keymaps) or `:help`.",
    "Each question comes with 'Best matching keymaps' picked from the list; prefer one of those when it fits the question.",
    "Answer in at most 3 short lines, plain text, no headings. Format: the key, then what it does.",
    "ALWAYS wrap every key and command in single backticks. Example: Q: close the buffer -> A: `Space b d` deletes the current buffer.",
    "Enabled LazyVim extras: " .. table.concat(extras, ", "),
    "KEYMAPS:",
    table.concat(lines, "\n"),
    "END OF KEYMAPS.",
    ("The user is currently in: %s (filetype: %s)"):format(file ~= "" and file or "no file", ft ~= "" and ft or "none"),
  }, "\n")
end

---------------------------------------------------------------------------
-- Rendering (keys and commands get their own highlight)
---------------------------------------------------------------------------
local function define_hl()
  local function get(name, attr)
    local ok, h = pcall(vim.api.nvim_get_hl, 0, { name = name, link = false })
    return ok and h[attr] or nil
  end
  vim.api.nvim_set_hl(0, "NvaskKey", {
    fg = get("Special", "fg") or get("Normal", "fg"),
    bg = get("Visual", "bg") or get("CursorLine", "bg"),
    bold = true,
  })
end

local NOT_KEY = {}
for w in ("to the and then you for can key is a or in on it use"):gmatch("%S+") do
  NOT_KEY[w] = true
end

--- spans of keys/commands in one line: backticked text, plus bare `Space x y` / `Ctrl x` the model forgot to quote
local function key_spans(line)
  local spans, i = {}, 1
  while true do
    local s, e = line:find("`([^`]+)`", i)
    if not s then
      break
    end
    spans[#spans + 1] = { s = s, e = e, tick = true }
    i = e + 1
  end
  local function inside(pos)
    for _, sp in ipairs(spans) do
      if pos >= sp.s and pos <= sp.e then
        return true
      end
    end
  end
  local init = 1
  while true do
    local s, e = line:find("Space%s", init)
    local cs, ce = line:find("Ctrl[%-%s]%S", init)
    if cs and (not s or cs < s) then
      s, e = cs, ce
    end
    if not s then
      break
    end
    init = e + 1
    if not inside(s) then
      local last = e
      if line:sub(s, s + 4) == "Space" then
        local t = line:match("^(%S+)", e + 1) or ""
        local core = t:gsub("[%.,;:%)]+$", "")
        if core ~= "" and #core <= 5 and not NOT_KEY[core:lower()] then
          last = e + #core
          -- following single characters: "Space g s"
          while true do
            local nxt = line:match("^%s(%S)[%s%.,;:%)]", last + 1) or line:match("^%s(%S)$", last + 1)
            if not nxt then
              break
            end
            last = last + 2
          end
          spans[#spans + 1] = { s = s, e = last, tick = false }
          init = last + 1
        end
      else
        spans[#spans + 1] = { s = s, e = e, tick = false }
      end
    end
  end
  return spans
end

local function title()
  return " nvask · " .. model() .. " "
end

local function render()
  if not valid_buf(state.buf) then
    return
  end
  define_hl()
  local lines, marks, code = {}, {}, {}
  local function push(text, hl)
    lines[#lines + 1] = text
    if hl then
      marks[#marks + 1] = { row = #lines - 1, hl = hl }
    end
  end
  local function push_answer(text)
    local in_code = false
    for _, l in ipairs(vim.split(text, "\n")) do
      if l:match("^%s*```") then
        in_code = not in_code
        push(l, "Comment")
      else
        push(l)
        if in_code then
          code[#code + 1] = #lines - 1
        end
      end
    end
  end
  if #state.history == 0 and not state.pending then
    push("Ask anything about your Neovim setup.")
    push("")
    push("`Enter` send · `Esc` normal mode · `q` close")
    push("`Ctrl-n` new chat · `Ctrl-c` cancel · `Ctrl-u/d` scroll")
  end
  for _, m in ipairs(state.history) do
    if m.role == "user" then
      push("❯ " .. m.content, "Title")
    else
      push_answer(m.content)
      push("")
    end
  end
  if state.pending then
    local p = state.pending:gsub("</?think>", "")
    p = p:gsub("^%s+", "")
    push_answer(p ~= "" and p or "thinking…")
  end
  vim.bo[state.buf].modifiable = true
  vim.api.nvim_buf_set_lines(state.buf, 0, -1, false, lines)
  vim.bo[state.buf].modifiable = false
  vim.api.nvim_buf_clear_namespace(state.buf, ns, 0, -1)
  for _, m in ipairs(marks) do
    vim.api.nvim_buf_set_extmark(state.buf, ns, m.row, 0, { end_row = m.row + 1, hl_group = m.hl, hl_eol = true })
  end
  local is_code = {}
  for _, r in ipairs(code) do
    is_code[r] = true
    vim.api.nvim_buf_set_extmark(state.buf, ns, r, 0, { end_row = r + 1, hl_group = "NvaskKey", hl_eol = true })
  end
  local user_rows = {}
  for _, m in ipairs(marks) do
    if m.hl == "Title" then
      user_rows[m.row] = true
    end
  end
  for row, line in ipairs(lines) do
    row = row - 1
    if not user_rows[row] and not is_code[row] and not line:match("^%s*```") then
      for _, sp in ipairs(key_spans(line)) do
        if sp.tick then -- hide the backticks, paint what is inside
          vim.api.nvim_buf_set_extmark(state.buf, ns, row, sp.s - 1, { end_col = sp.s, conceal = "" })
          vim.api.nvim_buf_set_extmark(state.buf, ns, row, sp.e - 1, { end_col = sp.e, conceal = "" })
          vim.api.nvim_buf_set_extmark(state.buf, ns, row, sp.s, { end_col = sp.e - 1, hl_group = "NvaskKey" })
        else
          vim.api.nvim_buf_set_extmark(state.buf, ns, row, sp.s - 1, { end_col = sp.e, hl_group = "NvaskKey" })
        end
      end
    end
  end
  if valid_win(state.win) then
    vim.api.nvim_win_set_cursor(state.win, { vim.api.nvim_buf_line_count(state.buf), 0 })
  end
end

---------------------------------------------------------------------------
-- Ollama
---------------------------------------------------------------------------
local function finish(gen, text)
  if gen ~= state.gen then
    return
  end
  state.job, state.busy = nil, false
  local t = (text or state.pending or ""):gsub("</?think>", ""):gsub("^%s+", ""):gsub("%s+$", "")
  state.pending = nil
  if t ~= "" then
    state.history[#state.history + 1] = { role = "assistant", content = t }
  end
  render()
end

local function ask(text)
  text = vim.trim(text or "")
  if text == "" or state.busy then
    return
  end
  state.busy = true
  state.history[#state.history + 1] = { role = "user", content = text }
  render()
  local gen = state.gen
  local msgs = { { role = "system", content = system_prompt() } }
  for _, m in ipairs(state.history) do
    msgs[#msgs + 1] = { role = m.role, content = m.content }
  end
  local best = shortlist(text, 8)
  if #best > 0 then
    msgs[#msgs].content = text .. "\n\nBest matching keymaps:\n" .. table.concat(best, "\n")
  end
  local body = vim.json.encode({
    model = model(),
    stream = true,
    think = false,
    messages = msgs,
    options = { num_ctx = M.config.num_ctx, temperature = 0.1, num_predict = M.config.max_tokens },
  })
  local acc, rest = "", ""
  state.pending = ""
  state.job = vim.system({ "curl", "-sN", "-m", "180", M.config.ollama_url .. "/api/chat", "-d", body }, {
    stdout = function(_, data)
      if not data then
        return
      end
      rest = rest .. data
      local changed = false
      while true do
        local nl = rest:find("\n", 1, true)
        if not nl then
          break
        end
        local line = rest:sub(1, nl - 1)
        rest = rest:sub(nl + 1)
        local ok, obj = pcall(vim.json.decode, line)
        if ok and obj then
          if obj.error then
            acc = acc .. "\n[ollama] " .. tostring(obj.error)
          end
          if obj.message and obj.message.content then
            acc = acc .. obj.message.content
          end
          changed = true
        end
      end
      if changed then
        vim.schedule(function()
          if gen == state.gen and state.job then
            state.pending = acc
            render()
          end
        end)
      end
    end,
  }, function(res)
    vim.schedule(function()
      if gen ~= state.gen then
        return
      end
      if res.code ~= 0 and acc == "" then
        acc = "Could not reach Ollama at " .. M.config.ollama_url .. " (is the app running? is " .. model() .. " pulled?)"
      end
      finish(gen, acc)
    end)
  end)
end

---------------------------------------------------------------------------
-- Windows
---------------------------------------------------------------------------
local function layout()
  local w = math.min(M.config.width, math.floor(vim.o.columns * 0.45))
  local h = math.min(M.config.height, math.floor(vim.o.lines * 0.5))
  return w, h
end

local function place()
  local w, h = layout()
  vim.api.nvim_win_set_config(state.win, {
    relative = "editor", anchor = "NE", row = 1, col = vim.o.columns, width = w, height = h,
    title = title(), title_pos = "right",
  })
  vim.api.nvim_win_set_config(state.inwin, {
    relative = "editor", anchor = "NE", row = h + 3, col = vim.o.columns, width = w, height = 2,
  })
end

function M.close()
  for _, w in ipairs({ state.inwin, state.win }) do
    if valid_win(w) then
      pcall(vim.api.nvim_win_close, w, true)
    end
  end
  state.win, state.inwin = nil, nil
  vim.cmd("stopinsert")
end

function M.cancel()
  state.gen = state.gen + 1
  if state.job then
    state.job:kill(15)
  end
  state.job, state.busy, state.pending = nil, false, nil
  render()
end

function M.reset()
  M.cancel()
  state.history = {}
  render()
end

local function ensure_bufs()
  if not valid_buf(state.buf) then
    state.buf = vim.api.nvim_create_buf(false, true)
    vim.bo[state.buf].filetype = "nvask"
    vim.bo[state.buf].modifiable = false
    vim.keymap.set("n", "q", M.close, { buffer = state.buf, nowait = true })
    vim.keymap.set("n", "<Esc>", M.close, { buffer = state.buf, nowait = true })
  end
  if not valid_buf(state.inbuf) then
    state.inbuf = vim.api.nvim_create_buf(false, true)
    vim.bo[state.inbuf].buftype = "prompt"
    vim.bo[state.inbuf].bufhidden = "hide"
    vim.fn.prompt_setprompt(state.inbuf, "❯ ")
    vim.fn.prompt_setcallback(state.inbuf, function(text)
      ask(text)
    end)
    local function map(modes, lhs, fn)
      vim.keymap.set(modes, lhs, fn, { buffer = state.inbuf, nowait = true })
    end
    map({ "n", "i" }, "<C-c>", M.cancel)
    map({ "n", "i" }, "<C-n>", M.reset)
    map({ "n", "i" }, "<C-u>", function()
      vim.api.nvim_win_call(state.win, function()
        vim.cmd("normal! \x15")
      end)
    end)
    map({ "n", "i" }, "<C-d>", function()
      vim.api.nvim_win_call(state.win, function()
        vim.cmd("normal! \x04")
      end)
    end)
    map("n", "q", M.close)
    map("n", "<Esc>", M.close)
  end
end

function M.open(initial)
  if valid_win(state.win) then
    vim.api.nvim_set_current_win(state.inwin)
    vim.cmd("startinsert!")
    if initial and initial ~= "" then
      ask(initial)
    end
    return
  end
  state.origin_buf = vim.api.nvim_get_current_buf()
  ensure_bufs()
  local w, h = layout()
  local common = { relative = "editor", anchor = "NE", col = vim.o.columns, width = w, border = "rounded", zindex = 60 }
  state.win = vim.api.nvim_open_win(
    state.buf,
    false,
    vim.tbl_extend("force", common, { row = 1, height = h, title = title(), title_pos = "right" })
  )
  state.inwin = vim.api.nvim_open_win(state.inbuf, true, vim.tbl_extend("force", common, { row = h + 3, height = 2 }))
  for _, win in ipairs({ state.win, state.inwin }) do
    vim.wo[win].wrap = true
    vim.wo[win].linebreak = true
    vim.wo[win].number = false
    vim.wo[win].relativenumber = false
    vim.wo[win].signcolumn = "no"
  end
  vim.wo[state.win].conceallevel = 2 -- hides the backticks around keys
  vim.wo[state.win].concealcursor = "nvic"
  vim.api.nvim_create_autocmd("WinClosed", {
    pattern = { tostring(state.win), tostring(state.inwin) },
    once = true,
    callback = function()
      vim.schedule(M.close)
    end,
  })
  local grp = vim.api.nvim_create_augroup("nvask_ui", { clear = true })
  vim.api.nvim_create_autocmd("VimResized", {
    group = grp,
    callback = function()
      if valid_win(state.win) then
        place()
      end
    end,
  })
  vim.api.nvim_create_autocmd("ColorScheme", { group = grp, callback = define_hl })
  render()
  vim.cmd("startinsert!")
  if initial and initial ~= "" then
    ask(initial)
  end
end

function M.toggle()
  if valid_win(state.win) then
    M.close()
  else
    M.open()
  end
end

function M.setup(opts)
  M.config = vim.tbl_deep_extend("force", M.config, opts or {})
end

-- exposed for tests
M._state, M._ask, M._system_prompt, M._key_spans = state, ask, system_prompt, key_spans

return M
