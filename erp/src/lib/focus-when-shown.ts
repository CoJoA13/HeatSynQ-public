// Takes the cursor to a box that may sit in a tab panel not shown yet: RecordTabs shows the panel a
// render after `open` lands, and a box in a hidden panel has no offsetParent and takes no focus, so
// this waits a few frames for it and then gives up. Returns the cancel. Client-safe.
//
// It never takes the cursor out of a box the person has gone to since it was asked: the move runs a
// frame or more later (an add's answer can take longer), and by then they may be typing elsewhere,
// whose keys would land in the box it moved to. A box is an input, a list or a multi-line box; the
// control that asked (the Add button, the box Enter was pressed in) and the page itself are not a
// move away. Found by two E2E flows that typed into a box a frame after an add (ruling 3, part B).

/** Whether the cursor, now `current`, has gone to another box since it was at `asked`. */
export function movedToAnotherBox(asked: Element | null, current: Element | null): boolean {
  if (current === null || current === asked) return false;
  const tag = current.tagName;
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
}

const activeElement = (): Element | null => (typeof document === "undefined" ? null : document.activeElement);

export function focusWhenShown(get: () => HTMLElement | null): () => void {
  const asked = activeElement();
  let frames = 0; let handle = 0;
  const tryFocus = () => {
    if (movedToAnotherBox(asked, activeElement())) return;
    const box = get();
    if (box && box.offsetParent !== null) { box.focus(); box.scrollIntoView({ block: "center" }); return; }
    if (frames++ < 10) handle = requestAnimationFrame(tryFocus);
  };
  handle = requestAnimationFrame(tryFocus);
  return () => cancelAnimationFrame(handle);
}
