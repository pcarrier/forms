import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";

const sourcePath = (file: string) => `sources/${file}`;

function moduleSize(bytes: number, label: string) {
  const size = (bytes / 1000).toFixed(1);
  return `<span title="${bytes.toLocaleString("en-US")} bytes ${label}">${size}&nbsp;kB</span>`;
}

// Compare the standard Brotli modes with a small window and the default one.
function brotliSize(wasm: Buffer) {
  const c = constants;
  let best = Infinity;
  for (const mode of [c.BROTLI_MODE_GENERIC, c.BROTLI_MODE_TEXT, c.BROTLI_MODE_FONT]) {
    for (const window of [16, c.BROTLI_DEFAULT_WINDOW]) {
      const params = { [c.BROTLI_PARAM_QUALITY]: 11, [c.BROTLI_PARAM_MODE]: mode, [c.BROTLI_PARAM_LGWIN]: window };
      best = Math.min(best, brotliCompressSync(wasm, { params }).length);
    }
  }
  return best;
}

function sourceRows(groups: Record<string, string[]>, expandable = false) {
  return Object.entries(groups).map(([label, files]) => {
    const links = files.map(file => {
      const path = "/" + sourcePath(file), name = basename(file);
      if (!expandable) return `<a href="${path}">${name}</a>`;
      return `<details><summary>${name}<a href="${path}" aria-label="Open ${name}" target="_blank">↗</a></summary><pre></pre></details>`;
    });
    return `<div><span>${label} ·</span> ${links.join(" ")}</div>`;
  }).join("\n      ");
}

// Match xmit's source headers and extensionless HTML routes in development and preview.
function routes(server: { middlewares: Connect.Server }) {
  server.middlewares.use((req, res, next) => {
    const path = req.url?.split("?")[0] ?? "";
    if (path.startsWith("/sources/") || path.endsWith(".stor")) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if (path.endsWith(".cbor")) {
      res.setHeader("Content-Type", "application/cbor+form");
    }
    req.url = req.url?.replace(/^\/(life|toy|beats|ants|plot)\/?(?=\?|$)/, "/$1.html");
    next();
  });
}

export default defineConfig(() => {
  const browser = ["src/worker.ts", "wat/runtime.js"];
  const vm = ["wat/storm.wat", "wat/form.wat", "wat/heap.wat", "wat/numeric.wat", "wat/stor.wat", "wat/snapshot.wat"];
  const debuggerFiles = ["src/debug.ts", "src/debugger.tsx", "src/storm.tsx", "src/sap-view.tsx"];
  const lifeSources = {
    Page: ["life.html", "src/style.css"],
    Browser: ["src/stor.ts", "src/sap.ts", ...browser],
    Debugger: debuggerFiles,
    VM: [...vm, "wat/canvas.wat"],
  };
  const presets = ["techno", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit", "blank"];
  const programs = ["notebook", "library", "sound", "perform", "plots", ...presets]
    .map(name => `src/beats/${name}.stor`);
  const beatsSources = {
    Page: ["beats.html", "src/beats.css", "src/editor.css", "src/style.css"],
    Editor: ["src/beats.ts", "src/beats/workspace.stor",
      "src/beats/notebook.ts", "src/beats/editor.ts", "src/beats/session.ts"],
    Audio: ["src/beats/score.stor", "src/beats/score.ts", "src/beats/player.ts", "src/synth.ts"],
  };
  const programRuntime = {
    Browser: ["src/evaluate.ts", "src/sap.ts", ...browser],
    Debugger: debuggerFiles,
    VM: vm,
  };
  const antsSources = {
    Colony: ["src/ants-simulation.ts", "src/ants/world.ts", "src/ants/model.ts",
      "src/ants/clock.ts", "src/ants/draw.ts", "src/ants/share.ts"],
    Page: ["ants.html", "src/ants.ts", "src/ants.css", "src/beats/editor.ts", "src/editor.css", "src/style.css"],
    Interpreter: ["src/ants/policy.ts", "src/ants-worker.ts", "src/sap.ts", "wat/runtime.js"],
    Debugger: debuggerFiles.slice(1),
    VM: [...vm, "wat/field.wat", "wat/grid.wat"],
  };
  const plotSources = {
    Plotter: ["src/plot/pen.stor", "src/plot/sliders.stor", "src/plot/workspace.stor"],
    Sketches: ["vortex", "bloom", "shell", "orbit", "canopy", "dragon"].map(name => "src/plot/" + name + ".stor"),
    Page: ["plot.html", "src/plot.ts", "src/plot.css", "src/beats/editor.ts", "src/editor.css", "src/style.css"],
    ...programRuntime,
  };
  const files = [lifeSources, beatsSources, programRuntime, antsSources, plotSources].flatMap(groups => Object.values(groups).flat());
  const sources = new Map([...files, ...programs].map(file => [sourcePath(file), file]));
  return {
    assetsInclude: ["**/*.stor"],
    build: {
      rolldownOptions: { input: ["index.html", "life.html", "toy.html", "beats.html", "ants.html", "plot.html", "demo.html"] },
    },
    plugins: [
      { name: "html-routes", configureServer: routes, configurePreviewServer: routes },
      {
        name: "vm-sources",
        configureServer({ middlewares }) {
          middlewares.use((req, res, next) => {
            const path = req.url?.slice(1).split("?")[0] ?? "";
            const file = sources.get(path);
            if (!file) return next();
            res.end(readFileSync(file));
          });
        },
        generateBundle() {
          for (const [fileName, file] of sources) {
            this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
          }
        },
        transformIndexHtml(html, { path }) {
          if (path === "/index.html") {
            const wasm = readFileSync("wasm/storm.wasm");
            return html.replace("<!-- wasm size -->", moduleSize(wasm.length, "uncompressed"))
              .replace("<!-- wasm brotli -->", moduleSize(brotliSize(wasm), "with Brotli at quality 11"));
          }
          if (path === "/life.html") return html.replace("<!-- life sources -->", sourceRows(lifeSources));
          if (path === "/ants.html") return html.replace("<!-- ants sources -->", sourceRows(antsSources));
          if (path === "/plot.html") return html.replace("<!-- plot sources -->", sourceRows(plotSources));
          if (path !== "/beats.html") return;
          const buttons = presets.map(name => `<button>${name}</button>`);
          return html.replace("<!-- beats presets -->", buttons.join("\n            "))
            .replace("<!-- beats sources -->", sourceRows(beatsSources, true))
            .replace("<!-- beats runtime -->", sourceRows(programRuntime, true));
        },
      },
      react(),
    ],
  };
});
