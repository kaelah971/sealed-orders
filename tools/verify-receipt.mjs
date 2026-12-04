#!/usr/bin/env node
// Verify a Writ receipt bundle offline, and against the chain when you give it a REST endpoint.
//
//   node tools/verify-receipt.mjs writ-receipt-33.json
//   node tools/verify-receipt.mjs writ-receipt-33.json --rest https://api-testnet.qore.host
//
// Exit codes: 0 verified · 1 tampered or malformed · 2 could not reach the chain.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [, , file, ...rest] = process.argv;
const restIdx = rest.indexOf("--rest");
const REST = restIdx >= 0 ? rest[restIdx + 1] : null;

if (!file) {
  console.error("usage: node tools/verify-receipt.mjs <receipt.json> [--rest <url>]");
  process.exit(1);
}

const fail = (msg) => { console.error(`\n  ✗ ${msg}\n`); process.exit(1); };
const pad = (s, n) => String(s).padEnd(n);

let bundle;
try {
  bundle = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  fail(`cannot read ${file}: ${e.message}`);
}

if (bundle.writ_receipt !== 1) fail("not a Writ receipt bundle (expected writ_receipt: 1)");
if (typeof bundle.body !== "string" || typeof bundle.digest !== "string") fail("bundle has no body/digest pair");

const digest = "sha256:" + createHash("sha256").update(bundle.body).digest("hex");
const integrity = digest === bundle.digest;

// The body must be exactly what the file says it is: re-serialising the receipt
// has to reproduce the same bytes, otherwise the digest proves nothing.
let sameShape = false;
try { sameShape = JSON.stringify(JSON.parse(bundle.body)) === bundle.body; } catch { /* reported below */ }

const r = bundle.receipt ?? JSON.parse(bundle.body);
const { order = {}, tx = {}, claim = {} } = r;

console.log("");
console.log(`  Writ receipt · ${r.project ?? "?"} · ${r.chain ?? "?"}`);
console.log(`  ${"-".repeat(62)}`);
console.log(`  ${pad("verdict", 14)} ${order.verdict ?? "?"}${order.code ? ` · ${order.code}` : ""}`);
console.log(`  ${pad("when", 14)} ${order.at ?? "?"}`);
console.log(`  ${pad("claim", 14)} ${String(claim.summary ?? "").slice(0, 80)}`);
console.log(`  ${pad("transaction", 14)} ${tx.hash ?? "—"}`);
console.log(`  ${pad("EVM receipt", 14)} ${tx.evmReceipt ?? "—"}`);
console.log(`  ${pad("PQ receipt", 14)} ${tx.pqReceipt ? "yes" : "no"}`);
console.log(`  ${"-".repeat(62)}`);
console.log(`  ${pad("integrity", 14)} ${integrity ? "✓ digest matches the body" : "✗ DIGEST MISMATCH — the file was edited"}`);
if (!sameShape) console.log(`  ${pad("", 14)} ✗ the body is not canonical JSON`);

if (!integrity || !sameShape) {
  console.log("\n  This receipt has been altered since it was issued. Nothing below it can be trusted.\n");
  process.exit(1);
}

if (!tx.hash) {
  console.log("\n  ✓ Integrity verified. No transaction in this receipt, so there is nothing on chain to check.\n");
  process.exit(0);
}

if (!REST) {
  console.log("\n  ✓ Integrity verified. Add --rest <url> to check the transaction on QoreChain.\n");
  console.log("    e.g. --rest https://api-testnet.qore.host\n");
  process.exit(0);
}

const url = `${REST.replace(/\/+$/, "")}/cosmos/tx/v1beta1/txs/${tx.hash}`;
let res;
try {
  res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
} catch (e) {
  console.error(`\n  ! could not reach ${REST}: ${e.message}\n`);
  process.exit(2);
}
if (!res.ok) {
  console.log(`\n  ✗ the chain does not know this transaction (HTTP ${res.status}).\n`);
  process.exit(1);
}

const j = await res.json().catch(() => null);
const t = j?.tx_response;
if (!t) fail("the node answered, but not with a transaction");

const code = Number(t.code ?? -1);
console.log(`  ${pad("on chain", 14)} block ${t.height ?? "?"} · code ${code}${code === 0 ? " (accepted)" : " (failed)"}`);
console.log(`  ${pad("memo", 14)} ${String(t.memo ?? "").slice(0, 60) || "—"}`);

if (code !== 0) {
  console.log("\n  ✗ the transaction exists but did not succeed. The receipt claims otherwise.\n");
  process.exit(1);
}

console.log("\n  ✓ Verified: the bundle is intact and the transaction is on QoreChain.\n");
