// Tells a picture's plain or checkered background from the thing in front.
(function (root) {
  function backdrop(data, w, h) {
    const size = w * h;
    const alpha = new Uint8ClampedArray(size);
    for (let i = 0; i < size; i++) alpha[i] = data[i * 4 + 3];
    const rim = [];
    for (let x = 0; x < w; x++) rim.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y++) rim.push(y * w, y * w + w - 1);
    if (rim.filter((i) => alpha[i] < 200).length > rim.length * 0.2)
      return { alpha, cut: true };
    // One or two colours that make up most of the rim.
    const bins = new Map();
    for (const i of rim) {
      const key = [0, 1, 2].map((c) => data[i * 4 + c] >> 3).join();
      const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] };
      bin.n++;
      for (let c = 0; c < 3; c++) bin.sum[c] += data[i * 4 + c];
      bins.set(key, bin);
    }
    const colours = [];
    for (const { n, sum } of [...bins.values()].sort((a, b) => b.n - a.n)) {
      const colour = sum.map((v) => v / n);
      if (!colours.some((c) => far(c, colour) < 8)) colours.push(colour);
      if (colours.length === 2) break;
    }
    const [one, two = one] = colours;
    // A checkerboard is two light greys. Anything between them is its edge.
    const grey = (c) => Math.max(...c) - Math.min(...c) < 10;
    const checks = far(one, two) < 70 && grey(one) && grey(two);
    const low = Math.min(one[1], two[1]) - 10,
      high = Math.max(one[1], two[1]) + 10;
    const plain = (i) => {
      const p = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      if (far(p, one) < 20) return true;
      return checks && grey(p) && p[1] > low && p[1] < high;
    };
    if (rim.filter(plain).length < rim.length * 0.85)
      return { alpha, cut: false };
    const gone = new Uint8Array(size);
    const fill = (start) => {
      const stack = [start],
        seen = [];
      gone[start] = 1;
      while (stack.length) {
        const i = stack.pop(),
          x = i % w;
        seen.push(i);
        for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
          if (j >= 0 && j < size && !gone[j] && plain(j)) {
            gone[j] = 1;
            stack.push(j);
          }
      }
      return seen;
    };
    for (const i of rim) if (!gone[i] && plain(i)) fill(i);
    // Holes, like the gaps in a crown, show the same checkerboard.
    if (checks && far(one, two) > 5)
      for (let i = 0; i < size; i++) {
        if (gone[i] || !plain(i)) continue;
        const patch = fill(i);
        const near = (c, other) =>
          patch.filter(
            (j) =>
              Math.abs(data[j * 4 + 1] - c[1]) <
              Math.abs(data[j * 4 + 1] - other[1]),
          ).length / patch.length;
        if (patch.length < 60 || near(one, two) < 0.2 || near(two, one) < 0.2)
          for (const j of patch) gone[j] = 2;
      }
    let removed = 0;
    for (let i = 0; i < size; i++) if (gone[i] === 1) removed++;
    if (removed < size * 0.04 || removed > size * 0.985)
      return { alpha, cut: false };
    // Take the pale fringe with it and soften the new edge.
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (gone[i] === 1) {
          alpha[i] = 0;
          continue;
        }
        let open = 0;
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++)
            if (
              x + u >= 0 &&
              y + v >= 0 &&
              x + u < w &&
              y + v < h &&
              gone[i + v * w + u] === 1
            )
              open++;
        if (open) alpha[i] = open > 2 ? 60 : 170;
      }
    return { alpha, cut: true };
  }
  function far(a, b) {
    return Math.max(
      Math.abs(a[0] - b[0]),
      Math.abs(a[1] - b[1]),
      Math.abs(a[2] - b[2]),
    );
  }
  root.backdrop = backdrop;
  if (typeof module !== "undefined") module.exports = { backdrop };
})(typeof window === "undefined" ? {} : window);
