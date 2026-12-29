import { memo } from "react";
import { Type, type Sap } from "./sap";
import { SapView } from "./sap-view";

const Contexts = memo(SapView);

export function canAdvance(state: Sap) {
  if (state[0] !== Type.Vec) return false;
  const status = state[1];
  const stream = state[7];
  // Receiving input fills the stream before the next advance changes HALT to RUNNING.
  return status[1] !== "FAULT" && stream[0] === Type.Vec && stream.length > 1;
}

function storm({ state, compact = false }: { state: Sap; compact?: boolean }) {
  if (state[0] === Type.Undef) {
    return (
      <p>
        <em>Loading…</em>
      </p>
    );
  }

  return (
    <>
      <table>
        <tbody>
          <tr>
            <th>State</th>
            <th>Step &amp; primitive</th>
            <th>Fault</th>
          </tr>
          <tr>
            <td>
              <SapView value={state[1] as Sap} />
            </td>
            <td>
              <SapView value={state[2] as Sap} />
              <SapView value={state[3] as Sap} />
            </td>
            <td>
              <SapView value={state[4] as Sap} />
            </td>
          </tr>
        </tbody>
      </table>
      <table>
        <tbody>
          <tr>
            <th>Contexts</th>
            <th>Data</th>
            <th>Stream</th>
          </tr>
          <tr>
            <td>
              <Contexts value={state[5] as Sap} compact={compact} />
            </td>
            <td>
              <SapView value={state[6] as Sap} compact={compact} />
            </td>
            <td>
              <SapView value={state[7] as Sap} compact={compact} />
            </td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

export default storm;
