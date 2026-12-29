import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import manifest from "./package.json" with { type: "json" };

// Keep the source tree's relative imports and Wasm URLs intact in the tarball.
const root = resolve(import.meta.dirname, "../..");
const out = resolve(root, "wasm/npm");
function copy(file, source = file) {
  const dest = resolve(out, file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(resolve(root, source), dest);
}

copy("package.json", "compiler/npm/package.json");
copy("README.md", "compiler/npm/README.md");
copy("LICENSE.md");
for (const file of manifest.files) copy(file);

// Test the same archive the release workflow uploads, including its exports.
const name = execFileSync("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", ".."],
  { cwd: out, encoding: "utf8" }).trim();
const archive = resolve(out, "..", name);
execFileSync(process.execPath, [resolve(import.meta.dirname, "test.mjs"), archive], { stdio: "inherit" });
console.log("Tested " + archive);
