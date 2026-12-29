import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { canAdvance, Inspector } from "./storm";
import examples from "./examples";
import { type Sap, scopeNames, Type } from "./sap";
import { destroyEditor, editor, updateVocabulary } from "./editor";
import { highlightForm } from "./syntax";
import { compileToy, type Compilation } from "./toy-compiler";
import type { Command } from "./toy-worker";

const programs = Object.entries({ ...examples, blank: "" });

// Wasm takes a signed 32-bit count. Negative counts run without a limit.
const maxBatch = 0x7fffffff;
function valid(count: number) {
  return Number.isInteger(count) && count >= 1 && count <= maxBatch;
}

function CompilerResult({ compilation }: { compilation: Compilation }) {
  const { busy, error, multiline, text, download } = compilation;
  return (
    <div className="toy-compiler">
      <output className={error ? "error" : busy ? undefined : "result"}
        data-multiline={multiline ? "" : undefined} title={multiline ? text : undefined}>
        {multiline ?? text}
      </output>
      {download && (
        <span>
          <a href={download.url} download="program.wasm">
            Download .wasm ({download.size.toLocaleString()} bytes)
          </a>
          {download.includesStorm && " · includes STORM"}
          {!!download.nativeRegions &&
            ` · ${download.nativeRegions} native ${download.nativeRegions === 1 ? "region" : "regions"}`}
        </span>
      )}
    </div>
  );
}

export default function App({ worker }: { worker: Worker }) {
  const [example, setExample] = useState("factorial");
  const [tuck, setTuck] = useState(true);
  const [runImmediately, setRunImmediately] = useState(true);
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState(true);
  const [ipf, setIpf] = useState(50000);
  const [steps, setSteps] = useState(1);
  const [storm, setStorm] = useState<Sap>([Type.Undef]);
  const streamEl = useRef<HTMLTextAreaElement>(null);
  const repaint = useRef<() => void>(null);
  const logsEl = useRef<HTMLDivElement>(null);
  const [compilation, setCompilation] = useState<Compilation>();
  const dispose = useRef<() => void>(null);

  function resetCompilation() {
    dispose.current?.();
    dispose.current = null;
    setCompilation(undefined);
  }

  function load(name: string, code: string) {
    const input = streamEl.current!;
    resetCompilation();
    setExample(name);
    input.value = code.trimEnd();
    input.setSelectionRange(0, 0);
    input.scrollTop = input.scrollLeft = 0;
    repaint.current?.();
    input.focus();
  }

  useEffect(() => {
    const input = streamEl.current!;
    repaint.current = editor(input);
    return () => {
      dispose.current?.();
      destroyEditor(input);
    };
  }, []);

  // Snapshots reuse the same contexts until a binding or scope changes.
  const contexts = storm[0] === Type.Vec ? storm[5] : undefined;
  useEffect(() => {
    if (contexts && updateVocabulary(scopeNames(contexts))) repaint.current?.();
  }, [contexts]);

  useLayoutEffect(() => {
    window.$ui = state => {
      // A deliberate halt may leave a tail for the next Run or Step.
      if (!canAdvance(state) || state[0] === Type.Vec && state[1][1] === "HALT") setRunning(false);
      setPending(false);
      setStorm(state);
    };
  }, []);

  // The initial VM snapshot pushes Sources below the browser's fragment target.
  const ready = storm[0] !== Type.Undef;
  useEffect(() => {
    if (ready) document.querySelector("#sources:target")?.scrollIntoView();
  }, [ready]);

  const send = useCallback((...commands: Command[]) => {
    setPending(true);
    worker.postMessage([0, ...commands, [-2]]);
  }, [worker]);

  // Schedule one batch per snapshot so a slow worker can't accumulate frames.
  useEffect(() => {
    if (!running || pending || !canAdvance(storm) || !valid(ipf)) return;
    const frame = requestAnimationFrame(() => send([-1, ipf]));
    return () => cancelAnimationFrame(frame);
  }, [running, pending, ipf, storm, send]);

  const idle = !pending && !running;
  const canStep = idle && canAdvance(storm);
  const canSubmit = idle && (!runImmediately || valid(ipf));

  function submit() {
    if (!canSubmit) return;
    const source = streamEl.current!.value;
    const entry = document.createElement("pre");
    entry.append(highlightForm(source));
    logsEl.current!.prepend(entry);
    setRunning(runImmediately);
    // With Run immediately off, show the entire unevaluated stream.
    const input: Command = [tuck ? 1 : 0, source];
    if (runImmediately) send(input, [-1, ipf]);
    else send(input);
  }

  return (
    <>
      <div id="examples" role="group" aria-label="Example programs">
        <span>Examples</span>
        {programs.map(([name, code]) => (
          <button key={name} aria-pressed={example === name} onClick={() => load(name, code)}>
            {name}
          </button>
        ))}
      </div>
      <form onSubmit={event => { event.preventDefault(); submit(); }}>
        <div className="editor">
          <textarea
            id="instructions"
            aria-label="Form instructions"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            rows={9}
            defaultValue={examples.factorial.trimEnd()}
            onInput={() => { setExample(""); resetCompilation(); }}
            onKeyDown={event => {
              if (!event.defaultPrevented && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.currentTarget.form!.requestSubmit();
              }
            }}
            ref={streamEl}
          />
        </div>
        <div className="actions">
          <button type="submit" disabled={!canSubmit} aria-keyshortcuts="Control+Enter Meta+Enter">
            Submit to STORM <kbd aria-hidden="true">Ctrl/⌘ ↵</kbd>
          </button>
          <label>
            <input id="runImmediately" type="checkbox" checked={runImmediately}
              onChange={event => setRunImmediately(event.target.checked)} />
            Run immediately
          </label>
          <label>
            <input id="tuck" type="checkbox" checked={tuck} onChange={event => setTuck(event.target.checked)} />
            Add to front of stream
          </label>
          <label title="Only enable this for programs you trust">
            <input id="allowJS" type="checkbox" autoComplete="off"
              onChange={event => worker.postMessage([0, [-4, Number(event.currentTarget.checked)]])} />
            Allow page JavaScript
          </label>
          <div className="compile">
            <button type="button" onClick={() => {
              resetCompilation();
              if (!compilation?.busy) dispose.current = compileToy(streamEl.current!.value, setCompilation);
            }}>
              {compilation?.busy ? "Cancel" : "Compile & run Wasm"}
            </button>
            <p>Fresh stack with STORK and same-origin fetch. Page JavaScript is disabled.</p>
          </div>
        </div>
        {compilation && <CompilerResult compilation={compilation} />}
      </form>
      <div className="snapshot">
        <Inspector state={storm} idle={idle} send={send}>
          <div className="control">
            <button disabled={!canStep || !valid(steps)} onClick={() => send([-1, steps])}>Step</button>
            <label>
              <input id="steps" type="number" defaultValue={1} min={1} max={maxBatch} required
                onChange={event => setSteps(event.target.valueAsNumber)} />
              instructions
            </label>
          </div>
          <div className="control">
            <button disabled={!running && (!canStep || !valid(ipf))} onClick={() => setRunning(!running)}>
              {running ? "Pause" : "Run"}
            </button>
            <label>
              <input id="ipf" type="number" defaultValue={50000} min={1} max={maxBatch} required
                onChange={event => setIpf(event.target.valueAsNumber)} />
              forms/frame
            </label>
          </div>
        </Inspector>
      </div>
      <details className="history">
        <summary>Submission history</summary>
        <div id="logs" ref={logsEl} />
      </details>
    </>
  );
}
