// nixfox-tile: tile the NIXFOX (Firefox) window and a terminal app window
// (Ghostty running nvim by default) side by side using the macOS Accessibility
// API. Built by pkgs/nixfox-tile.nix; driven by `nixfox-ctl` (native host).
//
//   nixfox-tile tile --app Ghostty --side right|bottom --ratio 0.4
//                    --browser-pid N [--command "nvim"]
//   nixfox-tile untile
//   nixfox-tile focus --app Ghostty|browser [--browser-pid N]
//   nixfox-tile status
//
// Every command prints one JSON object. Without Accessibility trust the
// helper prints {ok:false,error:"accessibility",hint:...} and exits 2; it never
// shows the system prompt (AXIsProcessTrusted, not ...WithOptions(prompt)).
import AppKit
import ApplicationServices
import Foundation

let hint = "System Settings → Privacy & Security → Accessibility → allow nixfox-tile"

func emit(_ obj: [String: Any]) {
  let data = (try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])) ?? Data("{}".utf8)
  print(String(data: data, encoding: .utf8) ?? "{}")
}

func fail(_ error: String, code: Int32 = 1, extra: [String: Any] = [:]) -> Never {
  var o: [String: Any] = ["ok": false, "error": error]
  for (k, v) in extra { o[k] = v }
  emit(o)
  exit(code)
}

func needTrust() {
  if !AXIsProcessTrusted() {
    emit(["ok": false, "error": "accessibility", "hint": hint])
    exit(2)
  }
}

// ---------------------------------------------------------------- state ----

let stateURL: URL = {
  if let p = ProcessInfo.processInfo.environment["NIXFOX_TILE_STATE"], !p.isEmpty {
    return URL(fileURLWithPath: p)
  }
  let home = FileManager.default.homeDirectoryForCurrentUser
  return home.appendingPathComponent(".local/state/nixfox/tile.json")
}()

func loadState() -> [String: Any] {
  guard let d = try? Data(contentsOf: stateURL),
    let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any]
  else { return [:] }
  return o
}

func saveState(_ s: [String: Any]) {
  try? FileManager.default.createDirectory(
    at: stateURL.deletingLastPathComponent(), withIntermediateDirectories: true)
  if let d = try? JSONSerialization.data(withJSONObject: s, options: [.sortedKeys]) {
    try? d.write(to: stateURL)
  }
}

func rectDict(_ r: CGRect) -> [String: Double] {
  ["x": Double(r.origin.x), "y": Double(r.origin.y), "w": Double(r.size.width), "h": Double(r.size.height)]
}

func rectFrom(_ d: Any?) -> CGRect? {
  guard let m = d as? [String: Any],
    let x = (m["x"] as? NSNumber)?.doubleValue, let y = (m["y"] as? NSNumber)?.doubleValue,
    let w = (m["w"] as? NSNumber)?.doubleValue, let h = (m["h"] as? NSNumber)?.doubleValue
  else { return nil }
  return CGRect(x: x, y: y, width: w, height: h)
}

// ------------------------------------------------------------------ AX ----

func axWindow(of pid: pid_t) -> AXUIElement? {
  let app = AXUIElementCreateApplication(pid)
  for attr in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
    var v: CFTypeRef?
    if AXUIElementCopyAttributeValue(app, attr as CFString, &v) == .success, let w = v {
      return (w as! AXUIElement)
    }
  }
  var v: CFTypeRef?
  if AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &v) == .success,
    let arr = v as? [AXUIElement], let first = arr.first
  {
    return first
  }
  return nil
}

func axFrame(_ w: AXUIElement) -> CGRect? {
  var pv: CFTypeRef?
  var sv: CFTypeRef?
  guard AXUIElementCopyAttributeValue(w, kAXPositionAttribute as CFString, &pv) == .success,
    AXUIElementCopyAttributeValue(w, kAXSizeAttribute as CFString, &sv) == .success
  else { return nil }
  var p = CGPoint.zero
  var s = CGSize.zero
  AXValueGetValue(pv as! AXValue, .cgPoint, &p)
  AXValueGetValue(sv as! AXValue, .cgSize, &s)
  return CGRect(origin: p, size: s)
}

func axSet(_ w: AXUIElement, _ r: CGRect) {
  var p = r.origin
  var s = r.size
  // position, size, position: apps clamp size to the screen edge otherwise.
  if let pv = AXValueCreate(.cgPoint, &p) { AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, pv) }
  if let sv = AXValueCreate(.cgSize, &s) { AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, sv) }
  if let pv = AXValueCreate(.cgPoint, &p) { AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, pv) }
}

func axRaise(_ w: AXUIElement) {
  AXUIElementPerformAction(w, kAXRaiseAction as CFString)
  AXUIElementSetAttributeValue(w, kAXMainAttribute as CFString, kCFBooleanTrue)
}

/// Usable area (no menu bar / Dock) of the screen holding most of `r`, in AX
/// coordinates (origin top-left of the primary display).
func visibleArea(containing r: CGRect) -> CGRect {
  let screens = NSScreen.screens
  guard let primary = screens.first else { return r }
  let ph = primary.frame.height
  var best = primary
  var bestArea: CGFloat = -1
  func toAX(_ f: CGRect) -> CGRect { CGRect(x: f.minX, y: ph - f.maxY, width: f.width, height: f.height) }
  for s in screens {
    let i = toAX(s.frame).intersection(r)
    let a = i.isNull ? 0 : i.width * i.height
    if a > bestArea { bestArea = a; best = s }
  }
  return toAX(best.visibleFrame)
}

// ------------------------------------------------------------ app lookup ----

func bundleId(for app: String) -> String? {
  switch app.lowercased() {
  case "ghostty": return "com.mitchellh.ghostty"
  default: return nil
  }
}

func runningApp(named app: String) -> NSRunningApplication? {
  if let bid = bundleId(for: app) {
    if let a = NSRunningApplication.runningApplications(withBundleIdentifier: bid).first { return a }
  }
  return NSWorkspace.shared.runningApplications.first {
    ($0.localizedName ?? "").caseInsensitiveCompare(app) == .orderedSame
  }
}

func browserApp(pid: pid_t?, state: [String: Any]) -> NSRunningApplication? {
  var candidates: [pid_t] = []
  if let p = pid, p > 0 { candidates.append(p) }
  if let p = (state["browserPid"] as? NSNumber)?.int32Value { candidates.append(p) }
  for p in candidates {
    if let a = NSRunningApplication(processIdentifier: p) { return a }
  }
  return NSWorkspace.shared.runningApplications.first {
    let n = ($0.localizedName ?? "").lowercased()
    return $0.activationPolicy == .regular && (n.contains("nixfox") || n.contains("firefox"))
  }
}

func activate(_ a: NSRunningApplication) {
  a.activate(options: [.activateAllWindows])
}

// ------------------------------------------------------------------ args ----

let argv = Array(CommandLine.arguments.dropFirst())
guard let cmd = argv.first else { fail("usage: nixfox-tile tile|untile|focus|status [options]", code: 64) }

func opt(_ name: String) -> String? {
  if let i = argv.firstIndex(of: "--" + name), i + 1 < argv.count { return argv[i + 1] }
  return nil
}

let browserPidArg: pid_t? = opt("browser-pid").flatMap { Int32($0) }

// -------------------------------------------------------------- commands ----

func cmdStatus() {
  let trusted = AXIsProcessTrusted()
  let st = loadState()
  var o: [String: Any] = [
    "ok": true, "trusted": trusted, "tiled": (st["tiled"] as? Bool) ?? false,
    "sides": ((st["tiled"] as? Bool) ?? false) ? [st["side"] as? String ?? ""] : [],
    "app": st["app"] as? String ?? "", "ratio": st["ratio"] as? Double ?? 0,
  ]
  var frames: [String: Any] = [:]
  if trusted {
    if let b = browserApp(pid: browserPidArg, state: st), let w = axWindow(of: b.processIdentifier), let f = axFrame(w) {
      frames["browser"] = rectDict(f)
    }
    if let appName = st["app"] as? String, let a = runningApp(named: appName),
      let w = axWindow(of: a.processIdentifier), let f = axFrame(w)
    {
      frames["app"] = rectDict(f)
    }
  }
  o["frames"] = frames
  if !trusted { o["hint"] = hint }
  emit(o)
}

func cmdTile() {
  needTrust()
  let appName = opt("app") ?? "Ghostty"
  let side = opt("side") ?? "right"
  guard side == "right" || side == "bottom" else { fail("side must be right or bottom", code: 64) }
  let ratio = min(0.8, max(0.15, Double(opt("ratio") ?? "0.4") ?? 0.4))
  let command = opt("command") ?? "nvim"
  var st = loadState()
  guard let browser = browserApp(pid: browserPidArg, state: st), let bwin = axWindow(of: browser.processIdentifier),
    let bframe = axFrame(bwin)
  else { fail("browser window not found") }

  // Find or launch the terminal app.
  var launched = false
  var app = runningApp(named: appName)
  var awin = app.flatMap { axWindow(of: $0.processIdentifier) }
  if awin == nil {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    p.arguments = ["-na", appName, "--args", "-e"] + command.split(separator: " ").map(String.init)
    do { try p.run() } catch { fail("could not launch \(appName): \(error)") }
    launched = true
    for _ in 0..<60 {
      Thread.sleep(forTimeInterval: 0.1)
      app = runningApp(named: appName)
      if let a = app, let w = axWindow(of: a.processIdentifier) { awin = w; break }
    }
  }
  guard let aapp = app, let aw = awin, let aframe0 = axFrame(aw) else { fail("\(appName) window not found") }

  // Keep the first (un-tiled) frames so `untile` can restore them.
  let wasTiled = (st["tiled"] as? Bool) ?? false
  let browserOrig = wasTiled ? (rectFrom(st["browserOrig"]) ?? bframe) : bframe
  let appOrig = wasTiled ? (rectFrom(st["appOrig"]) ?? aframe0) : aframe0

  let area = visibleArea(containing: wasTiled ? browserOrig : bframe)
  var bnew = area
  var anew = area
  if side == "right" {
    let aw_ = (area.width * CGFloat(ratio)).rounded()
    bnew.size.width = area.width - aw_
    anew.origin.x = area.minX + bnew.width
    anew.size.width = aw_
  } else {
    let ah = (area.height * CGFloat(ratio)).rounded()
    bnew.size.height = area.height - ah
    anew.origin.y = area.minY + bnew.height
    anew.size.height = ah
  }
  axSet(bwin, bnew)
  axSet(aw, anew)
  st = [
    "tiled": true, "side": side, "ratio": ratio, "app": appName, "command": command,
    "browserPid": Int(browser.processIdentifier), "appPid": Int(aapp.processIdentifier),
    "browserOrig": rectDict(browserOrig), "appOrig": rectDict(appOrig), "launched": launched,
  ]
  saveState(st)
  activate(aapp)
  axRaise(aw)
  emit([
    "ok": true, "tiled": true, "side": side, "launched": launched,
    "frames": ["browser": rectDict(bnew), "app": rectDict(anew)],
  ])
}

func cmdUntile() {
  needTrust()
  var st = loadState()
  guard (st["tiled"] as? Bool) ?? false else { emit(["ok": true, "tiled": false]); return }
  if let b = browserApp(pid: browserPidArg, state: st), let w = axWindow(of: b.processIdentifier),
    let f = rectFrom(st["browserOrig"])
  {
    axSet(w, f)
  }
  if let name = st["app"] as? String, let a = runningApp(named: name),
    let w = axWindow(of: a.processIdentifier), let f = rectFrom(st["appOrig"])
  {
    axSet(w, f)
  }
  st["tiled"] = false
  saveState(st)
  if let b = browserApp(pid: browserPidArg, state: st) { activate(b) }
  emit(["ok": true, "tiled": false])
}

func cmdFocus() {
  needTrust()
  let target = opt("app") ?? "Ghostty"
  let st = loadState()
  if target.lowercased() == "browser" {
    guard let b = browserApp(pid: browserPidArg, state: st) else { fail("browser not found") }
    activate(b)
    if let w = axWindow(of: b.processIdentifier) { axRaise(w) }
    emit(["ok": true, "focused": "browser"])
  } else {
    guard let a = runningApp(named: target) else { fail("\(target) is not running") }
    activate(a)
    if let w = axWindow(of: a.processIdentifier) { axRaise(w) }
    emit(["ok": true, "focused": target])
  }
}

switch cmd {
case "status": cmdStatus()
case "tile": cmdTile()
case "untile": cmdUntile()
case "focus": cmdFocus()
default: fail("unknown command \(cmd)", code: 64)
}
