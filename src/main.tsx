import "./style.css";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import Worker from "./worker.ts?worker";
import App from "./app.tsx";
import type { Sap } from "./sap";

const worker = (window.$worker = new Worker());

let contexts: Sap;
worker.onmessage = (e: MessageEvent<string>) => {
  const state = JSON.parse(e.data);
  // Keep the same array identity while the VM's contexts are unchanged.
  if (state[5] === null) state[5] = contexts;
  else contexts = state[5];
  window.$ui(state);
};

worker.postMessage([0, [-2]]);

const root = createRoot(document.getElementById("app")!);

// Install $ui before the worker can deliver its first snapshot.
flushSync(() => {
  root.render(
    <StrictMode>
      <App worker={worker} />
    </StrictMode>
  );
});
