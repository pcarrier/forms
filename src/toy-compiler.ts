import CompilerWorker from "./toy-compiler-worker.ts?worker";

export type Reply = { file: Blob } | { text: string; error?: boolean };
export type Compilation = {
  busy?: boolean;
  text: string;
  error?: boolean;
  download?: { url: string; size: number };
};

// Compiled loops have no instruction budget. Keep them off both the UI
// thread and the long-lived STORM worker so either can still be used.
export function compileToy(source: string, update: (state: Compilation) => void) {
  const worker = new CompilerWorker();
  let download: Compilation["download"];
  let timer = setTimeout(() => fail("Compiler timed out."), 30_000);

  function stop() {
    clearTimeout(timer);
    worker.onmessage = worker.onerror = null;
    worker.terminate();
  }
  function fail(text: string) {
    stop();
    update({ text, error: true, download });
  }

  worker.onerror = event => fail(event.message || "Could not start the compiler.");
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if ("file" in data) {
      download = { url: URL.createObjectURL(data.file), size: data.file.size };
      clearTimeout(timer);
      timer = setTimeout(() => fail("Execution stopped after 5 seconds."), 5_000);
      update({ busy: true, text: "Running…", download });
    } else {
      stop();
      update({ ...data, download });
    }
  };
  update({ busy: true, text: "Compiling…" });
  worker.postMessage(source);

  return () => {
    stop();
    if (download) URL.revokeObjectURL(download.url);
  };
}
