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
    const tokens = /(#c\s+"(?:\\.|[^"\\])*"?)|("(?:\\.|[^"\\])*"?|'\S+)|(#\w+(?:\s+\d+(?:\.\d+)?)?)|(\b(?:bar|bpm|swing|kick|snare|hat|bass|pluck|chord|air|saw|square|echoes|pan|room|behind|above|toward|lowpass|highpass|bandpass|hit|euclid|steps|twice|four|major|minor|dorian|phrygian|harmonic-minor|progression|harmony|section|stage|rest|rotating-arp|continuous|every|at|bells|ms|attack|hold|sustain|bend|sweep|layers|mix|noise|sine|triangle|pitch|gain|fill|shift|cycle|note|mute|hush)\b)/g;
    let start = 0;
    for (const token of input.value.matchAll(tokens)) {
      content.append(input.value.slice(start, token.index));
      const span = document.createElement("span");
      span.className = token[1] ? "comment" : token[2] ? "literal" : token[3] ? "number" : "word";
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
  return (value: string) => {
    input.value = value;
    paint();
  };
}
