// Some browsers only allow video in native fullscreen. A modal keeps the
// same drawing and controls, with keyboard focus confined to the viewer.
export function fullscreen(view: HTMLElement, scroll = view) {
  const button = view.querySelector<HTMLButtonElement>("#fullscreen")!;
  const tune = view.querySelector<HTMLButtonElement>("#tune")!;
  const controls = view.querySelector<HTMLElement>(".view-controls")!;
  const panel = document.getElementById("panel")!;
  const home = document.createComment("settings");
  panel.before(home);
  const dialog = document.createElement("dialog");
  dialog.className = "lightbox";
  dialog.setAttribute("aria-label", view.getAttribute("aria-label")!);
  view.after(dialog);

  let timer = 0;
  function reveal() {
    clearTimeout(timer);
    view.classList.remove("idle");
    if (view.classList.contains("expanded") && !view.classList.contains("tuning")) {
      timer = window.setTimeout(() => view.classList.add("idle"), 2300);
    }
  }
  function settings(show: boolean) {
    tune.setAttribute("aria-expanded", String(show));
    view.classList.toggle("tuning", show);
    reveal();
  }
  function layout() {
    const active = dialog.open || document.fullscreenElement === view;
    view.classList.toggle("expanded", active);
    if (active) controls.prepend(panel);
    else home.after(panel);
    settings(false);
    button.title = active ? "Exit fullscreen" : "Fullscreen";
    button.setAttribute("aria-label", button.title);
    button.focus({ preventScroll: true });
  }
  function toggleDialog() {
    // Reparenting an element can reset the visible portion of a large board.
    const { scrollLeft, scrollTop } = scroll;
    if (dialog.open) {
      dialog.before(view);
      dialog.close();
    } else {
      dialog.append(view);
      dialog.showModal();
    }
    layout();
    scroll.scrollTo(scrollLeft, scrollTop);
  }
  button.onclick = async () => {
    if (document.fullscreenElement === view) return document.exitFullscreen();
    if (!dialog.open && document.fullscreenEnabled) {
      try { return await view.requestFullscreen(); }
      catch { /* Embedded browsers can deny fullscreen. */ }
    }
    toggleDialog();
  };
  view.onfullscreenchange = layout;
  dialog.oncancel = event => {
    event.preventDefault();
    toggleDialog();
  };
  tune.onclick = () => settings(!view.classList.contains("tuning"));
  view.onpointermove = view.onpointerdown = reveal;
  view.addEventListener("focusin", reveal);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && document.fullscreenElement === view) button.click();
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat ||
        (event.target as Element).closest("textarea,input,select,.debugger")) return;
    if (event.key.toLowerCase() === "f") button.click();
  });
}
