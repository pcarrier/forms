import { Type, type Sap } from "./sap";

function string(value?: Sap) {
  if (value?.[0] !== Type.Str) throw Error("expected a string");
  return value[1];
}

function fields(value: Sap) {
  if (value[0] !== Type.Map) throw Error("expected a map");
  const [, ...pairs] = value;
  const result = new Map<string, Sap>();
  for (let i = 0; i < pairs.length; i += 2) result.set(string(pairs[i]), pairs[i + 1]);
  return result;
}

function quote(text: string) {
  // STOR accepts two uppercase hex digits for any escaped byte.
  return '"' + text.replace(/[\x00-\x1f"\\]/g, c =>
    "\\" + c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()
  ) + '"';
}

// Return a single literal map. Only the Form program decides whether to
// parse the body as code or execute it.
export async function fetchForm(request: string) {
  const value: Sap = JSON.parse(request);
  const options = value[0] === Type.Str ? new Map([["url", value]]) : fields(value);
  const url = new URL(string(options.get("url")), self.location.origin);
  if (url.origin !== self.location.origin) throw Error("expected a same-origin URL");
  const headers = new Headers();
  const supplied = options.get("headers");
  if (supplied) {
    for (const [name, value] of fields(supplied)) headers.set(name, string(value));
  }

  const response = await fetch(url, {
    headers, mode: "same-origin", credentials: "omit", redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error(`HTTP ${response.status} for ${url.pathname}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Emscripten copies the STOR literal through its 64 KiB stack.
  if (bytes.length > 32 * 1024) throw Error("body exceeds 32 KiB");
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const body = type === "application/cbor+form"
    ? `#B "${btoa(String.fromCharCode(...bytes))}"`
    : quote(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (new TextEncoder().encode(body).length > 48 * 1024) throw Error("encoded body exceeds 48 KiB");
  return `{ 'status #u16 ${response.status} 'body ${body} }`;
}
