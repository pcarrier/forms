import { highlighted, sourceTokens } from "./syntax";

export async function source(path: string) {
  // Source URLs stay stable across releases. Revalidate before pairing
  // a cached Form program with the current browser controls.
  const response = await fetch(path, { mode: "same-origin", cache: "no-cache" });
  if (!response.ok) throw Error("Could not load " + path);
  if (path.endsWith(".cbor")) {
    // Show binary programs as a lossless, pasteable STOR byte literal.
    const bytes = new Uint8Array(await response.arrayBuffer());
    return '#b "' + Array.from(bytes, b => "\\" + b.toString(16).padStart(2, "0").toUpperCase()).join("") + '"';
  }
  return response.text();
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
      const text = await source(path);
      code.replaceChildren(highlighted(text, sourceTokens(path.slice(path.lastIndexOf(".") + 1), text)));
    } catch {
      code.textContent = "Could not load this source. Open the file with ↗.";
    }
  };
}
