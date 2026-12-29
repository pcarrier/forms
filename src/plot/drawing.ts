import { unpack, type Sap } from "../sap";

export type Drawing = ReturnType<typeof drawing>;

export function drawing(stack: Sap) {
  const result = unpack(stack) as unknown[];
  const [lines, cursor, controls, words] = result;
  if (result.length !== 4 || !Array.isArray(lines) || !Array.isArray(cursor) ||
      cursor.length !== 3 || !cursor.every(Number.isFinite)) {
    throw Error("Leave just the drawing and pen on the stack.");
  }
  if (!lines.length) throw Error("Use forward to draw a line.");
  // Each stroke is a separate move and line. Validate the worker output
  // before joining, and keep the offsets for seeking without rejoining it.
  const offsets = new Uint32Array(lines.length + 1);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (typeof line !== "string" || !/^M-?\d+ -?\d+L-?\d+ -?\d+$/.test(line)) {
      throw Error("Expected a line from forward.");
    }
    offsets[i + 1] = offsets[i] + line.length;
  }
  if (!Array.isArray(controls) || !controls.every(row => Array.isArray(row) && row.length === 7 &&
      [row[0], row[4], row[6]].every(v => typeof v === "string") &&
      [row[1], row[2], row[3], row[5]].every(Number.isFinite))) throw Error("Invalid sliders.");
  if (!Array.isArray(words) || !words.every(word => typeof word === "string")) throw Error("Invalid vocabulary.");
  return { path: lines.join(""), offsets, controls, words };
}
