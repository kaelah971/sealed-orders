// Executes a verified payment from the treasury through the agent's linked ed25519 authenticator.
// The chain enforces the spending rule; a refused execution can still come back as code 0,
// so we always decode the execution result.
import { buildPhantomExecuteCosmos, decodeAuthenticatorExecutions, fetchAuthNonce } from "@qorechain/sdk";
import { CHAIN_ID, REST, agentKey, broadcastSdk, gasAccount, treasuryAccount, txEvents } from "./chain.js";

export interface PayResult { ok: boolean; txHash?: string; reason?: string }

export async function pay(to: string, amountUqor: string, memo: string): Promise<PayResult> {
  const t = await treasuryAccount(), g = await gasAccount(), k = agentKey();
  const { nonce } = (await fetchAuthNonce({ rest: REST, address: t.cosmos, pubkey: k.pk } as any)) as any;
  const msg = await buildPhantomExecuteCosmos({
    wallet: k.wallet, relayer: g.cosmos, chainId: CHAIN_ID, account: t.cosmos, to, amount: `${amountUqor}uqor`, nonce,
  } as any);
  let res: any;
  try {
    res = await broadcastSdk(g, [msg], memo.slice(0, 200));
  } catch (e: any) {
    const m = String(e?.message ?? e);
    const why = m.match(/: ([^:()]*(revoked|expired|not permitted|unbound)[^()]*)\)/)?.[1] ?? m;
    return { ok: false, reason: why };
  }
  if (res.code) return { ok: false, txHash: res.transactionHash, reason: `code ${res.code}: ${res.rawLog}` };
  const c = await txEvents(res.transactionHash);
  const [x] = decodeAuthenticatorExecutions({ msgResponses: res.msgResponses ?? [], events: c?.events ?? res.events ?? [] } as any, [msg] as any) as any[];
  if (x && !x.success) return { ok: false, txHash: res.transactionHash, reason: x.reason || x.vmError || "execution failed" };
  return { ok: true, txHash: res.transactionHash };
}
