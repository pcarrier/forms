// Keep a link to the current workspace in the address bar. Batch rapid
// slider and editor input without adding a history entry for every edit.
export function urlSync(read: () => URLSearchParams | string | undefined) {
  let timer: number | undefined;
  let from: string;
  function cancel() {
    window.clearTimeout(timer);
    timer = undefined;
  }
  function flush() {
    if (timer === undefined) return;
    cancel();
    // A user navigation may have happened before hashchange is delivered.
    if (location.href !== from) return;
    const params = read();
    if (params === undefined) return;
    const url = new URL(from);
    url.hash = params.toString();
    if (url.href !== from) history.replaceState(history.state, "", url);
  }
  function update() {
    from = location.href;
    // Throttle long drags too, so the address bar reflects ongoing input.
    timer ??= window.setTimeout(flush, 150);
  }
  window.addEventListener("hashchange", cancel);
  window.addEventListener("blur", flush);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush();
  });
  return { update, cancel, flush };
}
