// Skydive's own mouse and keys on Windows. Clicks, scrolling and typing go
// straight to the window they are meant for, so the person can keep using the
// real mouse and keyboard. Only windows that can't take input that way get the
// real mouse, for a few hundredths of a second.
const { setTimeout: wait } = require("node:timers/promises");

const message = {
  move: 0x200,
  wheel: 0x20a,
  sideways: 0x20e,
  keyDown: 0x100,
  keyUp: 0x101,
  char: 0x102,
};
const buttons = {
  left: { down: 0x201, up: 0x202, again: 0x203, held: 1 },
  right: { down: 0x204, up: 0x205, again: 0x206, held: 2 },
  middle: { down: 0x207, up: 0x208, again: 0x209, held: 16 },
};
// Windows that handle mouse messages the same way as a real mouse. Newer kinds,
// like Settings or the Start menu, ignore them.
const takes =
  /^(?:Chrome_|Button$|Edit$|RichEdit|ComboBox|ListBox$|Static$|SysListView32$|SysTreeView32$|SysTabControl32$|ToolbarWindow32$|msctls_|WindowsForms10\.|Notepad|Scintilla$|MozillaWindowClass$|#32770$)/;
const browser = /^Chrome_/;
// And which ones read keys from their messages. The rest, like Terminal,
// Settings and most games, only see the real keyboard.
const reads =
  /^(?:Chrome_|Edit$|RichEdit|ComboBox|Button$|ListBox$|Static$|SysListView32$|SysTreeView32$|SysTabControl32$|WindowsForms10\.|Scintilla$|MozillaWindowClass$|ConsoleWindowClass$|#32770$|CabinetWClass$|OpusApp$|_WwG$|XLMAIN$)/;
// Left and right twins of the keys that are held during a combination.
const heldKeys = {
  ctrl: [0x11, 0xa2],
  control: [0x11, 0xa2],
  shift: [0x10, 0xa0],
  alt: [0x12, 0xa4],
};
// Arrows, home, end, insert and delete are marked as the keys on the right.
const far = (code) => (code >= 33 && code <= 46 ? 1 << 24 : 0);
const pack = (x, y) => ((y & 0xffff) << 16) | (x & 0xffff);

class OwnMouse {
  // `win` talks to Windows, `real` is the shared mouse, `show` draws ours.
  constructor({ win, real, cursor, press, show = () => {}, delay = wait }) {
    Object.assign(this, { win, real, cursor, press, show, delay });
    // The window our keys belong to, whatever the person has in front.
    this.home = 0;
  }
  // Where a point ends up: the window under it, and the point inside of it.
  at(p) {
    const h = this.win.under(p);
    if (!h) throw Error("There is no window there.");
    return { h, root: this.win.root(h), kind: this.win.kind(h) };
  }
  send(h, what, w, l) {
    if (!this.win.post(h, what, w, l))
      throw Error(
        "Windows blocks input to that window. It probably runs as administrator, like Task Manager. Use close or run instead.",
      );
  }
  // Every click starts with a move, or the page thinks nobody is there.
  hover(h, p, held = 0) {
    const at = this.win.inside(h, p);
    this.send(h, message.move, held, pack(at.x, at.y));
    return pack(at.x, at.y);
  }
  // True when a click with ctrl or shift can go the quiet way too.
  canHold(p, modifiers) {
    // Only for a window behind. In front, the real keys are the person's.
    return (
      this.at(p).root !== this.win.front() &&
      modifiers.every((m) => m === "ctrl" || m === "shift") &&
      takes.test(this.at(p).kind)
    );
  }
  async click(p, button = "left", count = 1, modifiers = []) {
    const { h, root, kind } = this.at(p);
    this.follow(root);
    this.show(p, "click");
    // Like any click, it brings its window forward. But never over the window
    // the person is busy in.
    if (root !== this.win.front() && this.win.idle() > 4000) {
      this.win.raise(root);
      await this.delay(40);
    }
    if (!takes.test(kind)) {
      // Ask the control itself before touching the real mouse.
      if (button === "left" && count === 1 && (await this.press?.(p))) return;
      return this.borrow(p, () => this.real.click(p, button, count));
    }
    const keys = buttons[button] || buttons.left;
    const spot = this.hover(h, p);
    await this.delay(12);
    const held =
      (modifiers.includes("shift") ? 4 : 0) |
      (modifiers.includes("ctrl") ? 8 : 0);
    const press = async () => {
      for (let i = 0; i < count; i++) {
        this.send(h, i % 2 ? keys.again : keys.down, keys.held | held, spot);
        this.send(h, keys.up, held, spot);
      }
    };
    if (held) await this.holding(h, modifiers, press);
    else await press();
  }
  async scroll(p, dy, sideways = false) {
    const place = p || this.middle();
    const { h, kind } = this.at(place);
    if (p) this.show(p, "scroll");
    if (!takes.test(kind))
      return this.borrow(place, () => this.real.scroll(dy));
    this.hover(h, place);
    // Pages scroll smoothly in notches of 120, like a real wheel sends.
    for (let left = Math.abs(dy); left > 0; left -= 120) {
      const notch = Math.sign(sideways ? dy : -dy) * Math.min(120, left);
      this.send(
        h,
        sideways ? message.sideways : message.wheel,
        (notch << 16) >>> 0,
        pack(place.x, place.y),
      );
    }
  }
  middle() {
    const box = this.win.box(this.target());
    return {
      x: Math.round((box.left + box.right) / 2),
      y: Math.round((box.top + box.bottom) / 2),
    };
  }
  // Drawing inside one window. The real mouse stays with the person. Dragging
  // files and cards between windows can't be done like this.
  canDraw(p) {
    return browser.test(this.at(p).kind);
  }
  async draw(path, alive = () => {}) {
    const { h, root } = this.at(path[0]);
    this.follow(root);
    let here = path[0];
    let spot = this.hover(h, here);
    await this.delay(12);
    this.send(h, buttons.left.down, 1, spot);
    // By the clock, because a short wait can take three times as long.
    const began = performance.now();
    let gone = 0;
    try {
      for (const next of path.slice(1)) {
        const start = here;
        const far = Math.hypot(next.x - start.x, next.y - start.y);
        const hops = Math.max(1, Math.ceil(far / 16));
        for (let i = 1; i <= hops; i++) {
          alive();
          here = {
            x: Math.round(start.x + ((next.x - start.x) * i) / hops),
            y: Math.round(start.y + ((next.y - start.y) * i) / hops),
          };
          spot = this.hover(h, here, 1);
          this.show(here, "drag");
          gone += far / hops;
          const early = gone / 2.5 - (performance.now() - began);
          if (early > 3) await this.delay(early);
        }
      }
      await this.delay(12);
    } finally {
      this.send(h, buttons.left.up, 0, spot);
    }
  }
  // We used the real mouse or keyboard just now.
  used() {
    this.acted = performance.now();
  }
  // The person is typing or moving the mouse right now.
  busy() {
    const idle = this.win.idle();
    return idle < 350 && performance.now() - idle > (this.acted || 0) + 90;
  }
  // Never in the middle of somebody's own drag.
  async free() {
    for (let i = 0; i < 60 && this.win.pressing(); i++) await this.delay(50);
    if (this.win.pressing())
      throw Error("You were holding the mouse button, so nothing was clicked.");
  }
  async borrow(p, act) {
    await this.free();
    const before = this.cursor();
    this.acted = performance.now();
    this.real.move(p);
    try {
      this.win.pin(p);
      await this.delay(15);
      act();
      await this.delay(25);
    } finally {
      this.win.pin(null);
      this.real.move(before);
    }
  }
  // Keys follow the window we last worked in. If the person has moved on to
  // another one, they are sent there behind the scenes.
  target() {
    const { win } = this;
    const front = win.front();
    if (!this.home || this.home === front) return front;
    if (win.usable(this.home)) {
      this.owner = win.owner(this.home);
      // "Save as" blocks the window it belongs to, and gets the keys.
      const popup = win.popup(this.home);
      return popup && win.usable(popup) ? popup : this.home;
    }
    // A dialog that closed gives its window back.
    if (this.owner && win.usable(this.owner)) return (this.home = this.owner);
    // Ours is gone, and the person is busy in one of their own.
    if (front === this.theirs && win.process(front) !== this.program)
      throw Error(
        "The window you worked in is gone. Use open to pick the next one.",
      );
    return front;
  }
  follow(h) {
    this.home = Number(h) || 0;
    this.owner = 0;
    this.program = this.home ? this.win.process(this.home) : 0;
    const front = this.win.front();
    this.theirs = front === this.home ? 0 : front;
  }
  // Start a request in the window the person has in front.
  settle() {
    this.follow(this.win.front());
  }
  // Call before and after an action. A window that came to the front because
  // of it is the one to go on in. One the person went to isn't.
  look(before) {
    const now = this.win.front();
    if (before === undefined) {
      this.since = performance.now();
      return now;
    }
    if (!now || now === before) return now;
    const ours =
      this.win.process(now) === this.program ||
      (this.acted || 0) >= this.since ||
      this.win.idle() > performance.now() - this.since;
    if (ours) this.follow(now);
    else this.theirs = now;
    return now;
  }
  // True when our window isn't the one the person is using.
  behind() {
    return this.target() !== this.win.front();
  }
  // The box that has the keyboard inside of that window.
  box() {
    const h = this.target();
    return this.win.focused(h) || h;
  }
  // A browser in the background ignores keys, and loses the first one after a
  // click. Tell it that it is in use. It stays where it is.
  async wake() {
    const h = this.target();
    if (h === this.win.front() || !browser.test(this.win.kind(h))) return;
    const now = performance.now();
    const again = this.woken?.h === h && now - this.woken.at < 1500;
    this.woken = { h, at: now };
    if (again) return;
    for (const [what, w] of [
      [0x86, 1],
      [0x06, 1],
      [0x07, 0],
    ])
      this.send(h, what, w, 0);
    await this.delay(60);
  }
  // Whether our window notices keys that are sent to it.
  hears() {
    return reads.test(this.win.kind(this.box()));
  }
  // Holds keys down inside of the other program only. The person's own
  // keyboard never notices.
  async holding(h, names, act) {
    // A slow program would see the key after ctrl is up again.
    const slow = this.win.slow(h);
    const codes = names.flatMap((n) => heldKeys[n] || []);
    const release = this.win.hold(h, codes);
    if (!release) throw Error("That program is busy. Try again.");
    try {
      await act();
      await this.delay(Math.min(400, 30 + slow * 3));
    } finally {
      release();
    }
  }
  // Ctrl+s and the like, for a window the person isn't using.
  async chord(names, code) {
    await this.wake();
    const h = this.box();
    const alt = names.includes("alt") && !names.includes("ctrl");
    await this.holding(h, names, () => this.key(h, code, alt));
  }
  async type(text, alive = () => {}) {
    await this.wake();
    const h = this.box();
    for (const c of text.replace(/\r\n?/g, "\n")) {
      alive();
      if (c === "\n") await this.key(h, 13);
      else
        for (let i = 0; i < c.length; i++)
          this.send(h, message.char, c.charCodeAt(i), 1);
    }
    await this.delay(20);
  }
  // The program itself makes the letter from the key, so never send both.
  async key(h, code, alt = false) {
    // Alt has messages of its own.
    const [down, up, extra] = alt ? [0x104, 0x105, 1 << 29] : [];
    const extended = far(code) | (extra || 0);
    const scan = this.win.scan(code) << 16;
    this.send(h, down || message.keyDown, code, 1 | scan | extended);
    await this.delay(8);
    this.send(
      h,
      up || message.keyUp,
      code,
      (0xc0000001 | scan | extended) >>> 0,
    );
  }
  // Keys that stay down for a while, repeating like a real keyboard does.
  async keep(codes, ms, alive = () => {}, held = []) {
    await this.wake();
    const h = this.box();
    if (held.length)
      return this.holding(h, held, () => this.repeat(h, codes, ms, alive));
    return this.repeat(h, codes, ms, alive);
  }
  async repeat(h, codes, ms, alive) {
    const until = performance.now() + ms;
    try {
      while (performance.now() < until) {
        alive();
        for (const code of codes)
          this.send(
            h,
            message.keyDown,
            code,
            1 | (this.win.scan(code) << 16) | far(code),
          );
        await this.delay(33);
      }
    } finally {
      for (const code of codes)
        this.send(
          h,
          message.keyUp,
          code,
          (0xc0000001 | (this.win.scan(code) << 16) | far(code)) >>> 0,
        );
    }
  }
  // One key without the real keyboard.
  async plain(code) {
    await this.wake();
    await this.key(this.box(), code);
  }
}

// The few Windows calls it needs.
let connected;
const connect = () => (connected ??= link(require("koffi")));
function link(ffi) {
  const user = ffi.load("user32.dll");
  const POINT = ffi.struct("OwnPoint", { x: "int", y: "int" });
  const RECT = ffi.struct("OwnRect", {
    left: "int",
    top: "int",
    right: "int",
    bottom: "int",
  });
  const GUI = ffi.struct("OwnGui", {
    size: "uint32_t",
    flags: "uint32_t",
    active: "intptr_t",
    focus: "intptr_t",
    capture: "intptr_t",
    menu: "intptr_t",
    moving: "intptr_t",
    caret: "intptr_t",
    box: RECT,
  });
  const post = user.func(
    "int PostMessageW(intptr_t, uint32_t, uintptr_t, intptr_t)",
  );
  const under = user.func("intptr_t WindowFromPoint(OwnPoint)");
  const ancestor = user.func("intptr_t GetAncestor(intptr_t, uint32_t)");
  const kind = user.func("int GetClassNameW(intptr_t, _Out_ uint8_t *, int)");
  const inside = user.func("int ScreenToClient(intptr_t, _Inout_ OwnPoint *)");
  const front = user.func("intptr_t GetForegroundWindow()");
  const held = user.func("int16_t GetAsyncKeyState(int)");
  const clip = user.func("int ClipCursor(const OwnRect *)");
  const box = user.func("int GetWindowRect(intptr_t, _Out_ OwnRect *)");
  const exists = user.func("int IsWindow(intptr_t)");
  const visible = user.func("int IsWindowVisible(intptr_t)");
  const iconic = user.func("int IsIconic(intptr_t)");
  const thread = user.func(
    "uint32_t GetWindowThreadProcessId(intptr_t, void *)",
  );
  const gui = user.func("int GetGUIThreadInfo(uint32_t, _Inout_ OwnGui *)");
  const scan = user.func("uint32_t MapVirtualKeyW(uint32_t, uint32_t)");
  const raise = user.func("int SetForegroundWindow(intptr_t)");
  const tap = user.func(
    "void keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)",
  );
  const owner = user.func("intptr_t GetWindow(intptr_t, uint32_t)");
  const popup = user.func("intptr_t GetLastActivePopup(intptr_t)");
  const enabled = user.func("int IsWindowEnabled(intptr_t)");
  const hung = user.func("int IsHungAppWindow(intptr_t)");
  const process = user.func(
    "uint32_t GetWindowThreadProcessId(intptr_t, _Out_ uint32_t *)",
  );
  const attach = user.func("int AttachThreadInput(uint32_t, uint32_t, int)");
  const readKeys = user.func("int GetKeyboardState(_Out_ uint8_t *)");
  const setKeys = user.func("int SetKeyboardState(const uint8_t *)");
  const self = ffi.load("kernel32.dll").func("uint32_t GetCurrentThreadId()");
  const ping = user.func(
    "intptr_t SendMessageTimeoutW(intptr_t, uint32_t, uintptr_t, intptr_t, uint32_t, uint32_t, _Out_ uintptr_t *)",
  );
  const INPUT = ffi.struct("OwnLastInput", {
    size: "uint32_t",
    time: "uint32_t",
  });
  const last = user.func("int GetLastInputInfo(_Inout_ OwnLastInput *)");
  const ticks = ffi.load("kernel32.dll").func("uint32_t GetTickCount()");
  return {
    post: (h, what, w, l) => !!post(h, what, w, l),
    under: (p) => Number(under({ x: p.x, y: p.y })),
    root: (h) => Number(ancestor(h, 2)),
    kind(h) {
      const b = Buffer.alloc(256);
      const n = kind(h, b, 128);
      return b.toString("utf16le", 0, n * 2);
    },
    inside(h, p) {
      const at = { x: p.x, y: p.y };
      inside(h, at);
      return at;
    },
    front: () => Number(front()),
    pressing: () => [1, 2, 4].some((b) => held(b) < 0),
    // down: held now. tapped: pressed since it was last asked, however short.
    key(code) {
      const state = held(code);
      return { down: state < 0, tapped: !!(state & 1) };
    },
    // How long a program takes to answer at all, in milliseconds.
    slow(h) {
      const began = performance.now();
      ping(h, 0, 0, 0, 2, 300, [0]);
      return performance.now() - began;
    },
    pin: (p) =>
      clip(p && { left: p.x, top: p.y, right: p.x + 1, bottom: p.y + 1 }),
    box(h) {
      const b = {};
      box(h, b);
      return b;
    },
    usable: (h) => !!exists(h) && !!visible(h) && !iconic(h),
    focused(h) {
      const info = { size: ffi.sizeof(GUI) };
      for (const k of ["flags", "active", "focus", "capture", "menu"])
        info[k] = 0;
      info.moving = info.caret = 0;
      info.box = { left: 0, top: 0, right: 0, bottom: 0 };
      if (!gui(thread(h, null), info)) return 0;
      const inner = Number(info.focus);
      // The thread can have several windows. Only a box in this one counts.
      return inner && Number(ancestor(inner, 2)) === h ? inner : 0;
    },
    scan: (code) => scan(code, 0),
    owner: (h) => Number(owner(h, 4)),
    // The dialog that keeps a window from being used, if there is one.
    popup: (h) => (enabled(h) ? 0 : Number(popup(h))),
    process(h) {
      const id = [0];
      process(h, id);
      return id[0];
    },
    // Marks keys as held for one other program. Returns how to undo it.
    hold(h, codes) {
      if (hung(h)) return null;
      const [me, them] = [self(), thread(h, null)];
      const keys = Buffer.alloc(256);
      const joined = me !== them;
      if (joined && !attach(me, them, 1)) return null;
      const set = (to) => {
        readKeys(keys);
        for (const code of codes) keys[code] = to;
        setKeys(keys);
      };
      const release = () => {
        try {
          set(0);
        } finally {
          if (joined) attach(me, them, 0);
        }
      };
      try {
        set(0x80);
      } catch (e) {
        release();
        throw e;
      }
      return release;
    },
    // Windows only lets the program that had the last input change the front
    // window. Key 252 exists on no keyboard, and nothing listens to it.
    raise(h) {
      if (Number(front()) === h) return true;
      tap(0xfc, 0, 0, 0);
      tap(0xfc, 0, 2, 0);
      raise(h);
      return Number(front()) === h;
    },
    // Milliseconds since the person last touched the mouse or keyboard.
    idle() {
      const i = { size: ffi.sizeof(INPUT), time: 0 };
      last(i);
      return (ticks() - i.time) >>> 0;
    },
  };
}
// Escape twice within a second stops a task. Once more right after that ends
// everything. Taps without a task change nothing, so games keep their Escape.
function escapeTaps(taps, now, working) {
  const recent = [...taps.filter((t) => now - t.at < 2000), { at: now }];
  const before = recent.at(-2);
  if (before && now - before.at < 1000 && working && !before.paused)
    return {
      taps: [...recent.slice(0, -1), { at: now, paused: true }],
      pause: true,
    };
  if (before?.paused && !working && now - before.at < 1500)
    return { taps: [], end: true };
  return { taps: recent };
}
module.exports = { OwnMouse, connect, takes, reads, escapeTaps };
