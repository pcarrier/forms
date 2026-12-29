// The inspector shares the page's worker. Load React only on first expansion.
export function attachDebugger(worker: Worker, mode: "life" | "beats" | "plot", hold?: (open: boolean) => void) {
  const panel = document.querySelector<HTMLDetailsElement>("details.debugger");
  if (!panel) return () => {};
  const container = panel.querySelector("div")!;
  let unmount: (() => void) | undefined;
  let revision = 0;
  const toggle = async () => {
    const id = ++revision;
    if (!panel.open) {
      unmount?.();
      unmount = undefined;
      hold?.(false);
      return;
    }
    if (unmount) return;
    const { mount } = await import("./debugger");
    if (revision !== id || !panel.open) return;
    hold?.(true);
    unmount = mount(container, worker, mode);
  };
  panel.addEventListener("toggle", toggle);
  if (panel.open) void toggle();
  return () => {
    revision++;
    panel.removeEventListener("toggle", toggle);
    unmount?.();
  };
}
