import { declarations } from "./complete.ts";
import { sourceTokens, types } from "./syntax.ts";

// The reference uses plain text inside code and sample tags. Tokenize the
// decoded text, then escape every slice so examples remain copyable text.
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const span = (kind: string, text: string) => '<span class="' + kind + '">' + escape(text) + "</span>";

export function highlightReference(html: string, stork: string) {
  // Avoid treating filenames, MIME types and stack placeholders as words.
  const words = new Set(declarations(stork).map(binding => binding.name));
  function paint(raw: string, language = "stor", inline = false) {
    const text = decode(raw);
    if (inline && text.startsWith("\\")) return span("literal", text);
    if (inline && /^[0-9A-F]{2}( [0-9A-F]{2})+$/.test(text)) return span("number", text);
    let result = "", start = 0;
    for (const token of sourceTokens(language, text, inline ? words : undefined)) {
      const value = text.slice(token.start, token.end);
      let kind = token.kind;
      if (kind === "number" && types.includes(value)) kind = "type";
      if (kind === "number" && value.startsWith("%")) kind = "opcode";
      if (kind === "word" && value.endsWith("Kind")) kind = "type";
      result += escape(text.slice(start, token.start)) + span(kind, value);
      start = token.end;
    }
    return result + escape(text.slice(start));
  }

  return html
    .replace(/(<pre>)?(<code(?: class="language-(\w+)")?>)([^<]*)<\/code>/g,
      (_, pre, tag, language, text) => (pre ?? "") + tag + paint(text, language, !pre) + "</code>")
    .replace(/<samp>([^<]*)<\/samp><\/pre>/g, (_, text) => "<samp>" + paint(text) + "</samp></pre>")
    .replace(/<\/code> (%\d+)/g, (_, opcode) => "</code> " + span("opcode", opcode));
}
