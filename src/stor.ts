import { attachDebugger } from "./debug";
import Worker from "./worker.ts?worker";

// Keep script requests in order with the VM's snapshots or canvas frames.
export function createWorker(receive: (packet: string) => void, allowJS: () => boolean) {
  const worker = new Worker();
  worker.onmessage = ({ data }: MessageEvent<string | { js: string }>) => {
    if (typeof data === "string") return receive(data);
    // The user can disable evaluation while a request is queued.
    if (!("js" in data) || !allowJS()) return;
    const script = document.createElement("script");
    script.textContent = data.js;
    document.head.append(script);
    script.remove();
  };
  return worker;
}

type Input = [string, ...(string | number)[]];
type Control = { args: Input; replace: boolean };
type Frame = { delay: number; width: number; labels: [string, string][] };
type Packet = [string, string, Frame];

// Only run programs explicitly embedded by the page. These sources have the
// same privileges as a normal script, including access to the page's DOM.
async function start() {
  const scripts = document.querySelectorAll<HTMLScriptElement>(
    'script[type="application/x-stor"][src]'
  );
  if (!scripts.length) return;
  const sources = await Promise.all(Array.from(scripts, async (script) => {
    const response = await fetch(script.src, { mode: "same-origin" });
    if (!response.ok) throw Error(`${script.src} (${response.status})`);
    return response.text();
  }));

  const worker = createWorker(onFrame, () => true);
  const inputs: Input[] = [];
  let busy = true;
  let debugging = false;
  let timer = 0;
  let deadline = 0;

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
    if (replace && inputs[inputs.length - 1]?.[0] === args[0]) inputs.pop();
    inputs.push(args);
    resume();
  }

  function stop(error?: string) {
    detach();
    worker.terminate();
    document.removeEventListener("stor-input", onInput);
    if (error) fail(error);
  }

  function onFrame(data: string) {
    const [status, error, frame]: Packet = JSON.parse(data);
    if (status === "FAULT") return stop(error);
    if (frame.width || frame.labels.length) {
      document.dispatchEvent(new CustomEvent("stor-frame", { detail: frame }));
    }
    if (status === "HALT") return stop();
    busy = false;
    if (debugging && !inputs.length) return;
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
  worker.postMessage({ sources });
  const detach = attachDebugger(worker, "life", open => {
    debugging = open;
    clearTimeout(timer);
    if (!open) resume();
  });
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
