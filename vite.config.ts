import { existsSync } from "node:fs";
import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";
import million from "million/compiler";

// Match xmit's extensionless HTML routes in development and preview.
function routes(server: { middlewares: Connect.Server }) {
  server.middlewares.use((req, res, next) => {
    if (req.url?.endsWith(".stor")) res.setHeader("Content-Type", "text/plain; charset=utf-8");
    req.url = req.url?.replace(/^\/(life|toy)\/?(?=\?|$)/, "/$1.html");
    next();
  });
}

export default defineConfig({
  assetsInclude: ["**/*.stor"],
  build: { rollupOptions: { input: ["index.html", "life.html", "toy.html", "demo.html"] } },
  plugins: [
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
    { name: "html-routes", configureServer: routes, configurePreviewServer: routes },
    million.vite({ auto: true }),
    react(),
  ],
});
