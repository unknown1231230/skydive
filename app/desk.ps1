$ErrorActionPreference = 'Stop'
$out = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false)); $out.AutoFlush = $true
$in = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false))
$wpf = [IO.Path]::Combine([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory(), 'WPF')
$refs = foreach ($lib in 'WindowsBase','UIAutomationTypes','UIAutomationClient') { $f = [IO.Path]::Combine($wpf, $lib + '.dll'); [void][Reflection.Assembly]::LoadFrom($f); $f }
Add-Type -ReferencedAssemblies $refs -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Globalization; using System.Runtime.InteropServices; using System.Text; using System.Windows; using System.Windows.Automation;
public static class Icons {
  [ComImport, Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")] class ShellWindowsClass { }
  [ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)] interface IShellWindows {
    int Count { get; } void Item(); void NewEnum(); void Register(); void RegisterPending(); void Revoke(); void OnNavigate(); void OnActivated();
    [return: MarshalAs(UnmanagedType.IUnknown)] object FindWindowSW(ref object loc, ref object root, int kind, out int hwnd, int options);
  }
  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IServices { [PreserveSig] int QueryService(ref Guid s, ref Guid i, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IBrowser {
    void GetWindow(out IntPtr h); void Help(); void InsertMenus(); void SetMenu(); void RemoveMenus(); void SetStatus(); void EnableModeless(); void Translate(); void Browse(); void GetStream(); void GetControl(); void SendControl();
    void QueryActiveShellView([MarshalAs(UnmanagedType.IUnknown)] out object v);
  }
  struct P { public int x, y; }
  [ComImport, Guid("1af3a467-214f-4298-908e-06b03e0b39f9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IView {
    void GetMode(out int m); void SetMode(int m); void GetFolder(ref Guid i, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    void Item(int i, out IntPtr pidl); void ItemCount(uint f, out int n); void Items(); void Marked(); void Focused();
    void GetItemPosition(IntPtr pidl, out P p); void GetSpacing(out P p); void GetDefaultSpacing(); void GetAutoArrange(); void SelectItem(int i, uint f);
    void SelectAndPositionItems(uint n, [MarshalAs(UnmanagedType.LPArray)] IntPtr[] pidls, [MarshalAs(UnmanagedType.LPArray)] P[] at, uint flags);
    void SetGroupBy(); void GetGroupBy(); void SetViewProperty(); void GetViewProperty(); void SetTile(); void SetExtendedTile(); void SetText();
    void SetFlags(uint mask, uint flags); void GetFlags(out uint flags); void SortCount(); void SetSort(); void GetSort();
    void GetItem(int i, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    void GetVisibleItem(); void GetSelectedItem(); void GetSelection(); void GetSelectionState(); void Invoke(); void SetViewModeAndIconSize(int m, int s); void GetViewModeAndIconSize(out int m, out int s);
  }
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IItem { void Bind(); void Parent(); void GetDisplayName(int kind, [MarshalAs(UnmanagedType.LPWStr)] out string s); }
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  static P Origin() { return new P { x = GetSystemMetrics(76), y = GetSystemMetrics(77) }; }
  static IView view;
  static void Open() {
    if (view != null) { try { int n; view.ItemCount(2, out n); return; } catch { view = null; } }
    object at = 0, none = null; int h;
    var found = (IServices)((IShellWindows)new ShellWindowsClass()).FindWindowSW(ref at, ref none, 8, out h, 1);
    Guid s = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), i = typeof(IBrowser).GUID; object b, v;
    if (found.QueryService(ref s, ref i, out b) != 0) throw new Exception("No desktop");
    ((IBrowser)b).QueryActiveShellView(out v); view = (IView)v;
  }
  // Every desktop icon with the centre of its picture, in screen pixels.
  public static List<KeyValuePair<string, int[]>> Read(out int[] info) {
    Open(); int n, mode, size; uint flags; P gap, o = Origin(); view.ItemCount(2, out n); view.GetSpacing(out gap); view.GetFlags(out flags); view.GetViewModeAndIconSize(out mode, out size);
    info = new[] { gap.x, gap.y, size, (int)(flags & 5), o.x, o.y };
    var list = new List<KeyValuePair<string, int[]>>(); Guid iid = typeof(IItem).GUID;
    for (int k = 0; k < n; k++) {
      IntPtr pidl; view.Item(k, out pidl); P p; try { view.GetItemPosition(pidl, out p); } finally { Marshal.FreeCoTaskMem(pidl); }
      object item; view.GetItem(k, ref iid, out item); string name; ((IItem)item).GetDisplayName(0, out name);
      list.Add(new KeyValuePair<string, int[]>(name, new[] { p.x + o.x, p.y + o.y }));
    }
    return list;
  }
  // flags: 1 keeps Windows sorting them itself, 4 snaps them to its grid.
  public static void Set(int[] index, int[] x, int[] y, int flags) {
    Open(); P o = Origin(); view.SetFlags(5, (uint)flags);
    var ids = new IntPtr[index.Length]; var at = new P[index.Length];
    try {
      for (int k = 0; k < index.Length; k++) { view.Item(index[k], out ids[k]); at[k].x = x[k] - o.x; at[k].y = y[k] - o.y; }
      if (ids.Length > 0) view.SelectAndPositionItems((uint)ids.Length, ids, at, 0x80);
    } finally { foreach (var id in ids) if (id != IntPtr.Zero) Marshal.FreeCoTaskMem(id); }
  }
}
public static class Desk {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out Box v, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box b);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int c, uint f);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  struct Box { public int l, t, r, b; }
  class Win { public IntPtr h; public int pid; public string title, app; public Box box; public bool min, menu; }
  class Row { public string role, name; public Rect r; public int win; public bool focus; }
  public static string Q(string s) { var b = new StringBuilder("\""); foreach (char c in s ?? "") { if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c < 32 || c == '\u2028' || c == '\u2029') b.Append(' '); else b.Append(c); } return b.Append('"').ToString(); }
  static string N(double d) { return Math.Round(d).ToString(CultureInfo.InvariantCulture); }
  static List<Win> Windows(int self) {
    var list = new List<Win>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int pid; GetWindowThreadProcessId(h, out pid); if (pid == self) return true;
      int cloak; if (DwmGetWindowAttribute(h, 14, out cloak, 4) == 0 && cloak != 0) return true;
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;
      var t = new StringBuilder(200); GetWindowText(h, t, 200); if (t.Length == 0) return true;
      var c = new StringBuilder(80); GetClassName(h, c, 80); if (c.ToString() == "Progman" || c.ToString() == "WorkerW") return true;
      var w = new Win { h = h, pid = pid, title = t.ToString(), min = IsIconic(h) };
      DwmGetWindowAttribute(h, 9, out w.box, 16);
      if (!w.min && (w.box.r - w.box.l < 60 || w.box.b - w.box.t < 40)) return true;
      try { using (var p = Process.GetProcessById(pid)) w.app = p.ProcessName; } catch { w.app = ""; }
      list.Add(w); return true;
    }, IntPtr.Zero);
    return list;
  }
  // Pop-ups of the front app. They have no title, so Windows() leaves them out.
  static List<Win> Popups(int self, IntPtr front) {
    var list = new List<Win>(); int owner; GetWindowThreadProcessId(front, out owner); if (owner == 0 || owner == self) return list;
    EnumWindows((h, l) => {
      int pid; if (h == front || !IsWindowVisible(h)) return true; GetWindowThreadProcessId(h, out pid); if (pid != owner) return true;
      int cloak; if (DwmGetWindowAttribute(h, 14, out cloak, 4) == 0 && cloak != 0) return true;
      var t = new StringBuilder(200); GetWindowText(h, t, 200); if (t.Length > 0 && (GetWindowLong(h, -20) & 0x80) == 0) return true;
      var c = new StringBuilder(80); GetClassName(h, c, 80); var k = c.ToString(); if (k == "Progman" || k == "WorkerW" || k.StartsWith("Shell_")) return true;
      var w = new Win { h = h, pid = pid, title = "", menu = true }; if (DwmGetWindowAttribute(h, 9, out w.box, 16) != 0) GetWindowRect(h, out w.box);
      if (w.box.r - w.box.l < 40 || w.box.b - w.box.t < 20) return true;
      try { using (var p = Process.GetProcessById(pid)) w.app = p.ProcessName; } catch { w.app = ""; }
      list.Add(w); return list.Count < 8;
    }, IntPtr.Zero);
    return list;
  }
  static void Read(List<Win> wins, int i, List<Row> rows) {
    var w = wins[i]; AutomationElementCollection all; using (cache.Activate()) all = AutomationElement.FromHandle(w.h).FindAll(TreeScope.Descendants, want);
    foreach (AutomationElement e in all) {
      var c = e.Cached; var r = c.BoundingRectangle; string role = Role(c.ControlType); if (role == null || r.IsEmpty || r.Width < 4 || r.Height < 4) continue;
      string name = (c.Name ?? "").Trim(); if (name.Length == 0 && role != "textbox" && role != "combobox") continue;
      if (c.IsPassword) { role = "password"; name = ""; }
      double x = r.X + r.Width / 2, y = r.Y + r.Height / 2; if (!In(w.box, x, y)) continue;
      bool hidden = false; for (int k = 0; k < i && !hidden; k++) hidden = !wins[k].min && In(wins[k].box, x, y); if (hidden) continue;
      rows.Add(new Row { role = role, name = name.Length > 90 ? name.Substring(0, 90) : name, r = r, win = i, focus = c.HasKeyboardFocus });
      if (rows.Count >= 5000) break;
    }
  }
  static string Role(ControlType t) {
    if (t == ControlType.Button || t == ControlType.SplitButton) return "button"; if (t == ControlType.Hyperlink) return "link"; if (t == ControlType.CheckBox) return "checkbox";
    if (t == ControlType.TabItem) return "tab"; if (t == ControlType.RadioButton) return "radio"; if (t == ControlType.MenuItem) return "menuitem"; if (t == ControlType.ListItem || t == ControlType.DataItem || t == ControlType.TreeItem) return "item";
    if (t == ControlType.Edit) return "textbox"; if (t == ControlType.ComboBox) return "combobox"; if (t == ControlType.Slider) return "slider"; if (t == ControlType.Document) return "document"; return null;
  }
  static CacheRequest cache; static Condition want;
  static void Init() {
    cache = new CacheRequest();
    foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.IsPasswordProperty }) cache.Add(p);
    var types = new List<Condition>();
    foreach (var t in new[] { ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.CheckBox, ControlType.TabItem, ControlType.RadioButton, ControlType.MenuItem, ControlType.ListItem, ControlType.DataItem, ControlType.TreeItem, ControlType.Edit, ControlType.ComboBox, ControlType.Slider, ControlType.Document }) types.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, t));
    want = new AndCondition(new PropertyCondition(AutomationElement.IsOffscreenProperty, false), new PropertyCondition(AutomationElement.IsEnabledProperty, true), new OrCondition(types.ToArray()));
  }
  static bool In(Box b, double x, double y) { return x >= b.l && x < b.r && y >= b.t && y < b.b; }
  public static string List(int self, int max) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); if (cache == null) Init();
    var clock = Stopwatch.StartNew(); var wins = Windows(self); var front = GetForegroundWindow(); var rows = new List<Row>(); int used = 0; string error = "";
    var menus = new List<Win>();
    foreach (var m in Popups(self, front)) {
      menus.Add(m); var found = new List<Row>(); try { Read(menus, menus.Count - 1, found); } catch { }
      if (found.Exists(r => r.role == "menuitem")) rows.AddRange(found); else menus.RemoveAt(menus.Count - 1);
    }
    wins.InsertRange(0, menus);
    for (int i = menus.Count; i < wins.Count && used < 3 && clock.ElapsedMilliseconds < 700; i++) {
      var w = wins[i]; if (w.min) continue;
      // Skip windows that are almost entirely covered.
      int seen = 0; for (int a = 1; a < 10; a++) for (int c = 1; c < 10; c++) { double px = w.box.l + (w.box.r - w.box.l) * a / 10.0, py = w.box.t + (w.box.b - w.box.t) * c / 10.0; bool cover = false; for (int k = 0; k < i && !cover; k++) cover = !wins[k].min && In(wins[k].box, px, py); if (!cover) seen++; }
      if (seen < 8) continue; used++;
      try {
        Read(wins, i, rows);
      } catch (Exception e) { error = e.GetType().Name + " " + e.Message; }
    }
    // Desktop icons that no window covers.
    try {
      int wide = GetSystemMetrics(0), tall = GetSystemMetrics(1), open = 0; for (int a = 1; a < 10; a++) for (int c = 1; c < 10; c++) { bool cover = false; foreach (var w in wins) cover = cover || (!w.min && In(w.box, wide * a / 10.0, tall * c / 10.0)); if (!cover) open++; }
      if (open > 3) { int[] info; foreach (var i in Icons.Read(out info)) { double x = i.Value[0] + info[2] / 2.0, y = i.Value[1] + info[2] / 2.0; bool cover = false; foreach (var w in wins) cover = cover || (!w.min && In(w.box, x, y)); if (!cover) rows.Add(new Row { role = "icon", name = i.Key, r = new Rect(i.Value[0], i.Value[1], info[2], info[2]), win = -1 }); } }
    } catch (Exception e) { error = "icons " + e.Message; }
    var b = new StringBuilder("{\"ms\":" + clock.ElapsedMilliseconds + ",\"error\":" + Q(error) + ",\"windows\":["); 
    for (int i = 0; i < wins.Count && i < 60; i++) { var w = wins[i]; if (i > 0) b.Append(','); b.Append("{\"h\":\"" + w.h.ToInt64() + "\",\"app\":" + Q(w.app) + ",\"title\":" + Q(w.title) + ",\"front\":" + (w.h == front ? "true" : "false") + ",\"min\":" + (w.min ? "true" : "false") + (w.menu ? ",\"menu\":true" : "") + ",\"box\":[" + w.box.l + "," + w.box.t + "," + w.box.r + "," + w.box.b + "]}"); }
    b.Append("],\"items\":["); bool first = true;
    foreach (var r in rows) { if (!first) b.Append(','); first = false; b.Append("[" + Q(r.role) + "," + Q(r.name) + "," + N(r.r.X) + "," + N(r.r.Y) + "," + N(r.r.Width) + "," + N(r.r.Height) + "," + r.win + "," + (r.focus ? "1" : "0") + "]"); }
    return b.Append("]}").ToString();
  }
  public static string IconList() {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); int[] info; var all = Icons.Read(out info);
    var b = new StringBuilder("{\"gap\":[" + info[0] + "," + info[1] + "],\"size\":" + info[2] + ",\"mode\":" + info[3] + ",\"icons\":[");
    for (int i = 0; i < all.Count; i++) { if (i > 0) b.Append(','); b.Append("[" + Q(all[i].Key) + "," + all[i].Value[0] + "," + all[i].Value[1] + "]"); }
    return b.Append("]}").ToString();
  }
  public static string Arrange(string[] names, int[] x, int[] y, string mode) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); int[] info; var all = Icons.Read(out info); var used = new HashSet<int>();
    var index = new List<int>(); var left = new List<int>(); var top = new List<int>();
    for (int k = 0; k < names.Length; k++) for (int i = 0; i < all.Count; i++) if (all[i].Key == names[k] && used.Add(i)) { index.Add(i); left.Add(x[k]); top.Add(y[k]); break; }
    Icons.Set(index.ToArray(), left.ToArray(), top.ToArray(), mode == "grid" ? info[3] & 4 : mode == "free" ? 0 : int.Parse(mode));
    return IconList();
  }
  // Names at a point, from the control up to what holds it.
  public static string At(double x, double y) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); var b = new StringBuilder("["); var e = AutomationElement.FromPoint(new System.Windows.Point(x, y)); var up = TreeWalker.ControlViewWalker;
    for (int i = 0; i < 5 && e != null; i++) { string n = (e.Current.Name ?? "").Trim(); if (i > 0) b.Append(','); b.Append(Q(n.Length > 90 ? n.Substring(0, 90) : n)); e = up.GetParent(e); }
    return b.Append("]").ToString();
  }
  // The words of a page or document, also the part that is scrolled away.
  public static string Words(string id, int max) {
    var h = new IntPtr(long.Parse(id)); if (h == IntPtr.Zero || !IsWindow(h)) h = GetForegroundWindow();
    var root = AutomationElement.FromHandle(h); string best = ""; bool page = false;
    var kinds = new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
    int seen = 0;
    foreach (AutomationElement e in root.FindAll(TreeScope.Descendants, new AndCondition(kinds, new PropertyCondition(AutomationElement.IsOffscreenProperty, false), new PropertyCondition(AutomationElement.IsPasswordProperty, false)))) {
      if (++seen > 12) break; object t; if (!e.TryGetCurrentPattern(TextPattern.Pattern, out t)) continue;
      // A page comes before any box around it, like the address bar.
      bool doc = e.Current.ControlType == ControlType.Document; if (page && !doc) continue; if (doc && !page) { page = true; best = ""; }
      try { string s = ((TextPattern)t).DocumentRange.GetText(max); if (s.Length > best.Length) best = s; } catch { }
    }
    return Q(best);
  }
  // Same as clicking the X.
  public static string Shut(string[] ids) {
    foreach (var id in ids) { var h = new IntPtr(long.Parse(id)); if (IsWindow(h)) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); }
    return "true";
  }
  public static string Show(string id, int how) {
    var h = new IntPtr(long.Parse(id)); if (!IsWindow(h)) return "false";
    ShowWindow(h, how); return "true";
  }
  // Puts the visible frame exactly at x,y. Windows adds invisible borders.
  public static string Place(string id, int x, int y, int w, int c) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var h = new IntPtr(long.Parse(id)); if (!IsWindow(h)) return "null";
    if (IsIconic(h) || IsZoomed(h)) { ShowWindow(h, 9); System.Threading.Thread.Sleep(250); }
    Box seen = new Box(), real;
    for (int i = 0; i < 2; i++) {
      GetWindowRect(h, out real); if (DwmGetWindowAttribute(h, 9, out seen, 16) != 0) seen = real;
      bool size = w > 0 && c > 0;
      SetWindowPos(h, IntPtr.Zero, x - (seen.l - real.l), y - (seen.t - real.t), size ? w + (seen.l - real.l) + (real.r - seen.r) : 0, size ? c + (seen.t - real.t) + (real.b - seen.b) : 0, size ? 0x14u : 0x15u);
      System.Threading.Thread.Sleep(90);
    }
    DwmGetWindowAttribute(h, 9, out seen, 16);
    return "[" + seen.l + "," + seen.t + "," + seen.r + "," + seen.b + "]";
  }
  public static string Focus(string id) {
    var h = new IntPtr(long.Parse(id)); if (!IsWindow(h)) return "false";
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int i = 0; i < 3 && GetForegroundWindow() != h; i++) { keybd_event(0xFC, 0, 0, UIntPtr.Zero); keybd_event(0xFC, 0, 2, UIntPtr.Zero); BringWindowToTop(h); SetForegroundWindow(h); System.Threading.Thread.Sleep(60); }
    // Windows can refuse a plain request. Minimising and restoring always activates.
    if (GetForegroundWindow() != h) { ShowWindow(h, 6); System.Threading.Thread.Sleep(60); ShowWindow(h, 9); System.Threading.Thread.Sleep(120); }
    return GetForegroundWindow() == h ? "true" : "false";
  }
}
'@
$script:media = $null
function Wait-Op($op, $type) { $t = $script:asTask.MakeGenericMethod($type).Invoke($null, @($op)); if ($t.Wait(1200)) { $t.Result } }
function Invoke-Media($do, $app) {
  if (-not $script:media) {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
    $script:asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
    $script:media = Wait-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  }
  $all = @($script:media.GetSessions()); $now = $script:media.GetCurrentSession(); $did = 0
  $mine = @($all | Where-Object { -not $app -or $_.SourceAppUserModelId -match [regex]::Escape($app) })
  $playing = @($mine | Where-Object { "$($_.GetPlaybackInfo().PlaybackStatus)" -eq 'Playing' })
  if ($do -eq 'pause') { foreach ($s in $playing) { if (Wait-Op ($s.TryPauseAsync()) ([bool])) { $did++ } } }
  elseif ($do -in 'play','next','previous') {
    $one = if ($do -ne 'play' -and $playing.Count) { $playing[0] } elseif ($mine.Count -and ($app -or -not $now)) { $mine[0] } else { $now }
    if ($one) {
      $op = if ($do -eq 'play') { $one.TryPlayAsync() } elseif ($do -eq 'next') { $one.TrySkipNextAsync() } else { $one.TrySkipPreviousAsync() }
      if (Wait-Op $op ([bool])) { $did++ }
    }
  }
  $rows = @($all | ForEach-Object { $p = Wait-Op ($_.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]); @{ app = $_.SourceAppUserModelId; playing = ("$($_.GetPlaybackInfo().PlaybackStatus)" -eq 'Playing'); title = "$($p.Title)"; artist = "$($p.Artist)" } })
  ConvertTo-Json -Compress -Depth 4 -InputObject @{ did = $did; sessions = $rows }
}
$out.WriteLine('{"id":0,"value":true}')
while ($null -ne ($line = $in.ReadLine())) {
  $q = ConvertFrom-Json -InputObject $line; $v = 'null'
  try {
    if ($q.op -eq 'list') { $v = [Desk]::List($q.self, 0) }
    elseif ($q.op -eq 'at') { $v = [Desk]::At($q.x, $q.y) }
    elseif ($q.op -eq 'read') { $v = [Desk]::Words($q.window, 60000) }
    elseif ($q.op -eq 'focus') { $v = [Desk]::Focus($q.window) }
    elseif ($q.op -eq 'show') { $v = [Desk]::Show($q.window, $q.how) }
    elseif ($q.op -eq 'shut') { $v = [Desk]::Shut(@($q.windows)) }
    elseif ($q.op -eq 'running') { $v = ConvertTo-Json -Compress -InputObject @(Get-Process | Select-Object -ExpandProperty ProcessName -Unique) }
    elseif ($q.op -eq 'quit') { Get-Process | Where-Object { $_.ProcessName -eq $q.name -and $_.Id -ne $PID } | Stop-Process -Force -ErrorAction SilentlyContinue; $v = 'true' }
    elseif ($q.op -eq 'place') { $v = [Desk]::Place($q.window, $q.x, $q.y, $q.w, $q.c) }
    elseif ($q.op -eq 'icons') { $v = [Desk]::IconList() }
    elseif ($q.op -eq 'arrange') { $v = [Desk]::Arrange(@($q.icons | ForEach-Object { $_[0] }), @($q.icons | ForEach-Object { $_[1] }), @($q.icons | ForEach-Object { $_[2] }), "$($q.mode)") }
    elseif ($q.op -eq 'media') { $v = Invoke-Media $q.do $q.app }
    elseif ($q.op -eq 'apps') { $v = ConvertTo-Json -Compress -InputObject @(Get-StartApps | ForEach-Object { ,@($_.Name, $_.AppID) }) }
  } catch { $v = 'null' }
  $out.WriteLine('{"id":' + $q.id + ',"value":' + $v + '}')
}
