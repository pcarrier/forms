import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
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
    req.url = req.url?.replace(/^\/(life|toy|beats)\/?(?=\?|$)/, "/$1.html");
    next();
  });
}

export default defineConfig(({ mode }) => {
  const wat = mode !== "nim";
  const browser = ["src/worker.ts", ...(wat ? ["wat/runtime.js"] : [])];
  const vm = wat
    ? ["wat/storm.wat", "wat/form.wat", "wat/heap.wat", "wat/numeric.wat", "wat/stor.wat", "wat/snapshot.wat"]
    : ["src/wasm/formicid.nim", "src/storm.nim", "src/form.nim"];
  const debuggerFiles = ["src/debug.ts", "src/debugger.tsx", "src/storm.tsx", "src/sap-view.tsx"];
  const lifeSources = {
    Page: ["life.html", "src/style.css"],
    Browser: ["src/stor.ts", "src/sap.ts", ...browser],
    Debugger: debuggerFiles,
    VM: [...vm, wat ? "wat/canvas.wat" : "src/canvas.nim"],
  };
  const presets = ["techno", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit", "blank"];
  const programs = ["notebook", "library", "sound", "perform", "plots", ...presets]
    .map(name => `src/beats/${name}.stor`);
  const beatsSources = {
    Page: ["beats.html", "src/beats.css", "src/style.css", "src/fonts.css"],
    Editor: ["src/beats.ts", "src/beats/notebook.ts", "src/beats/editor.ts", "src/beats/session.ts"],
    Audio: ["src/beats/score.ts", "src/beats/player.ts", "src/synth.ts"],
  };
  const beatsRuntime = {
    Browser: ["src/sap.ts", ...browser],
    Debugger: debuggerFiles,
    VM: wat ? vm : [...vm, "src/stor.nim", "src/snapshot.nim", "src/sap.nim"],
  };
  const files = [lifeSources, beatsSources, beatsRuntime].flatMap(groups => Object.values(groups).flat());
  const sources = new Map([...files, ...programs].map(file => [sourcePath(file), file]));
  return {
    resolve: {
      alias: wat ? { "./formicid.js": fileURLToPath(new URL("./wat/runtime.js", import.meta.url)) } : {},
    },
    assetsInclude: ["**/*.stor"],
    build: {
      outDir: wat ? "dist" : "dist-nim",
      rolldownOptions: { input: ["index.html", "life.html", "toy.html", "beats.html", "demo.html"] },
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
            const wasm = readFileSync(wat ? "wasm/storm.wasm" : "wasm/formicid.wasm");
            return html.replace("<!-- wasm size -->", moduleSize(wasm.length, "uncompressed"))
              .replace("<!-- wasm brotli -->", moduleSize(brotliSize(wasm), "with Brotli at quality 11"));
          }
          if (path === "/life.html") return html.replace("<!-- life sources -->", sourceRows(lifeSources));
          if (path !== "/beats.html") return;
          const buttons = presets.map(name => `<button>${name}</button>`);
          return html.replace("<!-- beats presets -->", buttons.join("\n            "))
            .replace("<!-- beats sources -->", sourceRows(beatsSources, true))
            .replace("<!-- beats runtime -->", sourceRows(beatsRuntime, true));
        },
      },
      {
        name: "local-webfonts",
        enforce: "pre",
        transform(css, id) {
          if (!id.endsWith("/src/fonts.css")) return;
          return css.replace(/PragmataPro[RBIZ]_liga_0904\.woff2/g, (file) =>
            existsSync(`public/fonts/${file}`) ? file : file.replace("0904", "0830")
          );
        },
      },
      react(),
    ],
  };
});
