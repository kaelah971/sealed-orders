# Sealed Orders — Product Requirements Document

**Track:** QoreChain Developer Fest "Build Before Q-Day" — Post-Quantum AI Agents
**Also targeting:** Best AI-Native Build (`AI_USAGE.md`), People's Choice, Top-Quality
**Network:** QoreChain testnet `qorechain-diana`
**Status:** Draft v1 — 2 Dec 2026

---

## 1. One-liner

**An AI agent that can read anything but only obeys orders that are sealed to it and signed by its owner with a post-quantum key.**

## 2. Problem

AI agents now hold wallets. They read posts, emails, chats and web pages, and an attacker can hide instructions in any of them. To a language model, "the owner told me to pay" and "a stranger wrote text that looks like the owner" are both just text.

Evidence:

| Fact | Source |
|---|---|
| May 2026: a prompt-injection post made the Grok / Bankr agent send ~$150–200K of tokens | [OECD AI incident](https://oecd.ai/en/incidents/2026-05-04-4a73), [Cointelegraph](https://cointelegraph.com/news/grok-bankr-wallet-free-nft-prompt-injection) |
| ElizaOS agents can be made to send crypto by prompt and memory injection; prompt-based defences fail | [arXiv 2503.16248](https://arxiv.org/html/2503.16248v1) |
| $3.4B stolen in 2025; personal-wallet compromises rose to 44% of stolen value | [Chainalysis via The Block](https://www.theblock.co/news/regulation/2025-12-18-crypto-hack-2025-chainalysis-382477) |
| Harvest-now-decrypt-later: messages and signatures recorded today can be broken after Q-Day | [OpenZeppelin](https://www.openzeppelin.com/news/a-practical-guide-to-quantum-risk-in-blockchain) |

Root cause: **the agent has no authenticated command channel.** Spending limits (what ~40 of the 69 other entries in this track build) reduce damage after the agent is fooled. Nobody fixes *who is allowed to give orders*.

## 3. Solution

Two channels, enforced in code, not in the prompt:

| Channel | Input | Authority |
|---|---|---|
| **Open channel** | Public posts, DMs, web content, anything | Read, summarise, reply, draft a *proposal*. **Cannot move funds. Ever.** |
| **Sealed channel** | Orders encrypted to the agent's QoreChain address (ML-KEM-1024) and signed by the owner's account (hybrid secp256k1 + ML-DSA-87) | Execute, inside on-chain limits |

Defence in depth, four layers:

1. **Seal** — ML-KEM-1024 encryption to the agent's registered key. Order contents (who is paid, why) are private and quantum-safe.
2. **Signature** — the owner signs the order with QoreX; the agent verifies it against the owner's ML-DSA-87 key registered on chain.
3. **Freshness** — nonce, expiry and an order-ID ledger kill replay.
4. **Chain limits** — the agent spends from the owner's smart account through a linked authenticator with per-tx / daily limits and expiry; EVM actions run inside a scoped EVM window (tx count, value, duration, target allowlist). Even a valid order cannot exceed them.

Every executed order is anchored in an on-chain `OrderLedger` contract that re-verifies the owner's ML-DSA-87 signature with the `pqcVerify` precompile — public proof the owner authorised it, with no contents revealed.

## 4. Users

| Persona | Need |
|---|---|
| **Owner** (individual, small business, DAO operator) | Delegate payments / treasury chores to an AI without fearing a single malicious message drains them |
| **Agent operator / developer** | A drop-in pattern: "authenticated command channel" for any wallet-holding agent |
| **Counterparty / auditor** | Verify that a payment was really ordered by the owner, without seeing private details |
| **Attacker** (adversarial persona for the demo) | Tries injection, forgery, replay, tampering, overspend |

## 5. Core user stories

**Owner**
- O1. Connect QoreX, see my address, PQ key status and the agent's status.
- O2. Pair an agent: link its key to my account with spending rules (per-tx, daily, expiry) and open a scoped EVM window.
- O3. Type a plain-English instruction ("pay Ada 5 QOR for the logo"); the AI turns it into a structured order I review before signing.
- O4. Sign the order with QoreX, seal it to the agent, send it. See it execute with an explorer link.
- O5. Keep a trusted payee list; orders to unknown addresses need an explicit confirmation.
- O6. See a live log of everything the agent read and decided, with the reason for each refusal.
- O7. Kill switch: revoke the agent's authenticator / close the EVM window in one click.
- O8. Receive an encrypted receipt for each executed order (if I have published a KEM key).

**Agent**
- A1. Read the open channel and reply helpfully; never execute from it.
- A2. Open sealed envelopes, verify signer, freshness, policy; execute; anchor; report.
- A3. Explain refusals in plain language.

**Public / auditor**
- P1. Look up an order hash in `OrderLedger` and see it was signed by the owner's PQ key at block N.

## 6. Features and priority

| # | Feature | Priority |
|---|---|---|
| F1 | Agent identity: own account, ML-DSA-87 + ML-KEM-1024 keys registered, signed recipient card | P0 |
| F2 | Owner console: QoreX connect, status panel | P0 |
| F3 | Order composer (structured form) + QoreX `signArbitrary` + QoreSeal seal + send | P0 |
| F4 | Agent sealed-channel pipeline: open → verify → freshness → policy → execute | P0 |
| F5 | Smart-account authenticator link with spending rules; payments via `MsgExecuteCosmos` | P0 |
| F6 | Open channel ("Town Square" feed) + LLM reader that cannot act | P0 |
| F7 | Live agent log (SSE) with verdict per message | P0 |
| F8 | Attack panel: inject, forge, replay, tamper, overspend — one click each | P0 |
| F9 | Kill switch (revoke authenticator, close window) | P0 |
| F10 | Scoped EVM window + `OrderLedger` anchoring with `pqcVerify` | P1 |
| F11 | Natural-language → order drafting by the LLM (owner still confirms + signs) | P1 |
| F12 | Trusted payee book (anti address-poisoning) | P1 |
| F13 | Encrypted receipts back to owner (ML-KEM) | P2 |
| F14 | fUSD (ERC-20) payments via `MsgExecuteEVM` with `allowed_evm_calls` | P2 |
| F15 | Public verify page (order hash → on-chain proof) | P2 |

P0 = must ship. P1 = should ship. P2 = only if time remains.

## 7. Non-goals

- Mainnet (abstract accounts and precompiles are testnet-only).
- A general-purpose agent framework; we ship one agent and a reusable protocol package.
- Custody of the owner's keys. The owner's account keys stay in QoreX.

## 8. Success criteria

**For judges (maps to rubric)**

| Rubric | Weight | How we score |
|---|---|---|
| Works as described | 25% | Every attack in the video is a real testnet run with tx links; README steps reproduce it |
| QoreChain tech usage | 25% | QoreSeal ML-KEM, QoreSign hybrid + `verifyMessageWithChain`, abstract-account authenticator + spending rules, scoped EVM window, `pqcVerify`/`pqcKeyStatus`, QoreX |
| PQ correctness & security | 20% | No classical-only trust path; threat model doc; possession-proven checks; domain-separated messages |
| Originality | 15% | Only entry securing the *command channel* rather than the spend limit |
| Clarity / UX / docs | 15% | Two-pane console, plain-English verdicts, PRD/TRD/architecture in repo |

**Demo must show:** 5 refusals (injection, forgery, replay, tamper, over-limit) and 1 success, all on testnet, under 3 minutes.

## 9. Risks

| Risk | Mitigation |
|---|---|
| QoreX `signAndBroadcast` refuses owner-side admin messages (link authenticator, rules, window) | `owner-setup` CLI using a dedicated testnet owner mnemonic; documented honestly |
| QoreX `signArbitrary` output format unclear for on-chain `pqcVerify` | Off-chain `verifyMessageWithChain` is the authority; `OrderLedger` anchoring degrades to hash + agent attestation |
| SDK version drift (`spendingRule` vs `spendingRules`) | Spike first hour; pin versions |
| LLM API key unavailable | Rule-based parser fallback; LLM never on the authorisation path anyway |
| Testnet flakiness | Pre-record the video once it works; keep tx hashes in README |

## 10. Submission deliverables

Public repo (Apache-2.0), README, `AI_USAGE.md`, `docs/` (PRD, TRD, ARCHITECTURE, THREAT_MODEL), 16:9 cover ≥1200×675, ≤3-min video, testnet addresses (owner, agent, OrderLedger), QoreChain Build GitHub App installed, no secrets.
