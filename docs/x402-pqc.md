# Writ as the post-quantum authorization layer for x402 and ERC-8004

Two standards are becoming the way agents pay and prove things: **x402** (an HTTP-native payment
standard) and **ERC-8004** (identity, reputation and validation registries for agents). Both are
built on classical signatures. Neither has an answer for the day secp256k1 stops being a secret.

Writ already produces the artifact they are missing: an order that one owner signed with a hybrid
key, sealed to one agent, capped by the chain. This note maps it onto both, so the pairing is a
protocol change rather than a rewrite.

## x402 in one paragraph

A server answers `402 Payment Required` with a list of accepted terms. The client signs a payment
payload and retries with an `X-PAYMENT` header. A facilitator verifies the payload, settles it, and
returns the receipt. Today that payload is authorised by a classical signature (an EIP-3009
`transferWithAuthorization`, or a permit) — valid today, forgeable after Q-day, and replayable if
the nonce handling is wrong.

## What Writ adds

The payload is no longer "a signature over an amount". It is a **sealed order**: the owner's
secp256k1 + ML-DSA-87 signature over a canonical order, encrypted to that one agent with
ML-KEM-1024, with the amount inside the chain's spending rules.

```http
GET /weather HTTP/1.1
X-PAYMENT: base64url({
  "x402Version": 1,
  "scheme": "writ-sealed-order",
  "network": "qorechain-diana",
  "order": {
    "owner": "qor1a8l5cm…pe6lam",
    "agent": "qor1r95jrc…u5twyu",
    "payee": "qor1cgjl4z…2pc0",
    "amountUqor": "200000",
    "nonce": 12,
    "expiresAt": "2026-12-03T12:00:00Z"
  },
  "seal": "ML-KEM-1024 ciphertext, base64",
  "signature": {
    "secp256k1": "0x…",
    "mlDsa87": "0x…"
  }
})
```

The facilitator's check becomes five steps instead of two:

1. decrypt the seal with the agent's ML-KEM-1024 key (only that agent can);
2. rebuild the canonical order text and verify **both** signatures against the owner's keys on chain;
3. reject a nonce seen before, an order older than `expiresAt`, or an amount above the cap;
4. submit the payment and the receipt through the agent's linked authenticator;
5. return the receipt hash, which is already an ERC-8004 validation record (below).

Steps 1–4 are what `apps/agent` already does for chat; a facilitator is the same pipeline with a
different envelope. The order never travels in the clear, so an observer cannot even price it.

## Dropping the classical half

When QoreChain closes the classical path for an account (`allow_classical_fallback = false`, already
the default on the live networks), step 2 degrades to ML-DSA-87 alone. Nothing in the x402 payload
has to change — the `secp256k1` field simply stops being required. That is what crypto-agility looks
like when it is designed in: the protocol outlives the key.

## ERC-8004 mapping

| ERC-8004 registry | What Writ puts there |
|---|---|
| Identity | the agent's address + its registered ML-DSA-87 / ML-KEM-1024 keys and the block they were registered at |
| Reputation | executed orders, refusals by code, and the settlement history — signed, not self-reported |
| Validation | one record per receipt: order hash, transaction hash, EVM receipt hash, verifier |

A validation record that anyone can check in 2035 is the point of the receipt bundle
(`tools/verify-receipt.mjs`): it carries the claim, a digest over it, and the transaction — enough to
re-verify without trusting our dashboard, our server, or this repository.

## It runs

`tools/x402-facilitator.mjs` is a working facilitator. It does not re-implement verification — it
forwards the envelope to the agent's `/inbox`, which is the same eleven-check pipeline a chat
message goes through, and maps the verdict onto x402:

```console
$ node tools/x402-facilitator.mjs --port 4020 --agent https://sealed-agent.paywiththence.cv

$ curl -i localhost:4020/weather
HTTP/1.1 402 Payment Required
www-authenticate: x402 realm="writ"

$ curl -s localhost:4020/weather -H "X-PAYMENT: $(printf '{"envelope":"not-a-real-envelope"}' | base64)"
{"x402Version":1,"scheme":"writ-sealed-order","verdict":"REFUSED","code":"NOT_SEALED",
 "reason":"Not a sealed order. Open-channel text can never move funds.","txHash":null}
```

`EXECUTED` becomes `200` with the receipt in `X-PAYMENT-RESPONSE`; anything else becomes `402` with
the refusal code and the reason the agent gave. One verifier, two front doors — and the refusal above
is the live agent's answer, not a mock.
