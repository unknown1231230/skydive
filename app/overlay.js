sky.on("clear", () => document.body.replaceChildren());
// Our own pointer: a small blue petal whose tip is the exact place. It glides
// there, and gives a short pulse when it clicks.
let petal;
function movePointer({ x, y, how, gone }) {
  if (gone) return petal?.classList.add("gone");
  if (!petal?.isConnected) {
    petal = document.createElement("div");
    petal.className = "petal first";
    petal.append(document.createElement("i"), document.createElement("b"));
    document.body.append(petal);
  }
  petal.classList.remove("gone");
  petal.style.transform = `translate(${x}px, ${y}px)`;
  // The first time it appears in place, it doesn't fly in from the corner.
  void petal.offsetWidth;
  petal.classList.remove("first", "press");
  if (how === "click") {
    void petal.offsetWidth;
    petal.classList.add("press");
  }
}
sky.on("mark", (s) => {
  if (s.action === "pointer") return movePointer(s);
  if (s.action === "numbers") {
    document.body.replaceChildren(
      ...s.points.map(({ x, y }, i) => {
        const badge = document.createElement("div");
        badge.className = "number";
        badge.style.left = x + "px";
        badge.style.top = y + "px";
        badge.textContent = String(i + 1);
        return badge;
      }),
    );
    return;
  }
  const el = document.createElement("div");
  el.className = s.action;
  Object.assign(el.style, {
    left: s.x / 10 + "vw",
    top: s.y / 10 + "vh",
    width: (s.w || 0) / 10 + "vw",
    height: (s.h || 0) / 10 + "vh",
  });
  if (s.action === "line") {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    line.setAttribute("width", "100%");
    line.setAttribute("height", "100%");
    line.innerHTML =
      '<line x2="100%" y2="100%" stroke="#267bff" stroke-width="5"/>';
    el.append(line);
  }
  document.body.append(el);
  if (s.action === "label") return placeLabel(el, s);
  if (s.text) {
    const label = document.createElement("span");
    label.dir = "auto";
    label.textContent = s.text;
    el.append(label);
    const b = label.getBoundingClientRect();
    label.style.left = Math.min(0, innerWidth - b.right - 8) + "px";
    label.style.top =
      (b.top < 0 ? 8 - b.top : Math.min(0, innerHeight - b.bottom - 8)) + "px";
  }
});
