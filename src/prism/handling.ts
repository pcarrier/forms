// Feed the keyboard and key bar through one virtual D-pad. Each key or
// pointer has its own identity so releasing one leaves the others held.
export function handling(
  gamepad: (...args: number[]) => number[],
  cmd: Record<string, number>,
  history: Uint32Array,
  timings: () => Iterable<number>,
  press: (command: number) => void,
) {
  const directions = new Map([[cmd.left, 14], [cmd.right, 15], [cmd["soft-drop"], 13]]);
  const held = new Map<string | number, number>();
  const address = history.byteOffset - 8;

  function frame(now: number, repeating = true) {
    if (!held.size) return;
    let bits = 0;
    for (const button of held.values()) bits |= 1 << button;
    // Use playing bindings even before the first move. Down on a physical
    // pad selects a starting level, while the soft-drop key starts play.
    const result = gamepad(0, 0, address, 1, bits, 0, 0, now, ...timings(), +repeating);
    const mask = result.pop()!;
    history.set(result);
    for (const command of directions.keys()) if (mask & 1 << command) press(command);
  }
  function down(id: string | number, button: number) {
    held.set(id, button);
    frame(Math.round(performance.now()), false);
  }
  function release(id: string | number) {
    if (!held.delete(id)) return;
    if (held.size) frame(Math.round(performance.now()), false);
    else history.fill(0);
  }
  function reset() {
    held.clear();
    history.fill(0);
  }
  function key(event: KeyboardEvent, command: number) {
    const button = directions.get(command);
    if (button === undefined) return false;
    if (!event.repeat) down(event.code, button);
    return true;
  }
  function bind(element: HTMLButtonElement, command: number) {
    const button = directions.get(command);
    if (button === undefined) return false;
    element.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      down(event.pointerId, button);
    };
    element.onpointerup = element.onpointercancel = element.onlostpointercapture =
      event => release(event.pointerId);
    // Cancel Safari's tap-and-hold loupe only on pointer-driven buttons.
    element.addEventListener("touchstart", event => event.preventDefault(), { passive: false });
    element.oncontextmenu = event => event.preventDefault();
    // Keyboard and assistive activation can produce a click without a press.
    element.onclick = event => { if (!event.detail) press(command); };
    return true;
  }
  return { frame, key, bind, release, reset };
}
