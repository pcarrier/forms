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

// Match in source order so strings and comments consume their contents verbatim.
function pattern(rules: Record<string, RegExp>) {
  const groups = Object.entries(rules).map(([kind, re]) => `(?<${kind}>${re.source})`);
  return new RegExp(groups.join("|"), "g");
}

const number = /\b(?:0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?[\d_]+)?)n?\b/;
const script = pattern({
  comment: /\/\/.*|\/\*[\s\S]*?\*\//,
  literal: /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/,
  number,
  word: /\b(?:as|async|await|break|case|catch|class|const|continue|default|do|else|enum|export|extends|false|finally|for|from|function|if|import|in|instanceof|interface|let|new|null|of|return|switch|this|throw|true|try|type|typeof|undefined|var|void|while|yield)\b/,
  type: /\b(?:bigint|boolean|number|string|unknown|[A-Z]\w*)\b|<\/?[a-z][\w-]*/,
  call: /\b[a-zA-Z_$][\w$]*(?=\s*\()/,
});
const patterns: Record<string, RegExp> = {
  ts: script, tsx: script, js: script, mjs: script,
  sh: pattern({
    comment: /#.*/,
    literal: /'[^']*'|"(?:\\.|[^"\\])*"/,
    word: /\b(?:pnpm|pnpx|printf|echo)\b/,
    type: /--[\w-]+|\b[\w-]+=[\w\[\]]+/,
    call: /@[\w.-]+\/[\w.-]+/,
  }),
  html: pattern({
    comment: /<!--[\s\S]*?-->/,
    literal: /"[^"<]*"|'[^'<]*'/,
    word: /<\/?!?[\w-]+/,
    type: /[\w-]+(?=\s*=)/,
  }),
  css: pattern({
    comment: /\/\*[\s\S]*?\*\//,
    literal: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/,
    number: /#[\da-fA-F]{3,8}\b|(?:\b\d+(?:\.\d+)?|\.\d+)(?:[a-z]+|%)?/,
    word: /@[\w-]+|[\w-]+(?=\s*:)/,
    type: /[.#:][a-zA-Z_][\w-]*/,
  }),
  wat: pattern({
    comment: /;;.*|\(;[\s\S]*?;\)/,
    literal: /"(?:\\.|[^"\\])*"/,
    number,
    type: /\$[\w.-]+/,
    word: /[a-z][\w.]*/,
  }),
};

function* tokens(text: string, re: RegExp, offset = 0) {
  for (const match of text.matchAll(re)) {
    const groups = match.groups!;
    const kind = Object.keys(groups).find(key => groups[key] !== undefined)!;
    yield { start: offset + match.index!, end: offset + match.index! + match[0].length, kind };
  }
}

// Share the same tokens between the source viewer and the static reference.
export function* sourceTokens(language: string, text: string, names?: ReadonlySet<string>): Generator<Token> {
  if (language === "stor" || language === "cbor") {
    yield* colors(text, names);
    return;
  }
  if (!(patterns[language] instanceof RegExp)) return;

  // Keep the tags in HTML and switch languages only for their bodies.
  let start = 0;
  if (language === "html") {
    for (const match of text.matchAll(/(<(script|style)\b[^>]*>)([\s\S]*?)<\/\2\s*>/gi)) {
      const [, tag, element, body] = match;
      const offset = match.index! + tag.length;
      yield* tokens(text.slice(start, offset), patterns.html, start);
      const lang = element.toLowerCase() === "style" ? "css"
        : /\btype\s*=\s*["']application\/x-stor["']/i.test(tag) ? "stor" : "js";
      for (const token of sourceTokens(lang, body)) {
        yield { start: offset + token.start, end: offset + token.end, kind: token.kind };
      }
      start = offset + body.length;
    }
  }
  yield* tokens(text.slice(start), patterns[language], start);
}
