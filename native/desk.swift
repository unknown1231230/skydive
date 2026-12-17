// The Mac half of desk.js. Reads windows and controls through Accessibility and
// answers one JSON line per request, in the same shape as desk.ps1.
import AppKit
import ApplicationServices

@_silgen_name("_AXUIElementGetWindow")
func windowNumber(_ element: AXUIElement, _ id: UnsafeMutablePointer<CGWindowID>) -> AXError

let roles: [String: String] = [
  "AXButton": "button", "AXMenuButton": "button", "AXDisclosureTriangle": "button",
  "AXLink": "link", "AXCheckBox": "checkbox", "AXRadioButton": "radio",
  "AXMenuItem": "menuitem", "AXMenuBarItem": "menuitem", "AXTextField": "textbox",
  "AXTextArea": "textbox", "AXComboBox": "combobox", "AXPopUpButton": "combobox",
  "AXSlider": "slider", "AXRow": "item", "AXCell": "item", "AXWebArea": "document",
]
let subroles: [String: String] = [
  "AXTabButton": "tab", "AXSwitch": "checkbox", "AXToggle": "checkbox",
  "AXSecureTextField": "password", "AXSearchField": "textbox",
]
let wanted = [
  "AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXPosition", "AXSize",
  "AXEnabled", "AXFocused", "AXChildren", "AXValue", "AXHidden",
] as CFArray

struct Win {
  var id: String
  var pid: pid_t
  var app: String
  var title: String
  var box: CGRect
  var min = false
  var element: AXUIElement?
}

func read(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func element(_ v: CFTypeRef?) -> AXUIElement? {
  guard let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
  return (v as! AXUIElement)
}
func flag(_ e: AXUIElement, _ name: String) -> Bool { (read(e, name) as? Bool) ?? false }
func point(_ v: Any?) -> CGPoint? {
  guard let v = v as CFTypeRef?, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
  var p = CGPoint.zero
  return AXValueGetValue(v as! AXValue, .cgPoint, &p) ? p : nil
}
func size(_ v: Any?) -> CGSize? {
  guard let v = v as CFTypeRef?, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
  var s = CGSize.zero
  return AXValueGetValue(v as! AXValue, .cgSize, &s) ? s : nil
}
func frame(_ e: AXUIElement) -> CGRect? {
  guard let p = point(read(e, "AXPosition")), let s = size(read(e, "AXSize")) else { return nil }
  return CGRect(origin: p, size: s)
}
func number(_ e: AXUIElement) -> CGWindowID? {
  var id: CGWindowID = 0
  return windowNumber(e, &id) == .success && id != 0 ? id : nil
}
// NSWorkspace only updates while a run loop turns.
func pump() { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.001)) }

var apps: [pid_t: AXUIElement] = [:]
func application(_ pid: pid_t) -> AXUIElement {
  if let a = apps[pid] { return a }
  let a = AXUIElementCreateApplication(pid)
  AXUIElementSetMessagingTimeout(a, 0.35)
  // Browsers and Electron apps publish their pages only after being asked.
  AXUIElementSetAttributeValue(a, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  AXUIElementSetAttributeValue(a, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
  apps[pid] = a
  return a
}
func windowsOf(_ pid: pid_t) -> [AXUIElement] {
  (read(application(pid), "AXWindows") as? [AXUIElement]) ?? []
}

func windows(_ selfPid: pid_t) -> [Win] {
  pump()
  var list: [Win] = []
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  let info = (CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]]) ?? []
  var known: [pid_t: [AXUIElement]] = [:]
  for w in info {
    guard let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != selfPid,
      let layer = w[kCGWindowLayer as String] as? Int, layer >= 0, layer < 9,
      let id = w[kCGWindowNumber as String] as? CGWindowID,
      let bounds = w[kCGWindowBounds as String] as? NSDictionary,
      let box = CGRect(dictionaryRepresentation: bounds),
      box.width >= 60, box.height >= 40,
      (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.05,
      let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular
    else { continue }
    if known[pid] == nil { known[pid] = windowsOf(pid) }
    let e = known[pid]!.first { number($0) == id }
    let name = (w[kCGWindowName as String] as? String) ?? ""
    let title = name.isEmpty ? (e.flatMap { read($0, "AXTitle") as? String } ?? "") : name
    // Shadows and helper surfaces have neither a title nor an entry of their own.
    if title.isEmpty && e == nil { continue }
    list.append(
      Win(
        id: String(id), pid: pid,
        app: app.localizedName ?? (w[kCGWindowOwnerName as String] as? String) ?? "",
        title: title, box: box, element: e))
  }
  for app in NSWorkspace.shared.runningApplications
  where app.activationPolicy == .regular && app.processIdentifier != selfPid {
    let pid = app.processIdentifier
    for e in known[pid] ?? windowsOf(pid) where flag(e, "AXMinimized") {
      guard let id = number(e), !list.contains(where: { $0.id == String(id) }) else { continue }
      list.append(
        Win(
          id: String(id), pid: pid, app: app.localizedName ?? "",
          title: (read(e, "AXTitle") as? String) ?? "", box: .zero, min: true, element: e))
    }
  }
  return list
}
func frontId(_ wins: [Win]) -> String? {
  guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return nil }
  if let w = element(read(application(pid), "AXFocusedWindow")), let id = number(w),
    wins.contains(where: { $0.id == String(id) && !$0.min })
  {
    return String(id)
  }
  return wins.first { $0.pid == pid && !$0.min }?.id
}

func clean(_ s: String) -> String {
  let t = s.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
  return t.count > 90 ? String(t.prefix(90)) : t
}
// Web links and rows often keep their words in text children.
func words(_ e: AXUIElement, _ depth: Int = 0) -> String {
  guard depth < 5, let kids = read(e, "AXChildren") as? [AXUIElement] else { return "" }
  var out = ""
  for k in kids.prefix(12) {
    let role = read(k, "AXRole") as? String
    var t = ""
    if role == "AXStaticText" {
      t = (read(k, "AXValue") as? String) ?? ""
    } else {
      t = (read(k, "AXDescription") as? String) ?? ""
      if t.isEmpty { t = (read(k, "AXTitle") as? String) ?? "" }
      if t.isEmpty { t = words(k, depth + 1) }
    }
    if !t.isEmpty { out += (out.isEmpty ? "" : " ") + t }
    if out.count > 90 { break }
  }
  return out
}

func list(_ selfPid: pid_t) -> [String: Any] {
  let began = Date()
  let spent = { Date().timeIntervalSince(began) }
  let wins = windows(selfPid)
  let front = frontId(wins)
  var rows: [[Any]] = []
  var used = 0
  func covered(_ p: CGPoint, _ before: Int) -> Bool {
    for k in 0..<before where !wins[k].min && wins[k].box.contains(p) { return true }
    return false
  }
  func visit(_ root: AXUIElement, _ index: Int, _ area: CGRect, _ until: Double, checkCover: Bool) {
    var queue = [root]
    var next = 0
    while next < queue.count && rows.count < 5000 && spent() < until {
      let e = queue[next]
      next += 1
      var values: CFArray?
      guard
        AXUIElementCopyMultipleAttributeValues(e, wanted, AXCopyMultipleAttributeOptions(), &values)
          == .success, let v = values as? [Any], v.count == 11
      else { continue }
      if (v[10] as? Bool) == true { continue }
      let role = v[0] as? String ?? ""
      let sub = v[1] as? String ?? ""
      var box = CGRect.null
      if let p = point(v[4]), let s = size(v[5]) { box = CGRect(origin: p, size: s) }
      // Skip whole branches that are scrolled out of view.
      if !box.isNull && box.width > 1 && box.height > 1 && !box.intersects(area) { continue }
      let kind = subroles[sub] ?? roles[role]
      if let kids = v[8] as? [AXUIElement], queue.count < 9000, role != "AXMenuBarItem" || (read(e, "AXSelected") as? Bool) == true {
        queue.append(contentsOf: kids.prefix(600))
      }
      guard let kind, !box.isNull, box.width >= 4, box.height >= 4, (v[6] as? Bool) != false
      else { continue }
      let middle = CGPoint(x: box.midX, y: box.midY)
      if !area.contains(middle) || (checkCover && covered(middle, index)) { continue }
      var name = kind == "password" ? "" : clean(v[2] as? String ?? "")
      if kind != "password" {
        if name.isEmpty { name = clean(v[3] as? String ?? "") }
        if name.isEmpty && kind == "combobox" { name = clean(v[9] as? String ?? "") }
        if name.isEmpty && ["button", "link", "item", "tab", "menuitem"].contains(kind) {
          name = clean(words(e))
        }
        if name.isEmpty && kind != "textbox" && kind != "combobox" { continue }
      }
      rows.append([
        kind, name, Int(box.minX.rounded()), Int(box.minY.rounded()), Int(box.width.rounded()),
        Int(box.height.rounded()), index, (v[7] as? Bool) == true ? 1 : 0,
      ])
    }
  }
  if let i = wins.firstIndex(where: { $0.id == front }),
    let bar = element(read(application(wins[i].pid), "AXMenuBar"))
  {
    visit(bar, i, CGDisplayBounds(CGMainDisplayID()), 0.25, checkCover: false)
  }
  for (i, w) in wins.enumerated() where !w.min && used < 3 && spent() < 0.9 {
    guard let e = w.element else { continue }
    var seen = 0
    for a in 1..<10 {
      for c in 1..<10 {
        let p = CGPoint(
          x: w.box.minX + w.box.width * CGFloat(a) / 10,
          y: w.box.minY + w.box.height * CGFloat(c) / 10)
        if !covered(p, i) { seen += 1 }
      }
    }
    if seen < 8 { continue }
    used += 1
    visit(e, i, w.box, 1.2, checkCover: true)
  }
  // Desktop icons that no window covers. Asks Finder only when some could be.
  let open = wins.filter { !$0.min }.map { $0.box }
  let screen = CGDisplayBounds(CGMainDisplayID())
  var bare = 0
  for a in 1..<10 {
    for c in 1..<10 {
      let p = CGPoint(
        x: screen.width * CGFloat(a) / 10, y: screen.height * CGFloat(c) / 10)
      if !open.contains(where: { $0.contains(p) }) { bare += 1 }
    }
  }
  if bare > 3, let desk = icons(), let size = desk["size"] as? Int,
    let all = desk["icons"] as? [[Any]]
  {
    for i in all {
      let x = i[1] as! Int
      let y = i[2] as! Int
      let p = CGPoint(x: x + size / 2, y: y + size / 2)
      if !open.contains(where: { $0.contains(p) }) {
        rows.append(["icon", i[0], x, y, size, size, -1, 0])
      }
    }
  }
  return [
    "ms": Int(spent() * 1000), "error": AXIsProcessTrusted() ? "" : "untrusted",
    "windows": wins.prefix(14).map { w -> [String: Any] in
      [
        "h": w.id, "app": w.app, "title": w.title, "front": w.id == front, "min": w.min,
        "box": [
          Int(w.box.minX.rounded()), Int(w.box.minY.rounded()), Int(w.box.maxX.rounded()),
          Int(w.box.maxY.rounded()),
        ],
      ]
    },
    "items": rows.filter { ($0[6] as! Int) < 14 },
  ]
}

func find(_ id: String) -> (pid_t, AXUIElement)? {
  guard let n = CGWindowID(id) else { return nil }
  pump()
  let info = CGWindowListCopyWindowInfo([.optionIncludingWindow], n) as? [[String: Any]]
  var pids = info?.compactMap { $0[kCGWindowOwnerPID as String] as? pid_t } ?? []
  if pids.isEmpty {
    pids = NSWorkspace.shared.runningApplications
      .filter { $0.activationPolicy == .regular }.map { $0.processIdentifier }
  }
  for pid in pids {
    if let e = windowsOf(pid).first(where: { number($0) == n }) { return (pid, e) }
  }
  return nil
}
func wait(_ seconds: Double, until done: () -> Bool) -> Bool {
  let end = Date(timeIntervalSinceNow: seconds)
  while Date() < end {
    if done() { return true }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.03))
  }
  return done()
}
func focus(_ id: String) -> Bool {
  guard let (pid, w) = find(id) else { return false }
  if flag(w, "AXMinimized") {
    AXUIElementSetAttributeValue(w, "AXMinimized" as CFString, kCFBooleanFalse)
  }
  let app = application(pid)
  if flag(app, "AXHidden") {
    AXUIElementSetAttributeValue(app, "AXHidden" as CFString, kCFBooleanFalse)
  }
  for _ in 0..<3 {
    AXUIElementSetAttributeValue(w, "AXMain" as CFString, kCFBooleanTrue)
    AXUIElementPerformAction(w, "AXRaise" as CFString)
    AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue)
    NSRunningApplication(processIdentifier: pid)?.activate(options: [])
    if wait(
      0.4,
      until: { NSWorkspace.shared.frontmostApplication?.processIdentifier == pid && !flag(w, "AXMinimized") })
    {
      return true
    }
  }
  // Some apps only come forward when they are opened again.
  if let url = NSRunningApplication(processIdentifier: pid)?.bundleURL {
    NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
    return wait(
      1.5, until: { NSWorkspace.shared.frontmostApplication?.processIdentifier == pid })
  }
  return false
}
// The same as Quit in the app's menu. It needs no permission of its own.
func quit(_ name: String) -> String {
  let apps = NSWorkspace.shared.runningApplications.filter { $0.localizedName == name }
  if apps.isEmpty { return "none" }
  let pids = apps.map { $0.processIdentifier }
  for app in apps { app.terminate() }
  for _ in 0..<40 {
    if pids.allSatisfy({ kill($0, 0) != 0 }) { return "gone" }
    usleep(100_000)
  }
  return "left"
}
func setFrame(
  _ w: AXUIElement, _ pid: pid_t, _ x: Double, _ y: Double, _ wide: Double, _ tall: Double
) {
  // Windows ignore a new size while this is on.
  let app = application(pid)
  let assistive = "AXEnhancedUserInterface" as CFString
  AXUIElementSetAttributeValue(app, assistive, kCFBooleanFalse)
  defer { AXUIElementSetAttributeValue(app, assistive, kCFBooleanTrue) }
  var p = CGPoint(x: x, y: y)
  var s = CGSize(width: wide, height: tall)
  let place = { if let v = AXValueCreate(.cgPoint, &p) { AXUIElementSetAttributeValue(w, "AXPosition" as CFString, v) } }
  place()
  guard wide > 0, tall > 0, let v = AXValueCreate(.cgSize, &s) else { return }
  for _ in 0..<4 {
    AXUIElementSetAttributeValue(w, "AXSize" as CFString, v)
    place()
    usleep(90_000)
    guard let now = frame(w) else { return }
    if abs(now.width - wide) < 3 && abs(now.height - tall) < 3 && abs(now.minX - x) < 3 { return }
  }
}
// The part of the main screen without the menu bar and Dock, from the top left.
func usable() -> CGRect {
  pump()
  guard let s = NSScreen.screens.first else { return CGDisplayBounds(CGMainDisplayID()) }
  let v = s.visibleFrame
  return CGRect(x: v.minX, y: s.frame.maxY - v.maxY, width: v.width, height: v.height)
}
func show(_ id: String, _ how: String) -> Bool {
  guard let (pid, w) = find(id) else { return false }
  let set = { (name: String, on: Bool) in
    AXUIElementSetAttributeValue(w, name as CFString, on ? kCFBooleanTrue : kCFBooleanFalse) == .success
  }
  switch how {
  case "minimize": return set("AXMinimized", true)
  case "restore": return set("AXMinimized", false)
  case "fullscreen": return set("AXFullScreen", true) && wait(2, until: { flag(w, "AXFullScreen") })
  case "windowed":
    if !flag(w, "AXFullScreen") { return true }
    return set("AXFullScreen", false) && wait(2, until: { !flag(w, "AXFullScreen") })
  case "maximize":
    if flag(w, "AXMinimized") { _ = set("AXMinimized", false) }
    let a = usable()
    setFrame(w, pid, a.minX, a.minY, a.width, a.height)
    return true
  default: return false
  }
}
func place(_ q: [String: Any]) -> Any {
  guard let (pid, w) = find(q["window"] as? String ?? "") else { return NSNull() }
  let n = { (k: String) in (q[k] as? NSNumber)?.doubleValue ?? 0 }
  if flag(w, "AXMinimized") {
    AXUIElementSetAttributeValue(w, "AXMinimized" as CFString, kCFBooleanFalse)
    usleep(300_000)
  }
  if flag(w, "AXFullScreen") { _ = show(q["window"] as! String, "windowed") }
  setFrame(w, pid, n("x"), n("y"), n("w"), n("c"))
  usleep(80_000)
  guard let f = frame(w) else { return NSNull() }
  return [Int(f.minX.rounded()), Int(f.minY.rounded()), Int(f.maxX.rounded()), Int(f.maxY.rounded())]
}

// Spotify and Music answer AppleScript. macOS asks the user once for each.
let players = [("Spotify", "com.spotify.client"), ("Music", "com.apple.Music")]
func script(_ source: String) -> String? {
  var error: NSDictionary?
  let out = NSAppleScript(source: source)?.executeAndReturnError(&error)
  return error == nil ? (out?.stringValue ?? "") : nil
}
func media(_ what: String, _ only: String) -> [String: Any] {
  var did = 0
  let running = players.filter {
    (only.isEmpty || $0.0.lowercased().contains(only.lowercased()))
      && !NSRunningApplication.runningApplications(withBundleIdentifier: $0.1).isEmpty
  }
  let playing = { (app: String) in
    script("tell application \"\(app)\" to return (player state as text)") == "playing"
  }
  let command = ["play": "play", "pause": "pause", "next": "next track", "previous": "previous track"][what]
  if let command {
    let active = running.filter { playing($0.0) }
    let chosen = what == "pause" ? active : Array((active.isEmpty ? running : active).prefix(1))
    for (app, _) in chosen where script("tell application \"\(app)\" to \(command)") != nil { did += 1 }
    usleep(150_000)
  }
  var sessions: [[String: Any]] = []
  for (app, _) in running {
    let now =
      script(
        "tell application \"\(app)\"\nif player state is stopped then return \"\"\nreturn (name of current track) & linefeed & (artist of current track)\nend tell"
      ) ?? ""
    let parts = now.components(separatedBy: "\n")
    sessions.append([
      "app": app, "playing": playing(app), "title": parts[0],
      "artist": parts.count > 1 ? parts[1] : "",
    ])
  }
  return ["did": did, "sessions": sessions]
}
// Volume and media keys, with the usual on-screen display.
func key(_ name: String) -> Bool {
  let codes = [
    "volumeup": 0, "volumedown": 1, "volumemute": 7, "playpause": 16, "nexttrack": 17,
    "prevtrack": 18,
  ]
  guard let code = codes[name] else { return false }
  for down in [true, false] {
    let state = down ? 0xA : 0xB
    NSEvent.otherEvent(
      with: .systemDefined, location: .zero,
      modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state << 8)), timestamp: 0,
      windowNumber: 0, context: nil, subtype: 8, data1: (code << 16) | (state << 8), data2: -1
    )?.cgEvent?.post(tap: .cghidEventTap)
  }
  return true
}
func installed() -> [[String]] {
  let home = NSHomeDirectory()
  let folders = [
    "/Applications", "/Applications/Utilities", "/System/Applications",
    "/System/Applications/Utilities", home + "/Applications", "/System/Library/CoreServices",
  ]
  var out: [[String]] = []
  for folder in folders {
    let names = (try? FileManager.default.contentsOfDirectory(atPath: folder)) ?? []
    for n in names where n.hasSuffix(".app") {
      if folder.hasSuffix("CoreServices") && n != "Finder.app" { continue }
      out.append([String(n.dropLast(4)), folder + "/" + n])
    }
  }
  return out
}

// Desktop icons, through Finder. Positions are the middle of each picture.
func quoted(_ s: String) -> String {
  "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
}
func icons() -> [String: Any]? {
  guard
    let text = script(
      """
      tell application "Finder"
        set o to icon view options of window of desktop
        set out to ((icon size of o) as text) & linefeed & ((arrangement of o) as text)
        repeat with i in (get items of desktop)
          set p to desktop position of i
          set out to out & linefeed & (item 1 of p) & "," & (item 2 of p) & "," & (name of i)
        end repeat
        return out
      end tell
      """)
  else { return nil }
  let lines = text.components(separatedBy: "\n")
  guard lines.count >= 2, let size = Int(lines[0]) else { return nil }
  let rows: [[Any]] = lines.dropFirst(2).compactMap { line in
    let parts = line.split(separator: ",", maxSplits: 2).map(String.init)
    guard parts.count == 3, let x = Int(parts[0]), let y = Int(parts[1]) else { return nil }
    return [parts[2], x - size / 2, y - size / 2]
  }
  return ["gap": [size + 50, size + 60], "size": size, "mode": lines[1], "icons": rows]
}
func arrange(_ list: [[Any]], _ mode: String) -> Any {
  guard let now = icons(), let size = now["size"] as? Int else { return NSNull() }
  let known = ["not arranged", "snap to grid", "arranged by name", "arranged by modification date",
    "arranged by creation date", "arranged by size", "arranged by kind", "arranged by label"]
  let back = known.contains(mode) ? mode : "not arranged"
  var lines = ["set arrangement of icon view options of window of desktop to not arranged"]
  for row in list where row.count == 3 {
    guard let name = row[0] as? String, let x = (row[1] as? NSNumber)?.intValue,
      let y = (row[2] as? NSNumber)?.intValue
    else { continue }
    lines.append(
      "try\nset desktop position of item \(quoted(name)) of desktop to {\(x + size / 2), \(y + size / 2)}\nend try")
  }
  if back != "not arranged" {
    lines.append("set arrangement of icon view options of window of desktop to \(back)")
  }
  guard script("tell application \"Finder\"\n" + lines.joined(separator: "\n") + "\nend tell") != nil
  else { return NSNull() }
  return icons() ?? NSNull()
}

func answer(_ id: Any, _ value: Any) {
  let body: [String: Any] = ["id": id, "value": value]
  guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
  FileHandle.standardOutput.write(data + Data([10]))
}
answer(0, true)
while let line = readLine() {
  guard let q = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any],
    let id = q["id"], let op = q["op"] as? String
  else { continue }
  let text = { (k: String) in q[k] as? String ?? "" }
  autoreleasepool {
    switch op {
    case "list": answer(id, list(pid_t((q["self"] as? NSNumber)?.int32Value ?? 0)))
    case "focus": answer(id, focus(text("window")))
    case "show": answer(id, show(text("window"), text("how")))
    case "place": answer(id, place(q))
    case "media": answer(id, media(text("do"), text("app")))
    case "key": answer(id, key(text("name")))
    case "icons": answer(id, icons() ?? NSNull())
    case "arrange": answer(id, arrange(q["icons"] as? [[Any]] ?? [], text("mode")))
    case "apps": answer(id, installed())
    case "quit": answer(id, quit(text("name")))
    default: answer(id, NSNull())
    }
  }
}
