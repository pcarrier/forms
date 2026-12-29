import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";

if (!process.argv[2]) throw Error("Usage: node pack.mjs <package directory>");
const root = import.meta.dirname;
const source = resolve(root, process.argv[2]);
const manifest = JSON.parse(readFileSync(resolve(source, "package.json"), "utf8"));
const output = resolve(root, "wasm");
const stage = mkdtempSync(resolve(output, "npm-"));
try {
  // Keep the source tree's relative imports and Wasm URLs intact in the tarball.
  for (const file of ["package.json", "README.md"]) {
    copyFileSync(resolve(source, file), resolve(stage, file));
  }
  for (const file of ["LICENSE.md", ...manifest.files]) {
    const dest = resolve(stage, file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(resolve(root, file), dest);
  }

  // Test the same archive the release workflow uploads, including its exports.
  const name = execFileSync("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", output],
    { cwd: stage, encoding: "utf8" }).trim();
  const archive = resolve(output, name);
  execFileSync(process.execPath, [resolve(source, "test.mjs"), archive], { stdio: "inherit" });
  console.log("Tested " + archive);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
