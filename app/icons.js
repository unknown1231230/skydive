// Works out where desktop icons go. Luna decides which belong together and on
// which side. This keeps them on the system's own grid, evenly spaced.
const sides = [
  "left",
  "right",
  "top",
  "bottom",
  "center",
  "top left",
  "top right",
  "bottom left",
  "bottom right",
];
function grid({ gap, size }, area) {
  const [w, h] = gap;
  return {
    cols: Math.max(1, Math.floor(area.width / w)),
    rows: Math.max(1, Math.floor(area.height / h)),
    at: (c, r) => ({
      x: area.x + Math.floor((w - size) / 2) + c * w,
      y: area.y + 2 + r * h,
    }),
    cell: (x, y) => ({
      c: Math.round((x - area.x - Math.floor((w - size) / 2)) / w),
      r: Math.round((y - area.y - 2) / h),
    }),
  };
}
// Cells for one side's groups, counted from that side's own corner.
function block(side, groups, { cols, rows }) {
  const out = [];
  let c = 0,
    r = 0;
  if (side === "left" || side === "right") {
    // Down the edge. A group starts a new column when it doesn't fit below.
    for (const ids of groups) {
      if (r && r + 1 + ids.length > rows) {
        c++;
        r = 0;
      } else if (r) r++;
      for (const id of ids) {
        if (r >= rows) {
          c++;
          r = 0;
        }
        out.push({ id, c, r: r++ });
      }
    }
    return out;
  }
  // Compact blocks next to each other, one empty column apart.
  const flat = side === "top" || side === "bottom";
  for (const ids of groups) {
    const wide = flat
      ? Math.min(ids.length, cols)
      : Math.min(cols, Math.ceil(Math.sqrt(ids.length * 1.45)));
    if (c && c + wide > cols) {
      c = 0;
      r = Math.max(...out.map((i) => i.r)) + 2;
    }
    ids.forEach((id, n) =>
      out.push({ id, c: c + (n % wide), r: r + Math.floor(n / wide) }),
    );
    c += wide + 1;
  }
  return out;
}
// icons: [name, x, y]. groups: [{ at, ids }] with ids as indexes into icons.
// Anything not mentioned keeps its place unless something new needs it.
function plan(info, groups, area) {
  const g = grid(info, area);
  const taken = new Map();
  const put = (id, c, r) => {
    let best;
    for (let y = 0; y < g.rows; y++)
      for (let x = 0; x < g.cols; x++) {
        if (taken.has(x + "," + y)) continue;
        const far = Math.hypot(x - c, (y - r) * 1.2);
        if (!best || far < best.far) best = { x, y, far };
      }
    if (!best) throw Error("There is no room for all of the icons.");
    taken.set(best.x + "," + best.y, id);
  };
  const bySide = new Map();
  for (const { at, ids } of groups) {
    const side = String(at || "left")
      .toLowerCase()
      .replace(/[-_]/g, " ")
      .replace(/^(?:middle|centre)$/, "center")
      .trim();
    if (!sides.includes(side))
      throw Error("arrange takes these places: " + sides.join(", ") + ".");
    if (ids.length) bySide.set(side, [...(bySide.get(side) || []), ids]);
  }
  for (const [side, list] of bySide) {
    const cells = block(side, list, g);
    const wide = Math.max(...cells.map((i) => i.c)) + 1;
    const tall = Math.max(...cells.map((i) => i.r)) + 1;
    const middleX = Math.max(0, Math.floor((g.cols - wide) / 2));
    const middleY = Math.max(0, Math.floor((g.rows - tall) / 2));
    const left = /left/.test(side)
      ? 0
      : /right/.test(side)
        ? g.cols - wide
        : middleX;
    const top = /^bottom/.test(side)
      ? g.rows - tall
      : side === "center"
        ? middleY
        : 0;
    for (const { id, c, r } of cells) {
      // On the right, the first group hugs the edge.
      const x = side === "right" ? wide - 1 - c : c;
      put(id, left + x, top + r);
    }
  }
  const moved = new Set(taken.values());
  info.icons.forEach(([, x, y], id) => {
    if (moved.has(id)) return;
    const { c, r } = g.cell(x, y);
    put(id, c, r);
  });
  return [...taken].map(([cell, id]) => {
    const { x, y } = g.at(...cell.split(",").map(Number));
    return [info.icons[id][0], x, y];
  });
}
// The icon someone means: the exact name, then without its ending, then close.
function findIcon(name, icons, used = new Set()) {
  const bare = (s) =>
    String(s)
      .toLowerCase()
      .replace(/\.(?:lnk|url|app)$/, "")
      .replace(/[^\p{L}\p{N}]+/gu, "");
  const want = bare(name);
  const free = icons
    .map((i, n) => [bare(i[0]), n])
    .filter(([, n]) => !used.has(n));
  for (const fits of [
    (s) => s === want,
    (s) => want.length > 2 && s.startsWith(want),
    (s) =>
      want.length > 3 && s.length > 3 && (s.includes(want) || want.includes(s)),
  ]) {
    const hit = free.find(([s]) => fits(s));
    if (hit) return hit[1];
  }
  return -1;
}
// Evenly spaced points along an outline, for circles, hearts and letters.
function along(line, count, gap) {
  const points = line.filter((p) => p?.length >= 2 && p.every(Number.isFinite));
  if (points.length < 2) throw Error("line needs at least two points.");
  const parts = points.slice(1).map((p, i) => ({
    from: points[i],
    to: p,
    length: Math.hypot(p[0] - points[i][0], p[1] - points[i][1]),
  }));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const [a, b] = [points[0], points.at(-1)];
  const closed = Math.hypot(a[0] - b[0], a[1] - b[1]) < gap;
  const step = total / Math.max(1, closed ? count : count - 1);
  if (step < gap * 0.65)
    throw Error("The icons would overlap. Use a bigger outline.");
  return Array.from({ length: count }, (_, i) => {
    let far = Math.min(i * step, total);
    const part = parts.find(
      (p) => p.length >= far || ((far -= p.length), false),
    ) || {
      ...parts.at(-1),
    };
    const k = part.length ? Math.min(1, far / part.length) : 0;
    return [0, 1].map((n) => part.from[n] + (part.to[n] - part.from[n]) * k);
  });
}
module.exports = { plan, along, findIcon, sides };
