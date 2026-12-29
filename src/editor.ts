import { highlightForm } from "./syntax";
import { completionRange, declarations, publicName, suggestions } from "./complete";

let prelude = new Map<string, string>();
let live = new Set<string>();

// Available before a first successful run, even on a broken shared link.
export function editorWords(stork: string, ...libraries: string[]) {
  const words = new Map<string, string>();
  for (const source of [stork, ...libraries]) {
    for (const { name, end } of declarations(source)) {
      if (end === Infinity) words.set(name, source === stork ? "STORK" : "library");
    }
  }
  return words;
}

export function setPrelude(stork: string, ...libraries: string[]) {
  prelude = editorWords(stork, ...libraries);
}

export function updateVocabulary(names: string[]) {
  const next = new Set(names.filter(publicName));
  if (next.size === live.size && [...next].every(name => live.has(name))) return false;
  live = next;
  return true;
}

type Input = HTMLTextAreaElement;
type Draft = { text: string; title: string; bindings: ReturnType<typeof declarations> };
const drafts = new WeakMap<Input, Draft>();
function draft(input: Input) {
  const text = input.value;
  let cached = drafts.get(input);
  if (cached?.text !== text) {
    const title = text.match(/^#c "([^"\n·.]+)/)?.[1].trim() || "block";
    cached = { text, title, bindings: declarations(text) };
    drafts.set(input, cached);
  }
  return cached;
}

// The VM sees a whole notebook. Bring it back to the insertion point,
// including earlier blocks edited since the last successful bar.
export function vocabulary(input: Input, blocks: Iterable<Input>, cursor: number, scope?: Map<string, string>) {
  const words = new Map(scope ?? prelude);
  const declared = new Set<string>();
  let before = true;
  for (const block of blocks) {
    const { text, title, bindings } = draft(block);
    const position = block === input ? cursor : before ? text.length : -1;
    for (const { name, start, end, slider } of bindings) {
      declared.add(name);
      if (start <= position && position < end) words.set(name, slider ? "slider" : block === input ? "local" : title);
    }
    if (block === input) before = false;
  }
  if (!scope) for (const name of live) if (!declared.has(name) && !words.has(name)) words.set(name, "scope");
  return words;
}

// Search the editable drafts in execution order. A word supplied only by
// the runtime has no source location to open.
export function definitionAt(input: Input, blocks: Iterable<Input>, cursor: number) {
  const range = completionRange(input.value, cursor);
  if (!range || range.start === range.end) return;
  const word = input.value.slice(range.start, range.end);
  let found: { block: Input; at: number; word: string } | undefined;
  for (const block of blocks) {
    const position = block === input ? range.start : block.value.length;
    for (const { name, at, from, end } of draft(block).bindings) {
      if (name === word && from <= position && position < end) found = { block, at, word };
    }
    if (block === input) break;
  }
  return found;
}

// The overlay shares the textarea's font, wrapping and scroll position.
function caret(layer: HTMLElement, offset: number) {
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const length = node.textContent!.length;
    if (offset < length) {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (rect.height) return rect;
      range.setEnd(node, offset + 1);
      return range.getBoundingClientRect();
    }
    offset -= length;
  }
  return layer.getBoundingClientRect();
}

const editors = new WeakMap<Input, () => void>();

export function destroyEditor(input: Input) {
  editors.get(input)?.();
  editors.delete(input);
}

export function editor(input: Input, blocks = (): Iterable<Input> => [input], scope?: Map<string, string>) {
  const layer = document.createElement("pre");
  layer.setAttribute("aria-hidden", "true");
  input.before(layer);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-keyshortcuts", "Control+Space F12");
  input.title ||= "Ctrl+Space for suggestions · Tab to complete · Esc to dismiss · F12 or Ctrl/⌘-click for definition";

  const list = document.createElement("div");
  list.className = "completions";
  list.id = "form-completions";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Form completions");
  let selected = 0, navigated = false, inserting = false;
  let accept: ((index: number) => void) | undefined;

  function close() {
    accept = undefined;
    list.remove();
    input.removeAttribute("aria-controls");
    input.removeAttribute("aria-activedescendant");
    window.removeEventListener("resize", close);
    window.removeEventListener("scroll", scroll, true);
  }
  function scroll(event: Event) {
    if (event.target !== list && event.target !== layer) close();
  }
  function select(index: number) {
    list.children[selected]?.setAttribute("aria-selected", "false");
    selected = (index + list.childElementCount) % list.childElementCount;
    const option = list.children[selected] as HTMLElement;
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }

  function suggest(explicit: boolean) {
    close();
    const cursor = input.selectionStart;
    if (document.activeElement !== input || cursor !== input.selectionEnd) return;
    const range = completionRange(input.value, cursor);
    if (!range || (!explicit && !range.prefix)) return;
    const { prefix, start, end } = range;
    const matches = suggestions(prefix, vocabulary(input, blocks(), cursor, scope), explicit);
    if (!matches.length) return;
    accept = index => {
      close();
      const text = matches[index].name;
      input.setSelectionRange(start, end);
      // A native edit preserves the browser undo stack and fires input.
      inserting = true;
      try {
        if (!document.execCommand?.("insertText", false, text)) {
          input.setRangeText(text, start, end, "end");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } finally {
        inserting = false;
      }
    };
    list.replaceChildren(...matches.map(({ name, label, index }, i) => {
      const option = document.createElement("div");
      option.id = list.id + "-" + i;
      option.setAttribute("role", "option");
      const word = document.createElement("span");
      const match = document.createElement("b");
      match.textContent = name.slice(index, index + prefix.length);
      word.append(name.slice(0, index), match, name.slice(index + prefix.length));
      const info = document.createElement("small");
      info.textContent = info.title = label;
      option.append(word, info);
      option.onclick = () => accept?.(i);
      return option;
    }));
    const rect = caret(layer, cursor);
    document.body.append(list);
    const top = rect.bottom + 5;
    const above = top + list.offsetHeight > innerHeight && rect.top > innerHeight - top;
    list.style.top = Math.max(4, above ? rect.top - list.offsetHeight - 5 : top) + "px";
    list.style.left = Math.max(4, Math.min(rect.left, innerWidth - list.offsetWidth - 4)) + "px";
    list.scrollTop = 0;
    input.setAttribute("aria-controls", list.id);
    navigated = explicit;
    select(0);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
  }

  function jump() {
    const target = definitionAt(input, blocks(), input.selectionStart);
    if (!target) return false;
    close();
    const { block, at, word } = target;
    const details = block.closest("details");
    if (details) details.open = true;
    block.closest(".phrase")?.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
    block.focus({ preventScroll: true });
    block.setSelectionRange(at, at + word.length);
    // A definition can be hundreds of lines into an expanded block.
    const overlay = block.previousElementSibling as HTMLElement;
    const rect = caret(overlay, at);
    const box = block.getBoundingClientRect();
    block.scrollTop += rect.top - box.top - box.height / 2;
    overlay.scrollTop = block.scrollTop;
    window.scrollBy(0, caret(overlay, at).top - innerHeight / 2);
    return true;
  }

  function keydown(event: KeyboardEvent) {
    const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
    if (event.isComposing) return;
    if (key === "F12" && !ctrlKey && !metaKey && !shiftKey && !altKey) {
      if (!jump()) return;
    } else if (ctrlKey && key === " " && !altKey && !metaKey) suggest(true);
    else if (!accept) return;
    else if (ctrlKey || metaKey || altKey || shiftKey) {
      if (key !== "Shift" && key !== "Control") close();
      return;
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      navigated = true;
      select(selected + (key === "ArrowDown" ? 1 : -1));
    } else if (key === "Tab" || (key === "Enter" && navigated)) accept(selected);
    else if (key === "Escape") close();
    else return close();
    event.preventDefault();
    event.stopPropagation();
  }
  function sync() {
    layer.scrollTop = input.scrollTop;
    layer.scrollLeft = input.scrollLeft;
  }
  function paint() {
    const names = new Set(scope ? scope.keys() : [...prelude.keys(), ...live]);
    for (const { name } of draft(input).bindings) names.add(name);
    layer.replaceChildren(highlightForm(input.value, names), "\n");
    sync();
  }
  const controller = new AbortController();
  const options = { signal: controller.signal };
  list.onmousedown = e => e.preventDefault();
  input.addEventListener("scroll", sync, options);
  input.addEventListener("keydown", keydown, options);
  input.addEventListener("click", event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && jump()) event.preventDefault();
  }, options);
  input.addEventListener("blur", close, options);
  input.addEventListener("pointerdown", close, options);
  input.addEventListener("input", event => {
    close();
    paint();
    if (!inserting && event instanceof InputEvent && !event.isComposing &&
        (event.inputType === "insertText" || event.inputType === "deleteContentBackward")) suggest(false);
  }, options);
  editors.set(input, () => {
    close();
    controller.abort();
    layer.remove();
  });
  paint();
  return paint;
}
