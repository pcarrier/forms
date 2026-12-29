import { formTokens, types } from "./syntax";

const syntax = ["#t", "#f", "#n", "#u", ...types, "#c", "#b", "#B"];
export const publicName = (s: string) => !!s && !/^[~'"#]|[\s\\]|^%[+\-\d]|^[\[\]{}()]$/.test(s);

type Binding = { name: string; at: number; from: number; start: number; end: number; slider: boolean };

// Read declarations without running a partial program. Only a map followed
// by enter contributes names. Data maps (e.g. instruments) aren't scopes.
export function declarations(source: string) {
  const bindings: Binding[] = [];
  const scopes: Binding[][] = [[]];
  let depth = 0, open = 0, last = "", before = "", items: [string, number][] = [];
  for (const { start, end, kind } of formTokens(source)) {
    if (kind === "comment" || kind === "payload") continue;
    const text = source.slice(start, end);
    if (/^#\d+$/.test(text)) continue;
    if (kind === "close") {
      if (depth) depth--;
      continue;
    }
    if (depth === 1) items.push([kind === "word" ? text : "", start]);
    if (depth) {
      if (kind === "open") depth++;
      continue;
    }
    function bind(name: string, at: number, slider = false) {
      if (!publicName(name)) return;
      // Quoted bodies can refer to siblings in their own definition map.
      const binding = { name, at, from: last === "{" ? open : end, start: end, end: Infinity, slider };
      bindings.push(binding);
      scopes[scopes.length - 1].push(binding);
    }
    if (kind === "open") {
      depth++;
      open = start;
      items = [];
    } else if (last === "def" && kind === "word") bind(text, start);
    else if (text === "enter" || text === "%8") {
      scopes.push([]);
      if (last === "{") items.forEach(([key, at], i) => { if (!(i % 2)) bind(key, at); });
    } else if (text === "leave" && scopes.length > 1) {
      for (const entry of scopes.pop()!) entry.end = start;
    } else if (text === "slider" && before === "[" && items.length) bind(...items[0], true);
    before = last;
    last = text;
  }
  return bindings;
}

export function completionRange(source: string, cursor: number) {
  let previous = "";
  for (const { start, end, kind } of formTokens(source)) {
    if (start > cursor) break;
    if (end >= cursor) {
      if (previous === "def" || previous === "literal") return;
      if (kind !== "word" && !(kind === "number" && source[start] === "#")) return;
      return { start, end, prefix: source.slice(start, cursor) };
    }
    if (kind !== "comment") previous = source.slice(start, end);
  }
  if (previous === "def" || previous === "literal" || types.includes(previous) || /^#[bB]$/.test(previous)) return;
  return { start: cursor, end: cursor, prefix: "" };
}

export function suggestions(prefix: string, words: Map<string, string>, explicit: boolean) {
  if (!explicit && (!prefix || words.has(prefix))) return [];
  const query = prefix.toLowerCase();
  const matches: { name: string; label: string; index: number }[] = [];
  function match(label: string, name: string) {
    const lower = name.toLowerCase();
    if (lower.startsWith(query)) matches.push({ name, label, index: 0 });
    else if (query.length >= 2) {
      const index = lower.indexOf("-" + query);
      if (index >= 0) matches.push({ name, label, index: index + 1 });
    }
  }
  words.forEach(match);
  if (!prefix || prefix.startsWith("#")) for (const name of syntax) {
    if (explicit || prefix !== name) match("STOR", name);
  }
  return matches.sort((a, b) => a.index - b.index ||
    Number(b.name.startsWith(prefix)) - Number(a.name.startsWith(prefix)) ||
    Number(a.label === "STORK") - Number(b.label === "STORK") ||
    a.name.length - b.name.length || a.name.localeCompare(b.name));
}
