# Sealed Orders — Build Plan

Hard deadline: **2 Dec 2026, 23:59 UTC** (projects lock read-only). Target "done" at **21:30 UTC** to leave buffer.
Work starts ~09:00 UTC. Times are targets; P2 items are cut first if a phase slips.

## Phase 0 — Setup and spikes (09:00–10:30)
- [ ] Repo scaffold: workspaces, `create-qorechain-dapp --template fullstack-web` into `apps/console`, Apache-2.0, `.gitignore`, `.env.example`
- [ ] Create public GitHub repo, install **QoreChain Build** GitHub App, create project page on build.qorechain.io
- [ ] `scripts/agent-init.ts`: agent account, faucet, register ML-DSA-87 → ML-KEM-1024 → card
- [ ] Spikes S1–S5 (TRD §9). **Decision gate at 10:30:** QoreX vs `owner-setup` CLI for admin; on-chain `pqcVerify` vs hash-only anchor
- 👤 *You:* fund owner + agent from faucet, approve QoreX prompts, create repo/project page

## Phase 1 — Protocol + sealed pipeline (10:30–13:00)
- [ ] `packages/protocol`: schema, canonicalise, hash, domain-separated bytes, refusal codes, unit tests
- [ ] Agent: `/inbox`, `/card`, `/status`, steps 1–8, SQLite, SSE log
- [ ] Executor: authenticator link (owner-setup), pay via `MsgExecuteCosmos`, decode executions, kill switch
- **Milestone M1 (13:00):** a sealed+signed order from a script pays on testnet; over-limit is refused by chain

## Phase 2 — Console (13:00–16:00)
- [ ] QoreX connect + status bar (PQ status, limits used, window gauge)
- [ ] Order composer → `signArbitrary` → browser seal → `/inbox`
- [ ] Live log pane (SSE), Town Square feed, kill switch button
- [ ] Attack lab: inject / forge / replay / tamper / overspend
- **Milestone M2 (16:00):** full demo loop works from the browser

## Phase 3 — AI + chain extras (16:00–18:30)
- [ ] LLM open-channel reader (reply/summarise/draftProposal only) — P0
- [ ] NL → order draft — P1
- [ ] `OrderLedger.sol` + Foundry tests + deploy; scoped EVM window on agent; anchoring — P1
- [ ] Trusted payee book — P1
- [ ] Encrypted receipts, fUSD payments, verify page — P2 (cut if late)
- **Milestone M3 (18:30):** feature freeze

## Phase 4 — Polish and proof (18:30–20:30)
- [ ] `npm run e2e` green on testnet; save tx hashes in README
- [ ] UI polish, empty/error states, plain-English refusals
- [ ] README (setup, demo, addresses, credits), `THREAT_MODEL.md`, `AI_USAGE.md`
- [ ] Secret scan; fresh-clone install test

## Phase 5 — Submission assets (20:30–22:30)
- [ ] Cover image 1920×1080
- [ ] Video script (≤3 min) — 👤 *You record* (screen + voice), upload (YouTube unlisted)
- [ ] Fill project page: track, kits/features ticked honestly, testnet addresses, video, cover, `AI_USAGE.md` tick
- [ ] **Submit / final push by 22:30**, buffer to 23:59

## Cut order if behind
1. F15 verify page → 2. F14 fUSD → 3. F13 receipts → 4. F11 NL drafting (keep structured form) → 5. on-chain `pqcVerify` (keep hash anchor) → never cut P0.

## What I need from you
- Faucet funding for owner + agent accounts (100 QOR each/day)
- Approving QoreX prompts during spikes and demo
- An Anthropic API key in `apps/agent/.env` (or we use the rule-based fallback)
- GitHub repo creation + QoreChain Build app install + project page
- Recording the video
