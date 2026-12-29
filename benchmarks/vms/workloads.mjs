import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formTokens } from "../../src/syntax.ts";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");

export function decode([kind, ...items]) {
  if (kind === 11) return items.map(x => Number(x[1]));
  assert.equal(kind, 12);
  const counts = Object.create(null);
  for (let i = 0; i < items.length; i += 2) counts[items[i][1]] = Number(items[i + 1][1]);
  return counts;
}

// The editor supplies the tokens. Count all occurrences, including operators.
export function words() {
  const tokens = [];
  const pieces = ["techno", "bossa", "chiptune", "drone", "dub", "funk", "glass", "jam", "jungle", "orbit"];
  for (const piece of pieces) {
    const source = read("../../src/beats/" + piece + ".stor");
    for (const { kind, start, end } of formTokens(source)) {
      if (kind === "word") tokens.push(source.slice(start, end));
    }
  }
  const expected = Object.fromEntries(Object.entries(Object.groupBy(tokens, x => x))
    .map(([word, group]) => [word, group.length]));
  return {
    name: `Beats histogram (${tokens.length} words, ${Object.keys(expected).length} distinct)`,
    input: { words: tokens },
    bindings: `words [ ${tokens.map(x => JSON.stringify(x)).join(" ")} ] count #u32 ${tokens.length}`,
    form: read("words.stor"),
    js: function histogram({ words }) {
      const counts = Object.create(null);
      for (let i = 0; i < words.length; ++i) {
        const word = words[i];
        counts[word] = (counts[word] ?? 0) + 1;
      }
      return counts;
    },
    check: result => assert.deepEqual({ ...result }, expected),
  };
}

// A 100 ms touch-tone "5" at 8 kHz, with a quieter interfering tone.
export function tones() {
  const omega = hz => 2 * Math.PI * hz / 8000;
  const frequencies = [697, 770, 852, 941, 1209, 1336, 1477, 1633];
  const coefficients = frequencies.map(hz => 2 * Math.cos(omega(hz)));
  const samples = Array.from({ length: 800 }, (_, i) =>
    Math.round(13000 * Math.sin(omega(770) * i) + 10000 * Math.sin(omega(1336) * i)
      + 2000 * Math.cos(omega(440) * i)));
  // Verify Goertzel against direct complex sums, independently of the recurrence.
  const expected = frequencies.map(hz => {
    const sum = fn => samples.reduce((s, x, i) => s + x * fn(omega(hz) * i), 0);
    return sum(Math.cos) ** 2 + sum(Math.sin) ** 2;
  });
  const vector = values => "[ " + values.map(x => "#f64 " + x).join(" ") + " ]";
  return {
    name: `Touch-tone power (${samples.length} samples × ${frequencies.length} frequencies)`,
    input: { samples, coefficients },
    bindings: `samples ${vector(samples)} count #u32 ${samples.length}
      coefficients ${vector(coefficients)} bands #u32 ${coefficients.length}`,
    form: read("tones.stor"),
    js: function goertzel({ samples, coefficients }) {
      const powers = [];
      for (let j = 0; j < coefficients.length; ++j) {
        const k = coefficients[j];
        let a = 0, b = 0;
        for (let i = 0; i < samples.length; ++i) {
          const c = k * b - a + samples[i];
          a = b;
          b = c;
        }
        powers.push(b * b + a * a - a * b * k);
      }
      return powers;
    },
    check(result) {
      assert.equal(result.length, frequencies.length);
      expected.forEach((value, i) => assert.ok(Math.abs(value - result[i]) <= value * 1e-8,
        `${frequencies[i]} Hz: expected ${value}, got ${result[i]}`));
    },
  };
}
