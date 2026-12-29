import { useState, type ReactNode } from "react";
import { Type, type Sap } from "./sap";

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && children}
    </details>
  );
}

// Keep each open collection bounded, even for a map of every live cell.
function Page({ value }: { value: [Type.Vec | Type.Map, ...Sap[]] }) {
  const [offset, setOffset] = useState(0);
  const size = 12;
  const width = value[0] === Type.Map ? 2 : 1;
  const count = (value.length - 1) / width;
  const first = offset < count ? offset : 0;
  const end = Math.min(first + size, count);
  const rows = [];
  for (let i = first; i < end; i++) {
    const index = 1 + i * width;
    rows.push(
      <tr key={i}>
        <td><SapView value={value[index] as Sap} compact nested /></td>
        {width === 2 && <td><SapView value={value[index + 1] as Sap} compact nested /></td>}
      </tr>
    );
  }
  return (
    <>
      {count > size && (
        <div className="pages">
          <button type="button" aria-label="Previous entries" disabled={!first} onClick={() => setOffset(first - size)}>‹</button>
          {first + 1}–{end} of {count}
          <button type="button" aria-label="Next entries" disabled={end === count} onClick={() => setOffset(end)}>›</button>
        </div>
      )}
      <table><tbody>{rows}</tbody></table>
    </>
  );
}

export function SapView({ value, compact, nested }: { value: Sap; compact?: boolean; nested?: boolean }) {
  if (compact && (value[0] === Type.Vec || value[0] === Type.Map)) {
    const page = <Page value={value} />;
    if (!nested) return page;
    const label = value[0] === Type.Map ? "map · " + (value.length - 1) / 2 : "vector · " + (value.length - 1);
    return <Fold label={label}>{page}</Fold>;
  }
  if (compact && (value[0] === Type.Str || value[0] === Type.Bin) && value[1].length > 120) {
    return <Fold label={value[1].slice(0, 40) + "…"}><SapView value={value} /></Fold>;
  }
  switch (value[0]) {
    case Type.Tag:
      if (value[1] == "6") {
        if (value[2][0] == Type.U8) {
          return <div className="primitive">%{value[2][1]}</div>;
        }
        if (value[2][0] == Type.Vec) {
          return (
            <div className="immediate">
              <SapView value={value[2]} compact={compact} nested />
            </div>
          );
        }
      }
      return (
        <>
          <div className="tag">#{value[1]}</div>{" "}
          <div className="tagged">
            <SapView value={value[2]} compact={compact} nested />
          </div>
        </>
      );
    case Type.Undef:
      return <div className="undef">#u</div>;
    case Type.Null:
      return <div className="null">#n</div>;
    case Type.Bool:
      return (
        <div className={`bool bool-${value[1]}`}>{value[1] ? "#t" : "#f"}</div>
      );
    case Type.Sym:
      return <div className="sym">{value[1]}</div>;
    case Type.Str:
      return <div className="str">{value[1]}</div>;
    case Type.Bin:
      return <div className="bin">{value[1]}</div>;
    case Type.Vec:
      return (
        <table>
          <tbody>
            {(value.slice(1) as Sap[]).map((e, i) => (
              <tr key={i}>
                <td>
                  <SapView value={e} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    case Type.Map:
      let pairs = [];
      for (let i = 1; i < value.length; i += 2) {
        pairs.push(
          <tr key={i}>
            <td>
              <SapView value={value[i] as Sap} />
            </td>
            <td>
              <SapView value={value[i + 1] as Sap} />
            </td>
          </tr>
        );
      }
      return <table><tbody>{pairs}</tbody></table>;
    case Type.U64:
      return <div className="num u64">{value[1]}</div>;
    case Type.U32:
      return <div className="num u32">{value[1]}</div>;
    case Type.U16:
      return <div className="num u16">{value[1]}</div>;
    case Type.U8:
      return <div className="num u8">{value[1]}</div>;
    case Type.I64:
      return <div className="num i64">{value[1]}</div>;
    case Type.I32:
      return <div className="num i32">{value[1]}</div>;
    case Type.I16:
      return <div className="num i16">{value[1]}</div>;
    case Type.I8:
      return <div className="num i8">{value[1]}</div>;
    case Type.F64:
      return <div className="num f64">{value[1]}</div>;
    case Type.F32:
      return <div className="num f32">{value[1]}</div>;
    case Type.F16:
      return <div className="num f16">{value[1]}</div>;
  }
}
