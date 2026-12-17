// Several moments of the screen in one picture, so quick events aren't missed.
// Runs in a page with the screen in `source`. Returns "" when nothing moved.
async function sheet(source, { count, every, columns, width, box }) {
  const [bx, by, bw, bh] = box || [0, 0, 1, 1];
  const full = [source.videoWidth, source.videoHeight];
  const from = [bx * full[0], by * full[1], bw * full[0], bh * full[1]];
  const height = Math.round((width * from[3]) / from[2]);
  const canvas = document.createElement("canvas");
  canvas.width = columns * width;
  canvas.height = Math.ceil(count / columns) * height;
  const g = canvas.getContext("2d");
  const small = document.createElement("canvas");
  small.width = 96;
  small.height = 54;
  const s = small.getContext("2d", { willReadFrequently: true });
  let last,
    moved = 0;
  const began = performance.now();
  for (let i = 0; i < count; i++) {
    const x = (i % columns) * width,
      y = Math.floor(i / columns) * height;
    g.drawImage(source, ...from, x, y, width, height);
    g.strokeStyle = "#fff";
    g.lineWidth = 2;
    g.strokeRect(x, y, width, height);
    g.fillStyle = "#000";
    g.fillRect(x + 4, y + height - 34, 30, 30);
    g.fillStyle = "#fff";
    g.font = "bold 24px sans-serif";
    g.fillText(i + 1, x + 12, y + height - 11);
    s.drawImage(source, ...from, 0, 0, 96, 54);
    const now = s.getImageData(0, 0, 96, 54).data;
    if (last)
      for (let k = 0; k < now.length; k += 4)
        if (
          Math.abs(now[k] - last[k]) + Math.abs(now[k + 1] - last[k + 1]) >
          24
        )
          moved++;
    last = now;
    const rest = began + (i + 1) * every - performance.now();
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
  }
  return moved > 12 ? canvas.toDataURL("image/jpeg", 0.72) : "";
}
