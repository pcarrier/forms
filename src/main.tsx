import "./style.css";
import "./toy.css";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import App from "./app.tsx";
import { connect } from "./script";
import ToyWorker from "./toy-worker.ts?worker";
import type { Sap } from "./sap";

let contexts: Sap;
function onSnapshot(data: string) {
  const state = JSON.parse(data);
  // Keep the same array identity while the VM's contexts are unchanged.
  if (state[5] === null) state[5] = contexts;
  else contexts = state[5];
  window.$ui(state);
}

const worker = connect(
  new ToyWorker(),
  onSnapshot,
  () => document.querySelector<HTMLInputElement>("#allowJS")?.checked === true
);
window.$worker = worker;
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
