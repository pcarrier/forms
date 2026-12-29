import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";

const sourcePath = (file: string) => `sources/${file}`;
const dynamicRuntime = "compiler/dynamic-runtime.wat";

// Compress shared files once, checking for edits when serving in development.
const sizes = new Map<string, { data: Buffer; bytes: number }>();
function brotliSize(file: string) {
  const data = readFileSync(file.startsWith("/") ? "public" + file : file);
  const cached = sizes.get(file);
  if (cached?.data.equals(data)) return cached.bytes;

  // Compare the standard Brotli modes with a small window and the default one.
  const c = constants;
  let best = Infinity;
  for (const mode of [c.BROTLI_MODE_GENERIC, c.BROTLI_MODE_TEXT, c.BROTLI_MODE_FONT]) {
    for (const window of [16, c.BROTLI_DEFAULT_WINDOW]) {
      const params = { [c.BROTLI_PARAM_QUALITY]: 11, [c.BROTLI_PARAM_MODE]: mode, [c.BROTLI_PARAM_LGWIN]: window };
      best = Math.min(best, brotliCompressSync(data, { params }).length);
    }
  }
  sizes.set(file, { data, bytes: best });
  return best;
}

type SourceGroups = Record<string, string[]>;
type SourcePage = { main: SourceGroups; runtime: SourceGroups; inline?: string[] };

function pageFiles({ main, runtime, inline = [] }: SourcePage) {
  const shared = new Set(Object.values(runtime).flat());
  const files = new Set([...Object.values(main).flat(), ...inline]);
  return { Page: [...files].filter(file => !shared.has(file)), Runtime: [...shared] };
}

const format = (bytes: number) => bytes.toLocaleString("en-US");

function sourceChart(label: string, files: string[]) {
  const sum = (pattern: RegExp) => files.filter(file => pattern.test(file))
    .reduce((total, file) => total + brotliSize(file), 0);
  const vm = files.includes("wat/storm.wat") ? brotliSize("wasm/storm.wasm") : 0;
  const compiler = files.includes("compiler/compile.wat") ? brotliSize("wasm/compiler.wasm") : 0;
  const template = files.includes(dynamicRuntime) ? brotliSize("wasm/runtime.wasm") : 0;
  const wasm = files.includes("compiler/bundle.mjs") ? brotliSize("wasm/life.wasm") : vm + compiler + template;
  const parts = ([
    ["WASM", "#be9aff", wasm],
    ["HTML", "#ff9478", sum(/\.html$/)],
    ["CSS", "#76bbff", sum(/\.css$/)],
    ["TS/JS", "#65e9c5", sum(/\.(tsx?|m?js)$/)],
    ["STOR", "#ffed50", sum(/\.stor$/)],
  ] as const).filter(([, , bytes]) => bytes > 0);
  const total = parts.reduce((sum, [, , bytes]) => sum + bytes, 0);
  const bar = parts.map(([name, color, bytes]) =>
    `<span style="flex:${bytes};background:${color}" title="${name} ${(100 * bytes / total).toFixed(1)}%"></span>`);
  const legend = parts.map(([name, color, bytes]) =>
    `<li><span style="color:${color}">${name}</span> ${format(bytes)}</li>`);
  const html = `<figure>
        <figcaption class="source-heading"><strong>${label}</strong> <span>${format(total)} bytes</span></figcaption>
        <div class="source-bar" aria-hidden="true">${bar.join("")}</div>
        <ul class="source-legend" aria-label="Brotli-compressed bytes by language">${legend.join("")}</ul>
      </figure>`;
  return { total, html };
}

function sourceSizes(page: SourcePage) {
  const charts = Object.entries(pageFiles(page)).map(([label, files]) => sourceChart(label, files));
  const total = charts.reduce((sum, chart) => sum + chart.total, 0);
  return `<div class="source-heading">
        <h2 id="sources">Sources</h2>
        <span title="Compiled WASM and original source files, each compressed separately at quality 11">${format(total)} bytes with Brotli</span>
      </div>
      <div class="source-charts">${charts.map(chart => chart.html).join("")}</div>`;
}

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

function sourceSection(page: SourcePage) {
  return `<section class="sources" aria-labelledby="sources">
      ${sourceSizes(page)}
      <p>Expand a file to preview it. Use ↗ to open it.</p>
      ${sourceRows(page.main)}
      <details class="runtime">
        <summary>Runtime</summary>
        ${sourceRows(page.runtime)}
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
    req.url = req.url?.replace(/^\/(life|toy|beats|concert|ants|plot|picture|text|yourself|factory)\/?(?=\?|$)/, "/$1.html");
    next();
  });
}

export default defineConfig(() => {
  const browser = ["src/sap.ts", "wat/runtime.js"];
  const vm = ["wat/storm.wat", "wat/form.wat", "wat/heap.wat", "wat/numeric.wat", "wat/stor.wat", "wat/snapshot.wat"];
  const inspector = ["src/storm.tsx", "src/sap-view.tsx"];
  const debuggerFiles = ["src/inspect.ts", "src/debug.ts", "src/debugger.tsx", ...inspector];
  const shared = ["src/style.css", "src/sources.ts", "src/syntax.ts"];
  const workspace = ["src/url.ts", ...shared];
  const editing = ["src/editor.ts", "src/complete.ts", "src/editor.css", ...shared];
  const editors = ["src/url.ts", ...editing];
  const programRuntime = {
    Browser: ["src/evaluate.ts", "src/worker.ts", ...browser],
    Debugger: debuggerFiles,
    VM: vm,
  };
  const presets = ["blank", "jam", "voices", "drone", "techno", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit"];
  const programs = ["notebook", "library", "sound", "perform", "plots", "lyrics", "blocks", "reference", ...presets]
    .map(name => `src/beats/${name}.stor`);
  const shapes = ["series.stor", "pen.stor", "sliders.stor", "workspace.stor"];
  const studios = ["picture", "text", "yourself"];
  const studioRuntime = { Browser: ["src/evaluate.ts", "src/sap.ts", "wat/runtime.js"], VM: vm };
  const compilerSources = ["compiler/index.mjs", "compiler/io.mjs",
    ...readdirSync("compiler").filter(name => name.endsWith(".wat")).sort()
      .map(name => "compiler/" + name).filter(file => file !== dynamicRuntime)];
  const compiler = ["src/compiler.ts", ...compilerSources];
  const pages: Record<string, SourcePage> = {
    "/toy.html": {
      main: {
        Form: ["/stork.stor", "/automaton.stor"],
        Examples: readdirSync("src/examples").filter(file => file.endsWith(".stor"))
          .sort().map(file => "src/examples/" + file),
        Page: ["toy.html", "src/main.tsx", "src/app.tsx", "src/examples.ts", "src/toy.css", ...editing],
      },
      runtime: {
        Browser: ["src/toy-worker.ts", "src/toy-compiler.ts", "src/toy-compiler-worker.ts",
          "src/script.ts", "wat/browser.js", "src/fetch.ts", ...browser],
        Inspector: inspector,
        VM: vm,
        Compiler: [...compiler, dynamicRuntime],
      },
    },
    "/factory.html": {
      main: {
        Form: ["/stork.stor", "src/factory/workspace.stor"],
        Page: ["factory.html", "src/factory.ts", "src/factory.css", ...workspace],
      },
      runtime: studioRuntime,
    },
    "/life.html": {
      main: {
        Form: ["/stork.stor", "src/life-step.stor", "/life.stor"],
        Page: ["life.html", "src/life.ts", "src/life.wat", "src/fullscreen.ts", ...workspace],
      },
      runtime: {
        Browser: ["src/stor.ts", "src/canvas-worker.ts", "src/script.ts", "wat/browser.js", "wat/runtime.js"],
        VM: vm,
        Compiler: [...compilerSources, dynamicRuntime, "compiler/build.mjs", "compiler/bundle.mjs",
          "compiler/charges.mjs", "compiler/link.mjs", "compiler/dynamic.mjs", "compiler/shader.mjs", "wat/assemble.mjs"],
      },
    },
    "/beats.html": {
      inline: ["/stork.stor", "src/plot/sliders.stor", ...programs],
      main: {
        Page: ["beats.html", "src/beats.css", ...editors],
        Editor: ["src/beats.ts", "src/beats/workspace.stor",
          "src/beats/notebook.ts", "src/beats/pulse.ts", "src/beats/session.ts"],
        Audio: ["src/beats/score.stor", "src/beats/score.ts", "src/beats/player.ts", "src/synth.ts",
          "src/beats/band.ts", "src/beats/band.stor"],
      },
      runtime: { ...programRuntime, Compiler: compiler },
    },
    "/ants.html": {
      main: {
        Simulation: ["/colony.stor", "/terrain.stor", "/stork.stor"],
        Programs: ["/forage.stor", "/couriers.stor", "/orbits.stor", "/lace.stor", "/weave.stor"],
        Colony: ["src/ants-simulation.ts", "src/ants/world.ts", "src/ants/model.ts",
          "src/ants/fields.ts", "src/ants/grid.ts", "src/ants/clock.ts", "src/ants/draw.ts", "src/ants/share.ts"],
        Page: ["ants.html", "src/ants.ts", "src/ants.css", ...editors],
      },
      runtime: {
        Interpreter: ["src/ants/policy.ts", "src/ants-worker.ts", "src/sap.ts", "wat/runtime.js"],
        Debugger: ["src/debugger.tsx", ...inspector],
        VM: vm, Compiler: compiler,
      },
    },
    "/plot.html": {
      main: {
        Form: ["/stork.stor"],
        Shapes: shapes.map(file => "src/plot/" + file),
        Sketches: readdirSync("src/plot").filter(file => file.endsWith(".stor") && !shapes.includes(file))
          .sort().map(file => "src/plot/" + file),
        Page: ["plot.html", "src/plot.ts", "src/plot/drawing.ts", "src/plot/series.ts",
          "src/slider.ts", "src/plot.css", "src/fullscreen.ts", ...editors],
      },
      runtime: { ...programRuntime, Compiler: compiler },
    },
  };
  const beats = pages["/beats.html"];
  const studio = ["src/studio-worker.ts", "src/studio-run.ts", "src/picture/signals.ts"];
  const pictureRuntime = ["src/picture/gpu.ts", "src/picture/webgpu.ts", "src/picture/shader.ts", "src/picture/wasm.ts"];
  pages["/concert.html"] = {
    main: {
      Concert: ["concert.html", "src/concert.ts", "src/concert.css", "src/concert/stage.stor"],
      Visuals: readdirSync("src/concert").filter(file => file.endsWith(".stor") && file !== "stage.stor")
        .sort().map(file => "src/concert/" + file),
      Picture: ["/stork.stor", "src/plot/sliders.stor", "src/studio.stor", "src/slider.ts", ...studio, ...pictureRuntime,
        ...["library", "examples", "pack", "controls"].map(name => "src/picture/" + name + ".stor")],
      ...beats.main,
    },
    inline: beats.inline,
    runtime: beats.runtime,
  };
  for (const page of studios) {
    const dir = "src/" + page + "/";
    const files = readdirSync(dir).filter(name => name.endsWith(".stor")).sort();
    const library = ["examples.stor", "library.stor", "pack.stor", "controls.stor", "viewer.stor"];
    pages["/" + page + ".html"] = {
      main: {
        Form: ["/stork.stor", "src/studio.stor", ...(page === "picture" ? ["src/plot/sliders.stor"] : []),
          ...library.filter(name => files.includes(name)).map(name => dir + name)],
        Examples: files.filter(name => !library.includes(name)).map(name => dir + name),
        ...(page === "picture" ? { Renderers: pictureRuntime } : {}),
        Page: [page + ".html", "src/studio.html", "src/studio.css", "src/studio.ts", ...studio,
          ...(page === "picture" ? ["src/slider.ts", "src/picture/viewer.ts"] : []),
          ...editors],
      },
      runtime: page === "picture" ? { ...studioRuntime, Compiler: compiler } : studioRuntime,
    };
  }
  // Absolute URLs already point at files served from public/.
  const files = Object.values(pages).flatMap(page => Object.values(pageFiles(page)).flat());
  files.push("wat/canvas.js"); // The language reference also links the optional canvas adapter.
  const sources = new Map(files.filter(file => !file.startsWith("/"))
    .map(file => [sourcePath(file), file]));
  return {
    assetsInclude: ["**/*.stor"],
    // The WAT and compiler suites use Node's test runner.
    test: { dir: "tests" },
    worker: { format: "es" },
    build: {
      rolldownOptions: { input: ["index.html", "demo.html", ...Object.keys(pages).map(page => page.slice(1))] },
    },
    plugins: [
      { name: "html-routes", configureServer: routes, configurePreviewServer: routes },
      {
        name: "form-compiler",
        buildStart() {
          execFileSync(process.execPath, ["compiler/build.mjs"], { stdio: "inherit" });
        },
      },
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
            return html.replace("<!-- wasm brotli -->", format(brotliSize("wasm/storm.wasm")))
              .replace("<!-- compiler brotli -->", format(brotliSize("wasm/compiler.wasm")))
              .replace("<!-- runtime brotli -->", format(brotliSize("wasm/runtime.wasm")));
          }
          if (!pages[path]) return;
          if (html.includes("<!-- editor -->")) {
            const editor = readFileSync("src/studio.html", "utf8").trim();
            html = html.replace("<!-- editor -->", editor.replace("<!-- export -->",
              path === "/picture.html" ? "Save PNG" : path === "/text.html" ? "Copy text" : "Copy output"));
          }
          if (path === "/beats.html") {
            html = html.replace("<!-- concert link -->", '<button id="concert">Open in Form a concert →</button>');
          }
          if (path === "/concert.html") {
            const notebook = readFileSync("beats.html", "utf8").split("<main>")[1].split("<!-- sources -->")[0];
            const body = notebook.indexOf("<section>");
            html = html.replace("<!-- transport -->", notebook.slice(0, body))
              .replace("<!-- notebook -->", notebook.slice(body).replace("<!-- concert link -->", "<h2>Music</h2>"));
          }
          if (path === "/beats.html" || path === "/concert.html") {
            const options = presets.map(name => `<option value="${name}">${name[0].toUpperCase() + name.slice(1)}</option>`);
            html = html.replace("<!-- beats presets -->", options.join("\n          "));
          }
          return html.replace("<!-- sources -->", sourceSection(pages[path]));
        },
      },
      react(),
    ],
  };
});
