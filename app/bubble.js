// The half bubble's page. Main follows the pointer and says which look to
// show; a press anywhere the window takes clicks opens Skydive.
sky.on("ui", (name, state) => {
  if (name === "bubble") document.body.dataset.state = state;
});
addEventListener("pointerdown", (e) => {
  if (e.button === 0 && document.body.dataset.state !== "hidden")
    sky.send("open");
});
