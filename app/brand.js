// The name shown on this PC. Files, settings and project links keep Opensky.
(() => {
  const rename = (text) => text.replaceAll("Opensky", "Skydive");
  const original = globalThis.tr;
  globalThis.tr = (...args) => {
    const text = original(...args);
    return typeof text === "string" ? rename(text) : text;
  };
  const apply = () => {
    document.title = rename(document.title);
    const nodes = document.createTreeWalker(document.body, 4);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode())
      // Leave replies alone. They may be about the real project.
      if (
        node.data.includes("Opensky") &&
        !node.parentElement?.closest("#answer, script, style")
      )
        node.data = rename(node.data);
    for (const name of ["title", "aria-label", "placeholder", "alt"])
      for (const element of document.querySelectorAll(`[${name}*="Opensky"]`))
        element.setAttribute(name, rename(element.getAttribute(name)));
  };
  apply();
  // Settings rewrites some labels later. Keep them consistent.
  new MutationObserver(apply).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["title", "aria-label", "placeholder", "alt"],
  });
})();
