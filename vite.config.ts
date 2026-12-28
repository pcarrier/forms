import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";
import million from "million/compiler";

// Offer the exact inputs of this build as plain text, including the HTML itself.
const lifeSources = {
  Page: ["life.html", "src/style.css", "src/fonts.css", "public/favicon.svg"],
  Browser: ["src/stor.ts", "src/javascript.ts", "src/worker.ts", "src/formicid.js", "src/formicid.d.ts"],
  VM: ["src/wasm/formicid.nim", "src/storm.nim", "src/canvas.nim", "src/form.nim", "src/snapshot.nim"],
  Formats: ["src/best.nim", "src/stor.nim", "src/json.nim", "src/sap.nim"],
  Build: [
    "src/build.nim", "src/wasm/config.nims", "form.nimble",
    "vite.config.ts", "tsconfig.json", "package.json", "pnpm-lock.yaml", "public/xmit.toml",
  ],
  Tests: ["tests/canvas/tcanvas.nim", "tests/storm/tstorm.nim", "benchmarks/life.cjs"],
};
const sources = Object.values(lifeSources).flat();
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
    }
    req.url = req.url?.replace(/^\/(life|toy)\/?(?=\?|$)/, "/$1.html");
    next();
  });
}

// Source links stay valid across builds, including in an already-open page.
const output = {
  entryFileNames: ({ name }: { name: string }) =>
    name === "life" || name === "worker" ? "[name].js" : "assets/[name]-[hash].js",
  chunkFileNames: "[name].js",
  assetFileNames: ({ name }: { name?: string }) =>
    name?.endsWith(".css") || name?.endsWith(".wasm") ? "[name][extname]" : "assets/[name]-[hash][extname]",
};

export default defineConfig({
  assetsInclude: ["**/*.stor"],
  build: { rollupOptions: { input: ["index.html", "life.html", "toy.html", "demo.html"], output } },
  worker: { rollupOptions: { output } },
  plugins: [
    { name: "html-routes", configureServer: routes, configurePreviewServer: routes },
    {
      name: "life-sources",
      configureServer({ middlewares }) {
        const modules = new Map([
          ["/life.js", "/src/stor.ts"],
          ["/javascript.js", "/src/javascript.ts"],
          ["/worker.js", "/src/worker.ts"],
          ["/formicid.wasm", "/wasm/formicid.wasm"],
        ]);
        middlewares.use((req, res, next) => {
          req.url = modules.get(req.url ?? "") ?? req.url;
          const path = req.url?.split("?")[0];
          const file = sources.find((file) => path === `/${sourcePath(file)}`);
          if (!file) return next();
          res.end(readFileSync(file));
        });
      },
      generateBundle() {
        for (const file of sources) {
          this.emitFile({ type: "asset", fileName: sourcePath(file), source: readFileSync(file) });
        }
      },
      transformIndexHtml(html, { path, bundle, chunk }) {
        if (path !== "/life.html") return;
        const rows = Object.entries(lifeSources).map(([label, files]) =>
          links(label, files.map(sourcePath))
        );
        const bundles = chunk && bundle
          ? [chunk.fileName, ...chunk.imports, "worker.js", "formicid.wasm", ...(chunk.viteMetadata?.importedCss ?? [])]
          : ["life.js", "javascript.js", "worker.js", "formicid.wasm"];
        rows.push(links("Bundles", bundles));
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
    million.vite({ auto: true }),
    react(),
  ],
});
