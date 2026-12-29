import { memo, type ReactNode } from "react";
import { Type, type Sap } from "./sap";
import { SapView } from "./sap-view";
import type { Command } from "./toy-worker";

const Contexts = memo(SapView);

export function canAdvance(state: Sap) {
  if (state[0] !== Type.Vec) return false;
  const stream = state[7];
  // Receiving input fills the stream before the next advance changes HALT to RUNNING.
  return state[1][1] !== "FAULT" && stream[0] === Type.Vec && stream.length > 1;
}

export default function storm({ state, compact = false }: { state: Sap; compact?: boolean }) {
  if (state[0] !== Type.Vec) return <p><em>Loading…</em></p>;
  const [, status, step, primitive, fault, contexts, data, stream] = state;
  return (
    <>
      <table><tbody>
        <tr><th>State</th><th>Step &amp; primitive</th><th>Fault</th></tr>
        <tr>
          <td><SapView value={status} /></td>
          <td><SapView value={step} /><SapView value={primitive} /></td>
          <td><SapView value={fault} /></td>
        </tr>
      </tbody></table>
      <table><tbody>
        <tr><th>Contexts</th><th>Data</th><th>Stream</th></tr>
        <tr>
          <td><Contexts value={contexts} compact={compact} /></td>
          <td><SapView value={data} compact={compact} /></td>
          <td><SapView value={stream} compact={compact} /></td>
        </tr>
      </tbody></table>
    </>
  );
}

type InspectorProps = {
  state: Sap;
  idle: boolean;
  send: (...commands: Command[]) => void;
  children: ReactNode;
};

// Toy keeps the data and the next instructions in view, even when the
// vocabulary contains hundreds of definitions.
export function Inspector({ state, idle, send, children }: InspectorProps) {
  if (state[0] !== Type.Vec) return <p>Loading STORM…</p>;
  const [, status, step, primitive, fault, contexts, data, stream] = state;
  const faulted = status[1] === "FAULT";
  const count = stream.length - 1;

  return (
    <>
      <div className="transport">
        <h2>STORM</h2>
        <span id="status" role="status" className={faulted ? "error" : undefined}>{String(status[1])}</span>
        <span>Step <b>{String(step[1])}</b></span>
        <span>Primitive <b>%{String(primitive[1])}</b></span>
        {children}
      </div>
      {faulted && (
        <div className="error" role="alert">
          <SapView value={fault} />
          <button disabled={!idle} onClick={() => send([-3])}>Clear fault</button>
        </div>
      )}
      <div className="stacks">
        <section>
          <h3>Data <span>{data.length - 1}</span>
            <button disabled={!idle || faulted || data.length === 1}
              onClick={() => send([1, "%11"], [-1, 1])}>clear-data</button>
          </h3>
          <div className="values">
            {data.length === 1 ? "Empty stack" : <SapView value={data} />}
          </div>
        </section>
        <section>
          <h3>Stream <span>{count}</span>
            {/* Discard exactly this snapshot's pending forms without running them. */}
            <button disabled={!idle || faulted || !count}
              onClick={() => send([1, `#i32 ${count} %21`], [-1, 2])}>clear-stream</button>
          </h3>
          <div className="values">
            {count ? <SapView value={stream} /> : "No pending instructions"}
          </div>
        </section>
        <section>
          <h3>Contexts <span>{contexts.length - 1}</span></h3>
          <div className="values"><Contexts value={contexts} compact /></div>
        </section>
      </div>
    </>
  );
}
