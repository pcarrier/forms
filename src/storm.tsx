import { memo } from "react";
import { Type, type Sap } from "./sap";
import { SapView } from "./sap-view";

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
