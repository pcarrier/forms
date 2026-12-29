type Token = { start: number; end: number; kind: string };

// Offsets are UTF-16 indices, shared by text nodes and textarea selections.
export function highlighted(source: string, tokens: Iterable<Token>) {
  const fragment = document.createDocumentFragment();
  let start = 0;
  for (const token of tokens) {
    if (!token.kind) continue;
    if (start < token.start) fragment.append(source.slice(start, token.start));
    const span = document.createElement("span");
    span.className = token.kind;
    span.textContent = source.slice(token.start, token.end);
    fragment.append(span);
    start = token.end;
  }
  fragment.append(source.slice(start));
  return fragment;
}

export const types = ["#u8", "#u16", "#u32", "#u64", "#i8", "#i16", "#i32", "#i64", "#f16", "#f32", "#f64"];
const payloads = new Set([...types, "#b", "#B"]);
const delimiters = new Set(["[", "{", "("]);
const closing = new Set(["]", "}", ")"]);

// BEST separates bare tokens at ASCII whitespace. Quotes and escapes can
// include whitespace. Keep an incomplete last token while the user types.
export function* formTokens(source: string) {
  const best = /\\?"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|(?:\\[\s\S]|[^\\\t-\r ])+\\?|\\/g;
  let comment = -1, skip = 0, depth = 0, payload = false;
  for (const match of source.matchAll(best)) {
    const text = match[0], start = match.index!, end = start + text.length;
    const argument: boolean = payload;
    payload = !argument && payloads.has(text);
    const tag = /^#\d+$/.test(text);
    // #c consumes one entire form, including chained tags, typed literals
    // and nested collections. A second #c skips another form first.
    if (!argument && text === "#c" && !depth) {
      if (!skip) comment = start;
      skip++;
      continue;
    }
    if (skip) {
      if (delimiters.has(text)) depth++;
      else if (depth && closing.has(text)) depth--;
      if (!depth && !payload && !tag) {
        skip--;
        if (!skip) yield { start: comment, end, kind: "comment" };
      }
      continue;
    }
    const kind = argument ? "payload" : /^\\?['"]/.test(text) ? "literal"
      : text.startsWith("#") || /^%[+\-\d]/.test(text) ? "number"
      : delimiters.has(text) ? "open" : closing.has(text) ? "close" : "word";
    yield { start, end, kind };
  }
  if (skip) yield { start: comment, end: source.length, kind: "comment" };
}

function* colors(source: string, names?: ReadonlySet<string>) {
  for (const token of formTokens(source)) {
    if (token.kind === "word") {
      const word = source.slice(token.start, token.end);
      if (names && !names.has(word)) continue;
      if (word.endsWith("?")) token.kind += " question";
    } else if (token.kind === "payload") {
      token.kind = /^['"]/.test(source[token.start]) ? "literal" : "number";
    } else if (token.kind === "open" || token.kind === "close") continue;
    yield token;
  }
}

export function highlightForm(source: string, names?: ReadonlySet<string>) {
  return highlighted(source, colors(source, names));
}
