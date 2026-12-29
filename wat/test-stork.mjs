import assert from "node:assert/strict";
import test from "node:test";
import { runtime } from "./harness.mjs";
import { cases } from "./stork-cases.mjs";

// Read expectations as unexecuted STOR. Comparing the complete typed stack
// catches extra operands, wrong widths and accidentally evaluated code.
for (const [word, program, expected, fault] of cases) {
  test(`STORK ${word} · ${program}`, async () => {
    const m = await runtime();
    m.bootstrap();
    m.recv(program);
    assert.equal(m.vm.error(), "", "invalid test program");
    m.advance(100_000);
    const [, status, , , error, , data] = m.snapshot();
    if (fault) {
      assert.equal(status[1], "FAULT");
      assert.equal(error[1], fault);
      return;
    }
    assert.equal(status[1], "HALT", error[1]);
    m.vm.init(); // A deliberate halt may have left instructions in the stream.
    m.recv(expected);
    assert.equal(m.vm.error(), "", "invalid stack expectation");
    assert.deepEqual(data, m.snapshot()[7]);
  });
}

test("every STORK binding has a direct case and every fixed opcode has a name", async () => {
  const m = await runtime();
  m.bootstrap();
  const [, ...entries] = m.snapshot()[5][1];
  const names = new Set(), ops = new Set();
  for (let i = 0; i < entries.length; i += 2) {
    names.add(entries[i][1]);
    const [kind, tag, body] = entries[i + 1];
    if (kind === 0 && tag === "6" && body[0] === 19) ops.add(Number(body[1]));
  }
  for (const [word, program] of cases) assert.ok(program.split(/\s+/).includes(word), program);
  assert.deepEqual(new Set(cases.map(([word]) => word)), names);
  for (let op = 0; op < 256; op++) {
    m.vm.init();
    m.recv("%" + op);
    m.advance(1);
    const error = m.vm.error();
    if (op >= 128) assert.equal(error, "unbound op %" + op);
    else if (ops.has(op)) assert.notEqual(error, "invalid op %" + op);
    else assert.equal(error, "invalid op %" + op);
  }
});
