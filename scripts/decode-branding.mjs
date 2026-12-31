import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = [
  ["assets-src/og-thumbnail-ga-mhkn.png.b64", "public/og-thumbnail-ga-mhkn.png"],
  ["assets-src/favicon.png.b64", "public/favicon.png"],
];

for (const [source, target] of assets) {
  const encoded = readFileSync(join(root, source), "utf8").replace(/\s/g, "");
  mkdirSync(join(root, dirname(target)), { recursive: true });
  writeFileSync(join(root, target), Buffer.from(encoded, "base64"));
}
