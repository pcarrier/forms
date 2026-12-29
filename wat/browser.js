import { bindWords, YIELD } from "./runtime.js";

// Only workers running page scripts or the interactive playground opt in.
// The main thread checks permission again when it receives a queued script.
export function withBrowser(vm, post = js => self.postMessage({ js })) {
  let allowed = false, request = null;
  const js = [1, args => {
    if (!allowed) throw Error("JavaScript disabled");
    post(args.string(0));
  }];
  const bindPage = words => bindWords(vm, { ...words, js });
  return {
    ...vm,
    init() {
      allowed = false;
      request = null;
      vm.init();
    },
    bindPage,
    enableJavaScript(enabled) { allowed = !!enabled; },
    enableFetch() {
      return bindPage({ fetch: [1, args => {
        request = args.sap(0);
        return YIELD;
      }] });
    },
    // Compiled entry points return a SAP result even when a host word
    // yields. Retrieve that first request before resuming with advance.
    pendingFetch: () => request,
    advance(slot, steps) {
      request = null;
      vm.advance(slot, steps);
      return request;
    },
  };
}
