// Pictures, words and drawings that float above every window.
// Positions and sizes arrive as fractions of the screen.
const things = new Map();

function load(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error("That picture could not be drawn."));
    img.src = url;
  });
}
// Free "transparent" pictures often arrive on white or on a painted grey
// checkerboard. Clear that away from the outside in, then trim.
function cutOut(img) {
  const scale = Math.min(
    1,
    720 / Math.max(img.naturalWidth, img.naturalHeight),
  );
  const w = Math.max(1, Math.round(img.naturalWidth * scale)),
    h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const picture = g.getImageData(0, 0, w, h);
  const { alpha, cut } = backdrop(picture.data, w, h);
  if (!cut) return { canvas, cut };
  let left = w,
    top = h,
    right = 0,
    bottom = 0;
  for (let i = 0; i < w * h; i++) {
    picture.data[i * 4 + 3] = alpha[i];
    if (alpha[i] < 40) continue;
    const x = i % w,
      y = (i - x) / w;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  g.putImageData(picture, 0, 0);
  const out = document.createElement("canvas");
  out.width = right - left + 1;
  out.height = bottom - top + 1;
  out.getContext("2d").drawImage(canvas, -left, -top);
  return { canvas: out, cut };
}

// --- Following -----------------------------------------------------------
let feed,
  opening,
  timer,
  attaching = 0;
const crop = document.createElement("canvas");
crop.width = crop.height = followSize;
const cropContext = crop.getContext("2d", { willReadFrequently: true });
async function watch() {
  if (feed) return feed;
  opening ??= (async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: false,
    });
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    stream.getVideoTracks()[0].onended = unwatch;
    feed = video;
    return video;
  })().finally(() => (opening = null));
  return opening;
}
function unwatch() {
  clearTimeout(timer);
  timer = null;
  feed?.srcObject.getTracks().forEach((t) => t.stop());
  feed = null;
}
// A square of the screen around x,y, optionally turned or resized.
function look(x, y, size, turn = 0, zoom = 1, source = feed) {
  const n = followSize;
  const k = (source.videoWidth || source.naturalWidth) / innerWidth;
  const g = cropContext;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = "#777";
  g.fillRect(0, 0, n, n);
  if (turn || zoom !== 1) {
    g.translate(n / 2, n / 2);
    g.rotate(turn);
    g.scale(zoom, zoom);
    g.translate(-n / 2, -n / 2);
  }
  const s = size * k;
  g.drawImage(source, x * k - s / 2, y * k - s / 2, s, s, 0, 0, n, n);
  return g.getImageData(0, 0, n, n).data;
}
const turns = [
  [0, 1],
  [0.12, 1],
  [-0.12, 1],
  [0, 1.07],
  [0, 0.93],
  [0.06, 1],
  [-0.06, 1],
];
// Learn the thing at x,y, then find where it is now. It has usually moved
// since the screenshot that x,y came from.
function attach(t, x, y, seen) {
  t.patch = Math.max(150, Math.min(innerHeight * 0.5, t.h * 1.6));
  const learn = (source) =>
    new Follower(
      turns.map(([turn, zoom]) => look(x, y, t.patch, turn, zoom, source)),
    );
  Object.assign(t, { vx: 0, vy: 0, misses: 0, lost: false });
  Object.assign(t, { ox: t.x - x, oy: t.y - y, tx: x, ty: y });
  if (seen) {
    t.follower = learn(seen);
    const step = t.patch / followSize;
    let best = { sure: 8 };
    for (let i = -4; i <= 4; i++)
      for (let j = -3; j <= 3; j++) {
        const u = x + i * t.patch * 0.4,
          v = y + j * t.patch * 0.4;
        if (u < 0 || v < 0 || u > innerWidth || v > innerHeight) continue;
        const r = t.follower.find(look(u, v, t.patch));
        if (r.sure > best.sure)
          best = { sure: r.sure, x: u + r.dx * step, y: v + r.dy * step };
      }
    if (best.x != null) {
      t.tx = best.x;
      t.ty = best.y;
      t.x = t.tx + t.ox;
      t.y = t.ty + t.oy;
      place(t);
      return;
    }
  }
  t.follower = learn(feed);
}
function follow(t) {
  const step = t.patch / followSize;
  const from = { x: t.tx, y: t.ty };
  let x = t.tx + t.vx * 0.8,
    y = t.ty + t.vy * 0.8;
  if (t.lost) {
    // Look around the place it was last seen, one spot per frame.
    const spot = t.misses % 17;
    const ring = spot > 8 ? 0.9 : 0.45;
    const angle = (spot * Math.PI) / 4;
    x = t.tx + (spot ? Math.cos(angle) * t.patch * ring : 0);
    y = t.ty + (spot ? Math.sin(angle) * t.patch * ring : 0);
  }
  let r = t.follower.find(look(x, y, t.patch));
  if (r.sure > (t.lost ? 10 : 6.8)) {
    x += r.dx * step;
    y += r.dy * step;
    if (Math.hypot(r.dx, r.dy) > 1) {
      const again = t.follower.find(look(x, y, t.patch));
      if (again.sure > 6.8) {
        x += again.dx * step;
        y += again.dy * step;
        r = again;
      }
    }
    t.vx = t.lost ? 0 : x - from.x;
    t.vy = t.lost ? 0 : y - from.y;
    t.tx = Math.max(0, Math.min(innerWidth, x));
    t.ty = Math.max(0, Math.min(innerHeight, y));
    t.lost = false;
    t.misses = 0;
    if (r.sure > 9) t.follower.learn(look(t.tx, t.ty, t.patch), 0.05);
  } else {
    t.vx = t.vy = 0;
    if (++t.misses > 4) t.lost = true;
  }
  // Steady when still, quick when moving.
  const gx = t.tx + t.ox - t.x,
    gy = t.ty + t.oy - t.y;
  const pull = Math.min(1, 0.25 + Math.hypot(gx, gy) / 14);
  t.x += gx * pull;
  t.y += gy * pull;
  t.el.classList.toggle("lost", t.lost);
  place(t);
}
function tick() {
  const moving = [...things.values()].filter((t) => t.follower);
  // Something about to be followed still needs the picture.
  if (!moving.length && !attaching) return unwatch();
  const began = performance.now();
  if (feed?.videoWidth) for (const t of moving) follow(t);
  // A hand that has been gone a while doesn't need 30 looks a second.
  const rest = moving.every((t) => t.misses > 150) ? 120 : 33;
  timer = setTimeout(tick, Math.max(4, rest - (performance.now() - began)));
}

// --- Drawing -------------------------------------------------------------
const place = (t) =>
  (t.el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px)`);
const onlyEmoji = (text) =>
  /^[\p{Extended_Pictographic}\p{Emoji_Component}\s]+$/u.test(text) &&
  /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text);
async function body(s) {
  if (s.image) {
    const { canvas, cut } = cutOut(await load(s.image));
    const img = await load(canvas.toDataURL("image/png"));
    return { node: img, ratio: canvas.width / canvas.height, photo: !cut };
  }
  if (s.svg) {
    // As an image, a drawing can't run scripts or load anything.
    const img = await load(
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s.svg),
    );
    return {
      node: img,
      ratio: img.naturalWidth / (img.naturalHeight || 1) || 1,
      whole: s.x == null && s.size == null,
    };
  }
  const node = document.createElement("div");
  node.className = onlyEmoji(s.text) ? "emoji" : "words";
  node.textContent = s.text;
  return { node, words: true };
}
async function show(s) {
  let t = things.get(s.name);
  const made = s.image || s.svg || s.text ? await body(s) : null;
  if (!t && !made) throw Error("Nothing called that is on screen.");
  if (!t) {
    t = {
      el: document.createElement("div"),
      x: innerWidth / 2,
      y: innerHeight / 2,
    };
    t.h = made.node.className === "words" ? 32 : innerHeight * 0.12;
    document.body.append(t.el);
    things.set(s.name, t);
  }
  if (made) {
    t.el.className = "thing" + (made.photo ? " photo" : "");
    t.el.replaceChildren(made.node);
    Object.assign(t, made, { what: s.what });
  }
  if (s.size != null) t.h = Math.max(10, s.size * innerHeight);
  const was = { x: t.x, y: t.y };
  if (s.x != null) {
    t.x = s.x * innerWidth;
    t.y = s.y * innerHeight;
  }
  if (t.whole) {
    t.x = innerWidth / 2;
    t.y = innerHeight / 2;
    t.h = innerHeight;
    t.node.style.width = innerWidth + "px";
    t.node.style.height = innerHeight + "px";
  } else if (t.words) t.node.style.fontSize = t.h + "px";
  else {
    t.node.style.height = t.h + "px";
    t.node.style.width = t.h * t.ratio + "px";
  }
  place(t);
  if (s.follow === false) t.follower = null;
  const nudge =
    t.follower &&
    s.ax == null &&
    Math.hypot(t.x - was.x, t.y - was.y) < t.patch * 0.8;
  if (nudge) {
    // A small move, or a new size. Keep holding on to the same thing.
    t.ox += t.x - was.x;
    t.oy += t.y - was.y;
  } else if (s.follow || (t.follower && s.x != null)) {
    const x = s.ax == null ? t.x : s.ax * innerWidth,
      y = s.ax == null ? t.y : s.ay * innerHeight;
    const seen = s.seen && (await load(s.seen));
    t.follower = null;
    attaching++;
    try {
      await watch();
      // Give the capture a moment to stop showing our own picture.
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (things.get(s.name) !== t) return list();
      attach(t, x, y, seen);
    } finally {
      attaching--;
    }
    if (!timer) tick();
  }
  return list();
}
function list() {
  return [...things].map(([name, t]) => ({
    name,
    what: t.what,
    x: t.x / innerWidth,
    y: t.y / innerHeight,
    size: t.h / innerHeight,
    whole: !!t.whole,
    following: !!t.follower,
    lost: !!t.lost,
  }));
}
function hide(name) {
  for (const [key, t] of things)
    if (name == null || key === name) {
      t.el.remove();
      things.delete(key);
    }
  return list();
}
sky.on("board", async (id, kind, data) => {
  try {
    const value = await { show, hide, list }[kind](data);
    sky.send("board", id, value);
  } catch (e) {
    sky.send("board", id, null, e.message);
  }
});
