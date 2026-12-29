import { highlightForm } from "./syntax";
import { completionRange, declarations, publicName, suggestions } from "./complete";

type Word = { doc?: string; block?: HTMLTextAreaElement };
const descriptions = new WeakMap<Map<string, string>, Map<string, Word>>();
let prelude = new Map<string, string>();
let live = new Set<string>();

// Available before a first successful run, even on a broken shared link.
export function editorWords(stork: string, ...libraries: string[]) {
  const words = new Map<string, string>();
  const entries = new Map<string, Word>();
  descriptions.set(words, entries);
  for (const source of [stork, ...libraries]) {
    for (const { name, end, doc } of declarations(source)) {
      if (end !== Infinity) continue;
      words.set(name, source === stork ? "STORK" : "library");
      entries.set(name, { doc });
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
    cached = { text, title, bindings: declarations(text, true) };
    drafts.set(input, cached);
  }
  return cached;
}

// The VM sees a whole notebook. Bring it back to the insertion point,
// including earlier blocks edited since the last successful bar.
export function vocabulary(input: Input, blocks: Iterable<Input>, cursor: number, scope?: Map<string, string>,
    entries?: Map<string, Word>) {
  const words = new Map(scope ?? prelude);
  if (entries) descriptions.get(scope ?? prelude)?.forEach((value, key) => entries.set(key, value));
  const declared = new Set<string>();
  let before = true;
  for (const block of blocks) {
    const { text, title, bindings } = draft(block);
    const position = block === input ? cursor : before ? text.length : -1;
    for (const { name, from, end, slider, doc } of bindings) {
      declared.add(name);
      if (from <= position && position < end) {
        words.set(name, slider ? "slider" : block === input ? "local" : title);
        entries?.set(name, { doc, block });
      }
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
  let found: { block: Input; at: number; word: string; doc?: string } | undefined;
  for (const block of blocks) {
    const position = block === input ? range.start : block.value.length;
    for (const { name, at, from, end, doc } of draft(block).bindings) {
      if (name === word && from <= position && position < end) found = { block, at, word, doc };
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

type Location = { block: Input; start: number; end: number };
const trail: Location[] = [];

// A definition and several of its callers may share one textarea. Track
// offsets through the changed range of each native edit, including undo.
export function moveLocations(locations: Location[], block: Input, before: string) {
  const after = block.value;
  if (before === after || !locations.some(p => p.block === block)) return;
  let start = 0, end = before.length, next = after.length;
  while (start < end && before[start] === after[start]) start++;
  while (end > start && next > start && before[end - 1] === after[next - 1]) { end--; next--; }
  const move = (at: number) => at < start ? at : at >= end ? at + next - end : next;
  for (const p of locations) {
    if (p.block !== block) continue;
    p.start = move(p.start);
    p.end = move(p.end);
  }
}

let menu: HTMLElement | undefined;
let tipNumber = 0;

function reveal({ block, start, end }: Location) {
  const details = block.closest("details");
  if (details) details.open = true;
  block.closest(".phrase")?.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
  block.focus({ preventScroll: true });
  block.setSelectionRange(start, end);
  // A definition can be hundreds of lines into an expanded block.
  const overlay = block.previousElementSibling as HTMLElement;
  const rect = caret(overlay, start);
  const box = block.getBoundingClientRect();
  block.scrollTop += rect.top - box.top - box.height / 2;
  overlay.scrollTop = block.scrollTop;
  navigation();
  const view = window.visualViewport;
  const top = view?.offsetTop ?? 0;
  const height = view?.height ?? innerHeight;
  const header = block.closest("main")?.querySelector(".transport")?.clientHeight ?? 0;
  const center = (Math.min(header, height / 2) + height - (menu?.offsetHeight ?? 0)) / 2;
  window.scrollBy(0, caret(overlay, start).top - top - center);
  positionMenu();
}

function remember(input: Input) {
  trail.push({ block: input, start: input.selectionStart, end: input.selectionEnd });
}

export function jumpToBlock(input: Input, origin?: Input) {
  const block = document.activeElement;
  if (origin) remember(origin);
  else if (block instanceof HTMLTextAreaElement && editors.has(block)) remember(block);
  const start = input.value.startsWith("#c ") ? input.value.indexOf("\n") + 1 : 0;
  reveal({ block: input, start, end: start });
}

function back() {
  const origin = trail.pop();
  if (origin) reveal(origin);
}

// Keep the buttons above the software keyboard, clear of the current line.
function positionMenu() {
  if (!menu) return;
  const view = window.visualViewport;
  const bottom = view ? view.offsetTop + view.height : innerHeight;
  let top = bottom - menu.offsetHeight - 8;
  const input = document.activeElement;
  if (input instanceof HTMLTextAreaElement && editors.has(input)) {
    const rect = caret(input.previousElementSibling as HTMLElement, input.selectionStart);
    if (rect.bottom > top && rect.top < bottom) top = rect.top - menu.offsetHeight - 8;
  }
  menu.style.top = top + "px";
  if (view) {
    menu.style.right = innerWidth - view.offsetLeft - view.width + 8 + "px";
    menu.style.maxWidth = view.width - 16 + "px";
  }
}

function navigation(next?: { word: string; jump: () => void; help?: () => void; doc?: string }) {
  menu?.remove();
  menu = undefined;
  window.visualViewport?.removeEventListener("resize", positionMenu);
  window.visualViewport?.removeEventListener("scroll", positionMenu);
  if (!trail.length && !next) return;
  const bar = document.createElement("div");
  bar.className = "code-nav";
  bar.onpointerdown = event => event.preventDefault();
  function action(label: string, run: () => void, title: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.title = title;
    button.onclick = run;
    bar.append(button);
    return button;
  }
  if (next?.doc) {
    const note = document.createElement("div");
    note.className = "word-doc";
    note.textContent = next.doc;
    bar.append(note);
  }
  if (trail.length) action("← Back", back, "Previous location (Shift+F12)").setAttribute("aria-keyshortcuts", "Shift+F12");
  if (next) action("Definition ↗ " + next.word, next.jump, "Go to definition of " + next.word).className = "jump";

  if (next?.help) {
    const help = action("?", next.help, "Help for " + next.word);
    help.setAttribute("aria-label", help.title);
  }
  if (trail.length) {
    const clear = action("×", () => { trail.length = 0; navigation(); }, "Clear jump history");
    clear.setAttribute("aria-label", clear.title);
  }
  menu = bar;
  document.body.append(bar);
  positionMenu();
  window.visualViewport?.addEventListener("resize", positionMenu);
  window.visualViewport?.addEventListener("scroll", positionMenu);
}

const editors = new WeakMap<Input, () => void>();

function forget(input: Input) {
  for (let i = trail.length - 1; i >= 0; i--) {
    if (trail[i].block === input) trail.splice(i, 1);
  }
  if (menu) navigation();
}

export function destroyEditor(input: Input) {
  editors.get(input)?.();
  editors.delete(input);
  forget(input);
}

export type Guide = ReadonlyMap<string, { signature: string; show(): void }>;

export function editor(input: Input, blocks = (): Iterable<Input> => [input], scope?: Map<string, string>, guide?: Guide) {
  const layer = document.createElement("pre");
  layer.setAttribute("aria-hidden", "true");
  input.before(layer);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-keyshortcuts", "Control+Space F12 Shift+F12" + (guide ? " F1" : ""));
  input.setAttribute("aria-description", "Ctrl+Space for suggestions · Tab to complete · Esc to dismiss · F12 or Ctrl/⌘-click for definition · Shift+F12 to go back");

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
    const entries = new Map<string, Word>();
    const matches = suggestions(prefix, vocabulary(input, blocks(), cursor, scope, entries), explicit);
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
      const binding = entries.get(name);
      const entry = reference(name, binding);
      if (entry) {
        const signature = document.createElement("code");
        signature.textContent = entry.signature;
        option.append(signature);
      }
      if (binding?.doc) {
        const note = document.createElement("div");
        note.className = "word-doc";
        note.textContent = binding.doc;
        option.append(note);
      }
      option.onclick = () => accept?.(i);
      return option;
    }));
    const rect = caret(layer, cursor);
    document.body.append(list);
    list.scrollTop = 0;
    input.setAttribute("aria-controls", list.id);
    // The selected word’s signature contributes to the menu height.
    select(0);
    const top = rect.bottom + 5;
    const view = window.visualViewport;
    const x = view?.offsetLeft ?? 0, y = view?.offsetTop ?? 0;
    const right = x + (view?.width ?? innerWidth), bottom = y + (view?.height ?? innerHeight);
    const above = top + list.offsetHeight > bottom && rect.top - y > bottom - top;
    list.style.top = Math.max(y + 4, above ? rect.top - list.offsetHeight - 5 : top) + "px";
    list.style.left = Math.max(x + 4, Math.min(rect.left, right - list.offsetWidth - 4)) + "px";
    navigated = explicit;
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
  }

  // A local definition can reuse a library name with a different signature.
  function reference(name: string, binding?: Word) {
    if (binding?.block && !binding.block.closest("#library")) return;
    return guide?.get(name);
  }
  let tip: HTMLElement | undefined, pendingTip = 0;
  function hideTip() {
    clearTimeout(pendingTip);
    if (!tip) return;
    tip.remove();
    tip = undefined;
    input.removeAttribute("aria-describedby");
    window.removeEventListener("scroll", hideTip, true);
    window.removeEventListener("resize", hideTip);
  }
  function explain(position: number, x?: number) {
    hideTip();
    if (accept || position < 0 || !input.isConnected) return false;
    const match = completionRange(input.value, position);
    if (!match || match.start === match.end) return false;
    const name = input.value.slice(match.start, match.end);
    const binding = definitionAt(input, blocks(), position) ?? descriptions.get(scope ?? prelude)?.get(name);
    if (!binding?.doc) return false;
    const rect = caret(layer, position);
    if (x !== undefined && Math.abs(rect.left - x) > rect.height / 2) return false;
    tip = document.createElement("div");
    tip.className = "word-doc word-tip";
    tip.id = "form-word-" + ++tipNumber;
    tip.setAttribute("role", "tooltip");
    const label = document.createElement("code");
    label.textContent = reference(name, binding)?.signature ?? name;
    tip.append(label, binding.doc);
    document.body.append(tip);
    input.setAttribute("aria-describedby", tip.id);
    const above = rect.top - tip.offsetHeight - 6;
    const edge = input.closest("main")?.querySelector(".transport")?.getBoundingClientRect().bottom ?? 0;
    const top = above >= Math.max(4, edge) ? above : rect.bottom + 6;
    tip.style.top = Math.max(4, Math.min(top, innerHeight - tip.offsetHeight - 4)) + "px";
    tip.style.left = Math.max(4, Math.min(rect.left, innerWidth - tip.offsetWidth - 4)) + "px";
    window.addEventListener("scroll", hideTip, true);
    window.addEventListener("resize", hideTip);
    return true;
  }
  // Hit-test the identical, wrapped overlay without moving the caret.
  function hovered(x: number, y: number) {
    const saved = input.style.pointerEvents;
    input.style.pointerEvents = "none";
    const hit = document.caretPositionFromPoint?.(x, y);
    const range = hit ? undefined : document.caretRangeFromPoint?.(x, y);
    input.style.pointerEvents = saved;
    const node = hit?.offsetNode ?? range?.startContainer;
    if (!node || !layer.contains(node)) return;
    const prefix = document.createRange();
    prefix.selectNodeContents(layer);
    prefix.setEnd(node, hit?.offset ?? range!.startOffset);
    explain(prefix.toString().length, x);
  }

  function jump(offer = false) {
    const start = input.selectionStart;
    const target = definitionAt(input, blocks(), start);
    if (!target || (target.block === input && target.at <= start && start <= target.at + target.word.length)) return false;
    const { block, at, word } = target;
    function follow() {
      close();
      remember(input);
      reveal({ block, start: at, end: at + word.length });
    }
    if (offer) navigation({ word, jump: follow, help: reference(word, target)?.show, doc: target.doc });
    else follow();
    return true;
  }

  function keydown(event: KeyboardEvent) {
    const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
    dismiss();
    if (event.isComposing) return;
    if (key === "F1" && guide && !ctrlKey && !metaKey && !shiftKey && !altKey) {
      const match = completionRange(input.value, input.selectionStart);
      const entry = match && reference(input.value.slice(match.start, match.end),
        definitionAt(input, blocks(), input.selectionStart));
      if (!entry) {
        if (explain(input.selectionStart)) event.preventDefault();
        return;
      }
      close();
      entry.show();
    } else if (key === "F12" && !ctrlKey && !metaKey && !altKey) {
      if (shiftKey && trail.length) { close(); back(); }
      else if (shiftKey || !jump()) return;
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
  let painted = input.value;
  function paint(edited = false) {
    // Programmatic replacements load a different example.
    if (edited) moveLocations(trail, input, painted);
    else if (painted !== input.value) forget(input);
    painted = input.value;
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
  // A normal tap places the caret. Never intercept text selection or long presses.
  let touch = false;
  function dismiss() {
    hideTip();
    if (menu?.querySelector(".jump")) navigation();
  }
  input.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse" || event.buttons || accept) return;
    hideTip();
    pendingTip = window.setTimeout(() => hovered(event.clientX, event.clientY), 220);
  }, options);
  input.addEventListener("pointerleave", hideTip, options);
  input.addEventListener("keyup", event => {
    if (!touch && event.key.startsWith("Arrow") && input.selectionStart === input.selectionEnd) explain(input.selectionStart);
  }, options);
  input.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey) {
      if (!event.altKey && !event.shiftKey && jump()) event.preventDefault();
    } else if (document.activeElement === input && input.selectionStart === input.selectionEnd) {
      if (!touch || !jump(true)) explain(input.selectionStart, event.clientX);
    }
  }, options);
  input.addEventListener("blur", () => { close(); dismiss(); }, options);
  input.addEventListener("pointerdown", event => {
    dismiss();
    touch = event.pointerType === "touch" || event.pointerType === "pen";
    close();
  }, options);
  input.addEventListener("input", event => {
    close();
    dismiss();
    paint(true);
    if (!(event instanceof InputEvent) || event.isComposing) return;
    if (!inserting && (event.inputType === "insertText" || event.inputType === "deleteContentBackward")) suggest(false);
    // Keep help available when the last keystroke or Tab completes the word.
    if (!accept && !touch && (inserting || event.inputType === "insertText")) {
      pendingTip = window.setTimeout(() => explain(input.selectionStart), 250);
    }
  }, options);
  editors.set(input, () => {
    hideTip();
    close();
    controller.abort();
    layer.remove();
  });
  paint();
  return paint;
}
