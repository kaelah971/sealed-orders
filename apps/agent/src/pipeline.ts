// The sealed channel. Every check must pass, in order, before any money moves.
import { envelopeFromText, isQoreSealError, open } from "@qorechain/qoreseal";
import { verifyMessageWithChain } from "@qorechain/qoresign/network";
import {
  CHAIN_ID, CLOCK_SKEW_SEC, MAX_ORDER_TTL_SEC, REFUSAL, SEAL_PURPOSE, SignedOrderSchema, fmtQor, orderHash, signedText,
  type LogEntry, type Order, type RefusalCode,
} from "@writ/protocol";
import { REST, getJson, identity } from "./chain.js";
import { pay } from "./executor.js";
import { recordOnLedger } from "./evm/ledger.js";
import { notify } from "./alerts.js";
import { store } from "./store.js";
import { normalizeSignature } from "./signature.js";
import { checkPolicy, currentPolicy } from "./policy.js";

class Refusal extends Error {
  constructor(public code: RefusalCode, detail?: string) { super(detail ? `${REFUSAL[code]} (${detail})` : REFUSAL[code]); }
}

export function ownerAddress(): string {
  const o = process.env.OWNER_ADDRESS;
  if (!o) throw new Error("OWNER_ADDRESS is not set");
  return o;
}

/** Step 1: decrypt. Tries the current KEM key, then older ones (rotation). */
function openEnvelope(text: string): Uint8Array {
  if (typeof text !== "string" || !text.startsWith("qoreseal:")) throw new Refusal("NOT_SEALED");
  let env: Uint8Array;
  try { env = envelopeFromText(text.trim()); } catch { throw new Refusal("TAMPERED", "envelope encoding is corrupt"); }
  const id = identity();
  let last: unknown;
  for (let i = id.kemIndex; i >= 0; i--) {
    try { return open({ chainId: CHAIN_ID, purpose: SEAL_PURPOSE, envelope: env, keys: id.sealKeys(i) } as any); }
    catch (e) { last = e; }
  }
  if (isQoreSealError(last, "NOT_A_RECIPIENT")) throw new Refusal("CANNOT_OPEN");
  throw new Refusal("TAMPERED", (last as any)?.code ?? "authentication failed");
}

export async function handleSealed(envelopeText: string, source = "inbox"): Promise<LogEntry> {
  const entry = store.log({ channel: "sealed", source, summary: "Sealed envelope received", verdict: "INFO", reason: "Checking…" });
  let order: Order | undefined;
  try {
    // 1. decrypt
    const plain = openEnvelope(envelopeText);
    // 2. schema
    let parsed;
    try { parsed = SignedOrderSchema.parse(JSON.parse(new TextDecoder().decode(plain))); }
    catch (e: any) { throw new Refusal("BAD_ORDER", e?.issues?.[0]?.message); }
    order = parsed.order;
    const hash = orderHash(order);
    store.update(entry.id, { orderHash: hash, summary: describe(order) });
    // 3. binding
    if (order.agent !== identity().address || order.chainId !== CHAIN_ID) throw new Refusal("WRONG_RECIPIENT");
    // 4. owner
    if (order.owner !== ownerAddress()) throw new Refusal("NOT_OWNER", `signed by ${short(order.owner)}`);
    // 5. signature against the owner's keys on chain (secp256k1 + ML-DSA-87)
    try {
      const ownerAcct = await getJson<any>(`/cosmos/auth/v1beta1/accounts/${order.owner}`).catch(() => null);
      const ownerKeyType = ownerAcct?.account?.pub_key?.["@type"] ?? ownerAcct?.account?.base_account?.pub_key?.["@type"] ?? null;
      const r = await verifyMessageWithChain({
        rest: REST, chainId: CHAIN_ID, signer: order.owner, data: signedText(order),
        signature: normalizeSignature(parsed.signature, ownerKeyType), requirePq: true,
      } as any);
      if (!r.possessionProven) throw new Error("owner ML-DSA-87 key has no proof of possession");
    } catch (e: any) { throw new Refusal("BAD_SIGNATURE", e?.code ?? e?.message); }
    // 6. freshness
    const now = Math.floor(Date.now() / 1000);
    if (order.expiresAt < now || order.issuedAt > now + CLOCK_SKEW_SEC || order.expiresAt - order.issuedAt > MAX_ORDER_TTL_SEC)
      throw new Refusal("EXPIRED");
    // 7. replay
    if (!store.claim(order.owner, order.nonce, order.id)) throw new Refusal("REPLAY", `nonce ${order.nonce}, last used ${store.lastNonce(order.owner)}`);
    // 8. policy + action
    const a = order.action;
    if (a.kind === "pause") { store.setPaused(true); return done(entry.id, "EXECUTED", "Agent paused by owner order."); }
    if (a.kind === "resume") { store.setPaused(false); store.clearQuarantine(); return done(entry.id, "EXECUTED", "Agent resumed by owner order; any quarantine cleared."); }
    if (store.isPaused()) throw new Refusal("PAUSED");
    // 8a. the owner's policy — stricter than the chain, never looser
    const policy = currentPolicy();
    const bad = checkPolicy(policy, order);
    if (bad) throw new Refusal(bad.code, bad.detail);
    const allowedByPolicy = !!policy?.payees.includes(a.to);
    if (!store.isTrusted(a.to) && !allowedByPolicy) {
      if (!a.newPayee) throw new Refusal("POLICY", short(a.to));
      store.addPayee(a.to, a.memo || "added by signed order");
    }
    // 9. execute; the chain's spending rule is the final limit
    store.update(entry.id, { reason: "Verified. Paying on QoreChain…" });
    const r = await pay(a.to, a.amount, `sealed-order ${hash.slice(0, 12)}`);
    if (!r.ok) throw Object.assign(new Refusal("CHAIN_REFUSED", r.reason), { txHash: r.txHash });
    // 10. the public receipt: an EVM contract verifies the agent's ML-DSA-87 signature
    // with QoreChain's pqcVerify precompile. A failed receipt never undoes the payment.
    store.update(entry.id, { reason: "Paid. Recording the receipt on the EVM ledger…" });
    const receipt = await recordOnLedger(hash, a.to, a.amount);
    void notify({
      kind: receipt.ok ? "executed" : "receipt_failed",
      summary: `Paid ${fmtQor(a.amount)} to ${short(a.to)}`,
      detail: receipt.ok ? `Receipt ${receipt.evmHash ?? receipt.txHash ?? ""}` : receipt.reason,
      href: r.txHash ? `https://heywrit.vercel.app/tx/${r.txHash}` : undefined,
    });
    const evm = receipt.ok ? "Receipt recorded on the EVM ledger, PQ-verified on chain." : `Payment done; receipt not written (${receipt.reason}).`;
    return done(entry.id, "EXECUTED", `Paid ${fmtQor(a.amount)} to ${short(a.to)}. Owner signature verified with ML-DSA-87. ${evm}`, r.txHash, {
      evmHash: receipt.ok ? receipt.evmHash : undefined,
      receipt: receipt.ok,
    });
  } catch (e: any) {
    if (e instanceof Refusal) {
      store.update(entry.id, { verdict: "REFUSED", code: e.code, reason: e.message, txHash: (e as any).txHash });
    } else {
      store.update(entry.id, { verdict: "REFUSED", reason: `Agent error: ${e?.message ?? e}` });
    }
    return store.recent(500).find((x) => x.id === entry.id)!;
  }
}

function done(id: number, verdict: LogEntry["verdict"], reason: string, txHash?: string, extra: Partial<LogEntry> = {}) {
  store.update(id, { verdict, reason, txHash, ...extra });
  return store.recent(500).find((x) => x.id === id)!;
}

const short = (a: string) => `${a.slice(0, 10)}…${a.slice(-4)}`;
function describe(o: Order) {
  const a = o.action;
  return a.kind === "pay" ? `Order #${o.nonce}: pay ${fmtQor(a.amount)} to ${short(a.to)}${a.memo ? ` (“${a.memo}”)` : ""}` : `Order #${o.nonce}: ${a.kind}`;
}
