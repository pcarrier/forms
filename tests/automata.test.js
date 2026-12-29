import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import examples from "../src/examples";
import { fetchForm } from "../src/fetch";
import { runtime } from "../wat/harness.mjs";

const origin = "https://formic.id";
afterEach(() => vi.unstubAllGlobals());

async function playground(program) {
  vi.stubGlobal("self", { location: { origin } });
  const vm = await runtime();
  vm.bootstrap();
  vm.enableFetch();
  vm.recv(program);
  for (let request; (request = vm.advance()); ) {
    expect(vm.snapshot()[1][1]).toBe("YIELDED");
    vm.recv(await fetchForm(request), 1);
  }
  const state = vm.snapshot();
  expect(state[1][1], state[4][1]).toBe("HALT");
  expect(state[7]).toEqual([11]);
  expect(vm.scripts).toEqual([]);
  return state[6];
}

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
  const requests = [];
  vi.stubGlobal("fetch", async (url, options) => {
    requests.push([url.pathname, options.headers.get("accept")]);
    expect(options).toMatchObject({ mode: "same-origin", credentials: "omit", redirect: "error" });
    return new Response(readFileSync("public" + url.pathname), {
      headers: { "content-type": url.pathname.endsWith(".cbor") ? "application/cbor+form" : "text/plain" },
    });
  });
  expect(await playground(examples.rule90 + "\n" + examples.rule30))
    .toEqual([11, [9, picture(90)], [9, picture(30)]]);
  expect(requests).toEqual([
    ["/automaton.stor", null], ["/rule30.cbor", "application/cbor+form"], ["/automaton.stor", null],
  ]);
});

const failure = message => [12, [9, "error"], [9, message]];

test("fetch failures resume the caller with a literal error map", async () => {
  const message = '" } clear-data { "hello"\n\\\x1b🐜';
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockRejectedValueOnce(new Error(message))
    .mockResolvedValueOnce(new Response(new Uint8Array([0xff])));
  vi.stubGlobal("fetch", fetch);
  expect(await playground(`
    'before '//example.org fetch { } fetch '/missing fetch '/network fetch
    '/invalid-utf8 fetch 'error has 'after
  `)).toEqual([11, [9, "before"], failure("expected a same-origin URL"), failure("expected a string"),
    failure("HTTP 404 for /missing"), failure(message), [3, true], [9, "after"]]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("either download can fail without leaving a partial automaton on the stack", async () => {
  const failed = () => new Response(null, { status: 503 });
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(failed())
    .mockResolvedValueOnce(failed())
    .mockResolvedValueOnce(new Response(readFileSync("public/rule30.cbor"), {
      headers: { "content-type": "application/cbor+form" },
    }))
    .mockResolvedValueOnce(failed()));
  const renderer = failure("HTTP 503 for /automaton.stor");
  expect(await playground([examples.rule90, examples.rule30, examples.rule30].join("\n")))
    .toEqual([11, renderer, failure("HTTP 503 for /rule30.cbor"), renderer]);
});

test("fetch accepts large text and binary responses without imposing a deadline", async () => {
  const text = '" } clear-data { "hello"\n\\\x1b🐜'.repeat(4096);
  const bytes = Uint8Array.from({ length: 256 * 1024 + 1 }, (_, i) => i % 256);
  const fetch = vi.fn().mockResolvedValueOnce(new Response(text))
    .mockResolvedValueOnce(new Response(bytes, { headers: { "content-type": "application/cbor+form" } }));
  vi.stubGlobal("fetch", fetch);
  expect(await playground(`
    '/text fetch dup 'status get swap 'body get
    '/binary fetch 'body get dup size swap dup #u32 262143 get swap #u32 262144 get
  `)).toEqual([11, [18, "200"], [9, text], [33, String(bytes.length)], [19, "255"], [19, "0"]]);
  for (const [, options] of fetch.mock.calls) expect(options.signal).toBeUndefined();
});

test("fetch enforces the requested byte count before escaping text or encoding binary", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(1, 2));
      controller.enqueue(Uint8Array.of(3, 4));
      // Leave the stream open. The caller should stop at the fourth byte.
    },
    cancel,
  });
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) {
        // Split π between chunks and include bytes that need STOR escaping.
        controller.enqueue(Uint8Array.of(0xcf));
        controller.enqueue(Uint8Array.of(0x80, 34, 10));
        controller.close();
      },
    })))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(stream, { headers: { "content-type": "application/cbor+form" } }))
    .mockResolvedValueOnce(new Response("ok"));
  vi.stubGlobal("fetch", fetch);
  expect(await playground(`
    { 'url '/text 'max-bytes #u8 4 'timeout #u32 10000 'headers { 'accept 'text/plain } } fetch 'body get
    { 'url '/empty 'max-bytes #i16 0 } fetch 'body get
    { 'url '/large 'max-bytes #u32 3 } fetch
    { 'url '/next 'max-bytes #u64 18446744073709551615 } fetch 'body get
  `)).toEqual([11, [9, 'π"\n'], [9, ""], failure("response exceeds 3 bytes"), [9, "ok"]]);
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][1].headers.get("accept")).toBe("text/plain");
  expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  expect(fetch.mock.calls[2][1].signal).toBeUndefined();
});

test("a requested timeout returns an error and does not affect the next fetch", async () => {
  const fetch = vi.fn()
    .mockImplementationOnce((_, { signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    }))
    .mockResolvedValueOnce(new Response("ok"));
  vi.stubGlobal("fetch", fetch);
  expect(await playground(`
    { 'url '/slow 'timeout #i32 5 } fetch
    { 'url '/next } fetch 'body get
  `)).toEqual([11, failure("request timed out"), [9, "ok"]]);
  expect(fetch.mock.calls[1][1].signal).toBeUndefined();
});

test("invalid fetch limits return errors before sending a request", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(await playground(`
    { 'url '/ 'timeout #i8 -1 } fetch
    { 'url '/ 'max-bytes #f64 1.5 } fetch
    { 'url '/ 'timeout '100 } fetch
  `)).toEqual([11, failure("expected a nonnegative integer for 'timeout"),
    failure("expected a nonnegative integer for 'max-bytes"), failure("expected a nonnegative integer for 'timeout")]);
  expect(fetch).not.toHaveBeenCalled();
});
