import { describe, expect, it } from "vitest";
import { checkPolicy, type Policy } from "./policy.js";
import type { Order } from "@writ/protocol";

const order = (to: string, amount: string) => ({
  chainId: "qorechain-diana", agent: "qor1agent", owner: "qor1owner",
  nonce: 1, issuedAt: 1, expiresAt: 2,
  action: { kind: "pay", to, amount, denom: "uqor", newPayee: false },
} as unknown as Order);

const payee = "qor1a8l5cmqh7v76ef9rlal47hcney5z7pflpe6lam";
const policy = (over: Partial<Policy> = {}): Policy => ({
  payees: [], perTxUqor: null, perDayUqor: null, expiresAt: null, signedBy: null, ...over,
});

describe("the owner's policy", () => {
  it("is absent when there is no file — the chain limits are then the only limits", () => {
    expect(checkPolicy(null, order(payee, "1"))).toBeNull();
  });

  it("refuses every payment once it has expired", () => {
    const r = checkPolicy(policy({ expiresAt: 1_000 }), order(payee, "1"), 2_000);
    expect(r?.code).toBe("POLICY_EXPIRED");
  });

  it("allows only the addresses it names", () => {
    const p = policy({ payees: [payee] });
    expect(checkPolicy(p, order(payee, "1"), 0)).toBeNull();
    expect(checkPolicy(p, order("qor1someoneelse", "1"), 0)?.code).toBe("PAYEE_NOT_ALLOWED");
  });

  it("caps the amount per payment, below the chain's own cap", () => {
    const p = policy({ perTxUqor: "1000000" });
    expect(checkPolicy(p, order(payee, "1000000"), 0)).toBeNull();
    expect(checkPolicy(p, order(payee, "1000001"), 0)?.code).toBe("POLICY_LIMIT");
  });

  it("leaves pause and resume alone", () => {
    const p = policy({ expiresAt: 1 });
    expect(checkPolicy(p, { action: { kind: "pause" } } as unknown as Order, 0)).toBeNull();
  });
});
