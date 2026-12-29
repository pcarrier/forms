import "./sources";
import { readFrame } from "./life";
import { fullscreen } from "./fullscreen";
import { connect } from "./script";
import { urlSync } from "./url";
import Worker from "./canvas-worker.ts?worker";

type Input = [string, ...(string | number)[]];
type Control = { args: Input; replace: boolean };
type Preview = { packet: Uint32Array };

async function start() {
  fullscreen(document.querySelector(".viewer")!, document.querySelector(".board")!);

  const worker = connect<Preview>(new Worker(), onFrame, () => true);
  const inputs: Input[] = [];
  let busy = true;
  let timer = 0;
  let deadline = 0;
  const sizes = ["width", "height", "scale"].map(name => {
    const input = document.querySelector<HTMLInputElement>(`[data-stor-event="${name}"]`)!;
    const field = input.closest("div")!.querySelector<HTMLInputElement>('input[type="number"]')!;
    Object.assign(field, { min: input.min, max: input.max });
    input.addEventListener("input", () => field.value = input.value);
    // Commit once. Cropping to the first digit while typing would erase cells.
    field.onchange = () => {
      if (field.value && field.validity.valid) {
        input.value = field.value;
        input.dispatchEvent(new Event("input"));
      }
      field.value = input.value;
    };
    field.onkeydown = event => { if (event.key === "Enter") field.blur(); };
    return { name, input, field };
  });
  const link = urlSync(() => new URLSearchParams(sizes.map(({ name, input }) => [name, input.value])));

  function readSizes() {
    const params = new URLSearchParams(location.hash.slice(1));
    return sizes.map(({ name, input, field }) => {
      const value = Number(params.get(name));
      input.value = Number.isInteger(value) && value >= +input.min && value <= +input.max
        ? String(value) : input.defaultValue;
      field.value = input.value;
      return input.valueAsNumber;
    });
  }
  function navigate() {
    if (location.hash && !location.hash.includes("=")) return;
    const previous = sizes.map(({ input }) => input.valueAsNumber);
    readSizes().forEach((value, i) => {
      if (previous[i] !== value) inputs.push([sizes[i].name, value]);
    });
    if (inputs.length) resume();
  }

  // One request at a time keeps input ordered even when a program sleeps.
  function resume() {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    const input = inputs.shift();
    if (input) deadline = performance.now();
    worker.postMessage(input ?? null);
  }

  function onInput(event: Event) {
    const { args, replace } = (event as CustomEvent<Control>).detail;
    if (sizes.some(({ name }) => name === args[0])) link.update();
    if (replace && inputs[inputs.length - 1]?.[0] === args[0]) inputs.pop();
    inputs.push(args);
    resume();
  }

  function stop(error?: string) {
    worker.terminate();
    document.removeEventListener("stor-input", onInput);
    window.removeEventListener("hashchange", navigate);
    if (error) fail(error);
  }

  function onFrame(data: string | Preview) {
    if (typeof data === "string") return stop(data);
    const frame = readFrame(data.packet);
    document.dispatchEvent(new CustomEvent("stor-frame", { detail: frame }));
    busy = false;
    // Zero delay resumes immediately, independent of the display refresh rate.
    if (inputs.length || frame.delay === 0) resume();
    else if (frame.delay > 0) {
      // Account for computation time without accumulating timing drift.
      const now = performance.now();
      deadline = Math.max(now, deadline + frame.delay);
      timer = window.setTimeout(resume, deadline - now);
    }
  }

  worker.onerror = (event) => stop(event.message);
  document.addEventListener("stor-input", onInput);
  window.addEventListener("hashchange", navigate);
  worker.postMessage({ sizes: readSizes() });
}

function fail(error: unknown) {
  const el = document.querySelector<HTMLElement>("[data-stor-error]");
  if (el) {
    el.hidden = false;
    el.textContent = String(error);
  }
  console.error(error);
}

start().catch(fail);
