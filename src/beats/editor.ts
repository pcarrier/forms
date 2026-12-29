let words = new Set<string>();

export function updateVocabulary(names: string[]) {
  const next = new Set(names);
  if (next.size === words.size && names.every(name => words.has(name))) return false;
  words = next;
  return true;
}

// The textarea keeps native editing, selection and undo. Paint tokens behind
// it as plain text, including when a string is only halfway through an edit.
export function editor(input: HTMLTextAreaElement) {
  const layer = document.createElement("pre");
  layer.setAttribute("aria-hidden", "true");
  input.before(layer);
  function sync() {
    layer.scrollTop = input.scrollTop;
    layer.scrollLeft = input.scrollLeft;
  }
  function paint() {
    const content = document.createDocumentFragment();
    const tokens = /(#c\s+"(?:\\.|[^"\\])*"?)|("(?:\\.|[^"\\])*"?|'\S+)|(#\w+(?:\s+\d+(?:\.\d+)?)?)|(\S+)/g;
    let start = 0;
    for (const token of input.value.matchAll(tokens)) {
      if (token[4] && !words.has(token[4])) continue;
      content.append(input.value.slice(start, token.index));
      const span = document.createElement("span");
      span.className = token[1] ? "comment" : token[2] ? "literal" : token[3] ? "number" : "word";
      if (token[4]?.endsWith("?")) span.classList.add("question");
      span.textContent = token[0];
      content.append(span);
      start = token.index! + token[0].length;
    }
    content.append(input.value.slice(start) + "\n");
    layer.replaceChildren(content);
    sync();
  }
  input.addEventListener("scroll", sync);
  input.addEventListener("input", paint);
  paint();
  return paint;
}
