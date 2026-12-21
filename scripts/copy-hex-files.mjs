// Copies the top-level hex-files/*.hex into public/hex-files of the app it is
// run from (its `copy-hex` npm script). In Node rather than `mkdir -p` and
// `cp`, as npm runs scripts in cmd on Windows.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../hex-files", import.meta.url));
const target = join("public", "hex-files");

mkdirSync(target, { recursive: true });
for (const name of readdirSync(source)) {
  if (name.endsWith(".hex")) {
    copyFileSync(join(source, name), join(target, name));
  }
}
