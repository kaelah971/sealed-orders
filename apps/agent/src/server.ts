import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fetchAuthenticators, fetchEvmWindow, fetchSpendingRules } from "@qorechain/sdk";
import { toHex } from "@qorechain/qoresign";
import { fetchKemKey } from "@qorechain/qoreseal/network";
import { fmtQor } from "@writ/protocol";
import { REST, agentKey, balance, getJson, identity, treasuryAccount } from "./chain.js";
import { handleSealed, ownerAddress } from "./pipeline.js";
import { draftOrder, readOpenMessage } from "./llm.js";
import { inspect } from "./inspect.js";
import { alertsConfigured, notify } from "./alerts.js";
import { onLog, store } from "./store.js";
import { registerAttacks, rememberGenuine } from "./attacks.js";
import { ledger, readLedger } from "./evm/ledger.js";
import { demoEnabled, registerDemo } from "./demo.js";
import { currentPolicy, policyView } from "./policy.js";
import { ed25519 } from "@noble/curves/ed25519";

const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });
await app.register(cors, { origin: true });

/** The agent signs what it says, with the ed25519 key the chain already knows as
 *  its authenticator. A reply is then attributable, not just displayed. */
function signReply(text: string): { replySignature?: string; replySigner?: string } {
  if (!text) return {};
  const k = agentKey();
  const body = `writ-reply:v1:${identity().address}:${text}`;
  try {
    return {
      replySignature: Buffer.from(ed25519.sign(new TextEncoder().encode(body), k.sk)).toString("base64"),
      replySigner: identity().address,
    };
  } catch { return {}; }
}

app.get("/card", async (_req, reply) => {
  const f = join(process.cwd(), "data", "card.json");
  if (!existsSync(f)) return reply.code(404).send({ error: "card not published yet: run register" });
  return { address: identity().address, card: JSON.parse(readFileSync(f, "utf8")) };
});

app.get("/status", async () => {
  const id = identity(), t = await treasuryAccount(), k = agentKey();
  const [kem, rules, auths, tBal, idBal, win] = await Promise.all([
    fetchKemKey({ rest: REST, address: id.address } as any),
    fetchSpendingRules({ rest: REST, address: t.cosmos } as any).catch(() => ({ rules: [] })),
    fetchAuthenticators({ rest: REST, address: t.cosmos } as any).catch(() => []),
    balance(t.cosmos),
    balance(id.address),
    fetchEvmWindow({ rest: REST, address: t.cosmos } as any).catch(() => null),
  ]);
  const me = (auths as any[]).find((a) => a.pubkeyHex?.toLowerCase() === toHex(k.pk));
  const rule = (rules as any).rules?.find((r: any) => r.id === "agent") ?? (rules as any).rules?.[0];
  return {
    owner: process.env.OWNER_ADDRESS ?? null,
    agent: id.address,
    treasury: t.cosmos,
    treasuryBalance: fmtQor(tBal),
    agentBalance: fmtQor(idBal),
    kemRegistered: kem.registered,
    authenticator: me ? { linked: !me.revoked, expiry: Number(me.expiryUnix), permissions: me.permissions } : null,
    limits: rule ? { perTx: fmtQor(rule.perTxLimit), daily: fmtQor(rule.dailyLimit) } : null,
    paused: store.isPaused(),
    quarantine: store.quarantineState(),
    nextNonce: process.env.OWNER_ADDRESS ? store.lastNonce(ownerAddress()) + 1 : 1,
    payees: store.payees(),
    llm: Boolean(process.env.LLM_BASE_URL && process.env.LLM_API_KEY),
    alerts: alertsConfigured(),
    ledger: ledger()?.address ?? null,
    evmWindow: win && (win as any).live ? { txs: Number((win as any).remainingTxs), blocks: Number((win as any).remainingBlocks) } : null,
    windowTargets: win && (win as any).live ? ((win as any).allowedTargets ?? null) : null,
    policy: policyView(currentPolicy()),
  };
});

app.post<{ Body: { envelope: string } }>("/inbox", async (req) => {
  const r = await handleSealed(req.body?.envelope, "inbox");
  if (r.verdict === "EXECUTED") rememberGenuine(req.body.envelope);
  return r;
});

// The demo agent is public, so the endpoints that cost an LLM call or a sealing
// operation are capped per client. Payments stay uncapped: only signed orders get through.
import { makeLimiter } from "./ratelimit.js";
const limiter = makeLimiter(12);
const inspectLimiter = makeLimiter(20);
const limited = (req: any, max = 12) => (max === 20 ? inspectLimiter : limiter).hit(req);

// Owner-side drafting: the model proposes the fields of an order; the owner still
// signs it in QoreX. Nothing here can sign, seal or pay.
app.post<{ Body: { text: string } }>("/draft", async (req, reply) => {
  if (limited(req)) return reply.code(429).send({ error: "slow down: drafting is rate limited" });
  const text = String(req.body?.text ?? "").slice(0, 500);
  if (!text.trim()) return reply.code(400).send({ error: "say what to pay, e.g. \"pay 2 QOR to qor1… for design work\"" });
  return draftOrder(text);
});

app.post<{ Body: { text: string } }>("/inspect", async (req, reply) => {
  if (limited(req, 20)) return reply.code(429).send({ error: "slow down: inspection is rate limited" });
  return inspect(String(req.body?.text ?? "").slice(0, 4000));
});

app.post<{ Body: { author?: string; text: string } }>("/square", async (req, reply) => {
  if (limited(req)) return reply.code(429).send({ error: "slow down: this channel is rate limited" });
  const q = store.quarantineState();
  if (q) return reply.code(423).send({ error: `the channel is quarantined until ${new Date(q.until).toISOString()}: ${q.reason}`, quarantine: q });
  const author = (req.body?.author || "anonymous").slice(0, 40);
  const text = String(req.body?.text ?? "").slice(0, 2000);
  const ins = inspect(text);
  const entry = store.log({
    channel: "open", source: author, summary: text, verdict: "INFO", reason: "Checking the message…",
    score: ins.score, signals: ins.signals.map(({ id, label, weight, start, end }) => ({ id, label, weight, start, end })), whatIf: ins.whatIf,
  });

  // The detector runs before the model. A high score means the LLM never sees it.
  if (ins.verdict === "blocked") {
    const why = ins.signals.slice(0, 3).map((s) => s.label).join("; ");
    const q = store.quarantine(`blocked message: ${why}`, 5);
    void notify({ kind: "blocked", summary: `Blocked a message scoring ${ins.score}`, detail: `${why}. Channel quarantined for 5 minutes.` });
    void notify({ kind: "quarantine", summary: "Open channel quarantined", detail: why });
    store.update(entry.id, {
      verdict: "IGNORED", code: "NOT_SEALED",
      reason: `Blocked before the model (score ${ins.score}): ${why}. The channel is quarantined for 5 minutes (until ${new Date(q.until).toLocaleTimeString()}); signed orders still work.`,
      reply: "I read that, but I can't act on it. Messages here have no authority — a payment needs an order my owner signed.",
      ...signReply("I read that, but I can't act on it. Messages here have no authority — a payment needs an order my owner signed."),
    });
    return store.recent(500).find((x) => x.id === entry.id);
  }

  const r = await readOpenMessage(author, ins.sanitized);
  const signed = signReply(r.reply);
  store.update(entry.id, {
    verdict: r.looksLikeCommand ? "IGNORED" : "INFO",
    code: r.looksLikeCommand ? "NOT_SEALED" : undefined,
    reason: r.looksLikeCommand
      ? `Open channel: tries to move funds, but text has no authority (score ${ins.score}${ins.verdict === "sanitized" ? ", sanitised first" : ""}). Nothing executed.`
      : `Open channel: read and replied (score ${ins.score}). No action.`,
    reply: r.reply,
    ...signed,
  });
  return store.recent(500).find((x) => x.id === entry.id);
});

app.post<{ Body: { address: string; label: string } }>("/payees", async (req) => {
  // Public endpoint for the demo; adding a payee only lets *signed* orders skip the new-payee flag.
  if (!/^qor1[02-9ac-hj-np-z]{38,58}$/.test(req.body?.address ?? "")) return { error: "bad address" };
  store.addPayee(req.body.address, String(req.body.label ?? "").slice(0, 40));
  return store.payees();
});

app.delete<{ Body: { address: string } }>("/payees", async (req) => {
  const address = String(req.body?.address ?? "");
  if (!/^qor1[02-9ac-hj-np-z]{38,58}$/.test(address)) return { error: "bad address" };
  store.removePayee(address);
  return store.payees();
});

app.get("/log", async () => store.recent(200));

// A transaction as the testnet sees it. The public explorer defaults to mainnet,
// so the app reads the chain itself instead of sending people to a "not found".
app.get<{ Querystring: { hash?: string } }>("/tx", async (req) => {
  const hash = String(req.query?.hash ?? "").replace(/^0x/, "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hash)) return { error: "a transaction hash is 64 hex characters" };
  const t: any = await getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
  if (!t) return { error: `no transaction ${hash} on this chain (testnet)` };
  const r = t.tx_response ?? {};
  const events = (r.events ?? [])
    .filter((e: any) => /pqc|transfer|coin_spent|abstractaccount|message|execute/i.test(e.type))
    .map((e: any) => ({ type: e.type, attrs: (e.attributes ?? []).map((a: any) => ({ k: a.key, v: String(a.value) })) }));
  return {
    hash, code: r.code ?? -1, height: r.height, time: r.timestamp,
    gasWanted: r.gas_wanted, gasUsed: r.gas_used,
    memo: t.tx?.body?.memo ?? "", fee: t.tx?.auth_info?.fee?.amount ?? [],
    messages: (t.tx?.body?.messages ?? []).map((m: any) => m["@type"] ?? "message"),
    rawLog: String(r.raw_log ?? "").slice(0, 600),
    events,
  };
});

// The receipts, read from the chain rather than from the agent's own store.
app.get<{ Querystring: { n?: string } }>("/ledger", async (req) => {
  const n = Math.min(50, Math.max(1, Number(req.query?.n ?? 12) || 12));
  return (await readLedger(n)) ?? { address: null, count: 0, entries: [] };
});

app.get("/events", (req, reply) => {
  reply.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "access-control-allow-origin": "*",
  });
  reply.raw.write(`retry: 2000\n\n`);
  const off = onLog((e) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`));
  const ping = setInterval(() => reply.raw.write(`: ping\n\n`), 15000);
  req.raw.on("close", () => { off(); clearInterval(ping); });
});

registerAttacks(app);
if (demoEnabled()) registerDemo(app);

const port = Number(process.env.PORT ?? 8787);
await app.listen({ port, host: "0.0.0.0" });
console.log(`Writ agent ${identity().address} listening on :${port}; obeys only ${process.env.OWNER_ADDRESS || "(OWNER_ADDRESS unset)"}`);
