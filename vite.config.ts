import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";
import { minify as minifyHtml } from "html-minifier-terser";
import { buildPrism } from "./src/prism/build.mjs";
import { highlightReference } from "./src/home.ts";

const sourcePath = (file: string) => `sources/${file}`;
const href = (file: string) => file.startsWith("/") ? file : "/" + sourcePath(file);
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
type SourcePage = {
  main: SourceGroups;
  runtime?: SourceGroups;
  wasm: string[];
  storInWasm?: boolean;
  build: SourceGroups;
};

const groupFiles = (groups: SourceGroups) => Object.values(groups).flat();
const pageFiles = ({ main, runtime = {}, build }: SourcePage) =>
  [main, runtime, build].flatMap(groupFiles);

const format = (bytes: number) => bytes.toLocaleString("en-US");

function sourceChart(files: string[], modules: string[], label?: string) {
  const sum = (pattern: RegExp) => files.filter(file => pattern.test(file))
    .reduce((total, file) => total + brotliSize(file), 0);
  const wasm = modules.reduce((bytes, name) => bytes + brotliSize(`wasm/${name}.wasm`), 0);
  const parts = ([
    ["HTML", "#ff9478", sum(/\.html$/)],
    ["CSS", "#76bbff", sum(/\.css$/)],
    ["TS/JS", "#65e9c5", sum(/\.(tsx?|m?js)$/)],
    ["STOR", "#ffed50", sum(/\.stor$/)],
    ["CBOR", "#f0a3dc", sum(/\.cbor$/)],
    ["WASM", "#be9aff", wasm],
  ] as const).filter(([, , bytes]) => bytes > 0);
  const total = parts.reduce((sum, [, , bytes]) => sum + bytes, 0);
  const bar = parts.map(([name, color, bytes]) => {
    const title = name === "WASM" ? modules.map(module => module + ".wasm").join(" + ") : name;
    return `<span style="flex:${bytes};background:${color}" title="${title} ${(100 * bytes / total).toFixed(1)}%"></span>`;
  });
  const legend = parts.map(([name, color, bytes]) =>
    `<li><span style="color:${color}">${name}</span> ${format(bytes)}</li>`);
  const caption = label
    ? `<figcaption class="source-heading"><strong>${label}</strong> <span>${format(total)} bytes</span></figcaption>`
    : "";
  const html = `<figure>
        ${caption}
        <div class="source-bar" aria-hidden="true">${bar.join("")}</div>
        <ul class="source-legend" aria-label="Brotli-compressed bytes by language">${legend.join("")}</ul>
      </figure>`;
  return { total, html };
}

function sourceSizes({ main, runtime, wasm, storInWasm }: SourcePage) {
  const page = groupFiles(main).filter(file => !storInWasm || !file.endsWith(".stor"));
  const charts = runtime
    ? [sourceChart(page, [], "Page"), sourceChart(groupFiles(runtime), wasm, "Runtime")]
    : [sourceChart(page, wasm)];
  const total = charts.reduce((sum, chart) => sum + chart.total, 0);
  return `<div class="source-heading">
        <h2 id="sources">Sources</h2>
        <span title="Compiled WASM and original source files, each compressed separately at quality 11">${format(total)} bytes with Brotli</span>
      </div>
      <div class="source-charts">${charts.map(chart => chart.html).join("")}</div>`;
}

function sourceRows(groups: SourceGroups, names: Map<string, number>) {
  return Object.entries(groups).map(([label, files]) => {
    const links = files.map(file => {
      const path = href(file);
      const name = names.get(basename(file)) === 1 ? basename(file) : basename(dirname(file)) + "/" + basename(file);
      return `<details><summary>${name}<a href="${path}" aria-label="Open ${name}" target="_blank">↗</a></summary><pre></pre></details>`;
    });
    return `<div class="source-group"><h3>${label}</h3><div>${links.join("")}</div></div>`;
  }).join("\n      ");
}

function sourceSection(page: SourcePage) {
  const names = new Map<string, number>();
  for (const file of pageFiles(page)) {
    names.set(basename(file), (names.get(basename(file)) ?? 0) + 1);
  }
  const runtime = page.runtime ? `<details class="runtime">
        <summary>Runtime</summary>
        <p>${page.wasm.map(name => `<code>${name}.wasm</code>`).join(" + ")}</p>
        ${sourceRows(page.runtime, names)}
      </details>` : "";
  return `<section class="sources" aria-labelledby="sources">
      ${sourceSizes(page)}
      <p>Expand a file to preview it. Use ↗ to open it.</p>
      ${sourceRows(page.main, names)}
      ${runtime}
      <details class="build">
        <summary>Build tools</summary>
        <p>These files generate the page and its modules. They’re excluded from the byte counts.</p>
        ${sourceRows(page.build, names)}
      </details>
    </section>`;
}

// The public ES modules keep their relative imports and URLs. Playground
// bundles still use Vite's hashed filenames and source previews stay text.
const embeds = new Set([
  "form.js", "wat/runtime.js", "wat/interop.js", "compiler/index.mjs", "compiler/io.mjs",
  "wasm/storm.wasm", "wasm/compiler.wasm", "wasm/runtime.wasm",
]);

// Match xmit's source headers and extensionless HTML routes in development and preview.
function routes(server: { middlewares: Connect.Server }) {
  server.middlewares.use((req, res, next) => {
    const path = req.url?.split("?")[0] ?? "";
    if (embeds.has(path.slice(1)) || path === "/stork.stor" || path === "/hello.stor") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      if (path.endsWith(".js") || path.endsWith(".mjs")) res.setHeader("Content-Type", "text/javascript; charset=utf-8");
      if (path.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
    }
    if (path.startsWith("/sources/") || path.endsWith(".stor")) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if (path.endsWith(".cbor")) {
      res.setHeader("Content-Type", "application/cbor+form");
    }
    req.url = req.url?.replace(/^\/(prism|life|toy|beats|concert|ants|plot|picture|text|yourself|factory)\/?(?=\?|$)/, "/$1.html");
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
  const editing = ["src/editor.ts", "src/complete.ts", ...shared];
  const editors = ["src/url.ts", ...editing];
  const programRuntime = {
    Browser: ["src/evaluate.ts", "src/worker-client.ts", "src/worker.ts", ...browser],
    Debugger: debuggerFiles,
    VM: vm,
  };
  const presets = ["blank", "jam", "voices", "drone", "techno", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit"];
  const music = (name: string) => `src/beats/${name}.stor`;
  const scoreFiles = ["src/plot/sliders.stor", ...["workspace", "score", "notebook", "library", "sound",
    "perform", "plots", "lyrics"].map(music)];
  const shapes = ["series.stor", "pen.stor", "sliders.stor", "workspace.stor"];
  const studios = ["picture", "text", "yourself"];
  const studioRuntime = { Browser: ["src/evaluate.ts", "src/sap.ts", "wat/runtime.js"], VM: vm };
  const compilerSources = ["compiler/index.mjs", "compiler/io.mjs",
    ...readdirSync("compiler").filter(name => name.endsWith(".wat")).sort()
      .map(name => "compiler/" + name).filter(file => file !== dynamicRuntime)];
  const compiler = ["src/compiler.ts", ...compilerSources];
  // The modules that run in the browser determine the Wasm totals. Build
  // dependencies may include a whole compiler that never ships to that page.
  const vmBuild = { Site: ["vite.config.ts"], STORM: ["wat/build.mjs", "wat/assemble.mjs"] };
  const compilerBuild = {
    ...vmBuild,
    Compiler: ["compiler/build.mjs", "compiler/charges.mjs", "compiler/link.mjs",
      "compiler/dynamic.mjs", "compiler/shader.mjs"],
  };
  // The compiler derives its link layout from the runtime template. Only Toy
  // loads the template separately, and Life embeds it in its own module.
  const typedBuild = { ...compilerBuild, Template: [dynamicRuntime] };
  const compiled = { wasm: ["storm", "compiler"], build: typedBuild };
  const interpreted = { wasm: ["storm"], build: vmBuild };
  const pages: Record<string, SourcePage> = {
    "/toy.html": {
      wasm: ["storm", "compiler", "runtime"], build: compilerBuild,
      main: {
        Form: ["/stork.stor", "/automaton.stor", "/rule30.cbor"],
        Examples: readdirSync("src/examples").filter(file => file.endsWith(".stor"))
          .sort().map(file => "src/examples/" + file),
        Page: ["toy.html", "src/main.tsx", "src/app.tsx", "src/examples.ts", ...editing],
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
      ...interpreted,
      main: {
        Form: ["/stork.stor", "src/factory/workspace.stor"],
        Page: ["factory.html", "src/factory.ts", ...workspace],
      },
      runtime: studioRuntime,
    },
    "/life.html": {
      wasm: ["life"],
      storInWasm: true,
      build: { ...compilerBuild, Application: ["compiler/compile.mjs", "compiler/application.mjs", "compiler/bundle.mjs"], Wasm: compilerSources },
      main: {
        Form: ["/stork.stor", "src/life-step.stor", "/life.stor"],
        Page: ["life.html", "src/life.ts", "src/life.wat", "src/fullscreen.ts", ...workspace],
        Browser: ["src/stor.ts", "src/canvas-worker.ts", "src/script.ts", "wat/frames.js", "wat/runtime.js"],
        VM: [...vm, dynamicRuntime],
      },
    },
    "/beats.html": {
      ...compiled,
      main: {
        Music: ["/stork.stor", "src/plot/sliders.stor",
          ...["notebook", "library", "sound", "perform", "plots", "lyrics", "blocks", "reference"].map(music)],
        Presets: presets.map(music),
        Page: ["beats.html", ...editors],
        Editor: ["src/beats.ts", "src/beats/workspace.stor", "src/beats/workspace.ts",
          "src/beats/notebook.ts", "src/beats/pulse.ts", "src/beats/session.ts"],
        Audio: ["src/beats/score.stor", "src/beats/score.ts", "src/beats/player.ts", "src/synth.ts", "src/beats/audio.ts",
          "src/beats/band.ts", "src/beats/band.stor"],
      },
      runtime: { ...programRuntime, Compiler: compiler },
    },
    "/ants.html": {
      ...compiled,
      main: {
        Simulation: ["/colony.stor", "/terrain.stor", "/stork.stor"],
        Programs: ["/forage.stor", "/couriers.stor", "/orbits.stor", "/lace.stor", "/weave.stor"],
        Colony: ["src/ants-simulation.ts", "src/ants/world.ts", "src/ants/model.ts",
          "src/ants/fields.ts", "src/ants/grid.ts", "src/ants/clock.ts", "src/ants/draw.ts", "src/ants/share.ts"],
        Page: ["ants.html", "src/ants.ts", ...editors],
      },
      runtime: {
        Interpreter: ["src/ants/policy.ts", "src/ants-worker.ts", "src/sap.ts", "wat/runtime.js"],
        Debugger: ["src/debugger.tsx", ...inspector],
        VM: vm, Compiler: compiler,
      },
    },
    "/plot.html": {
      ...compiled,
      main: {
        Form: ["/stork.stor"],
        Shapes: shapes.map(file => "src/plot/" + file),
        Sketches: readdirSync("src/plot").filter(file => file.endsWith(".stor") && !shapes.includes(file))
          .sort().map(file => "src/plot/" + file),
        Page: ["plot.html", "src/plot.ts", "src/plot/drawing.ts", "src/plot/series.ts",
          "src/slider.ts", "src/fullscreen.ts", ...editors],
      },
      runtime: { ...programRuntime, Compiler: compiler },
    },
  };
  const beats = pages["/beats.html"];
  const studio = ["src/studio-worker.ts", "src/studio-run.ts"];
  const pictureRuntime = ["src/slider.ts", "src/picture/viewer.ts", "src/picture/signals.ts",
    "src/picture/gpu.ts", "src/picture/webgpu.ts", "src/picture/shader.ts", "src/picture/wasm.ts"];
  pages["/concert.html"] = {
    ...beats,
    main: {
      Concert: ["concert.html", "src/concert.ts", "src/concert/stage.stor"],
      Visuals: readdirSync("src/concert").filter(file => file.endsWith(".stor") && file !== "stage.stor")
        .sort().map(file => "src/concert/" + file),
      Picture: ["src/studio.stor", ...studio, ...pictureRuntime,
        ...["library", "examples", "pack", "controls"].map(name => "src/picture/" + name + ".stor")],
      ...beats.main,
    },
  };
  for (const page of studios) {
    const dir = "src/" + page + "/";
    const files = readdirSync(dir).filter(name => name.endsWith(".stor")).sort();
    const library = ["examples.stor", "library.stor", "pack.stor", "controls.stor", "viewer.stor"];
    pages["/" + page + ".html"] = {
      ...(page === "picture" ? compiled : interpreted),
      main: {
        Form: ["/stork.stor", "src/studio.stor", ...(page === "picture" ? ["src/plot/sliders.stor"] : []),
          ...library.filter(name => files.includes(name)).map(name => dir + name)],
        Examples: files.filter(name => !library.includes(name)).map(name => dir + name),
        ...(page === "picture" ? { Renderers: pictureRuntime } : {}),
        Page: [page + ".html", "src/studio.html", "src/studio.ts", ...studio, ...editors],
      },
      runtime: page === "picture" ? { ...studioRuntime, Compiler: compiler } : studioRuntime,
    };
  }
  // Keep the reference script-free. The standalone markup demo has no VM either.
  const standalone: Record<string, string[]> = {
    "/index.html": ["index.html", "src/style.css", "vite.config.ts",
      "src/home.ts", "src/syntax.ts", "src/complete.ts", "/stork.stor", "form.js"],
    "/demo.html": ["demo.html", "/stork.stor", ...shared, "vite.config.ts"],
    // Keep direct source URLs working without a viewer on the game page.
    "/prism.html": ["prism.html", "src/prism.ts", "src/prism.css", ...readdirSync("src/prism")
      .filter(name => /\.(stor|ts|mjs)$/.test(name)).map(name => "src/prism/" + name)],
  };
  // Absolute URLs already point at files served from public/.
  const files = Object.values(pages).flatMap(pageFiles);
  files.push(...Object.values(standalone).flat());
  files.push("wat/canvas.js"); // The language reference also links the optional canvas adapter.
  const sources = new Map(files.filter(file => !file.startsWith("/"))
    .map(file => [sourcePath(file), file]));
  for (const path of embeds) sources.set(path, path);
  return {
    assetsInclude: ["**/*.stor"],
    // The WAT and compiler suites use Node's test runner.
    test: { dir: "tests" },
    worker: { format: "es" },
    build: {
      modulePreload: { polyfill: false },
      minify: "oxc",
      cssMinify: "lightningcss",
      rolldownOptions: { input: [...Object.keys(standalone), ...Object.keys(pages)].map(page => page.slice(1)) },
    },
    plugins: [
      { name: "html-routes", configureServer: routes, configurePreviewServer: routes },
      {
        name: "form-compiler",
        async buildStart() {
          execFileSync(process.execPath, ["compiler/build.mjs"], { stdio: "inherit" });
          execFileSync(process.execPath, ["compiler/compile.mjs", "public/life.stor", "wasm/life.wasm"], { stdio: "inherit" });
          await buildPrism();
        },
        async handleHotUpdate({ file }) {
          if ((file.includes("/src/prism/") && file.endsWith(".stor")) ||
              ["src/stork.stor", ...scoreFiles].some(path => file.endsWith("/" + path))) {
            await buildPrism();
          }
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
            html = highlightReference(html, readFileSync("src/stork.stor", "utf8"));
            html = html.replace("<!-- wasm brotli -->", format(brotliSize("wasm/storm.wasm")))
              .replace("<!-- compiler brotli -->", format(brotliSize("wasm/compiler.wasm")))
              .replace("<!-- runtime brotli -->", format(brotliSize("wasm/runtime.wasm")));
          }
          if (!html.includes("<!-- sources -->")) return html;
          if (standalone[path]) {
            const links = standalone[path].map(file => `<a href="${href(file)}"><code>${basename(file)}</code></a>`);
            return html.replace("<!-- sources -->", links.join(" · "));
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
      {
        name: "minify-html",
        apply: "build",
        transformIndexHtml: {
          order: "post",
          handler: html => minifyHtml(html, {
            useShortDoctype: true,
            collapseWhitespace: true,
            // Preserve SVG names and literal spaces in inline Form examples.
            caseSensitive: true,
            conservativeCollapse: true,
            minifyCSS: true,
            minifyJS: true,
            minifyURLs: true,
            removeAttributeQuotes: true,
            removeComments: true,
            removeRedundantAttributes: true,
          }),
        },
      },
      react(),
    ],
  };
});
