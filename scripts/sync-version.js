import { readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const JSON_TARGETS = ["frontend/package.json", "electron/package.json"];
const TOML_TARGETS = ["pyproject.toml"];

async function main() {
  const rootPkg = JSON.parse(await readFile(resolve(ROOT, "package.json"), "utf-8"));
  const version = rootPkg.version;
  if (!version) {
    console.error("root package.json has no version field");
    process.exit(1);
  }
  const packageManager = rootPkg.packageManager;

  for (const rel of JSON_TARGETS) {
    const file = resolve(ROOT, rel);
    const pkg = JSON.parse(await readFile(file, "utf-8"));
    const old = pkg.version;
    pkg.version = version;
    if (packageManager) {
      pkg.packageManager = packageManager;
    }
    await writeFile(file, JSON.stringify(pkg, null, 2) + "\n");
    console.log(`${rel}: ${old} -> ${version}`);
  }

  for (const rel of TOML_TARGETS) {
    const file = resolve(ROOT, rel);
    const content = await readFile(file, "utf-8");
    const oldMatch = content.match(/^version\s*=\s*"([^"]+)"/m);
    if (!oldMatch) {
      console.warn(`${rel}: no version line found, skipped`);
      continue;
    }
    const old = oldMatch[1];
    const updated = content.replace(/^version\s*=\s*"([^"]+)"/m, `version = "${version}"`);
    await writeFile(file, updated);
    console.log(`${rel}: ${old} -> ${version}`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
