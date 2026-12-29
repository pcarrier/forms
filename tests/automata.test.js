import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import examples from "../src/examples";
import { fetchForm } from "../src/fetch";
import { runtime } from "../wat/harness.mjs";

const origin = "https://formic.id";
afterEach(() => vi.unstubAllGlobals());

function picture(rule) {
  let row = " ".repeat(15) + "█" + " ".repeat(15);
  let result = "";
  for (let i = 0; i < 16; i++) {
    result += row + "\n";
    row = [...row].map((cell, j) => {
      const n = (row[j - 1] === "█") * 4 + (cell === "█") * 2 + (row[j + 1] === "█");
      return rule & (1 << n) ? "█" : " ";
    }).join("");
  }
  return result;
}

test("Rule 90 and Rule 30 fetch and evaluate programs in the playground", async () => {
  vi.stubGlobal("self", { location: { origin } });
  const requests = [];
  vi.stubGlobal("fetch", async (url, options) => {
    requests.push([url.pathname, options.headers.get("accept")]);
    expect(options).toMatchObject({ mode: "same-origin", credentials: "omit" });
    return new Response(readFileSync("public" + url.pathname), {
      headers: { "content-type": url.pathname.endsWith(".cbor") ? "application/cbor+form" : "text/plain" },
    });
  });
  const vm = await runtime();
  vm.bootstrap();
  vm.enableFetch();
  const data = [11];
  for (const [source, rule] of [[examples.rule90, 90], [examples.rule30, 30]]) {
    vm.recv(source);
    for (let request; (request = vm.advance()); ) {
      expect(vm.snapshot()[1][1]).toBe("YIELDED");
      vm.recv(await fetchForm(request), 1);
    }
    const state = vm.snapshot();
    expect(state[1][1], state[4][1]).toBe("HALT");
    expect(state[7]).toEqual([11]);
    data.push([9, picture(rule)]);
    expect(state[6]).toEqual(data);
  }
  expect(requests).toEqual([
    ["/automaton.stor", null], ["/rule30.cbor", "application/cbor+form"], ["/automaton.stor", null],
  ]);
  expect(vm.scripts).toEqual([]);
});

test("fetch rejects foreign URLs and HTTP errors, and returns text as data", async () => {
  vi.stubGlobal("self", { location: { origin } });
  const body = '" } clear-data { "hello"\n\\\x1b🐜';
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(body));
  vi.stubGlobal("fetch", fetch);
  await expect(fetchForm('[9,"//example.org"]')).rejects.toThrow("same-origin");
  expect(fetch).not.toHaveBeenCalled();
  await expect(fetchForm('[9,"/missing"]')).rejects.toThrow("404");
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("#u8 1 " + await fetchForm('[9,"/text"]') + " 'body get");
  vm.advance();
  expect(vm.snapshot()[6]).toEqual([11, [19, "1"], [9, body]]);
});
