// Compile contracts/SealedOrderLedger.sol to apps/agent/src/evm/ledgerArtifact.json
// Run: node scripts/build-contract.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const solc = require("solc");

const source = readFileSync("contracts/SealedOrderLedger.sol", "utf8");
const input = {
  language: "Solidity",
  sources: { "SealedOrderLedger.sol": { content: source } },
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors ?? []).filter((e) => e.severity === "error");
if (errors.length) { console.error(errors.map((e) => e.formattedMessage).join("\n")); process.exit(1); }
const c = out.contracts["SealedOrderLedger.sol"].SealedOrderLedger;
mkdirSync("apps/agent/src/evm", { recursive: true });
writeFileSync("apps/agent/src/evm/ledgerArtifact.json", JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2));
console.log("compiled: abi", c.abi.length, "entries, bytecode", (c.evm.bytecode.object.length / 2).toFixed(0), "bytes");
