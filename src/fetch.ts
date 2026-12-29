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

function limit(options: Map<string, Sap>, name: string) {
  const value = options.get(name);
  if (!value) return;
  const [kind, text] = value;
  if ((kind >= Type.U64 && kind <= Type.U8) || (kind >= Type.I64 && kind <= Type.I8)) {
    const n = BigInt(text as string);
    if (n >= 0n) return n;
  }
  throw Error(`expected a nonnegative integer for '${name}`);
}

async function readBody(response: Response, maxBytes?: bigint) {
  if (maxBytes === undefined || !response.body) return new Uint8Array(await response.arrayBuffer());

  // Content-Length can be absent or describe the compressed body.
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      // A cancellation failure must not hide the reason we stopped.
      void reader.cancel().catch(() => {});
      throw Error(`response exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function quote(text: string) {
  // STOR accepts two uppercase hex digits for any escaped byte.
  return '"' + text.replace(/[\x00-\x1f"\\]/g, c =>
    "\\" + c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()
  ) + '"';
}

function base64(bytes: Uint8Array) {
  // Bound the argument count to fromCharCode. Only the last chunk may pad.
  const chunk = 3 * 8192;
  let result = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    result += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  return result;
}

// Both outcomes are literal maps. The caller decides how to handle an
// error and whether to parse or execute a successful response.
export async function fetchForm(request: string) {
  let signal: AbortSignal | undefined;
  try {
    const value: Sap = JSON.parse(request);
    const options = value[0] === Type.Str ? new Map([["url", value]]) : fields(value);
    const url = new URL(string(options.get("url")), self.location.origin);
    if (url.origin !== self.location.origin) throw Error("expected a same-origin URL");
    const headers = new Headers();
    const supplied = options.get("headers");
    if (supplied) {
      for (const [name, value] of fields(supplied)) headers.set(name, string(value));
    }

    const timeout = limit(options, "timeout");
    const maxBytes = limit(options, "max-bytes");
    if (timeout !== undefined) signal = AbortSignal.timeout(Number(timeout));
    const response = await fetch(url, {
      headers, signal, mode: "same-origin", credentials: "omit", redirect: "error",
    });
    if (!response.ok) throw Error(`HTTP ${response.status} for ${url.pathname}`);
    const bytes = await readBody(response, maxBytes);
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const body = type === "application/cbor+form"
      ? `#B "${base64(bytes)}"`
      : quote(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return `{ 'status #u16 ${response.status} 'body ${body} }`;
  } catch (error) {
    const message = signal?.aborted ? "request timed out" : error instanceof Error ? error.message : String(error);
    return `{ 'error ${quote(message)} }`;
  }
}
