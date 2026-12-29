export const DEFAULT_SPEED = 30;
export const speeds = [...Array.from({ length: 20 }, (_, i) => i + 1), 30, 60, 120, 240, Infinity];

// Run simulation ticks independently of drawing. At infinity, yield to the
// event loop after every tick without the browser's minimum timer delay.
export function clock(tick: () => void) {
  const { port1, port2 } = new MessageChannel();
  let speed = 0, deadline = 0;
  let timer: ReturnType<typeof setTimeout>;
  let queued = false;

  function schedule() {
    if (!speed) return;
    if (speed === Infinity) {
      if (!queued) port2.postMessage(null);
      queued = true;
      return;
    }
    timer = setTimeout(advance, deadline - performance.now());
  }

  function advance() {
    // A canvas draw can delay the timer by several ticks. Catch up without
    // spending more than half a frame in a single batch.
    const now = performance.now(), rate = speed;
    deadline = Math.max(deadline, now - 100);
    do {
      deadline += 1000 / rate;
      tick();
      if (rate !== speed) return;
    } while (deadline <= now && performance.now() - now < 8);
    schedule();
  }

  port1.onmessage = () => {
    queued = false;
    if (speed !== Infinity) return;
    schedule();
    tick();
  };

  return (rate: number) => {
    if (speed === rate) return;
    clearTimeout(timer);
    speed = rate;
    if (rate) deadline = performance.now() + 1000 / rate;
    schedule();
  };
}
