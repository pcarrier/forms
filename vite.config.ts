import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";

// The same browser modules are served by Vite in development and bundled for production.
const browserModules = new Map([
  ["life.js", "src/stor.ts"],
  ["worker.js", "src/worker.ts"],
]);
const sourcePath = (file: string) => `sources/${file}`;

function links(label: string, files: string[]) {
  const anchors = files.map((file) => `<a href="/${file}">${basename(file)}</a>`);
  return `<div>${label} · ${anchors.join(" ")}</div>`;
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
    req.url = req.url?.replace(/^\/(life|toy)\/?(?=\?|$)/, "/$1.html");
    next();
  });
}

// Source links stay valid across builds, including in an already-open page.
const output = {
  entryFileNames: ({ name }: { name: string }) =>
    name === "worker" ? "worker.js" : "assets/[name]-[hash].js",
  chunkFileNames: ({ name }: { name: string }) =>
    name === "stor" ? "life.js" : "assets/[name]-[hash].js",
};

export default defineConfig(({ mode }) => {
  const wat = mode !== "nim";
  const lifeSources = {
    Page: ["life.html", "src/style.css"],
    Browser: [...browserModules.values(), ...(wat ? ["wat/runtime.js"] : [])],
    VM: wat
      ? [
          "wat/storm.wat", "wat/canvas.wat", "wat/form.wat", "wat/heap.wat",
          "wat/numeric.wat", "wat/stor.wat", "wat/snapshot.wat",
        ]
      : ["src/wasm/formicid.nim", "src/canvas.nim", "src/storm.nim", "src/form.nim"],
  };
  const sources = Object.values(lifeSources).flat();
  return {
    resolve: {
      alias: wat ? { "./formicid.js": fileURLToPath(new URL("./wat/runtime.js", import.meta.url)) } : {},
    },
    assetsInclude: ["**/*.stor"],
    build: {
      outDir: wat ? "dist" : "dist-nim",
      rolldownOptions: { input: ["index.html", "life.html", "toy.html", "demo.html"], output },
    },
    worker: { rolldownOptions: { output } },
    plugins: [
      { name: "html-routes", configureServer: routes, configurePreviewServer: routes },
      {
        name: "vm-sources",
        configureServer({ middlewares }) {
          middlewares.use((req, res, next) => {
            const path = req.url?.slice(1).split("?")[0] ?? "";
            const module = browserModules.get(path);
            if (module) req.url = `/${module}`;
            const file = sources.find((file) => path === sourcePath(file));
            if (!file) return next();
            res.end(readFileSync(file));
          });
        },
        generateBundle() {
          for (const file of sources) {
            this.emitFile({ type: "asset", fileName: sourcePath(file), source: readFileSync(file) });
          }
        },
        transformIndexHtml(html, { path }) {
          if (path === "/index.html") {
            const bytes = statSync(wat ? "wasm/storm.wasm" : "wasm/formicid.wasm").size;
            const size = (bytes / 1000).toFixed(1);
            return html.replace("<!-- wasm size -->",
              `<span title="${bytes.toLocaleString("en-US")} bytes uncompressed">${size}&nbsp;kB</span>`);
          }
          if (path !== "/life.html") return;
          const rows = Object.entries(lifeSources).map(([label, files]) =>
            links(label, files.map(sourcePath))
          );
          rows.push(links("JavaScript", [...browserModules.keys()]));
          return html.replace("<!-- life sources -->", rows.join("\n      "));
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
