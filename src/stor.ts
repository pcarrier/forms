import Worker from "./worker.ts?worker";

type Input = [string, ...(string | number)[]];
type Control = { args: Input; replace: boolean };
type Frame = { script: string; delay: number; width: number; labels: [string, string][] };

// Only run programs explicitly embedded by the page. These sources have the
// same privileges as a normal script, including access to the page's DOM.
async function start() {
  const scripts = document.querySelectorAll<HTMLScriptElement>(
    'script[type="application/x-stor"][src]'
  );
  const sources = await Promise.all(Array.from(scripts, async (script) => {
    const response = await fetch(script.src, { mode: "same-origin" });
    if (!response.ok) throw Error(`${script.src} (${response.status})`);
    return response.text();
  }));
  const code = document.querySelector("[data-stor-source]");
  if (code) code.textContent = sources[sources.length - 1];

  const worker = new Worker();
  const inputs: Input[] = [];
  let busy = true;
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
    worker.terminate();
    document.removeEventListener("stor-input", onInput);
    if (error) fail(error);
  }

  worker.onerror = (event) => stop(event.message);
  worker.onmessage = ({ data }: MessageEvent<[string, string, Frame]>) => {
    const [status, error, frame] = data;
    if (status === "FAULT") return stop(error);
    if (frame.script) {
      const tag = document.createElement("script");
      tag.textContent = frame.script;
      document.head.append(tag);
      tag.remove();
    }
    if (frame.width || frame.labels.length) {
      document.dispatchEvent(new CustomEvent("stor-frame", { detail: frame }));
    }
    if (status === "HALT") return stop();
    busy = false;
    // Zero delay resumes immediately, independent of the display refresh rate.
    if (inputs.length || frame.delay === 0) resume();
    else if (frame.delay > 0) {
      // Account for computation time without accumulating timing drift.
      const now = performance.now();
      deadline = Math.max(now, deadline + frame.delay);
      timer = window.setTimeout(resume, deadline - now);
    }
  };
  document.addEventListener("stor-input", onInput);
  worker.postMessage({ sources });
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
