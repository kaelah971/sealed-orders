import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHAIN_ID, type Order } from "@sealed-orders/protocol";

const h = vi.hoisted(() => ({
  payload: "",
  verify: "ok" as "ok" | "fail",
  paused: false,
  agent: "qor1r95jrchamsza9x96e7r6cugnvpj89qxcu5twyu",
  owner: "qor1a8l5cmqh7v76ef9rlal47hcney5z7pflpe6lam",
  other: "qor1cgjl4z8535xz6jkna8k888yesanxcfnfx72pc0",
  payee: "qor14f92pzhfsahm940875tc6aczfhgzcpn4ttve04",
}));

const state = vi.hoisted(() => ({ nonce: {} as Record<string, number>, ids: [] as string[], payees: [] as any[], log: [] as any[], id: 1 }));

vi.mock("./chain.js", () => ({
  REST: "http://rest",
  identity: () => ({ address: h.agent, kemIndex: 0, sealKeys: () => ({}) }),
  getJson: async () => null,
}));
vi.mock("./executor.js", () => ({ pay: async () => ({ ok: true, txHash: "PAY_TX" }) }));
vi.mock("./evm/ledger.js", () => ({ recordOnLedger: async () => ({ ok: true, txHash: "RECEIPT_TX" }), ledger: () => null }));
vi.mock("@qorechain/qoreseal", () => ({
  envelopeFromText: () => new Uint8Array([1]),
  open: () => new TextEncoder().encode(h.payload),
  isQoreSealError: () => false,
}));
vi.mock("@qorechain/qoresign/network", () => ({
  verifyMessageWithChain: async () => {
    if (h.verify === "fail") throw new Error("signature did not verify");
    return { possessionProven: true };
  },
}));
vi.mock("./store.js", () => ({
  onLog: () => () => {},
  store: {
    log: (e: any) => { const x = { id: state.id++, ts: Date.now(), ...e }; state.log.push(x); return x; },
    update: (id: number, p: any) => Object.assign(state.log.find((x: any) => x.id === id), p),
    recent: (n = 100) => state.log.slice(-n),
    claim: (owner: string, nonce: number, id: string) => {
      if (state.ids.includes(id) || nonce <= (state.nonce[owner] ?? 0)) return false;
      state.nonce[owner] = nonce; state.ids.push(id); return true;
    },
    lastNonce: (o: string) => state.nonce[o] ?? 0,
    isPaused: () => h.paused,
    setPaused: (p: boolean) => { h.paused = p; },
    clearQuarantine: () => {},
    payees: () => state.payees,
    isTrusted: (a: string) => state.payees.some((p: any) => p.address === a),
    addPayee: (a: string, l: string) => state.payees.push({ address: a, label: l }),
  },
}));

const { handleSealed } = await import("./pipeline.js");

function order(over: Partial<Order> = {}, nonce = 1): Order {
  const now = Math.floor(Date.now() / 1000);
  return {
    v: 1, type: "sealed-orders/order", chainId: CHAIN_ID,
    owner: h.owner, agent: h.agent, id: `test-${nonce}-${Math.random().toString(36).slice(2, 8)}`,
    nonce, issuedAt: now, expiresAt: now + 300,
    action: { kind: "pay", to: h.payee, amount: "200000", denom: "uqor", memo: "test", newPayee: true },
    ...over,
  };
}
const seal = (o: Order) => { h.payload = JSON.stringify({ order: o, signature: { any: "shape" } }); return "qoreseal:fake"; };

beforeEach(() => {
  process.env.OWNER_ADDRESS = h.owner;
  h.verify = "ok";
  h.paused = false;
});

describe("the sealed pipeline", () => {
  it("refuses anything that is not a sealed envelope", async () => {
    const r = await handleSealed("just a message");
    expect(r.verdict).toBe("REFUSED");
    expect(r.code).toBe("NOT_SEALED");
  });

  it("refuses an order addressed to another agent", async () => {
    const r = await handleSealed(seal(order({ agent: h.other })));
    expect(r.code).toBe("WRONG_RECIPIENT");
  });

  it("refuses an order signed by a different account", async () => {
    const r = await handleSealed(seal(order({ owner: h.other })));
    expect(r.code).toBe("NOT_OWNER");
  });

  it("refuses when the owner signature does not verify", async () => {
    h.verify = "fail";
    const r = await handleSealed(seal(order({}, 2)));
    expect(r.code).toBe("BAD_SIGNATURE");
  });

  it("executes a valid order and records a receipt", async () => {
    const r = await handleSealed(seal(order({}, 3)));
    expect(r.verdict).toBe("EXECUTED");
    expect(r.txHash).toBe("PAY_TX");
    expect(r.receipt).toBe(true);
  });

  it("refuses a replayed order", async () => {
    const o = order({}, 4);
    const text = seal(o);
    const first = await handleSealed(text);
    expect(first.verdict).toBe("EXECUTED");
    const second = await handleSealed(text);
    expect(second.code).toBe("REPLAY");
  });

  it("refuses a valid order while the agent is paused", async () => {
    h.paused = true;
    const r = await handleSealed(seal(order({}, 5)));
    expect(r.code).toBe("PAUSED");
  });
});
