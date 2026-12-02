// The contract's own tests, against the real QoreChain testnet EVM. They are opt-in
// because they deploy a throwaway ledger and spend testnet gas:
//
//   RUN_CHAIN_TESTS=1 npx vitest run src/contract.test.ts     (from apps/agent)
//
// They use the *sandbox* treasury (apps/agent-demo/.env), never production.
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, keccak256, toHex, type Chain } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { deriveUnifiedAccount, fetchEvmWindow, openEvmWindowMsg } from "@qorechain/sdk";
import { deriveCanonicalPqKey, pqSign } from "@qorechain/qoresign";
import { LEDGER_ABI } from "./evm/ledgerAbi.js";

const RUN = process.env.RUN_CHAIN_TESTS === "1";
const RPC = process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host";
const chain: Chain = { id: 9800, name: "qorechain-diana", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };

function demoEnv(): Record<string, string> {
  const file = join(process.cwd(), "..", "agent-demo", ".env");
  return Object.fromEntries(
    readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.trim().startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

describe.skipIf(!RUN)("SealedOrderLedger on the testnet EVM", () => {
  let ledger: `0x${string}`;
  let treasury: any, agentPq: any, pc: any, wallet: any, art: any;

  beforeAll(async () => {
    const env = demoEnv();
    treasury = await deriveUnifiedAccount(env.TREASURY_MNEMONIC, 0);
    // The PQ key is derived against the account address, so take it from the card.
    const card = JSON.parse(readFileSync(join(process.cwd(), "..", "agent-demo", "data", "card.json"), "utf8"));
    agentPq = deriveCanonicalPqKey({ mnemonic: env.AGENT_MNEMONIC, address: card.address });
    pc = createPublicClient({ chain, transport: http(RPC) });
    wallet = createWalletClient({ chain, transport: http(RPC), account: privateKeyToAccount(treasury.privateKey) });
    art = JSON.parse(readFileSync(new URL("./evm/ledgerArtifact.json", import.meta.url), "utf8"));
    // The EVM lane needs a live authorisation window; open one if it lapsed.
    const win: any = await fetchEvmWindow({ rest: process.env.QORE_REST ?? "https://api-testnet.qore.host", address: treasury.cosmos } as any);
    if (!win.live) {
      const { broadcastSdk } = await import("./chain.js");
      const r: any = await broadcastSdk(treasury, [openEvmWindowMsg({ sender: treasury.cosmos, blocks: 17280, maxTxs: 60, maxValue: "6000000" } as any)], "contract tests: open evm window");
      if (r.code) throw new Error(`could not open the EVM window: ${r.rawLog}`);
    }
    const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [treasury.evm, toHex(agentPq.publicKey)], gas: 3_000_000n });
    const rcpt = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
    expect(rcpt.status).toBe("success");
    ledger = rcpt.contractAddress!;
  }, 240_000);

  it("rejects a caller that is not the treasury", async () => {
    const stranger = privateKeyToAccount(generatePrivateKey());
    const hash = keccak256(toHex("stranger"));
    const sig = pqSign(agentPq.secretKey, Buffer.from(hash.slice(2), "hex"));
    await expect(
      pc.simulateContract({ address: ledger, abi: LEDGER_ABI, functionName: "record", args: [hash, treasury.evm, 1n, toHex(sig)], account: stranger }),
    ).rejects.toThrow(/treasury/i);
  });

  it("rejects a signature that is not 4627 bytes", async () => {
    const hash = keccak256(toHex("short-signature"));
    await expect(
      pc.simulateContract({ address: ledger, abi: LEDGER_ABI, functionName: "record", args: [hash, treasury.evm, 1n, "0x1234"], account: wallet.account }),
    ).rejects.toThrow(/4627|revert/i);
  });

  it("records a valid entry with the signature hash", async () => {
    const hash = keccak256(toHex("valid entry"));
    const sig = pqSign(agentPq.secretKey, Buffer.from(hash.slice(2), "hex"));
    const tx = await wallet.writeContract({ address: ledger, abi: LEDGER_ABI, functionName: "record", args: [hash, treasury.evm, 250_000n, toHex(sig)], gas: 1_500_000n });
    const rcpt = await pc.waitForTransactionReceipt({ hash: tx, timeout: 180_000 });
    expect(rcpt.status).toBe("success");
    expect(await pc.readContract({ address: ledger, abi: LEDGER_ABI, functionName: "recorded", args: [hash] })).toBe(true);
    const entry: any = await pc.readContract({ address: ledger, abi: LEDGER_ABI, functionName: "entryAt", args: [0n] });
    expect(entry[0]).toBe(hash);
    expect(entry[2]).toBe(250_000n);
    expect(entry[4]).toBe(keccak256(toHex(sig)));
  }, 240_000);

  it("refuses to record the same order twice", async () => {
    const hash = keccak256(toHex("duplicate"));
    const sig = pqSign(agentPq.secretKey, Buffer.from(hash.slice(2), "hex"));
    const first = await wallet.writeContract({ address: ledger, abi: LEDGER_ABI, functionName: "record", args: [hash, treasury.evm, 1n, toHex(sig)], gas: 1_500_000n });
    await pc.waitForTransactionReceipt({ hash: first, timeout: 180_000 });
    await expect(
      pc.simulateContract({ address: ledger, abi: LEDGER_ABI, functionName: "record", args: [hash, treasury.evm, 1n, toHex(sig)], account: wallet.account }),
    ).rejects.toThrow(/already|revert/i);
  }, 300_000);

  it("refuses a signature from the wrong key", async () => {
    const hash = keccak256(toHex("wrong key"));
    const otherPq = deriveCanonicalPqKey({ mnemonic: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", address: "qor1a8l5cmqh7v76ef9rlal47hcney5z7pflpe6lam" });
    const sig = pqSign(otherPq.secretKey, Buffer.from(hash.slice(2), "hex"));
    await expect(
      pc.simulateContract({ address: ledger, abi: LEDGER_ABI, functionName: "record", args: [hash, treasury.evm, 1n, toHex(sig)], account: wallet.account }),
    ).rejects.toThrow(/verify|revert/i);
  });
});
