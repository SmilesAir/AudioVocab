// Windows terminals can start in "c:\" instead of "C:\", which makes Vitest load itself twice and find no tests.
import { spawnSync } from "node:child_process";
const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const args = ["node_modules/vitest/vitest.mjs", "run", ...process.argv.slice(2)];
process.exit(spawnSync(process.execPath, args, { cwd, stdio: "inherit" }).status ?? 1);
