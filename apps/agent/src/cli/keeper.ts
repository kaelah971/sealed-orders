// Keep the treasury's scoped EVM window alive, and scoped to the receipt ledger.
//
//   npx tsx src/cli/keeper.ts            # renew only when it is nearly spent
//   npx tsx src/cli/keeper.ts --force    # renew now
//
// A window is bounded (max 17,280 blocks ≈ 5 h on the testnet), so it lapses on
// its own. The first window has to allow contract creation — the ledger is
// deployed through it — so a scoped target only lands on the renewals after that.
import "dotenv/config";
import { closeEvmWindowMsg, fetchEvmWindow, openEvmWindowMsg } from "@qorechain/sdk";
import { REST, broadcastSdk, treasuryAccount } from "../chain.js";
import { ledger } from "../evm/ledger.js";

const BLOCKS = 17280, TXS = 60, VALUE = "8000000";
const force = process.argv.includes("--force");
const t: any = await treasuryAccount();
const w: any = await fetchEvmWindow({ rest: REST, address: t.cosmos } as any);
const leftBlocks = Number(w?.remainingBlocks ?? 0);
const leftTxs = Number(w?.remainingTxs ?? 0);
const target = ledger()?.address ?? null;

console.log(`window  live=${!!w?.live}  blocks=${leftBlocks}  txs=${leftTxs}  targets=${JSON.stringify(w?.allowedTargets ?? null)}`);
const low = !w?.live || leftBlocks < BLOCKS * 0.1 || leftTxs < 5;
if (!low && !force) {
  console.log("keeper  nothing to do (pass --force to renew anyway)");
  process.exit(0);
}

if (w?.live) {
  const c: any = await broadcastSdk(t, [closeEvmWindowMsg(t.cosmos) as any], "keeper: close evm window");
  console.log(`close   ${c.code === 0 ? "ok" : `REFUSED ${c.code} ${c.rawLog}`}`);
  if (c.code !== 0) process.exit(1);
}

const msg = openEvmWindowMsg({
  sender: t.cosmos, blocks: BLOCKS, maxTxs: TXS, maxValue: VALUE,
  nativeOnly: false, allowedTargets: target ? [target] : [],
} as any);
const r: any = await broadcastSdk(t, [msg], `keeper: open evm window${target ? " scoped to the ledger" : ""}`);
if (r.code !== 0) {
  console.error(`open    REFUSED ${r.code} ${r.rawLog}`);
  process.exit(1);
}
console.log(`open    ok — ${BLOCKS} blocks, ${TXS} txs, ${Number(VALUE) / 1e6} QOR${target ? `, targets [${target}]` : ", unscoped (needed to deploy the ledger)"}`);
