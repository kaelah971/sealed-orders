// Owner side: build an order, have QoreX sign it (secp256k1 + ML-DSA-87, keys stay in the wallet),
// seal it to the agent with ML-KEM-1024, send it.
import { connectQorex as connectProvider, getQorexNative, hasQorexSignAndBroadcast } from "@qorechain/wallet-adapter";
import { envelopeToText } from "@qorechain/qoreseal";
import { sealToAddresses } from "@qorechain/qoreseal/network";
import { CHAIN_ID, SEAL_PURPOSE, signedText, toUqor, type LogEntry, type Order } from "@writ/protocol";


/** crypto.randomUUID needs a secure context; serve the console over plain HTTP (LAN, an IP)
 * and it is missing, so fall back to getRandomValues, which every context has. */
function randomId(): string {
  const uuid = (crypto as any).randomUUID?.();
  if (uuid) return uuid.replace(/-/g, "").slice(0, 26);
  const b = crypto.getRandomValues(new Uint8Array(13));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export const REST = "/lcd";
export const AGENT = "/agent";
export const DEMO_AGENT = "/demo-agent";

declare global {
  interface Window { qorex?: any }
}

export function qorexNative() {
  // The official adapter's detection, with a direct fallback for older builds.
  const n = getQorexNative() ?? (window as any).qorex?.native;
  if (!n) throw new Error("QoreX not found. Install the QoreX browser extension and switch it to testnet.");
  return n;
}

export async function connectQorex(): Promise<string> {
  const n = qorexNative();
  // Adapter path when the build advertises signAndBroadcast; otherwise the plain
  // enable() call, because message signing is all this console needs from the wallet.
  if (hasQorexSignAndBroadcast(n)) await connectProvider({ chainId: CHAIN_ID, provider: n });
  else await n.enable(CHAIN_ID);
  // QoreX exposes Keplr's getKey; accept the other common shapes too.
  const key =
    (await n.getKey?.(CHAIN_ID)) ??
    (await n.getAccounts?.())?.[0] ??
    (await n.getAccount?.(CHAIN_ID));
  const addr = key?.bech32Address ?? key?.address ?? key?.bech32 ?? key?.account;
  if (!addr) {
    throw new Error(
      `QoreX connected but returned no account. Methods it exposes: ${Object.keys(n).join(", ") || "none"}. ` +
        "Update the QoreX extension if this persists.",
    );
  }
  return String(addr);
}

/** Message signing. Keplr-compatible (`signArbitrary`); a missing method is reported clearly. */
async function signArbitrary(chainId: string, signer: string, data: string): Promise<unknown> {
  const n = qorexNative();
  if (typeof n.signArbitrary === "function") return n.signArbitrary(chainId, signer, data);
  const root = (window as any).qorex;
  if (typeof root?.signArbitrary === "function") return root.signArbitrary(chainId, signer, data);
  throw new Error(
    `This QoreX build does not expose message signing (signArbitrary). Methods it exposes: ${Object.keys(n).join(", ") || "none"}. ` +
      "Update the QoreX extension (>= 0.3.5) and reload.",
  );
}

export async function api<T = any>(path: string, body?: unknown, base = AGENT): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${base}${path}`, body === undefined ? undefined : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    // offline, DNS, refused — never surface "Failed to fetch" to a person
    throw new Error("Can't reach the agent. Check your connection, then try again.");
  }
  const j = await r.json().catch(() => null as any);
  if (!r.ok) {
    const detail = j && typeof j === "object" ? (j as any).error : null;
    throw new Error(
      detail ??
        (r.status >= 500
          ? `The agent isn't responding (HTTP ${r.status}). It may be restarting — try again in a moment.`
          : `That request was refused (HTTP ${r.status}).`),
    );
  }
  if (j === null) throw new Error("The agent sent an answer that isn't JSON. Check the proxy in front of it.");
  return j as T;
}

/** The agent (or a proxy in front of it) can hand back an error object where a
 *  list belongs. Callers map over the result, so a stray object used to crash
 *  the page — take the empty list instead. */
export function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export interface LedgerView {
  address: string | null;
  count: number;
  entries: { orderHash: string; payee: string; amount: string; at: number; sigHash?: string }[];
}

export interface Status {
  owner: string | null; agent: string; treasury: string; treasuryBalance: string; agentBalance: string;
  kemRegistered: boolean; paused: boolean; nextNonce: number;
  authenticator: { linked: boolean; expiry: number; permissions: string[] } | null;
  limits: { perTx: string; daily: string } | null;
  payees: { address: string; label: string }[];
  llm: boolean;
  alerts: boolean;
  quarantine: { until: number; reason: string; hits: number } | null;
  ledger: string | null;
  evmWindow: { txs: number; blocks: number } | null;
  windowTargets?: string[] | null;
  policy?: { payees: string[]; perTx: string | null; perDay: string | null; expiresAt: string | null; signedBy?: string | null } | null;
}

export function buildOrder(p: { owner: string; agent: string; nonce: number; action: Order["action"]; ttlSec?: number }): Order {
  const now = Math.floor(Date.now() / 1000);
  return {
    v: 1, type: "writ/order", chainId: CHAIN_ID,
    owner: p.owner, agent: p.agent,
    id: randomId(),
    nonce: p.nonce, issuedAt: now, expiresAt: now + (p.ttlSec ?? 300),
    action: p.action,
  };
}

export const payAction = (to: string, qor: string, memo: string, newPayee: boolean): Order["action"] =>
  ({ kind: "pay", to: to.trim(), amount: toUqor(qor), denom: "uqor", memo, ...(newPayee ? { newPayee: true } : {}) });

/** Sign with QoreX, seal to the agent, deliver. Returns the agent's verdict. */
export async function signSealSend(order: Order, onStep: (s: string) => void): Promise<LogEntry> {
  onStep("Waiting for your signature in QoreX…");
  const signature = await signArbitrary(CHAIN_ID, order.owner, signedText(order));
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

export const demoApi = <T = any>(path: string, body?: unknown) => api<T>(path, body, DEMO_AGENT);
