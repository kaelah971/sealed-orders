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
import { fetchEvmWindow, openEvmWindowMsg } from "@qorechain/sdk";
import { createPublicClient, createWalletClient, http, toFunctionSelector, toHex as viemHex, type Chain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { LEDGER_ABI } from "../evm/ledgerAbi.js";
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
      "# Optional: a signed webhook for blocked messages, executions and failed receipts.",
      "# ALERT_WEBHOOK_URL=",
      "# ALERT_WEBHOOK_SECRET=",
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

  // Register a fresh ML-KEM-1024 key, bump the index, re-sign the recipient card.
  // Old envelopes still open: the pipeline tries indices from the current one down to 0.
  async "rotate-kem"() {
    const id = identity();
    const next = id.kemIndex + 1;
    const keys = id.sealKeys(next);
    const tx = await broadcastIdentity(id, [buildRegisterKemKeyMessage({ sender: id.address, mlkemPublicKey: keys.mlkemPublicKey } as any)]);
    console.log(`ML-KEM index ${next} registered  ${EXPLORER_TX}${tx.hash}`);
    const env = readFileSync(ENV_FILE, "utf8").replace(/^AGENT_KEM_INDEX=.*$/m, `AGENT_KEM_INDEX=${next}`);
    writeFileSync(ENV_FILE, env, { mode: 0o600 });
    mkdirSync(DATA, { recursive: true });
    const card = signRecipientCard({ chainId: CHAIN_ID, address: id.address, keys, classicalKey: id.classical, pqKey: id.pq } as any);
    writeFileSync(join(DATA, "card.json"), JSON.stringify(card, null, 2));
    console.log(`AGENT_KEM_INDEX=${next}; card re-signed. Restart the agent to pick it up.`);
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

  // One-time EVM setup: open the treasury's authorisation window, deploy the receipt
  // ledger, and give the agent's authenticator the `evm` permission it needs to write.
  async evm() {
    const t: any = await treasuryAccount(), g: any = await gasAccount(), k = agentKey();
    const w: any = await fetchEvmWindow({ rest: REST, address: t.cosmos } as any).catch(() => ({ live: false }));
    if (!w.live) {
      const msg = openEvmWindowMsg({ sender: t.cosmos, blocks: 1200, maxTxs: 40, maxValue: "5000000" } as any);
      const res: any = await broadcastSdk(t, [msg], "sealed-orders: open EVM window");
      if (res.code) return console.log(`window REFUSED ${res.code}: ${res.rawLog}`);
      console.log(`EVM window opened for ${t.cosmos}: 1200 blocks, 40 txs, 5 QOR cap  ${EXPLORER_TX}${res.transactionHash}`);
    } else console.log(`EVM window already live: ${w.remainingTxs} txs, ${w.remainingBlocks} blocks left`);

    const file = join(DATA, "ledger.json");
    if (!existsSync(file)) {
      const EVM_RPC = process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host";
      const chain: Chain = { id: 9800, name: "qorechain-diana", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } };
      const art = JSON.parse(readFileSync(new URL("../evm/ledgerArtifact.json", import.meta.url), "utf8"));
      const wallet = createWalletClient({ chain, transport: http(EVM_RPC), account: privateKeyToAccount(t.privateKey as `0x${string}`) });
      const pc = createPublicClient({ chain, transport: http(EVM_RPC) });
      console.log("deploying the receipt ledger…");
      const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [t.evm, viemHex(identity().pq.publicKey)], gas: 4_000_000n });
      const rcpt = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (rcpt.status !== "success" || !rcpt.contractAddress) return console.log(`deploy failed: ${hash}`);
      mkdirSync(DATA, { recursive: true });
      writeFileSync(file, JSON.stringify({ address: rcpt.contractAddress, deployTx: hash, deployedAt: new Date().toISOString(), treasuryEvm: t.evm, agentPqKey: toHex(identity().pq.publicKey) }, null, 2));
      console.log(`ledger deployed at ${rcpt.contractAddress}  evm tx ${hash}`);
    } else console.log("ledger already deployed: " + JSON.parse(readFileSync(file, "utf8")).address);

    // The rule must allow exactly one call: record(...) on this ledger. That is the
    // narrowest authority that lets the agent write receipts and nothing else.
    const l = JSON.parse(readFileSync(file, "utf8"));
    const selector = toFunctionSelector("record(bytes32,address,uint256,bytes)");
    const allowedCall = `${l.address}/0x${selector.slice(2)}`.toLowerCase();
    const auths = (await fetchAuthenticators({ rest: REST, address: t.cosmos } as any)) as any[];
    const me = auths.find((a) => a.pubkeyHex?.toLowerCase() === toHex(k.pk));
    const rules = (await fetchSpendingRules({ rest: REST, address: t.cosmos } as any).catch(() => ({ rules: [] }))) as any;
    const rule = (rules.rules ?? []).find((r: any) => r.id === "agent");
    const callAllowed = (rule?.allowedEvmCalls ?? []).map((c: string) => c.toLowerCase()).includes(allowedCall);
    if (!me || !me.permissions?.includes("evm") || !callAllowed) {
      console.log("adding the evm permission to the agent's authenticator…");
      if (me) await broadcastSdk(t, [revokeAuthenticatorMsg({ owner: t.cosmos, scheme: "ed25519", pubkey: k.pk } as any)], "revoke for relink");
      const proof = signAuthenticatorLinkEd25519({ chainId: CHAIN_ID, account: t.cosmos, privateKey: k.sk } as any);
      const msgs = linkAuthenticatorMsgs({
        owner: t.cosmos, chainId: CHAIN_ID, ...(proof as any),
        permissions: ["send", "evm"],
        expiryUnix: Math.floor(Date.now() / 1000) + 24 * 3600,
        label: "sealed-orders agent",
        spendingRules: [{ id: "agent", enabled: true, perTxLimit: toUqor("10"), dailyLimit: toUqor("25"), allowedDenoms: ["uqor"], allowedEvmCalls: [allowedCall] }],
      } as any);
      const res: any = await broadcastSdk(t, msgs, "relink agent with send+evm");
      console.log(res.code === 0 ? `agent re-linked: send + evm, allowed call ${allowedCall}  ${EXPLORER_TX}${res.transactionHash}` : `RELINK REFUSED ${res.code}: ${res.rawLog}`);
    } else console.log("agent authenticator already has: " + me.permissions.join(", "));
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
