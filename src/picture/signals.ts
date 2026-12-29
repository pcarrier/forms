// The compiler and the CPU renderer bind these words in the same order.
// Four adjacent values share a vec4 in both graphics APIs.
export const signalNames = [
  "phase", "beat", "kick", "snare",
  "hat", "air", "bass", "chord",
  "pluck", "low", "mid", "high",
] as const;
export const spectrumSize = 128;
export const signalCount = signalNames.length + spectrumSize;
