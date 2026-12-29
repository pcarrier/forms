import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Resolve imports as an ESM consumer outside the checkout, using only the archive.
export async function testArchive(name, check) {
  if (!process.argv[2]) throw Error(`Usage: node ${process.argv[1]} package.tgz`);
  const dir = mkdtempSync(join(tmpdir(), "form-consumer-"));
  try {
    execFileSync("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
      "--prefix", dir, resolve(process.argv[2])], { stdio: "inherit" });
    const entry = join(dir, "consumer.mjs");
    writeFileSync(entry, `
      export * as api from "${name}";
      export const asset = file => new URL(import.meta.resolve("${name}/" + file));
    `);
    const { api, asset } = await import(pathToFileURL(entry));
    await check(api, asset, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
