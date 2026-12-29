import { gridWords } from "./grid";

export function fieldWords(slots: Float64Array) {
  function range(start: number, length: number) {
    if (!Number.isInteger(start) || !Number.isInteger(length) ||
        start < 0 || length < 0 || start + length > slots.length) {
      throw Error("invalid field range");
    }
  }

  return {
    "at!"(value: number, index: number) {
      range(index, 1);
      slots[index] = value;
    },
    "at@"(index: number) {
      range(index, 1);
      return slots[index];
    },
    sin: Math.sin,
    cos: Math.cos,
    sqrt: Math.sqrt,
    floor: Math.floor,
    ceil: Math.ceil,
    atan2: Math.atan2,
    min: Math.min,
    max: Math.max,
    "scale!"(start: number, length: number, factor: number) {
      range(start, length);
      for (let i = start; i < start + length; i++) slots[i] *= factor;
    },
    "copy!"(source: number, dest: number, length: number) {
      range(source, length);
      range(dest, length);
      slots.copyWithin(dest, source, source + length);
    },
    "mask!"(source: number, dest: number, length: number) {
      range(source, length);
      range(dest, length);
      // Read the original mask even when the ranges overlap.
      const step = dest > source ? -1 : 1;
      for (let i = step < 0 ? length - 1 : 0; i >= 0 && i < length; i += step) {
        if (slots[source + i] !== 0) slots[dest + i] = 0;
      }
    },
    ...gridWords(slots, range),
  };
}
