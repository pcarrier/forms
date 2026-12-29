import { readdirSync, readFileSync } from "node:fs";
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

type SourceGroups = Record<string, string[]>;
type SourcePage = { main: SourceGroups; runtime: SourceGroups };

function sourceRows(groups: SourceGroups) {
  return Object.entries(groups).map(([label, files]) => {
    const links = files.map(file => {
      const path = file.startsWith("/") ? file : "/" + sourcePath(file);
      const name = basename(file);
      return `<details><summary>${name}<a href="${path}" aria-label="Open ${name}" target="_blank">↗</a></summary><pre></pre></details>`;
    });
    return `<div class="source-group"><h3>${label}</h3><div>${links.join("")}</div></div>`;
  }).join("\n      ");
}

function sourceSection({ main, runtime }: SourcePage) {
  return `<section class="sources" aria-labelledby="sources">
      <h2 id="sources">Sources</h2>
      <p>Expand a file to preview it. Use ↗ to open it.</p>
      ${sourceRows(main)}
      <details class="runtime">
        <summary>Runtime</summary>
        ${sourceRows(runtime)}
      </details>
    </section>`;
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
  const shared = ["src/style.css", "src/sources.ts"];
  const programRuntime = {
    Browser: ["src/evaluate.ts", "src/sap.ts", ...browser],
    Debugger: debuggerFiles,
    VM: vm,
  };
  const presets = ["techno", "voices", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit", "blank"];
  const programs = ["notebook", "library", "sound", "perform", "plots", "lyrics", ...presets]
    .map(name => `src/beats/${name}.stor`);
  const shapes = ["pen.stor", "sliders.stor", "workspace.stor"];
  const pages: Record<string, SourcePage> = {
    "/life.html": {
      main: {
        Form: ["/stork.stor", "/life.stor"],
        Page: ["life.html", ...shared],
      },
      runtime: {
        Browser: ["src/stor.ts", "src/sap.ts", ...browser],
        Debugger: debuggerFiles,
        VM: [...vm, "wat/canvas.wat"],
      },
    },
    "/beats.html": {
      main: {
        Page: ["beats.html", "src/beats.css", "src/editor.css", ...shared],
        Editor: ["src/beats.ts", "src/beats/workspace.stor",
          "src/beats/notebook.ts", "src/beats/editor.ts", "src/beats/session.ts"],
        Audio: ["src/beats/score.stor", "src/beats/score.ts", "src/beats/player.ts", "src/synth.ts"],
      },
      runtime: programRuntime,
    },
    "/ants.html": {
      main: {
        Simulation: ["/colony.stor", "/terrain.stor", "/stork.stor"],
        Programs: ["/forage.stor", "/couriers.stor", "/orbits.stor", "/lace.stor", "/weave.stor"],
        Colony: ["src/ants-simulation.ts", "src/ants/world.ts", "src/ants/model.ts",
          "src/ants/fields.ts", "src/ants/grid.ts", "src/ants/clock.ts", "src/ants/draw.ts", "src/ants/share.ts"],
        Page: ["ants.html", "src/ants.ts", "src/ants.css", "src/beats/editor.ts", "src/editor.css", ...shared],
      },
      runtime: {
        Interpreter: ["src/ants/policy.ts", "src/ants-worker.ts", "src/sap.ts", "wat/runtime.js"],
        Debugger: debuggerFiles.slice(1),
        VM: vm,
      },
    },
    "/plot.html": {
      main: {
        Form: ["/stork.stor"],
        Shapes: shapes.map(file => "src/plot/" + file),
        Sketches: readdirSync("src/plot").filter(file => file.endsWith(".stor") && !shapes.includes(file))
          .sort().map(file => "src/plot/" + file),
        Page: ["plot.html", "src/plot.ts", "src/plot.css", "src/beats/editor.ts", "src/editor.css", ...shared],
      },
      runtime: programRuntime,
    },
  };
  // Absolute URLs already point at files served from public/.
  const files = Object.values(pages).flatMap(({ main, runtime }) =>
    [...Object.values(main), ...Object.values(runtime)].flat());
  const sources = new Map([...files, ...programs].filter(file => !file.startsWith("/"))
    .map(file => [sourcePath(file), file]));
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
          if (!pages[path]) return;
          if (path === "/beats.html") {
            const buttons = presets.map(name => `<button>${name}</button>`);
            html = html.replace("<!-- beats presets -->", buttons.join("\n            "));
          }
          return html.replace("<!-- sources -->", sourceSection(pages[path]));
        },
      },
      react(),
    ],
  };
});
