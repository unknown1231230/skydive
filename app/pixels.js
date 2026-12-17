// GPT-6 Luna answers with screenshot pixels even when asked for a 0-1000
// scale. Ask it for pixels and convert them before validation.
function size(url) {
  const b = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  if (b.readUInt32BE(0) === 0x89504e47)
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) break;
    const type = b[i + 1];
    if (type >= 0xc0 && type <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(type))
      return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw Error("Could not read the screenshot size.");
}
const note = ({ w, h }) =>
  `The screenshot is exactly ${w} pixels wide and ${h} pixels high. Give positions in its pixels.`;
function swap(text, from, to) {
  if (!text.includes(from)) throw Error("Coordinate instructions changed.");
  return text.replace(from, to);
}
const instructions = (text) =>
  swap(
    text,
    "Coordinates are normalized to 1000 by 1000, origin top left.",
    "Coordinates are pixels in the latest screenshot, origin top left.",
  );
function tool({ description, parameters }) {
  const inputSchema = structuredClone(parameters);
  const fields = inputSchema.properties.steps.items.properties;
  for (const k of ["x", "y", "w", "h"])
    fields[k] = { type: "number", minimum: 0 };
  return {
    description: swap(
      description,
      "use 0 to 1000 on each axis",
      "are in pixels of the latest screenshot",
    ),
    inputSchema,
  };
}
// Leave out-of-range values alone so validate() still rejects them.
function normalize(steps, { w, h }) {
  if (!Array.isArray(steps)) return steps;
  const scale = { x: w, w, y: h, h };
  return steps.map((step) => {
    if (!step || typeof step !== "object") return step;
    const next = { ...step };
    for (const k in scale)
      if (Number.isFinite(next[k])) next[k] = (next[k] * 1000) / scale[k];
    return next;
  });
}
module.exports = { size, note, instructions, tool, normalize };
