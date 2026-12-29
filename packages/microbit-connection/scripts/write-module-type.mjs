// Usage: node scripts/write-module-type.mjs <build directory> <module|commonjs>
//
// Writes the package.json that tells Node how to load the .js files in a build
// directory. In Node rather than `echo`, whose quoting differs between sh and
// cmd (the shell npm runs scripts in on Windows).
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const [directory, type] = process.argv.slice(2);
writeFileSync(join(directory, "package.json"), `{"type": "${type}"}\n`);
