import { describe, expect, it } from "vitest";
import { canonicalize, orderHash, OrderSchema, signedText, toUqor } from "./index";

const order = OrderSchema.parse({
  v: 1,
  type: "sealed-orders/order",
  chainId: "qorechain-diana",
  owner: "qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
  agent: "qor1pppppppppppppppppppppppppppppppppppppp",
  id: "01JTESTORDER0001",
  nonce: 1,
  issuedAt: 1764662400,
  expiresAt: 1764662700,
  action: { kind: "pay", to: "qor1zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", amount: "5000000", denom: "uqor", memo: "logo" },
});

describe("protocol", () => {
  it("canonicalizes with sorted keys and no whitespace", () => {
    expect(canonicalize({ b: 1, a: { d: "x", c: true } })).toBe('{"a":{"c":true,"d":"x"},"b":1}');
  });
  it("hash is independent of key order", () => {
    const shuffled = JSON.parse(JSON.stringify({ action: order.action, ...order }));
    expect(orderHash(shuffled)).toBe(orderHash(order));
  });
  it("hash changes when any field changes", () => {
    expect(orderHash({ ...order, nonce: 2 })).not.toBe(orderHash(order));
  });
  it("signed text is domain separated", () => {
    expect(signedText(order).startsWith("sealed-orders/v1\n")).toBe(true);
    expect(signedText(order).startsWith("qorechain-")).toBe(false);
  });
  it("rejects bad addresses and amounts", () => {
    expect(() => OrderSchema.parse({ ...order, owner: "0xabc" })).toThrow();
    expect(() => OrderSchema.parse({ ...order, action: { ...order.action, amount: "-1" } })).toThrow();
  });
  it("converts QOR to uqor exactly", () => {
    expect(toUqor("1.5")).toBe("1500000");
    expect(toUqor(10)).toBe("10000000");
    expect(() => toUqor("1.1234567")).toThrow();
  });
});
