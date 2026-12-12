-- Render a nixvim screensaver scene headless, through the real retro canvas.
--
--   nvim --headless -l bake.lua <scene.lua|name> [options]
--     --size WxH        terminal cells (default 80x24)
--     --t a,b,c         times in seconds to print as text (default 0)
--     --json OUT        bake frames to a JSON scene instead of printing
--     --png OUT         render the --t frames to a PNG (stacked) to look at;
--                       the only way to inspect a `mode = "pixels"` scene
--     --scale N         PNG pixels per dot / pixel (default 2 braille, 3 pixels)
--     --frames N        frames to bake for --json (default: period * fps, max 300)
--     --fps N           bake frame rate (default: the scene's fps, or 10)
--     --bench N         draw N frames exactly as the screensaver does and
--                       report ms/frame (budget: under 1000/fps)
--     --nixvim DIR      nixvim repo (default $NIXVIM_DIR or ~/nixvim)
--
-- Text output marks each frame with a ruler so clipping is easy to spot.
local args = _G.arg or {}
local opt = { size = "80x24", t = "0", nixvim = vim.env.NIXVIM_DIR or vim.fn.expand("~/nixvim") }
local scene
local i = 1
while i <= #args do
  local a = args[i]
  if a:sub(1, 2) == "--" then
    opt[a:sub(3)] = args[i + 1]
    i = i + 2
  else
    scene = a
    i = i + 1
  end
end
if not scene then
  io.stderr:write("usage: nvim --headless -l bake.lua <scene.lua|name> [--size WxH] [--t 0,5] [--json out.json]\n")
  os.exit(2)
end

local lua_dir = opt.nixvim .. "/plugins/ide-lua"
if vim.fn.isdirectory(lua_dir .. "/lua/retro") == 0 then
  io.stderr:write("no retro canvas under " .. lua_dir .. " (pass --nixvim DIR)\n")
  os.exit(2)
end
vim.opt.rtp:prepend(lua_dir)

local w, h = opt.size:match("^(%d+)x(%d+)$")
vim.o.cmdheight = 1
vim.o.columns, vim.o.lines = tonumber(w), tonumber(h) + 1 -- canvas = lines - cmdheight

local canvas = require("retro.canvas")
local scenes = require("retro.saver.scenes")
if scene:find("/") or scene:match("%.lua$") or scene:match("%.json$") then
  scene = vim.fn.fnamemodify(scene, ":p")
end
local sc, err = scenes.load(scene)
if not sc then
  io.stderr:write(err .. "\n")
  os.exit(1)
end

local cv = canvas.open()
local ctx = scenes.ctx(sc, cv, 1)

local function frame_at(t, n)
  ctx.frame = n
  scenes.draw(sc, cv, t, ctx)
  local lines = vim.api.nvim_buf_get_lines(cv.buf, 0, -1, false)
  -- per-cell brightness from the highlight runs, as digits 0-3
  local lv = {}
  local marks = vim.api.nvim_buf_get_extmarks(cv.buf, canvas.ns, 0, -1, { details = true })
  local idx = { RetroDim = 1, RetroMid = 2, RetroBright = 3 }
  local rows = {}
  for r, l in ipairs(lines) do
    rows[r] = {}
    for c = 1, vim.fn.strchars(l) do
      rows[r][c] = vim.fn.strcharpart(l, c - 1, 1) == " " and 0 or 3
    end
  end
  for _, m in ipairs(marks) do
    local row, col, det = m[2], m[3], m[4]
    local level = idx[det.hl_group] or 3
    local l = lines[row + 1]
    local c0 = vim.fn.charidx(l, col) + 1
    local c1 = det.end_col and vim.fn.charidx(l, math.min(det.end_col, #l)) or vim.fn.strchars(l)
    for c = c0, c1 do
      if rows[row + 1][c] ~= nil and rows[row + 1][c] > 0 then
        rows[row + 1][c] = level
      end
    end
  end
  for r, cells in ipairs(rows) do
    lv[r] = table.concat(cells)
  end
  return lines, lv
end

local function write_png(data, n)
  local here = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h")
  local tmp = vim.fn.tempname() .. ".json"
  vim.fn.writefile({ vim.json.encode(data) }, tmp)
  local picks = {}
  for i = 0, n - 1 do
    picks[#picks + 1] = tostring(i)
  end
  local scale = opt.scale or (data.kind == "pixels" and "3" or "2")
  local r = vim
    .system({
      "python3",
      "-I",
      here .. "/preview_png.py",
      tmp,
      opt.png,
      "--frames",
      table.concat(picks, ","),
      "--scale",
      scale,
    })
    :wait()
  os.remove(tmp)
  io.stdout:write(r.stdout or "", r.stderr or "")
end

if opt.png then
  local times = vim.split(opt.t, ",")
  if sc.mode == "pixels" then
    local frames = {}
    for n, ts in ipairs(times) do
      ctx.frame = n
      scenes.draw(sc, cv, tonumber(ts) or 0, ctx)
      frames[n] = vim.list_slice(ctx.px.buf)
    end
    write_png({ kind = "pixels", pw = ctx.pw, ph = ctx.ph, frames = frames }, #times)
  else
    local frames, levels = {}, {}
    for n, ts in ipairs(times) do
      frames[n], levels[n] = frame_at(tonumber(ts) or 0, n)
    end
    write_png({ name = sc.name, w = cv.w, h = cv.h, frames = frames, levels = levels }, #times)
  end
elseif opt.bench then
  local n = tonumber(opt.bench)
  local fps = sc.fps or 15
  local t0 = vim.uv.hrtime()
  for f = 0, n - 1 do
    ctx.frame = f
    scenes.draw(sc, cv, f / fps, ctx)
  end
  local ms = (vim.uv.hrtime() - t0) / 1e6 / n
  io.stdout:write(
    ("%s at %dx%d: %.1f ms/frame (%s for %d fps, budget %.0f ms)\n"):format(
      sc.name,
      cv.w,
      cv.h,
      ms,
      ms <= 1000 / fps and "OK" or "TOO SLOW",
      fps,
      1000 / fps
    )
  )
elseif opt.json then
  if sc.mode == "pixels" then
    io.stderr:write("pixel scenes are procedural only; use --png to look at them\n")
    os.exit(2)
  end
  local fps = tonumber(opt.fps) or sc.fps or 10
  local n = tonumber(opt.frames) or math.min(math.floor((sc.period or 10) * fps), 300)
  local frames, levels = {}, {}
  for f = 0, n - 1 do
    frames[#frames + 1], levels[#levels + 1] = frame_at(f / fps, f)
  end
  local out = { name = sc.name, fps = fps, w = cv.w, h = cv.h, frames = frames, levels = levels }
  vim.fn.writefile({ vim.json.encode(out) }, opt.json)
  io.stdout:write(("baked %d frames at %dx%d, %d fps -> %s\n"):format(n, cv.w, cv.h, fps, opt.json))
elseif sc.mode == "pixels" then
  io.stderr:write("pixel scene: text frames are just ▀ cells; use --png OUT to look at it\n")
  os.exit(2)
else
  local ruler = "+" .. string.rep("-", cv.w) .. "+"
  for n, ts in ipairs(vim.split(opt.t, ",")) do
    local t = tonumber(ts) or 0
    local lines = frame_at(t, n)
    io.stdout:write(("== %s  t=%.2fs  %dx%d ==\n%s\n"):format(sc.name, t, cv.w, cv.h, ruler))
    for _, l in ipairs(lines) do
      local pad = cv.w - vim.fn.strdisplaywidth(l)
      io.stdout:write("|" .. l .. string.rep(" ", math.max(pad, 0)) .. "|\n")
    end
    io.stdout:write(ruler .. "\n")
  end
end
cv:close()
