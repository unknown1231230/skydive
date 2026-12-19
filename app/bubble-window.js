// The half bubble at the top middle of the screen while Skydive rests. Main
// follows the pointer itself: a page cannot be trusted to see the pointer come
// and go in a window that hides, shows and changes its shape.
const size = { width: 104, height: 54 };
// Where the pointer counts and the window takes clicks, in window
// coordinates. Hidden, the bubble takes no clicks at all, and comes back when
// the pointer is over the spot where it rests.
const zones = {
  big: { x: 0, y: 0, width: 104, height: 54 },
  small: { x: 23, y: 0, width: 58, height: 30 },
};
zones.hidden = zones.small;
const hiddenShape = { x: 52, y: 0, width: 1, height: 1 };
const hideAfter = 8000;
const pollEvery = 40;
// Long enough for the page to finish shrinking before the shape clips it.
const settle = 300;
const leaving = 180;

const within = (p, b, z) =>
  p.x >= b.x + z.x &&
  p.x < b.x + z.x + z.width &&
  p.y >= b.y + z.y &&
  p.y < b.y + z.y + z.height;

class BubbleWindow {
  // button() reads the left mouse button ({ down, tapped }) where the system
  // allows it; a press over the bubble then calls onPress, however Windows
  // routes the click.
  constructor(
    win,
    { screen, area, platform = process.platform, button, onPress },
  ) {
    this.win = win;
    this.screen = screen;
    this.area = area;
    this.platform = platform;
    this.button = button;
    this.onPress = onPress;
    this.state = "";
    this.up = false;
  }
  bounds() {
    const a = this.area();
    return {
      x: Math.round(a.x + a.width / 2 - size.width / 2),
      y: a.y,
      ...size,
    };
  }
  place() {
    if (!this.win.isDestroyed()) this.win.setBounds(this.bounds());
  }
  show() {
    if (this.win.isDestroyed()) return;
    this.stop();
    this.up = true;
    this.place();
    this.set("arrive");
    // Forget the press that ended the last session.
    this.wasDown = !!this.read()?.down;
    this.win.showInactive();
    this.poll = setInterval(() => this.tick(), pollEvery);
    this.armHide();
  }
  hide(animate = false) {
    this.stop();
    this.up = false;
    if (this.win.isDestroyed()) return;
    if (!animate || !this.win.isVisible()) return this.win.hide();
    this.set("leave");
    this.leaveTimer = setTimeout(() => {
      if (!this.up && !this.win.isDestroyed()) this.win.hide();
    }, leaving);
  }
  stop() {
    clearInterval(this.poll);
    clearTimeout(this.hideTimer);
    clearTimeout(this.shapeTimer);
    clearTimeout(this.leaveTimer);
    this.poll = null;
  }
  set(state) {
    this.state = state;
    if (this.win.isDestroyed()) return;
    this.win.webContents.send("ui", "bubble", state);
    clearTimeout(this.shapeTimer);
    if (state === "big" || state === "leave") return this.shape("big");
    const next = state === "hidden" ? "hidden" : "small";
    this.shapeTimer = setTimeout(() => this.shape(next), settle);
  }
  shape(name) {
    if (this.win.isDestroyed()) return;
    if (this.platform === "darwin")
      // macOS has no window shapes. Clicks pass unless the bubble is open.
      return this.win.setIgnoreMouseEvents(name !== "big");
    this.win.setShape?.([name === "hidden" ? hiddenShape : zones[name]]);
  }
  zone() {
    if (this.state === "big") return zones.big;
    return this.state === "hidden" ? zones.hidden : zones.small;
  }
  read() {
    try {
      return this.button?.();
    } catch {
      return null;
    }
  }
  tick() {
    if (!this.up || this.win.isDestroyed()) return this.stop();
    const over = within(
      this.screen.getCursorScreenPoint(),
      this.win.getBounds(),
      this.zone(),
    );
    const button = this.read();
    const pressed = !!button && (button.down || button.tapped) && !this.wasDown;
    this.wasDown = !!button?.down;
    if (over && this.state !== "big") {
      clearTimeout(this.hideTimer);
      this.set("big");
    } else if (!over && this.state === "big") {
      this.set("small");
      this.armHide();
    }
    if (pressed && over) this.onPress?.("pointer");
  }
  armHide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (this.up && this.state !== "big") this.set("hidden");
    }, hideAfter);
  }
}

module.exports = { BubbleWindow, zones, hideAfter, pollEvery, size };
