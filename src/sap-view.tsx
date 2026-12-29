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

type Collection = [Type.Vec | Type.Map, ...Sap[]];

// Render each page without copying the collection.
function Entries({ value, compact }: { value: Collection; compact?: boolean }) {
  const [offset, setOffset] = useState(0);
  const width = value[0] === Type.Map ? 2 : 1;
  const count = (value.length - 1) / width;
  const size = compact ? 12 : count;
  const first = compact && offset < count ? offset : 0;
  const end = Math.min(first + size, count);
  const cell = (i: number) => <td><SapView value={value[i] as Sap} compact={compact} nested /></td>;
  const rows = [];
  for (let i = first; i < end; i++) {
    const index = 1 + i * width;
    rows.push(<tr key={i}>{cell(index)}{width === 2 && cell(index + 1)}</tr>);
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
  const kind = value[0];
  if (kind === Type.Vec || kind === Type.Map) {
    const entries = <Entries value={value} compact={compact} />;
    if (!compact || !nested) return entries;
    const label = kind === Type.Map ? "map · " + (value.length - 1) / 2 : "vector · " + (value.length - 1);
    return <Fold label={label}>{entries}</Fold>;
  }
  if (kind === Type.Tag) {
    const [, tag, item] = value;
    if (tag === "6" && item[0] === Type.U8) return <div className="primitive">%{item[1]}</div>;
    const child = <SapView value={item} compact={compact} nested />;
    if (tag === "6" && item[0] === Type.Vec) return <div className="immediate">{child}</div>;
    return <><div className="tag">#{tag}</div>{" "}<div className="tagged">{child}</div></>;
  }
  if (kind === Type.Undef) return <div className="undef">#u</div>;
  if (kind === Type.Null) return <div className="null">#n</div>;
  if (kind === Type.Bool) return <div className={`bool bool-${value[1]}`}>{value[1] ? "#t" : "#f"}</div>;

  const text = value[1];
  if (compact && (kind === Type.Str || kind === Type.Bin) && text.length > 120) {
    return <Fold label={text.slice(0, 40) + "…"}><SapView value={value} /></Fold>;
  }
  const name = Type[kind].toLowerCase();
  if (kind >= Type.U64) return <div className={"num " + name}><span>#{name}</span> {text}</div>;
  return <div className={name}>{text}</div>;
}
