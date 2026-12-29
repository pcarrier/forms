import { slider, type Slider } from "../slider";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;

export function watchPixels(image: HTMLCanvasElement, changed: () => void) {
  // Use the physical content box when available. It accounts for browser
  // zoom and the rounding of both edges of a fractional CSS grid column.
  let physical: ResizeObserverSize | undefined;
  const observer = new ResizeObserver(([entry]) => {
    physical = entry.devicePixelContentBoxSize?.[0];
    changed();
  });
  observer.observe(image, { box: "devicePixelContentBoxSize" in ResizeObserverEntry.prototype
    ? "device-pixel-content-box" : "content-box" });
  return () => {
    const rect = image.getBoundingClientRect();
    const pixels = (length: number, actual?: number) => {
      const ideal = length * devicePixelRatio;
      return actual && Math.abs(actual - ideal) <= 1 ? actual : Math.round(ideal);
    };
    return { width: pixels(rect.width, physical?.inlineSize), height: pixels(rect.height, physical?.blockSize) };
  };
}

export function viewer(run: <T>(word: string, data: object) => T,
  menu: [string, string[]][], choose: (key: string) => void,
  change: (event: string, data?: object) => void, resize: () => void) {
  const view = get("viewer"), full = get("fullscreen"), tune = get("tune");
  const preset = get<HTMLSelectElement>("preset");
  const speed = get<HTMLSelectElement>("speed"), resolution = get<HTMLSelectElement>("resolution");
  const aspect = get<HTMLSelectElement>("aspect");
  const image = get<HTMLCanvasElement>("image");
  const shuffle = get("shuffle"), defaults = get("defaults");
  for (const [key, [title]] of menu) preset.add(new Option(title, key));
  preset.onchange = () => choose(preset.value);
  resolution.onchange = speed.onchange = resize;
  function frame() {
    image.style.aspectRatio = aspect.value === "0" ? "4 / 3" : aspect.value;
  }
  aspect.onchange = () => { frame(); resize(); };
  defaults.onclick = () => change("defaults");
  shuffle.onclick = () => change("shuffle", { seed: crypto.getRandomValues(new Uint32Array(1))[0] });

  let expanded = false, timer = 0;
  function reveal() {
    clearTimeout(timer);
    view.classList.remove("idle");
    if (expanded && !view.classList.contains("tuning")) {
      timer = window.setTimeout(() => view.classList.add("idle"), 2300);
    }
  }
  function controls(show: boolean) {
    tune.setAttribute("aria-expanded", String(show));
    view.classList.toggle("tuning", show);
    reveal();
  }
  function expand(value: boolean) {
    expanded = value;
    view.classList.toggle("expanded", value);
    full.textContent = value ? "Exit" : "Fullscreen";
    controls(false);
    resize();
  }
  async function toggle() {
    if (document.fullscreenElement === view) return document.exitFullscreen();
    if (expanded) return expand(false);
    try {
      await view.requestFullscreen();
    } catch {
      // The fixed viewer also works in embedded browsers without fullscreen.
      expand(true);
    }
  }
  document.addEventListener("fullscreenchange", () => expand(document.fullscreenElement === view));
  let latest = { width: 0, height: 0 };
  const pixels = watchPixels(image, () => {
    const { width, height } = measure();
    if (latest.width !== width || latest.height !== height) resize();
  });
  function measure() {
    const [width, height] = run<[number, number]>("dimensions", {
      ...pixels(), resolution: resolution.value, aspect: aspect.value, full: expanded,
    });
    return { width, height };
  }
  view.onpointermove = view.onpointerdown = reveal;
  view.addEventListener("focusin", reveal);
  full.onclick = image.ondblclick = toggle;
  tune.onclick = () => controls(!view.classList.contains("tuning"));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && expanded && !document.fullscreenElement) return expand(false);
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat ||
      (event.target as Element).matches("textarea, input, select")) return;
    if (event.key.toLowerCase() === "f") void toggle();
    if (event.key === " " && !(event.target as Element).matches("button")) {
      event.preventDefault();
      get("play").click();
    }
    if (expanded) reveal();
  });

  return {
    synchronize(time: number) {
      run("synchronize", { now: performance.now(), speed: speed.value, time });
    },
    size() { return latest = measure(); },
    select(key: string) {
      preset.value = key;
      get("title").textContent = preset.selectedOptions[0].text;
      shuffle.disabled = defaults.disabled = true;
      get("sliders").replaceChildren();
    },
    controls(rows: Slider[]) {
      get("sliders").replaceChildren(...rows.map(row => slider(row, (key, value) => change("adjust", { [key]: value }))));
      defaults.disabled = shuffle.disabled = !rows.length;
    },
    load(params: URLSearchParams) {
      for (const field of [speed, resolution, aspect]) {
        field.value = params.get(field.id) ?? "";
        if (!field.value) field.value = field === aspect ? "0" : "1";
      }
      frame();
    },
    save(params: URLSearchParams) {
      for (const field of [speed, resolution, aspect]) {
        if (field.value !== (field === aspect ? "0" : "1")) params.set(field.id, field.value);
      }
    },
  };
}
