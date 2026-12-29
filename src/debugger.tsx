import { createRoot } from "react-dom/client";
import { Type, type Sap } from "./sap";
import STORM from "./storm";

type Mode = "life" | "beats";

export function mount(container: HTMLElement, worker: Worker, mode: Mode) {
  const root = createRoot(container);
  function render(state: Sap) {
    root.render(
      <>
        <p>{mode === "life"
          ? "Life waits between frames while the debugger is open. Run advances one frame."
          : "Step restarts a finished bar. Run finishes the current bar."}</p>
        <form onSubmit={event => {
          event.preventDefault();
          const count = Number(new FormData(event.currentTarget).get("count"));
          worker.postMessage({ debug: "step", count });
        }}>
          <button type="submit">step</button>
          <label><input name="count" type="number" defaultValue={1} min={1} max={500000} required /> instructions</label>
          <button type="button" onClick={() => worker.postMessage({ debug: "run" })}>run</button>
          <button type="button" onClick={() => worker.postMessage({ debug: "refresh" })}>refresh</button>
        </form>
        <div className="snapshot">
          <STORM state={state} compact />
        </div>
      </>
    );
  }
  function receive({ data }: MessageEvent<{ debug?: Sap } | null>) {
    if (Array.isArray(data?.debug)) render(data.debug);
  }

  render([Type.Undef]);
  worker.addEventListener("message", receive);
  worker.postMessage({ debug: "open" });
  return () => {
    worker.removeEventListener("message", receive);
    worker.postMessage({ debug: "close" });
    root.unmount();
  };
}
