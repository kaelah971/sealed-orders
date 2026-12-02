// Setup CLI for Sealed Orders (testnet only). Never prints key material.
//
//   npm run init-agent -w apps/agent -- init              create agent identity, gas wallet, ed25519 key, treasury
//   npm run init-agent -w apps/agent -- whoami            addresses, balances and key status
//   npm run init-agent -w apps/agent -- register          register ML-DSA-87 (all) + ML-KEM-1024 + card (identity)
//   npm run init-agent -w apps/agent -- link <perTx> <daily> [hours]   treasury links the agent key with limits
//   npm run init-agent -w apps/agent -- rules             what the chain enforces
//   npm run init-agent -w apps/agent -- revoke            treasury revokes the agent key
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { generateMnemonic as bip39 } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import {
  buildRegisterPqcKeyMsg, fetchAuthNonce, fetchAuthenticators, fetchPqcStatus, fetchSpendingRules,
  generateMnemonic, linkAuthenticatorMsgs, revokeAuthenticatorMsg, signAuthenticatorLinkEd25519, signProofOfPossession,
} from "@qorechain/sdk";
import { buildRegisterPqKeyMessage, toHex } from "@qorechain/qoresign";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { buildRegisterKemKeyMessage, signRecipientCard } from "@qorechain/qoreseal";
import { fetchKemKey } from "@qorechain/qoreseal/network";
import { fmtQor, toUqor } from "@sealed-orders/protocol";
import {
  CHAIN_ID, EXPLORER_TX, REST, agentKey, balance, broadcastIdentity, broadcastSdk, gasAccount, identity, treasuryAccount, txEvents,
} from "../chain.js";

const ENV_FILE = join(process.cwd(), ".env");
const DATA = join(process.cwd(), "data");

const cmds: Record<string, (...a: string[]) => Promise<void>> = {
  async init() {
    if (existsSync(ENV_FILE) && /AGENT_MNEMONIC=/.test(readFileSync(ENV_FILE, "utf8"))) {
      console.log("apps/agent/.env already has keys; not overwriting.");
      return;
    }
    const lines = [
      "# Sealed Orders agent keys. QoreChain diana TESTNET ONLY. Never commit. Never fund on mainnet.",
      `AGENT_MNEMONIC="${bip39(wordlist, 256)}"`,
      `GAS_MNEMONIC="${generateMnemonic(256)}"`,
      `TREASURY_MNEMONIC="${generateMnemonic(256)}"`,
      `AGENT_ED25519_KEY=${randomBytes(32).toString("hex")}`,
      "AGENT_KEM_INDEX=0",
      "# The ONLY account whose signed orders the agent obeys (your QoreX address):",
      "OWNER_ADDRESS=",
      "# LLM for the open channel (any OpenAI-compatible API). Examples:",
      "#   DeepSeek:  LLM_BASE_URL=https://api.deepseek.com  LLM_MODEL=deepseek-chat",
      "LLM_BASE_URL=",
      "LLM_MODEL=",
      "LLM_API_KEY=",
      "PORT=8787",
    ];
    const existing = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") + "\n" : "";
    writeFileSync(ENV_FILE, existing + lines.join("\n") + "\n", { mode: 0o600 });
    console.log("Keys created in apps/agent/.env (git-ignored). Re-run with `whoami` to see the addresses to fund.");
  },

  async whoami() {
    const id = identity(), g = await gasAccount(), t = await treasuryAccount();
    const rows: [string, string][] = [["agent identity", id.address], ["agent gas wallet", g.cosmos], ["treasury", t.cosmos]];
    for (const [name, addr] of rows) {
      const pq = await fetchPqcStatus({ rest: REST, address: addr } as any).catch(() => ({ registered: false }) as any);
      console.log(`${name.padEnd(17)} ${addr}  ${fmtQor(await balance(addr)).padStart(14)}  ML-DSA-87: ${pq.registered ? "yes" : "no"}`);
    }
    const kem = await fetchKemKey({ rest: REST, address: id.address } as any);
    console.log(`agent ML-KEM-1024 key: ${kem.registered ? "registered" : "not registered"}`);
    console.log(`agent ed25519 key:     ${toHex(agentKey().pk).slice(0, 16)}...`);
    console.log(`owner (orders signer): ${process.env.OWNER_ADDRESS || "(set OWNER_ADDRESS in .env)"}`);
  },

  async register() {
    const id = identity();
    // 1. identity ML-DSA-87 (classical-only is allowed exactly once, for this message)
    const st = await fetchPqKeyStatus({ rest: REST, address: id.address } as any);
    if (!(st as any).registered) {
      const msg = buildRegisterPqKeyMessage({ chainId: CHAIN_ID, account: id.address, pqKey: id.pq, classicalPublicKey: id.classical.publicKey } as any);
      const tx = await broadcastIdentity(id, [msg], "classicalOnly");
      console.log(`identity ML-DSA-87 registered   ${EXPLORER_TX}${tx.hash}`);
    } else console.log("identity ML-DSA-87: already registered");
    // 2. identity ML-KEM-1024 (hybrid-signed)
    const keys = id.sealKeys();
    const kem = await fetchKemKey({ rest: REST, address: id.address } as any);
    if (!(kem.registered && kem.publicKey && toHex(kem.publicKey) === toHex(keys.mlkemPublicKey))) {
      const tx = await broadcastIdentity(id, [buildRegisterKemKeyMessage({ sender: id.address, mlkemPublicKey: keys.mlkemPublicKey } as any)]);
      console.log(`identity ML-KEM-1024 registered ${EXPLORER_TX}${tx.hash}`);
    } else console.log("identity ML-KEM-1024: already registered");
    // 3. recipient card (binds X25519 + ML-KEM to the account with both signing keys)
    mkdirSync(DATA, { recursive: true });
    const card = signRecipientCard({ chainId: CHAIN_ID, address: id.address, keys, classicalKey: id.classical, pqKey: id.pq } as any);
    writeFileSync(join(DATA, "card.json"), JSON.stringify(card, null, 2));
    console.log("recipient card signed -> apps/agent/data/card.json");
    // 4. gas wallet + treasury ML-DSA-87 (SDK accounts)
    for (const [name, acc] of [["gas wallet", await gasAccount()], ["treasury", await treasuryAccount()]] as const) {
      const s = await fetchPqcStatus({ rest: REST, address: acc.cosmos } as any);
      if ((s as any).registered) { console.log(`${name} ML-DSA-87: already registered`); continue; }
      const pop = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc } as any);
      const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop } as any);
      const res = await broadcastSdk(acc, [msg], "register ML-DSA-87 key", "classical");
      console.log(res.code === 0 ? `${name} ML-DSA-87 registered  ${EXPLORER_TX}${res.transactionHash}` : `${name} REFUSED code ${res.code}: ${res.rawLog}`);
    }
  },

  async link(perTx = "10", daily = "25", hours = "24") {
    const t = await treasuryAccount(), k = agentKey();
    const proof = signAuthenticatorLinkEd25519({ chainId: CHAIN_ID, account: t.cosmos, privateKey: k.sk } as any);
    const msgs = linkAuthenticatorMsgs({
      owner: t.cosmos, chainId: CHAIN_ID, ...(proof as any),
      permissions: ["send"],
      expiryUnix: Math.floor(Date.now() / 1000) + Number(hours) * 3600,
      label: "sealed-orders agent",
      spendingRules: [{ id: "agent", enabled: true, perTxLimit: toUqor(perTx), dailyLimit: toUqor(daily), allowedDenoms: ["uqor"] }],
    } as any);
    const res = await broadcastSdk(t, msgs, "link sealed-orders agent");
    if (res.code) { console.log(`REFUSED code ${res.code}: ${res.rawLog}`); process.exitCode = 1; return; }
    const c = await txEvents(res.transactionHash);
    const hybrid = c?.events.some((e: any) => e.type === "pqc_hybrid_verify");
    console.log(`agent linked to treasury ${t.cosmos}: send only, ${perTx} QOR/payment, ${daily} QOR/day, ${hours} h`);
    console.log(`  ${EXPLORER_TX}${res.transactionHash} ${hybrid ? "(hybrid ML-DSA-87 verified)" : ""}`);
  },

  async rules() {
    const t = await treasuryAccount(), k = agentKey();
    const [r, auths, n] = await Promise.all([
      fetchSpendingRules({ rest: REST, address: t.cosmos } as any),
      fetchAuthenticators({ rest: REST, address: t.cosmos } as any),
      fetchAuthNonce({ rest: REST, address: t.cosmos, pubkey: k.pk } as any),
    ]);
    console.log(`treasury ${t.cosmos}  balance ${fmtQor(await balance(t.cosmos))}`);
    for (const x of (r as any).rules) console.log(`  rule "${x.id}" ${x.enabled ? "on" : "off"}: ${fmtQor(x.perTxLimit)}/payment, ${fmtQor(x.dailyLimit)}/day`);
    const me = (auths as any[]).find((a) => a.pubkeyHex.toLowerCase() === toHex(k.pk));
    console.log(me ? `  agent key: ${me.revoked ? "REVOKED" : "linked"}, may ${me.permissions.join(",")}, expires ${new Date(Number(me.expiryUnix) * 1000).toISOString()}, nonce ${(n as any).nonce}` : "  agent key: not linked");
  },

  async revoke() {
    const t = await treasuryAccount(), k = agentKey();
    const res = await broadcastSdk(t, [revokeAuthenticatorMsg({ owner: t.cosmos, scheme: "ed25519", pubkey: k.pk } as any)], "revoke agent");
    console.log(res.code === 0 ? `agent revoked ${EXPLORER_TX}${res.transactionHash}` : `REFUSED code ${res.code}: ${res.rawLog}`);
  },
};

const [cmd, ...args] = process.argv.slice(2);
if (!cmd || !cmds[cmd]) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  process.exit(cmd ? 1 : 0);
}
cmds[cmd](...args).catch((e) => { console.error(`error: ${e?.message ?? e}`); process.exitCode = 1; });
