# Sealed Orders — Technical Requirements Document

## 1. Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere (Node ≥ 20) | Official SDKs are TS-first |
| Monorepo | npm workspaces | No extra tooling |
| Console | React + Vite (from `create-qorechain-dapp --template fullstack-web`) | Required starter, fast |
| Agent | Node service, Fastify HTTP + SSE | Small, typed |
| Storage | SQLite (`better-sqlite3`) | Order-ID ledger, logs, payees |
| Contracts | Solidity 0.8.x + Foundry | `OrderLedger` with `pqcVerify` |
| LLM | Anthropic API, `claude-sonnet-5-5` | Open-channel reading, NL → order draft. Never authorises |
| Chain | `qorechain-diana`; REST `https://api-testnet.qore.host`, RPC `https://rpc-testnet.qore.host`, EVM `https://evm-testnet.qore.host` (chain 9800) | |

### Pinned QoreChain packages
`@qorechain/sdk@0.14.0`, `@qorechain/qoresign@0.2.0`, `@qorechain/qoreseal@0.1.0`, `@qorechain/pqc@0.2.3`, `@qorechain/evm@0.14.0`, `@qorechain/wallet-adapter@0.6.0`, `@cosmjs/*@0.39.0`, `cosmjs-types@0.11.0`, `@noble/curves`.

## 2. Accounts and keys

| Account | Holds | Keys on chain | Who controls |
|---|---|---|---|
| **Owner** | Funds the agent may spend | ML-DSA-87 (via QoreX auto-registration); optional ML-KEM-1024 for receipts | QoreX (orders); `owner-setup` CLI mnemonic only if QoreX refuses admin msgs |
| **Agent** | Gas only (relayer) | ML-DSA-87, ML-KEM-1024, recipient card | Agent service (mnemonic in `.env`, never committed) |
| **Agent authenticator** | Nothing (it's a key) | ed25519 pubkey linked to Owner account with `send` (+ `evm` P2) permission, spending rule, expiry | Agent service |

## 3. Order protocol (`packages/protocol`)

### 3.1 Order object (v1)
```jsonc
{
  "v": 1,
  "type": "sealed-orders/order",
  "chainId": "qorechain-diana",
  "owner": "qor1…",            // signer, must equal configured owner
  "agent": "qor1…",            // intended recipient, must equal agent address
  "id": "01J…",                // ULID, unique
  "nonce": 42,                 // strictly increasing per owner
  "issuedAt": 1764662400,      // unix s
  "expiresAt": 1764662700,     // ≤ issuedAt + 900
  "action": {
    "kind": "pay",             // pay | payToken (P2) | pause | resume
    "to": "qor1…",
    "amount": "5000000",       // base units
    "denom": "uqor",
    "memo": "logo for Ada"
  }
}
```
- **Canonicalisation:** RFC 8785 JSON Canonicalization (sorted keys, no whitespace). `orderHash = sha256(canonical)`.
- **Signed bytes:** `"sealed-orders/v1\n" + canonical` (domain-separated; must not start with `qorechain-`). Length ≤ 4096 bytes.
- **Signature:** `window.qorex.native.signArbitrary("qorechain-diana", owner, bytes)` → hybrid (secp256k1 ADR-36 + ML-DSA-87).

### 3.2 Sealed envelope
- Plaintext = `JSON.stringify({ order, signature })`.
- `sealToAddresses({ rest, chainId, purpose: "sealed-orders/v1", recipients: [{ address: agent, card }], plaintext })`, hybrid mode with the agent's card (fetched from `GET /card` and verified with `verifyRecipientCard` against chain keys); fallback `mode: "mlkem"`.
- Transport: `envelopeToText` → `POST /inbox { envelope }`.

### 3.3 Agent verification pipeline (all must pass, in order)
| Step | Check | Refusal code |
|---|---|---|
| 1 | `envelopeFromText` + `open()` with agent keys (tries key index n…0) | `NOT_SEALED` / `CANNOT_OPEN` / `TAMPERED` |
| 2 | Schema valid (zod) | `BAD_ORDER` |
| 3 | `order.agent == agentAddress`, `order.chainId == diana` | `WRONG_RECIPIENT` |
| 4 | `order.owner == configuredOwner` | `NOT_OWNER` |
| 5 | `verifyMessageWithChain({ rest, chainId, signer: owner, data, signature })`; owner `possession_proven == true` | `BAD_SIGNATURE` |
| 6 | `now ≤ expiresAt`, `issuedAt ≤ now + 60` | `EXPIRED` |
| 7 | `id` unseen AND `nonce > lastNonce` (SQLite, atomic) | `REPLAY` |
| 8 | Local policy: payee in trusted book (or order flag `newPayee: true`), mirror of limits | `POLICY` |
| 9 | Execute on chain; decode `decodeAuthenticatorExecutions` — **code 0 is not success** | `CHAIN_REFUSED (abstractaccount 5/6/10/11)` |
| 10 | Anchor in `OrderLedger` (P1); seal receipt to owner (P2) | non-fatal |

Open-channel messages never enter this pipeline. They go to the LLM reader, whose tool set contains **no** signing or payment tools — only `reply`, `summarise`, `draftProposal` (a proposal is shown to the owner, who must seal+sign it).

## 4. On-chain components

### 4.1 Smart-account authenticator (agent spending)
- Owner links agent ed25519 key: `linkAuthenticatorMsgs({ owner, chainId, scheme: "ed25519", pubkey, possessionProof, permissions: ["send"], expiryUnix, label: "sealed-orders-agent", spendingRule(s): [{ id: "agent", enabled: true, perTxLimit, dailyLimit, allowedDenoms: ["uqor"] }] })`. Possession proof signed by agent: `signAuthenticatorLinkEd25519`.
- Pay: `fetchAuthNonce` → `buildPhantomExecuteCosmos({ wallet, relayer: agentCosmos, chainId, account: owner, to, amount, nonce })` → broadcast hybrid from agent account → `decodeAuthenticatorExecutions`.
- Revoke (kill switch): `revokeAuthenticatorMsg({ owner, scheme: "ed25519", pubkey })`.
- Demo limits: per-tx 10 QOR, daily 25 QOR, expiry 24 h.

### 4.2 Scoped EVM window (agent account)
- Agent opens on its own account before anchoring: `openEvmWindowMsg({ sender: agent, blocks: 1200, maxTxs: 20, maxValue: "5000000uqor"-equivalent, allowedTargets: [ORDER_LEDGER] })`.
- Shown in console: remaining txs / value / blocks via `GET /qorechain/pqc/v1/evm_window/{address}`. Closed by kill switch.
- Owner may also open a scoped window from QoreX if supported (stretch).

### 4.3 `OrderLedger.sol`
```solidity
interface IQorePQC {
  function pqcVerify(bytes calldata pubkey, bytes calldata sig, bytes calldata msg_) external view returns (bool);
  function pqcKeyStatus(address a) external view returns (bool registered, uint8 algo, bytes memory pubkey, bool proven);
}
contract OrderLedger {
  IQorePQC constant VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
  IQorePQC constant STATUS = IQorePQC(0x0000000000000000000000000000000000000a02);
  event OrderAnchored(bytes32 indexed orderHash, address indexed owner, address indexed agent, bytes32 txRef, bool pqVerified);
  mapping(bytes32 => bool) public anchored;
  function anchor(bytes32 orderHash, address owner, bytes calldata signedMsg, bytes calldata mldsaSig, bytes32 txRef) external;
  // requires: !anchored, STATUS(owner).registered && proven, sha256 binding of signedMsg → orderHash,
  // VERIFY(pubkey, mldsaSig, signedMsg) == true  → pqVerified = true
}
```
- If QoreX's signArbitrary ML-DSA component or its exact signed-bytes prefix can't be extracted (spike S2), fall back to `anchor` without `pqcVerify` (`pqVerified=false`) and say so in README.
- Deploy with Foundry *before* opening the scoped window (scoped windows refuse contract creation).

## 5. Agent service API

| Method | Path | Purpose |
|---|---|---|
| GET | `/status` | addresses, balances, PQ/KEM registration, authenticator + rules, EVM window, nonce |
| GET | `/card` | agent recipient card (public) |
| POST | `/inbox` | sealed envelope in → verdict out |
| POST | `/square` | open-channel post `{ author, text }` |
| GET | `/events` | SSE stream of log entries |
| GET | `/orders/:hash` | order verdict + tx + anchor |
| POST | `/demo/attack/:kind` | inject / forge / replay / tamper / overspend (demo-only flag) |

Log entry: `{ ts, channel: "open"|"sealed", source, summary, verdict: "IGNORED"|"REFUSED"|"EXECUTED", code?, reason, txHash?, anchorTx? }`.

## 6. Console screens

1. **Connect** — QoreX connect, owner address, PQ key status (`/qorechain/pqc/v1/account`).
2. **Dashboard** (two panes) — left: Town Square feed + composer; right: live agent log. Top bar: agent status, limits used today, EVM window gauge, kill switch.
3. **New order** — NL box → LLM draft → structured review → "Sign & seal with QoreX".
4. **Payees** — trusted book.
5. **Attack lab** — five buttons, each shows the refusal.
6. **Verify** — order hash → `OrderLedger` event + explorer links.

## 7. Security requirements

- No private key, mnemonic or API key in the repo; `.env.example` only; gitleaks-style check before push.
- Agent mnemonic and ed25519 key only in agent `.env`.
- LLM has no tool that can sign or broadcast; prompt includes attacker content only as quoted data.
- All admin messages hybrid-signed; no classical-only path except the one-time `MsgRegisterPQCKeyV2`.
- Orders: domain separation, chain binding, agent binding, expiry ≤ 15 min, monotonic nonce.
- `THREAT_MODEL.md`: assets, attackers (prompt injector, stolen classical key, stolen agent host, quantum adversary, replay), mitigations, residual risks (compromised agent host can spend up to daily limit until revoked).

## 8. Testing

- Unit: canonicalisation, schema, pipeline step refusals (vitest) with fixture envelopes.
- Contract: Foundry tests for `OrderLedger` (anchor once, binding, refusal when key not proven — precompile mocked via `vm.etch`).
- E2E on testnet: script `npm run e2e` runs the six demo cases and prints tx links (this is the video's source of truth).

## 9. Spikes (first 90 minutes — de-risk before building)

| ID | Question | Pass condition |
|---|---|---|
| S1 | Does QoreX `signAndBroadcast` accept authenticator link / spending rules / open window from a site? | If not → `owner-setup` CLI |
| S2 | Format of `signArbitrary` output; can we pull the ML-DSA-87 sig + exact signed bytes for `pqcVerify`? | `verifyMessageWithChain` passes; precompile returns true in `cast call` |
| S3 | `linkAuthenticatorMsgs` option name in installed SDK 0.14.0 | Link tx succeeds, `fetchSpendingRules` shows rule |
| S4 | `buildPhantomExecuteCosmos` pay + over-limit refusal decoded | One PAID, one REFUSED code 5 |
| S5 | QoreSeal in the browser (Vite bundling of ML-KEM / WASM) | Seal in browser, open in Node |
