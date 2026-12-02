// The public receipt: after a sealed order is paid, the agent records it on an EVM
// contract that checks an ML-DSA-87 signature with QoreChain's pqcVerify precompile.
// The write goes out through the agent's authenticator (MsgExecuteEVM), so the
// treasury's window + spending rule bound it exactly like a payment.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildPhantomExecuteEvm, decodeAuthenticatorExecutions, fetchAuthNonce, resolveEvmAuthDigestVersion } from "@qorechain/sdk";
import { pqSign } from "@qorechain/qoresign";
import { encodeFunctionData, toHex } from "viem";
import { CHAIN_ID, REST, agentKey, broadcastSdk, gasAccount, treasuryAccount } from "../chain.js";
import { LEDGER_ABI } from "./ledgerAbi.js";

export interface LedgerFile { address: `0x${string}`; deployTx: string; deployedAt: string; treasuryEvm: string; agentPqKey: string }

export function ledger(): LedgerFile | null {
  const f = join(process.cwd(), "data", "ledger.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

export interface LedgerResult { ok: boolean; txHash?: string; evmHash?: string; reason?: string }

/** Record one executed order. Never throws: a failed receipt must not undo a payment. */
export async function recordOnLedger(orderHash: string, payeeQor: string, amountUqor: string): Promise<LedgerResult> {
  const l = ledger();
  if (!l) return { ok: false, reason: "no ledger deployed (run: init-agent -- evm)" };
  try {
    const t = await treasuryAccount(), g = await gasAccount(), k = agentKey();
    const id = (await import("../chain.js")).identity();
    const hash32 = `0x${orderHash.replace(/^0x/, "")}` as `0x${string}`;
    const signature = pqSign(id.pq.secretKey, Buffer.from(hash32.slice(2), "hex"));
    const payee = toEvmAddress(payeeQor);
    const data = encodeFunctionData({
      abi: LEDGER_ABI, functionName: "record",
      args: [hash32, payee, BigInt(amountUqor), toHex(signature)],
    });
    const q: any = (await fetchAuthNonce({ rest: REST, address: t.cosmos, pubkey: k.pk } as any)) as any;
    const nonce = Number(q.nonce);
    const digestVersion = await resolveEvmAuthDigestVersion({ rest: REST } as any);
    const msg = await buildPhantomExecuteEvm({
      wallet: k.wallet, relayer: g.cosmos, chainId: CHAIN_ID, account: t.cosmos,
      to: l.address, value: "0", data: hexToBytes(data), gasLimit: 1_500_000, nonce, digestVersion,
    } as any);
    const res: any = await broadcastSdk(g, [msg], `sealed-order receipt ${orderHash.slice(0, 12)}`, "hybrid", 1_900_000);
    if (res.code) return { ok: false, txHash: res.transactionHash, reason: `code ${res.code}: ${res.rawLog}` };
    const [x] = decodeAuthenticatorExecutions({ msgResponses: res.msgResponses ?? [], events: res.events ?? [] } as any, [msg] as any) as any[];
    if (x && !x.success) return { ok: false, txHash: res.transactionHash, reason: x.reason || x.vmError || "execution failed" };
    const evmHash = findEvmHash(res);
    return { ok: true, txHash: res.transactionHash, evmHash };
  } catch (e: any) {
    return { ok: false, reason: String(e?.message ?? e).slice(0, 200) };
  }
}

/** qor1… -> the same account's 0x EVM address (last 20 bytes of the bech32 payload). */
function toEvmAddress(qor: string): `0x${string}` {
  const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  const data = qor.slice(4).toLowerCase().slice(0, -6).split("").map((c) => CHARSET.indexOf(c));
  const bytes: number[] = [];
  let acc = 0, bits = 0;
  for (const v of data) { acc = (acc << 5) | v; bits += 5; if (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 0xff); } }
  const addr = bytes.slice(-20);
  return `0x${addr.map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function hexToBytes(hex: string): Uint8Array {
  const h = hex.replace(/^0x/, "");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function findEvmHash(res: any): string | undefined {
  const events: any[] = res.events ?? [];
  for (const e of events) for (const a of e.attributes ?? []) {
    const key = String(a.key ?? "").toLowerCase();
    if ((key === "ethereumtxhash" || key === "evm_tx_hash" || key === "evmtxhash") && /^0x[0-9a-f]{64}$/i.test(a.value)) return a.value;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Read side: the console shows what the chain holds, not what the agent claims.

export interface LedgerEntry { orderHash: string; payee: string; amount: string; at: number; sigHash?: string }

export async function readLedger(limit = 12): Promise<{ address: string; count: number; entries: LedgerEntry[] } | null> {
  const l = ledger();
  if (!l) return null;
  const { createPublicClient, http } = await import("viem");
  const client = createPublicClient({ transport: http(process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host") });
  const count = Number(await client.readContract({ address: l.address, abi: LEDGER_ABI, functionName: "entryCount" }) as bigint);
  const from = Math.max(0, count - limit);
  const entries: LedgerEntry[] = [];
  for (let i = count - 1; i >= from; i--) {
    const e: any = await client.readContract({ address: l.address, abi: LEDGER_ABI, functionName: "entryAt", args: [BigInt(i)] });
    // viem decodes the returned struct as an array; `e.at` would be Array.prototype.at.
    entries.push({ orderHash: e[0], payee: e[1], amount: String(e[2]), at: Number(e[3]), sigHash: e[4] });
  }
  return { address: l.address, count, entries };
}
