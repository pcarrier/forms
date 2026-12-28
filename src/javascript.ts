// The worker posts one message per js instruction, in order with snapshots and frames.
export type ScriptRequest = { js: string };

export function runPageScript({ js }: ScriptRequest) {
  const script = document.createElement("script");
  script.textContent = js;
  document.head.append(script);
  script.remove();
}
