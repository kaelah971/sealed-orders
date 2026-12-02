// Owner side: build an order, have QoreX sign it (secp256k1 + ML-DSA-87, keys stay in the wallet),
// seal it to the agent with ML-KEM-1024, send it.
import { envelopeToText } from "@qorechain/qoreseal";
import { sealToAddresses } from "@qorechain/qoreseal/network";
import { CHAIN_ID, SEAL_PURPOSE, signedText, toUqor, type LogEntry, type Order } from "@sealed-orders/protocol";

export const REST = "/lcd";
export const AGENT = "/agent";

declare global {
  interface Window { qorex?: any }
}

export function qorexNative() {
  const n = window.qorex?.native;
  if (!n) throw new Error("QoreX not found. Install the QoreX browser extension and switch it to testnet.");
  return n;
}

export async function connectQorex(): Promise<string> {
  const n = qorexNative();
  await n.enable(CHAIN_ID);
  const key = await n.getKey(CHAIN_ID);
  return key.bech32Address as string;
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${AGENT}${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `agent returned ${r.status}`);
  return j as T;
}

export interface Status {
  owner: string | null; agent: string; treasury: string; treasuryBalance: string; agentBalance: string;
  kemRegistered: boolean; paused: boolean; nextNonce: number;
  authenticator: { linked: boolean; expiry: number; permissions: string[] } | null;
  limits: { perTx: string; daily: string } | null;
  payees: { address: string; label: string }[];
}

export function buildOrder(p: { owner: string; agent: string; nonce: number; action: Order["action"]; ttlSec?: number }): Order {
  const now = Math.floor(Date.now() / 1000);
  return {
    v: 1, type: "sealed-orders/order", chainId: CHAIN_ID,
    owner: p.owner, agent: p.agent,
    id: crypto.randomUUID().replace(/-/g, "").slice(0, 26),
    nonce: p.nonce, issuedAt: now, expiresAt: now + (p.ttlSec ?? 300),
    action: p.action,
  };
}

export const payAction = (to: string, qor: string, memo: string, newPayee: boolean): Order["action"] =>
  ({ kind: "pay", to: to.trim(), amount: toUqor(qor), denom: "uqor", memo, ...(newPayee ? { newPayee: true } : {}) });

/** Sign with QoreX, seal to the agent, deliver. Returns the agent's verdict. */
export async function signSealSend(order: Order, onStep: (s: string) => void): Promise<LogEntry> {
  onStep("Waiting for your signature in QoreX…");
  const signature = await qorexNative().signArbitrary(CHAIN_ID, order.owner, signedText(order));
  onStep("Sealing with ML-KEM-1024 to the agent's on-chain key…");
  const { address, card } = await api<{ address: string; card: unknown }>("/card");
  if (address !== order.agent) throw new Error("agent address changed; reload");
  const env = await sealToAddresses({
    rest: REST, chainId: CHAIN_ID, purpose: SEAL_PURPOSE,
    recipients: [{ address, card }],
    plaintext: new TextEncoder().encode(JSON.stringify({ order, signature })),
  } as any);
  onStep("Delivering sealed envelope…");
  return api<LogEntry>("/inbox", { envelope: envelopeToText(env) });
}
