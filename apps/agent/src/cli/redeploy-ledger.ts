// Redeploy the receipt ledger for the treasury in the current .env, then re-link
// the agent's authenticator with the new allowed call. Used when the contract
// changes (e.g. storing the signature hash). Run from a directory containing .env:
//
//   cd apps/agent      && npx tsx src/cli/redeploy-ledger.ts
//   cd apps/agent-demo && npx tsx ../agent/src/cli/redeploy-ledger.ts
import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ed25519 } from "@noble/curves/ed25519";
import {
  fetchAuthenticators, fetchEvmWindow, linkAuthenticatorMsgs, openEvmWindowMsg,
  revokeAuthenticatorMsg, signAuthenticatorLinkEd25519,
} from "@qorechain/sdk";
import { toHex } from "@qorechain/qoresign";
import { toFunctionSelector, toHex as viemHex, createPublicClient, createWalletClient, http, type Chain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN_ID, agentKey, broadcastSdk, identity, treasuryAccount } from "../chain.js";
import { toUqor } from "@sealed-orders/protocol";

const EVM_RPC = process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host";
const DATA = join(process.cwd(), "data");
const t: any = await treasuryAccount();
const k = agentKey();
const id = identity();

// 1. the EVM window must be live to deploy
const win: any = await fetchEvmWindow({ rest: process.env.QORE_REST ?? "https://api-testnet.qore.host", address: t.cosmos } as any);
if (!win.live) {
  const res: any = await broadcastSdk(t, [openEvmWindowMsg({ sender: t.cosmos, blocks: 17280, maxTxs: 60, maxValue: "6000000" } as any)], "open evm window for ledger deploy");
  console.log(res.code === 0 ? "window opened" : `window REFUSED ${String(res.rawLog).slice(0, 140)}`);
}

// 2. deploy
const art = JSON.parse(readFileSync(new URL("../evm/ledgerArtifact.json", import.meta.url), "utf8"));
const chain: Chain = { id: 9800, name: "qorechain-diana", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } };
const wallet = createWalletClient({ chain, transport: http(EVM_RPC), account: privateKeyToAccount(t.privateKey as `0x${string}`) });
const pc = createPublicClient({ chain, transport: http(EVM_RPC) });
console.log("deploying…");
const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [t.evm, viemHex(id.pq.publicKey)], gas: 4_000_000n });
const rcpt = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
if (rcpt.status !== "success" || !rcpt.contractAddress) throw new Error("deploy failed");
console.log("ledger:", rcpt.contractAddress, "tx", hash);

mkdirSync(DATA, { recursive: true });
const file = join(DATA, "ledger.json");
if (existsSync(file)) writeFileSync(file + ".bak-" + Date.now(), readFileSync(file));
writeFileSync(file, JSON.stringify({ address: rcpt.contractAddress, deployTx: hash, deployedAt: new Date().toISOString(), treasuryEvm: t.evm, agentPqKey: toHex(id.pq.publicKey) }, null, 2));
console.log("wrote", file);

// 3. re-link so the only allowed call points at the new contract
const selector = toFunctionSelector("record(bytes32,address,uint256,bytes)");
const allowedCall = `${rcpt.contractAddress}/0x${selector.slice(2)}`.toLowerCase();
const pubkey = ed25519.getPublicKey(k.sk);
const auths: any[] = (await fetchAuthenticators({ rest: process.env.QORE_REST ?? "https://api-testnet.qore.host", address: t.cosmos } as any).catch(() => [])) as any[];
if (auths.some((a) => a.pubkeyHex?.toLowerCase() === toHex(pubkey))) {
  const r: any = await broadcastSdk(t, [revokeAuthenticatorMsg({ owner: t.cosmos, scheme: "ed25519", pubkey } as any)], "revoke for ledger change");
  console.log(r.code === 0 ? "revoked old link" : `revoke REFUSED ${String(r.rawLog).slice(0, 120)}`);
}
const proof = signAuthenticatorLinkEd25519({ chainId: CHAIN_ID, account: t.cosmos, privateKey: k.sk } as any);
const msgs = linkAuthenticatorMsgs({
  owner: t.cosmos, chainId: CHAIN_ID, ...(proof as any), permissions: ["send", "evm"],
  expiryUnix: Math.floor(Date.now() / 1000) + 72 * 3600, label: "sealed-orders agent",
  spendingRules: [{ id: "agent", enabled: true, perTxLimit: toUqor("10"), dailyLimit: toUqor("25"), allowedDenoms: ["uqor"], allowedEvmCalls: [allowedCall] }],
} as any);
const link: any = await broadcastSdk(t, msgs, "relink to new ledger");
console.log(link.code === 0 ? `linked, allowed ${allowedCall}` : `link REFUSED ${String(link.rawLog).slice(0, 160)}`);
