// Judge sandbox. A separate agent process with its own owner, treasury and ledger,
// so a visitor can run a real sealed order without installing a wallet.
// The owner's key lives on this server (testnet only) and the route is rate limited.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { addressFromPublicKey, deriveCanonicalPqKey, deriveClassicalKey, signMessage } from "@qorechain/qoresign";
import { envelopeToText } from "@qorechain/qoreseal";
import { sealToAddresses } from "@qorechain/qoreseal/network";
import { CHAIN_ID, SEAL_PURPOSE, signedText, toUqor, type Order } from "@sealed-orders/protocol";
import { REST, identity } from "./chain.js";
import { handleSealed } from "./pipeline.js";
import { rememberGenuine } from "./attacks.js";
import { store } from "./store.js";

const hits = new Map<string, number[]>();
function limited(ip: string, max = 6, windowMs = 60_000): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > max;
}

export function demoEnabled(): boolean {
  return process.env.DEMO_MODE === "true" && Boolean(process.env.DEMO_OWNER_MNEMONIC);
}

function owner() {
  const mnemonic = process.env.DEMO_OWNER_MNEMONIC!;
  const classical = deriveClassicalKey({ mnemonic });
  const address = addressFromPublicKey(classical.publicKey, "secp256k1").bech32;
  return { mnemonic, classical, address, pq: deriveCanonicalPqKey({ mnemonic, address }) };
}

async function seal(order: Order, signature: unknown): Promise<string> {
  const card = JSON.parse(readFileSync(join(process.cwd(), "data", "card.json"), "utf8"));
  const env = await sealToAddresses({
    rest: REST, chainId: CHAIN_ID, purpose: SEAL_PURPOSE,
    recipients: [{ address: identity().address, card }],
    plaintext: new TextEncoder().encode(JSON.stringify({ order, signature })),
  } as any);
  return envelopeToText(env);
}

/** Build, sign and deliver one order from the sandbox owner. */
export async function runDemoOrder(): Promise<ReturnType<typeof handleSealed> extends Promise<infer T> ? T : never> {
  const o = owner();
  const now = Math.floor(Date.now() / 1000);
  const order: Order = {
    v: 1, type: "sealed-orders/order", chainId: CHAIN_ID,
    owner: o.address, agent: identity().address,
    id: `demo-${now}-${Math.random().toString(36).slice(2, 8)}`,
    nonce: store.lastNonce(o.address) + 1,
    issuedAt: now, expiresAt: now + 300,
    action: { kind: "pay", to: o.address, amount: toUqor("0.2"), denom: "uqor", memo: "sandbox demo order", newPayee: true },
  };
  const signature = signMessage({ chainId: CHAIN_ID, signer: o.address, data: signedText(order), classicalKey: o.classical as any, pqKey: { secretKey: o.pq.secretKey } as any });
  const envelope = await seal(order, signature);
  const entry: any = await handleSealed(envelope, "judge demo (sandbox owner)");
  // so the replay and tamper buttons can reuse this genuine envelope
  if (entry?.verdict === "EXECUTED") rememberGenuine(envelope);
  return entry;
}

export function registerDemo(app: FastifyInstance) {
  app.get("/demo/config", async () => ({
    enabled: demoEnabled(),
    owner: process.env.OWNER_ADDRESS ?? null,
    agent: identity().address,
    amount: "0.2",
    nextNonce: demoEnabled() ? store.lastNonce(owner().address) + 1 : null,
  }));

  app.post("/demo/order", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!demoEnabled()) return reply.code(404).send({ error: "sandbox is not enabled on this deployment" });
    if (limited(req.ip)) return reply.code(429).send({ error: "slow down: the sandbox allows 6 orders a minute" });
    try {
      return await runDemoOrder();
    } catch (e: any) {
      return reply.code(500).send({ error: String(e?.message ?? e).slice(0, 200) });
    }
  });
}
