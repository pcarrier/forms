import type { VM } from "../wat/runtime.js";

// The playground and embedded scripts start with the published Stork vocabulary.
export async function bootstrap(instance: Promise<VM>) {
  const [vm, response] = await Promise.all([instance, fetch("/stork.stor")]);
  if (!response.ok) throw Error("Could not load stork.stor");
  vm.recv(0, 0, await response.text());
  vm.advance(0, -1);
  return vm;
}

// Keep script requests in order with the VM's snapshots or canvas frames.
export function connect<T extends { packet: string } = never>(worker: Worker, receive: (packet: string | NoInfer<T>) => void, allowJS: () => boolean) {
  worker.onmessage = ({ data }: MessageEvent<string | T | { js: string }>) => {
    if (typeof data === "string" || "packet" in data) return receive(data);
    // The user can disable evaluation while a request is queued.
    if (!("js" in data) || !allowJS()) return;
    const script = document.createElement("script");
    script.textContent = data.js;
    document.head.append(script);
    script.remove();
  };
  return worker;
}
