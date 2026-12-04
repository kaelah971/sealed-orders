import "dotenv/config";
import { closeEvmWindowMsg, fetchEvmWindow, openEvmWindowMsg } from "@qorechain/sdk";
import { REST, broadcastSdk, treasuryAccount } from "../chain.js";
import { ledger } from "../evm/ledger.js";
const t: any = await treasuryAccount();
const before: any = await fetchEvmWindow({ rest: REST, address: t.cosmos } as any);
console.log("before:", before.live, "blocks", String(before.remainingBlocks), "txs", String(before.remainingTxs));
if (before.live) {
  const r: any = await broadcastSdk(t, [closeEvmWindowMsg(t.cosmos) as any], "renew evm window: close");
  console.log("close:", r.code === 0 ? "ok" : `REFUSED ${r.code} ${r.rawLog}`);
}
// Scope the new window to the receipt ledger: the agent's EVM lane can then only
// ever write there. A first window (before the ledger exists) stays unscoped,
// because deploying the ledger needs contract creation.
const target = ledger()?.address ?? null;
const o: any = await broadcastSdk(t, [openEvmWindowMsg({
  sender: t.cosmos, blocks: 17280, maxTxs: 60, maxValue: "8000000",
  nativeOnly: false, allowedTargets: target ? [target] : [],
} as any)], `renew evm window: open${target ? " (scoped)" : ""}`);
console.log("open:", o.code === 0 ? "ok" : `REFUSED ${o.code} ${o.rawLog}`);
const after: any = await fetchEvmWindow({ rest: REST, address: t.cosmos } as any);
console.log("after:", after.live, "blocks", String(after.remainingBlocks), "txs", String(after.remainingTxs), "value", String(after.remainingValue));
