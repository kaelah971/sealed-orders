#!/usr/bin/env node
// A minimal x402 facilitator that settles payments with a Writ sealed order.
//
//   node tools/x402-facilitator.mjs --port 4020 --agent https://sealed-agent.paywiththence.cv
//
// A client pays for a resource by sending the sealed order as its X-PAYMENT header:
//
//   curl -i localhost:4020/weather -H 'X-PAYMENT: <base64 of {"envelope":"..."}>'
//
// The facilitator does NOT re-implement verification. It hands the envelope to the
// agent's /inbox — the same eleven checks a chat message goes through — and maps the
// verdict onto x402: 200 with X-PAYMENT-RESPONSE on EXECUTED, 402 with a refusal code
// otherwise. That is the point: one verifier, two front doors.

import { createServer } from "node:http";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const PORT = Number(arg("port", 4020));
const AGENT = arg("agent", "https://sealed-agent.paywiththence.cv").replace(/\/+$/, "");
const RESOURCE = arg("resource", "/weather");

const b64 = (s) => Buffer.from(s, "base64").toString("utf8");
const j = (o) => JSON.stringify(o);

/** The header carries a JSON payload. Accept both the x402 shape
 *  ({ scheme, order, seal, signature }) and the simplest form ({ envelope }). */
function readPayment(header) {
  if (!header) return { error: "missing X-PAYMENT header" };
  let payload;
  try {
    payload = JSON.parse(b64(header));
  } catch {
    return { error: "X-PAYMENT is not base64 JSON" };
  }
  const envelope = payload.envelope ?? payload.seal ?? payload.payload;
  if (typeof envelope !== "string" || !envelope.trim()) {
    return { error: "X-PAYMENT has no envelope — a sealed order is required" };
  }
  if (payload.scheme && payload.scheme !== "writ-sealed-order") {
    return { error: `unsupported scheme ${payload.scheme}` };
  }
  return { payload, envelope };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(j({ ok: true, agent: AGENT }));
  }

  if (url.pathname !== RESOURCE) {
    res.writeHead(404, { "content-type": "application/json" });
    return res.end(j({ error: "not found" }));
  }

  const payment = readPayment(req.headers["x-payment"]);
  if (payment.error) {
    console.log(`  402  ${payment.error}`);
    res.writeHead(402, { "content-type": "application/json", "www-authenticate": 'x402 realm="writ"' });
    return res.end(j({ x402Version: 1, accepts: [{ scheme: "writ-sealed-order", network: "qorechain-diana" }], error: payment.error }));
  }

  let entry;
  try {
    const r = await fetch(`${AGENT}/inbox`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: j({ envelope: payment.envelope }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await r.json().catch(() => null);
    if (!r.ok || !body) {
      console.log(`  502  agent answered ${r.status}`);
      res.writeHead(502, { "content-type": "application/json" });
      return res.end(j({ error: `the agent answered ${r.status}` }));
    }
    entry = body;
  } catch (e) {
    console.log(`  502  agent unreachable: ${e.message}`);
    res.writeHead(502, { "content-type": "application/json" });
    return res.end(j({ error: "the agent is not reachable" }));
  }

  const executed = entry.verdict === "EXECUTED";
  const receipt = {
    x402Version: 1,
    scheme: "writ-sealed-order",
    network: "qorechain-diana",
    verdict: entry.verdict,
    code: entry.code ?? null,
    reason: entry.reason ?? null,
    txHash: entry.txHash ?? null,
    evmReceipt: entry.evmHash ?? null,
    pqReceipt: !!entry.receipt,
    orderId: entry.id,
    at: new Date(entry.ts).toISOString(),
  };

  if (!executed) {
    console.log(`  402  ${entry.verdict}${entry.code ? " · " + entry.code : ""} — ${String(entry.reason ?? "").slice(0, 70)}`);
    res.writeHead(402, {
      "content-type": "application/json",
      "x-payment-response": Buffer.from(j(receipt)).toString("base64"),
    });
    return res.end(j(receipt));
  }

  console.log(`  200  paid · ${entry.txHash ?? "no tx"}`);
  res.writeHead(200, {
    "content-type": "application/json",
    "x-payment-response": Buffer.from(j(receipt)).toString("base64"),
  });
  res.end(j({ resource: RESOURCE, paid: true, receipt }));
});

server.listen(PORT, () => {
  console.log(`x402 facilitator on :${PORT}  →  ${AGENT}/inbox   (resource ${RESOURCE})`);
  console.log(`try: curl -i localhost:${PORT}${RESOURCE} -H 'X-PAYMENT: '$(printf '{"envelope":"<a sealed order>"}' | base64)`);
});
