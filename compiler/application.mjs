import { isAbsolute } from "node:path";
import createVM from "../wat/runtime.js";

// Only this leading comment has build semantics. Scan BEST tokens for the
// closing delimiter so literal braces in strings leave the source intact.
export function applicationHeader(source) {
  const marker = /^[\t-\r ]*#c[\t-\r ]+(?=\{[\t-\r ]+form-application(?:[\t-\r ]|$))/.exec(source);
  if (!marker) return null;
  const best = /\\?"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|(?:\\[\s\S]|[^\\\t-\r ])+\\?|\\/g;
  const closing = [];
  for (const match of source.matchAll(best)) {
    const token = match[0];
    if (token === "{") closing.push("}");
    else if (token === "[") closing.push("]");
    else if (token === "(") closing.push(")");
    else if (token === closing.at(-1)) {
      closing.pop();
      if (!closing.length) {
        const end = match.index + 1;
        return { declaration: source.slice(marker[0].length, end), source: source.slice(end).replace(/^\r?\n/, "") };
      }
    }
  }
  throw Error("Unclosed form-application declaration");
}

function expect(form, kind, field) {
  if (form?.[0] !== kind) throw Error("Invalid form-application " + field);
  return form[1];
}

function word(form) {
  const name = expect(form, 8, "word");
  if (!name || /[\s\p{Cc}\p{Cs}%#"'\\()[\]{}]/u.test(name)) throw Error("Invalid application word " + name);
  return name;
}

function map(form, field, keys) {
  expect(form, 12, field);
  const values = Object.create(null);
  for (let i = 1; i < form.length; i += 2) {
    const name = word(form[i]);
    if (keys && !keys.includes(name)) throw Error("Unknown " + field + " field " + name);
    values[name] = form[i + 1];
  }
  return values;
}

function path(form, field) {
  const file = expect(form, 9, field);
  if (!file || isAbsolute(file)) throw Error("Expected relative path for " + field);
  return file;
}

export async function readApplication({ declaration, source }, runtime, load) {
  // Use STORM's reader and inspect the pending stream without executing it.
  const vm = await createVM(runtime);
  vm.recv(0, 0, declaration);
  if (vm.error()) throw Error("Invalid form-application declaration: " + vm.error());
  const stream = JSON.parse(vm.displayVM(0))[7];
  if (stream.length !== 2) throw Error("Expected one form-application declaration");
  const app = map(stream[1], "application", ["form-application", "target", "bindings", "words", "library", "kernels"]);
  if (expect(app["form-application"], 19, "version") !== "1") throw Error("Unsupported form-application version");
  if (expect(app.target, 8, "target") !== "worker") throw Error("Expected worker target");
  const bindings = path(app.bindings, "bindings"), library = path(app.library, "library");
  const words = map(app.words, "words");
  if (Object.keys(words).length > 128) throw Error("Too many native words");
  for (const name of Object.keys(words)) words[name] = Number(expect(words[name], 19, name + " arity"));
  const kernels = map(app.kernels, "kernels");
  for (const name of Object.keys(kernels)) {
    // The merger receives each module name as a positional argument.
    if (/^[-@]/.test(name)) throw Error("Invalid kernel name " + name);
    const { inputs, run } = map(kernels[name], name, ["inputs", "run"]);
    const signature = map(inputs, name + " inputs");
    for (const key of Object.keys(signature)) {
      const type = signature[key];
      signature[key] = type[0] === 9 ? type[1] : word(type);
    }
    expect(run, 11, name + " run");
    kernels[name] = { signature, source: run.slice(1).map(word).join(" ") };
  }
  const rules = load(library);
  for (const kernel of Object.values(kernels)) kernel.source = rules + "\n" + kernel.source;
  return { source, words, kernels, bindings: load(bindings) };
}
