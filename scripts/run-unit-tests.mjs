// Runs every test/*.test.js with `node --test`. The list used to be spelled out
// in package.json, which conflicted on nearly every merge between branches that
// each added a test file. Node 20 (CI) has no glob support in --test and npm on
// Windows doesn't expand shell globs, so the files are listed here instead.
// ai-live.test.js is included and skips itself unless RUN_AI_TESTS=1.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const files = readdirSync("test")
  .filter((f) => f.endsWith(".test.js"))
  .sort()
  .map((f) => `test/${f}`);
const { status } = spawnSync(process.execPath, ["--test", ...files, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(status ?? 1);
