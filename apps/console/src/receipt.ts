import type { LogEntry } from "@writ/protocol";

const sha256 = async (text: string) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return "sha256:" + Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
};

/** One file that carries the claim and its evidence. `tools/verify-receipt.mjs`
 *  recomputes the digest and, given --rest, checks the transaction on chain. */
export async function downloadReceipt(e: LogEntry) {
  const receipt = {
    project: "writ",
    chain: "qorechain-diana",
    order: { id: e.id, channel: e.channel, verdict: e.verdict, code: e.code ?? null, at: new Date(e.ts).toISOString() },
    tx: { hash: e.txHash ?? null, evmReceipt: e.evmHash ?? null, pqReceipt: !!e.receipt },
    claim: { summary: e.summary, reason: e.reason ?? null },
  };
  const body = JSON.stringify(receipt);
  const file = JSON.stringify({ writ_receipt: 1, receipt, body, digest: await sha256(body) }, null, 2);
  const url = URL.createObjectURL(new Blob([file], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `writ-receipt-${e.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
