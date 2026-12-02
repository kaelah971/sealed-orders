// QoreChain plumbing. Transaction code adapted from the official Build Before Q-Day
// workshops (github.com/qorechain/build-before-qday, Apache-2.0): workshop-2/02-pq-agent
// and workshop-3/01-qoreseal.
import "dotenv/config";
import { StargateClient } from "@cosmjs/stargate";
import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { encodePubkey, makeAuthInfoBytes } from "@cosmjs/proto-signing";
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { ed25519 } from "@noble/curves/ed25519";
import { EthNativeSigner, deriveUnifiedAccount } from "@qorechain/sdk";
import { addressFromPublicKey, deriveCanonicalPqKey, deriveClassicalKey, signHybrid } from "@qorechain/qoresign";
import { broadcastTx, simulateTx, submitWithSignBytesFallback } from "@qorechain/qoresign/network";
import { deriveSealKeys, describeKemRegistryError } from "@qorechain/qoreseal";
import { CHAIN_ID } from "@sealed-orders/protocol";

export { CHAIN_ID };
export const REST = process.env.QORE_REST ?? "https://api-testnet.qore.host";
export const RPC = process.env.QORE_RPC ?? "https://rpc-testnet.qore.host";
export const EXPLORER_TX = "https://explore.qore.network/tx/";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing ${name} in apps/agent/.env (run: npm run init-agent -w apps/agent -- init)`);
  return v;
}

export async function getJson<T = any>(path: string): Promise<T | null> {
  const r = await fetch(`${REST}${path}`);
  return r.status === 200 ? ((await r.json()) as T) : null;
}

export async function balance(addr: string): Promise<string> {
  const b = await getJson(`/cosmos/bank/v1beta1/balances/${addr}`);
  return b?.balances?.find((x: any) => x.denom === "uqor")?.amount ?? "0";
}

// ---------- accounts ----------

/** Agent identity: qoresign derivation, holds ML-DSA-87 + ML-KEM-1024 keys and the recipient card. */
export function identity() {
  const mnemonic = env("AGENT_MNEMONIC");
  const classical = deriveClassicalKey({ mnemonic });
  const address = addressFromPublicKey(classical.publicKey, "secp256k1").bech32;
  const pq = deriveCanonicalPqKey({ mnemonic, address });
  const kemIndex = Number(process.env.AGENT_KEM_INDEX ?? 0);
  const sealKeys = (i = kemIndex) => deriveSealKeys({ mnemonic, index: i });
  return { mnemonic, classical, address, pq, kemIndex, sealKeys };
}
export type Identity = ReturnType<typeof identity>;

/** SDK unified accounts (workshop-2 style): gas wallet (relayer) and treasury (spent from by the agent). */
export const gasAccount = () => deriveUnifiedAccount(env("GAS_MNEMONIC"), 0);
export const treasuryAccount = () => deriveUnifiedAccount(env("TREASURY_MNEMONIC"), 0);

export function agentKey() {
  const sk = Uint8Array.from(Buffer.from(env("AGENT_ED25519_KEY"), "hex"));
  const pk = ed25519.getPublicKey(sk);
  return {
    sk,
    pk,
    wallet: { publicKey: pk, async signMessage(m: Uint8Array) { return { signature: ed25519.sign(m, sk) }; } },
  };
}

// ---------- broadcasting ----------

/** SDK path: EthNativeSigner, hybrid by default ("classical" only for first key registration). */
export async function broadcastSdk(acc: any, messages: any[], memo = "", mode: "hybrid" | "classical" = "hybrid", gasOverride?: number) {
  const a = await getJson(`/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  const base = a?.account?.base_account ?? a?.account ?? {};
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST } as any);
  const transport = await StargateClient.connect(RPC);
  const req: any = {
    chainId: CHAIN_ID,
    accountNumber: BigInt(base.account_number ?? 0),
    sequence: BigInt(base.sequence ?? 0),
    memo,
    messages,
  };
  try {
    let gasLimit = gasOverride ?? 800000;
    if (!gasOverride) {
      try {
        const sim = await (signer as any).simulate?.(transport, req);
        if (sim) gasLimit = Math.ceil(Number(sim) * 1.4);
      } catch { /* keep default */ }
    }
    const fee = { amount: [{ denom: "uqor", amount: String(Math.ceil(gasLimit * 0.15)) }], gas: String(gasLimit) };
    return await (signer as any).signAndBroadcast(transport, { ...req, fee });
  } finally {
    transport.disconnect();
  }
}

/** qoresign path for the identity account (messages already encoded as {typeUrl, value: Uint8Array}). */
export async function broadcastIdentity(id: Identity, msgs: any[], mode: "hybrid" | "classicalOnly" = "hybrid", memo = "") {
  const info = (await getJson(`/cosmos/auth/v1beta1/account_info/${id.address}`))?.info;
  if (!info) throw new Error(`agent identity ${id.address} does not exist on chain yet: fund it first`);
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages: msgs, memo })).finish();
  const sign = (gas: bigint) =>
    signHybrid({
      chainId: CHAIN_ID,
      accountNumber: BigInt(info.account_number),
      bodyBytes,
      authInfoBytes: makeAuthInfoBytes(
        [{ pubkey: encodePubkey(encodeSecp256k1Pubkey(id.classical.publicKey)), sequence: BigInt(info.sequence ?? "0") }],
        [{ denom: "uqor", amount: ((gas + 9n) / 10n).toString() }],
        Number(gas), undefined, undefined, 1,
      ),
      classicalKey: id.classical,
      pqKey: id.pq,
      mode,
    } as any).txBytes;
  const sim = await simulateTx({ rest: REST, txBytes: sign(600_000n) } as any);
  const res: any = mode === "hybrid"
    ? await submitWithSignBytesFallback({ rest: REST, chainId: CHAIN_ID, sign: () => sign((sim as any).suggestedGasLimit) } as any)
    : await broadcastTx({ rest: REST, txBytes: sign((sim as any).suggestedGasLimit) } as any);
  if (res.code !== 0) throw new Error(`refused: ${describeKemRegistryError(res.codespace, res.code) ?? res.log}`);
  return waitTx(res.txhash);
}

export async function waitTx(hash: string, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const tx = await getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (tx) {
      if (tx.tx_response.code !== 0) throw new Error(`failed in block: ${tx.tx_response.raw_log}`);
      return { hash, events: tx.tx_response.events as any[] };
    }
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  throw new Error(`${hash} was not committed`);
}

export async function txEvents(hash: string) {
  for (let i = 0; i < 20; i++) {
    const t = await getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (t) return { code: t.tx_response.code as number, events: t.tx_response.events as any[] };
    await new Promise((s) => setTimeout(s, 2000));
  }
  return null;
}
