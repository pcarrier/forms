export async function source(path: string) {
  const response = await fetch(path, { mode: "same-origin" });
  if (!response.ok) throw Error("Could not load " + path);
  return response.text();
}

// Load each file on the first expansion of its preview.
for (const block of document.querySelectorAll<HTMLDetailsElement>(".source-group details")) {
  const code = block.querySelector("pre")!;
  block.ontoggle = async () => {
    if (!block.open || code.textContent) return;
    code.textContent = "loading…";
    try {
      code.textContent = await source(block.querySelector("a")!.pathname);
    } catch {
      code.textContent = "Could not load this source. Open the file with ↗.";
    }
  };
}
