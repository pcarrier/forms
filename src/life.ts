// The worker transfers the seven counters and the packed preview together.
// Keep the original cells in place and format UI text only on the page.
export function readFrame(packet: Uint32Array) {
  const [population, cols, rows, scale, generation, fps, rawDelay] = packet;
  const delay = rawDelay | 0;
  const labels = [
    ["population", String(population)], ["generation", String(generation)],
    ["pause", delay < 0 ? "play" : "pause"],
    ["width", String(cols)], ["height", String(rows)], ["scale", scale + " px"],
    ["fps", fps > 20 ? "∞" : fps + "/s"],
  ];
  return { width: cols * scale, height: rows * scale, delay, labels, scale, cells: packet.subarray(7) };
}
