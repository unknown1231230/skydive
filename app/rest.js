// Whether Skydive should fold into the bubble at the top of the screen. The
// bar stays while there is anything to hear, do, read or type.
function shouldRest(s) {
  if (s.voice || s.starting || s.busy || s.reading || s.settings || s.typed)
    return false;
  // Ending a voice session folds it, even when the bar was clicked to end it.
  return !!s.ended || !s.focused;
}
if (typeof module !== "undefined") module.exports = { shouldRest };
