import assert from "node:assert/strict";
const u32 = n => [17, String(n)];
const u64 = n => [16, String(n)];

// Keep older versions live on the stack. Compare the entire stack against
// independently constructed SAP values, then continue editing after GC.
export async function check(bytes, createVM, stork) {
  const vm = await createVM(bytes);
  function run(program, ...expected) {
    vm.recv(0, 0, program);
    vm.advance(0, -1);
    vm.collect();
    const [, status, , , error, , data] = JSON.parse(vm.displayVM(0));
    assert.equal(status[1], "HALT", error[1]);
    assert.deepEqual(data, [11, ...expected], program.slice(-80));
  }
  run(stork);

  // Full and partly filled rings exercise growth and unused slots.
  for (const n of [256, 333]) {
    const items = Array.from({ length: n }, (_, i) => u32(i));
    const literal = "[ " + items.map(x => "#u32 " + x[1]).join(" ") + " ]";
    const original = [11, ...items];
    const changed = [11, ...items.with(32, u32(555))];
    run(`clear-data ${literal} dup #u32 32 #u32 555 set`, original, changed);
    run("dup #u32 32 get", original, changed, u32(555));
    // Leave enough contiguous space in the stream for fast quotation expansion.
    run("noop ".repeat(n) + "drop dup eval", original, changed, ...changed.slice(1));

    const rotated = [...items.slice(65), ...items.slice(0, 65)];
    const ring = [11, ...rotated];
    const pushed = [11, u32(777), ...rotated.slice(0, -1)];
    run(`clear-data ${literal} dup ` + "lpop rpush ".repeat(65), original, ring);
    run("dup rpop drop #u32 777 lpush", original, ring, pushed);
    run("dup [ #u32 888 ] +", original, ring, pushed, [...pushed, u32(888)]);
    run("drop drop dup frequencies", original, ring, [12, ...rotated.flatMap(k => [k, u64(1)])]);

    const entries = items.flatMap(k => [k, u64(1)]);
    const counts = [12, ...entries];
    const nested = [12, ...entries.with(2 * 32 + 1, original)];
    run(`clear-data ${literal} frequencies dup #u32 32 ${literal} set`, counts, nested);
    run("dup #u32 32 get #u32 32 #u32 555 set", counts, nested, changed);

    // The hash ignores sign bits, so this key collides with 32.
    const key = 2 ** 31 + 32;
    const extended = [...nested, u32(key), u64(2)];
    run(`drop dup #u32 ${key} #u64 2 set`, counts, nested, extended);
    run(`dup #u32 ${key} get over #u32 32 get`, counts, nested, extended, u64(2), original);
    const merged = extended.with(2, u64(3));
    run("drop drop dup { #u32 0 #u64 3 } +", counts, nested, extended, merged);
    run("[ ] each-kv", counts, nested, extended, ...merged.slice(1));
  }
}
