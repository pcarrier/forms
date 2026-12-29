import { useEffect, useRef, useState } from "react";

import STORM, { canAdvance } from "./storm";
import examples from "./examples";
import { Sap, Type } from "./sap";

function App({ worker }: { worker: Worker }) {
  const [tuck, setTuck] = useState(true);
  const [runImmediately, setRunImmediately] = useState(true);
  const [running, setRunning] = useState(false);
  const [ipf, setIpf] = useState(50000);
  const batchPending = useRef(false);
  const [steps, setSteps] = useState(1);
  const [logs, setLogs] = useState<string[]>([]);
  const [storm, setStorm] = useState<Sap>([Type.Undef]);
  const streamEl = useRef<HTMLPreElement>(null);
  const goEl = useRef<HTMLInputElement>(null);
  const formEl = useRef<HTMLFormElement>(null);
  const logsEl = useRef<HTMLDivElement>(null);

  window.$ui = (state) => {
    // A deliberate halt may leave a tail for the next Run or Step.
    if (batchPending.current && state[0] === Type.Vec && state[1][1] === "HALT" && canAdvance(state)) {
      setRunning(false);
    }
    batchPending.current = false;
    setStorm(state);
  };

  const validBatch = Number.isInteger(ipf) && ipf >= 1 && ipf <= 0x7fffffff;

  // The initial VM snapshot pushes Sources below the browser's fragment target.
  const ready = storm[0] !== Type.Undef;
  useEffect(() => {
    if (ready) document.querySelector("#sources:target")?.scrollIntoView();
  }, [ready]);

  // Schedule one batch per snapshot so a slow worker can't accumulate frames.
  useEffect(() => {
    if (!running || batchPending.current || !canAdvance(storm)) return;
    // Wasm takes a signed 32-bit count. A negative count runs without a limit.
    if (!validBatch) return;
    const frame = requestAnimationFrame(() => {
      batchPending.current = true;
      worker.postMessage([0, [-1, ipf], [-2]]);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, ipf, validBatch, storm, worker]);

  return (
    <>
      <form
        ref={formEl}
        onSubmit={(e) => {
          e.preventDefault();
          const streamIn = streamEl.current!.innerText;
          setLogs([...logs, streamIn]);
          logsEl.current!.scrollTop = logsEl.current!.scrollHeight;
          setRunning(runImmediately);
          // Fold the first batch into submission. Stepping still shows the
          // complete, unevaluated stream when run immediately is unchecked.
          const run = runImmediately && validBatch;
          batchPending.current = run;
          worker.postMessage([0, [tuck, streamIn], ...(run ? [[-1, ipf]] : []), [-2]]);
        }}
      >
        <div id="logs" ref={logsEl}>
          {logs.map((e, i) => (
            <pre key={i}>{e}</pre>
          ))}
        </div>
        examples:{" "}
        {Object.entries(examples).map(([name, code], i) => (
          <span key={i}>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                streamEl.current!.innerText = code.trimEnd();
              }}
            >
              {name}
            </a>{" "}
          </span>
        ))}
        <pre
          contentEditable="true"
          id="instructions"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              goEl.current!.click();
            }
          }}
          ref={streamEl}
        />
        <p>
          <input
            type="checkbox"
            id="tuck"
            checked={tuck}
            onChange={() => setTuck(!tuck)}
          />
          <label htmlFor="tuck">tuck front of stream</label>
          <input
            type="checkbox"
            id="runImmediately"
            checked={runImmediately}
            onChange={() => setRunImmediately(!runImmediately)}
          />
          <label htmlFor="runImmediately">run immediately</label>{" "}
          <input
            type="checkbox"
            id="allowJS"
            autoComplete="off"
            onChange={(e) => worker.postMessage([0, [-4, Number(e.currentTarget.checked)]])}
          />
          <label htmlFor="allowJS" title="Only enable this for programs you trust">
            allow page JavaScript
          </label>{" "}
          <input type="submit" value="submit" ref={goEl} />
        </p>
      </form>
      <p>
        <button
          onClick={() => {
            setRunning(false);
            worker.postMessage([0, [-1, steps], [-2]]);
          }}
        >
          step
        </button>{" "}
        through{" "}
        <input
          id="steps"
          type="number"
          defaultValue={steps}
          min="1"
          onChange={(e) =>
            setSteps(Number((e.target as HTMLInputElement).value))
          }
        />{" "}
        instructions
      </p>
      <p>
        <button onClick={() => setRunning(true)}>run</button> at{" "}
        <input
          id="ipf"
          type="number"
          min="0"
          max={0x7fffffff}
          defaultValue={ipf}
          onChange={(e) => setIpf(Number(e.target.value))}
        />{" "}
        forms/frame
      </p>
      <p>
        <button onClick={() => worker.postMessage([0, [-3], [-2]])}>de-fault</button>{" "}
        <button onClick={() => worker.postMessage([0, [1, "clear-data"], [-2]])}>
          clear-data
        </button>{" "}
        <button onClick={() => worker.postMessage([0, [1, "clear-stream"], [-2]])}>
          clear-stream
        </button>
      </p>
      <div className="snapshot"><STORM state={storm} /></div>
    </>
  );
}

export default App;
