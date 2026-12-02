// Runs the opt-in contract suite with RUN_CHAIN_TESTS=1 on any platform.
import { spawnSync } from "node:child_process";
const r = spawnSync("npx", ["vitest", "run", "src/contract.test.ts"], {
  stdio: "inherit",
  env: { ...process.env, RUN_CHAIN_TESTS: "1" },
  shell: process.platform === "win32",
});
process.exit(r.status ?? 1);
