import { highlighted, highlightForm } from "./syntax";

export async function source(path: string) {
  // Source URLs stay stable across releases. Revalidate before pairing
  // a cached Form program with the current browser controls.
  const response = await fetch(path, { mode: "same-origin", cache: "no-cache" });
  if (!response.ok) throw Error("Could not load " + path);
  return response.text();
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
});
const patterns: Record<string, RegExp> = {
  ts: script, tsx: script, js: script, mjs: script,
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

function* tokens(text: string, re: RegExp) {
  for (const match of text.matchAll(re)) {
    const groups = match.groups!;
    const kind = Object.keys(groups).find(key => groups[key] !== undefined)!;
    yield { start: match.index!, end: match.index! + match[0].length, kind };
  }
}

function preview(path: string, text: string) {
  const ext = path.slice(path.lastIndexOf(".") + 1);
  if (ext === "stor") return highlightForm(text);
  const re = patterns[ext];
  return re ? highlighted(text, tokens(text, re)) : text;
}

// Load each file on the first expansion of its preview.
for (const block of document.querySelectorAll<HTMLDetailsElement>(".source-group details")) {
  const code = block.querySelector("pre")!;
  block.ontoggle = async () => {
    if (!block.open) return;
    block.ontoggle = null;
    code.textContent = "loading…";
    try {
      const path = block.querySelector("a")!.pathname;
      code.replaceChildren(preview(path, await source(path)));
    } catch {
      code.textContent = "Could not load this source. Open the file with ↗.";
    }
  };
}
