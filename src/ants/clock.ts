export const DEFAULT_SPEED = 30;
export const speeds = [...Array.from({ length: 20 }, (_, i) => i + 1), 30, 60, 120, 240, Infinity];

// Run independently of drawing. At infinity or when already behind, yield
// to the event loop without incurring the browser's minimum timer delay.
export function clock(tick: () => void) {
  const { port1, port2 } = new MessageChannel();
  let speed = 0, deadline = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;

  function schedule() {
    if (!speed) return;
    const delay = deadline - performance.now();
    if (speed === Infinity || delay <= 0) {
      timer = undefined;
      if (!queued) port2.postMessage(null);
      queued = true;
      return;
    }
    timer = setTimeout(advance, delay);
  }

  function advance() {
    // A map edit can delay the timer by several ticks. Limit catch-up to
    // 100 ms of history and yield after 8 ms of work.
    const now = performance.now(), rate = speed, interval = 1000 / rate;
    deadline = Math.max(deadline, now - 100);
    while (deadline + interval <= now) {
      deadline += interval;
      tick();
      if (rate !== speed) return;
      if (performance.now() - now >= 8) return schedule();
    }
    // Let the browser's minimum timer delay elapse while STORM runs this tick.
    deadline += interval;
    schedule();
    tick();
  }

  port1.onmessage = () => {
    queued = false;
    if (!speed || timer !== undefined) return;
    if (speed !== Infinity) return advance();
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
