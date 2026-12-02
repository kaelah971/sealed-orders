// One-time setup for the judge sandbox: its own owner, agent, treasury and ledger,
// so anyone can run a real sealed order without installing a wallet. Testnet only.
//
//   npx tsx src/cli/sandbox.ts
//
// Writes ../agent-demo/.env + data/{card,ledger}.json
import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { generateMnemonic as bip39 } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { createPublicClient, createWalletClient, http, toFunctionSelector, toHex as viemHex, type Chain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildRegisterPqcKeyMsg, deriveUnifiedAccount, fetchAuthenticators, fetchEvmWindow, fetchPqcStatus,
  linkAuthenticatorMsgs, openEvmWindowMsg, revokeAuthenticatorMsg, signAuthenticatorLinkEd25519, signProofOfPossession,
} from "@qorechain/sdk";
import { ed25519 } from "@noble/curves/ed25519";
import { addressFromPublicKey, buildRegisterPqKeyMessage, deriveCanonicalPqKey, deriveClassicalKey, toHex } from "@qorechain/qoresign";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { buildRegisterKemKeyMessage, deriveSealKeys, signRecipientCard } from "@qorechain/qoreseal";
import { toUqor } from "@sealed-orders/protocol";
import { CHAIN_ID, EXPLORER_TX, REST, broadcastIdentity, broadcastSdk, gasAccount, treasuryAccount } from "../chain.js";

const ROOT = join(process.cwd(), "..", "agent-demo");
const ENV = join(ROOT, ".env");
const DATA = join(ROOT, "data");
const EVM_RPC = process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`missing ${name}`);
  return v;
};

function readEnv(): Record<string, string> {
  if (!existsSync(ENV)) return {};
  return Object.fromEntries(
    readFileSync(ENV, "utf8").split(/\r?\n/)
      .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}
function saveEnv(vars: Record<string, string>) {
  mkdirSync(ROOT, { recursive: true });
  const merged = { ...readEnv(), ...vars };
  writeFileSync(ENV, Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
}

// 0. keys first, so a failed run never strands funded accounts
const prev = readEnv();
const ownerMnemonic = prev.DEMO_OWNER_MNEMONIC ?? bip39(wordlist, 256);
const treasuryMnemonic = prev.DEMO_TREASURY_MNEMONIC ?? bip39(wordlist, 256);
const agentMnemonic = prev.AGENT_MNEMONIC ?? bip39(wordlist, 256);
const agentEd25519 = prev.AGENT_ED25519_KEY ?? randomBytes(32).toString("hex");
const gasMnemonic = prev.DEMO_GAS_MNEMONIC ?? bip39(wordlist, 256);
const demoGas: any = await deriveUnifiedAccount(gasMnemonic, 0);

const ownerClassical = deriveClassicalKey({ mnemonic: ownerMnemonic });
const ownerAddress = addressFromPublicKey(ownerClassical.publicKey, "secp256k1").bech32;
const ownerPq = deriveCanonicalPqKey({ mnemonic: ownerMnemonic, address: ownerAddress });
const agentClassical = deriveClassicalKey({ mnemonic: agentMnemonic });
const agentAddress = addressFromPublicKey(agentClassical.publicKey, "secp256k1").bech32;
const agentPq = deriveCanonicalPqKey({ mnemonic: agentMnemonic, address: agentAddress });
const demoT: any = await deriveUnifiedAccount(treasuryMnemonic, 0);

saveEnv({
  DEMO_OWNER_MNEMONIC: ownerMnemonic, DEMO_TREASURY_MNEMONIC: treasuryMnemonic,
  AGENT_MNEMONIC: agentMnemonic, AGENT_ED25519_KEY: agentEd25519, AGENT_KEM_INDEX: prev.AGENT_KEM_INDEX ?? "0",
  DEMO_GAS_MNEMONIC: gasMnemonic, GAS_MNEMONIC: gasMnemonic, TREASURY_MNEMONIC: treasuryMnemonic, OWNER_ADDRESS: ownerAddress, DEMO_MODE: "true",
  LLM_BASE_URL: need("LLM_BASE_URL"), LLM_MODEL: need("LLM_MODEL"), LLM_API_KEY: need("LLM_API_KEY"), PORT: "8789",
});

console.log("sandbox owner:   ", ownerAddress);
console.log("sandbox agent:   ", agentAddress);
console.log("sandbox treasury:", demoT.cosmos, demoT.evm);

const t: any = await treasuryAccount();
const balance = async (addr: string) => Number((await (await fetch(`${REST}/cosmos/bank/v1beta1/balances/${addr}`)).json()).balances?.find((b: any) => b.denom === "uqor")?.amount ?? 0) / 1e6;

async function fund(to: string, qor: string, memo: string) {
  if ((await balance(to)) >= Number(qor) * 0.9) return console.log(`${to} already funded`);
  const msg: any = {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: MsgSend.fromPartial({ fromAddress: t.cosmos, toAddress: to, amount: [{ denom: "uqor", amount: toUqor(qor) }] }),
  };
  const res: any = await broadcastSdk(t, [msg], memo);
  console.log(res.code === 0 ? `funded ${to} with ${qor} QOR` : `fund REFUSED ${res.code}: ${String(res.rawLog).slice(0, 140)}`);
}

// 1. fund the three sandbox accounts (small: the treasury caps the demo)
await fund(demoGas.cosmos, "3", "sandbox relayer gas");
await fund(ownerAddress, "1.5", "sandbox owner gas");
await fund(agentAddress, "2", "sandbox agent gas");
await fund(demoT.cosmos, "6", "sandbox treasury");

// 2. owner ML-DSA-87
const ownerStatus: any = await fetchPqKeyStatus({ rest: REST, address: ownerAddress } as any).catch(() => ({ registered: false }));
if (!ownerStatus.registered) {
  const msg = buildRegisterPqKeyMessage({ chainId: CHAIN_ID, account: ownerAddress, pqKey: ownerPq, classicalPublicKey: ownerClassical.publicKey } as any);
  const demoIdentity: any = { mnemonic: ownerMnemonic, classical: ownerClassical, pq: ownerPq, address: ownerAddress, kemIndex: 0, sealKeys: () => ({}) };
  const tx = await broadcastIdentity(demoIdentity, [msg], "classicalOnly");
  console.log("owner ML-DSA-87:", EXPLORER_TX + tx.hash);
} else console.log("owner ML-DSA-87: already registered");

// 2b. the sandbox relayer needs its own ML-DSA-87 key before it can relay anything
const gasStatus: any = await fetchPqcStatus({ rest: REST, address: demoGas.cosmos } as any).catch(() => ({ registered: false }));
if (!gasStatus.registered) {
  const pop = signProofOfPossession({ chainId: CHAIN_ID, account: demoGas.cosmos, keypair: demoGas.pqc } as any);
  const res: any = await broadcastSdk(demoGas, [buildRegisterPqcKeyMsg(demoGas.cosmos, { pqcKeypair: demoGas.pqc, proofOfPossession: pop } as any)], "sandbox relayer pqc", "classical");
  console.log(res.code === 0 ? "sandbox relayer ML-DSA-87 registered" : `relayer pq REFUSED ${String(res.rawLog).slice(0, 140)}`);
} else console.log("sandbox relayer ML-DSA-87: already registered");

// 3. sandbox agent: ML-DSA-87, then ML-KEM-1024 + recipient card
const agentStatus: any = await fetchPqKeyStatus({ rest: REST, address: agentAddress } as any).catch(() => ({ registered: false }));
const agentIdentity: any = { mnemonic: agentMnemonic, classical: agentClassical, pq: agentPq, address: agentAddress, kemIndex: 0, sealKeys: (i = 0) => deriveSealKeys({ mnemonic: agentMnemonic, index: i }) };
if (!agentStatus.registered) {
  const msg = buildRegisterPqKeyMessage({ chainId: CHAIN_ID, account: agentAddress, pqKey: agentPq, classicalPublicKey: agentClassical.publicKey } as any);
  const tx = await broadcastIdentity(agentIdentity, [msg], "classicalOnly");
  console.log("agent ML-DSA-87:", EXPLORER_TX + tx.hash);
} else console.log("agent ML-DSA-87: already registered");

mkdirSync(DATA, { recursive: true });
const keys = deriveSealKeys({ mnemonic: agentMnemonic, index: 0 });
const kem: any = await import("@qorechain/qoreseal/network").then((m) => m.fetchKemKey({ rest: REST, address: agentAddress } as any)).catch(() => ({ registered: false }));
if (!kem.registered || toHex((kem as any).publicKey ?? new Uint8Array()) !== toHex(keys.mlkemPublicKey)) {
  const tx = await broadcastIdentity(agentIdentity, [buildRegisterKemKeyMessage({ sender: agentAddress, mlkemPublicKey: keys.mlkemPublicKey } as any)]);
  console.log("agent ML-KEM-1024:", EXPLORER_TX + tx.hash);
} else console.log("agent ML-KEM-1024: already registered");
const card = signRecipientCard({ chainId: CHAIN_ID, address: agentAddress, keys, classicalKey: agentClassical, pqKey: agentPq } as any);
writeFileSync(join(DATA, "card.json"), JSON.stringify(card, null, 2));

// 4. treasury ML-DSA-87
const treasuryStatus: any = await fetchPqcStatus({ rest: REST, address: demoT.cosmos } as any).catch(() => ({ registered: false }));
if (!treasuryStatus.registered) {
  const pop = signProofOfPossession({ chainId: CHAIN_ID, account: demoT.cosmos, keypair: demoT.pqc } as any);
  const res: any = await broadcastSdk(demoT, [buildRegisterPqcKeyMsg(demoT.cosmos, { pqcKeypair: demoT.pqc, proofOfPossession: pop } as any)], "sandbox treasury pqc", "classical");
  console.log(res.code === 0 ? "treasury ML-DSA-87 registered" : `treasury pq REFUSED ${String(res.rawLog).slice(0, 140)}`);
} else console.log("treasury ML-DSA-87: already registered");

// 5. EVM window
const win: any = await fetchEvmWindow({ rest: REST, address: demoT.cosmos } as any);
if (!win.live) {
  const res: any = await broadcastSdk(demoT, [openEvmWindowMsg({ sender: demoT.cosmos, blocks: 17280, maxTxs: 60, maxValue: "6000000" } as any)], "sandbox evm window");
  console.log(res.code === 0 ? "EVM window opened (17,280 blocks)" : `window REFUSED ${String(res.rawLog).slice(0, 140)}`);
} else console.log("EVM window already live");

// 6. ledger owned by the sandbox treasury
const ledgerFile = join(DATA, "ledger.json");
if (!existsSync(ledgerFile)) {
  const art = JSON.parse(readFileSync(new URL("../evm/ledgerArtifact.json", import.meta.url), "utf8"));
  const chain: Chain = { id: 9800, name: "qorechain-diana", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } };
  const wallet = createWalletClient({ chain, transport: http(EVM_RPC), account: privateKeyToAccount(demoT.privateKey as `0x${string}`) });
  const pc = createPublicClient({ chain, transport: http(EVM_RPC) });
  const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [demoT.evm, viemHex(agentPq.publicKey)], gas: 4_000_000n });
  const rcpt = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rcpt.status !== "success" || !rcpt.contractAddress) throw new Error("sandbox ledger deploy failed");
  writeFileSync(ledgerFile, JSON.stringify({ address: rcpt.contractAddress, deployTx: hash, deployedAt: new Date().toISOString(), treasuryEvm: demoT.evm, agentPqKey: toHex(agentPq.publicKey) }, null, 2));
  console.log("sandbox ledger:", rcpt.contractAddress, hash);
} else console.log("sandbox ledger exists:", JSON.parse(readFileSync(ledgerFile, "utf8")).address);
const ledgerAddress = JSON.parse(readFileSync(ledgerFile, "utf8")).address;

// 7. link the sandbox agent's ed25519 key: send + evm, one allowed call
const sk = Uint8Array.from(Buffer.from(agentEd25519, "hex"));
const selector = toFunctionSelector("record(bytes32,address,uint256,bytes)");
const allowedCall = `${ledgerAddress}/0x${selector.slice(2)}`.toLowerCase();
// a stale link (or an older ledger) would keep the old allowlist, so revoke first
const pubkey = ed25519.getPublicKey(sk);
const auths: any[] = (await fetchAuthenticators({ rest: REST, address: demoT.cosmos } as any).catch(() => [])) as any[];
if (auths.some((a) => a.pubkeyHex?.toLowerCase() === toHex(pubkey))) {
  const r: any = await broadcastSdk(demoT, [revokeAuthenticatorMsg({ owner: demoT.cosmos, scheme: "ed25519", pubkey } as any)], "sandbox revoke stale link");
  console.log(r.code === 0 ? "revoked the old sandbox link" : `revoke REFUSED ${String(r.rawLog).slice(0, 120)}`);
}
const proof = signAuthenticatorLinkEd25519({ chainId: CHAIN_ID, account: demoT.cosmos, privateKey: sk } as any);
const msgs = linkAuthenticatorMsgs({
  owner: demoT.cosmos, chainId: CHAIN_ID, ...(proof as any), permissions: ["send", "evm"],
  expiryUnix: Math.floor(Date.now() / 1000) + 72 * 3600, label: "sealed-orders sandbox agent",
  spendingRules: [{ id: "agent", enabled: true, perTxLimit: toUqor("10"), dailyLimit: toUqor("25"), allowedDenoms: ["uqor"], allowedEvmCalls: [allowedCall] }],
} as any);
try {
  const link: any = await broadcastSdk(demoT, msgs, "sandbox link agent");
  console.log(link.code === 0 ? "agent linked (send + evm)" : `link REFUSED ${String(link.rawLog).slice(0, 160)}`);
} catch (e: any) {
  console.log("link:", String(e?.message ?? e).slice(0, 180));
}

console.log(`sandbox ready: ${ROOT}`);
