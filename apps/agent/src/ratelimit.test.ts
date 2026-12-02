import { describe, expect, it } from "vitest";
import { makeLimiter } from "./ratelimit.js";

const req = (ip: string, xff?: string) => ({ ip, headers: xff ? { "x-forwarded-for": xff } : {} });

describe("rate limiter behind a proxy", () => {
  it("keys on the forwarded client, not the proxy address", () => {
    const l = makeLimiter(2, 60_000, 100);
    const proxy = "10.0.0.1";
    expect(l.hit(req(proxy, "1.1.1.1"))).toBe(false);
    expect(l.hit(req(proxy, "1.1.1.1"))).toBe(false);
    expect(l.hit(req(proxy, "1.1.1.1"))).toBe(true);   // the same client
    expect(l.hit(req(proxy, "2.2.2.2"))).toBe(false);  // a different client is unaffected
  });

  it("uses the last hop when several are listed (a forged first hop must not help)", () => {
    const l = makeLimiter(1, 60_000, 100);
    expect(l.hit(req("10.0.0.1", "9.9.9.9, 10.0.0.1"))).toBe(false);
    expect(l.hit(req("10.0.0.1", "1.2.3.4, 10.0.0.1"))).toBe(true); // different forged prefix, same client
  });

  it("prefers x-real-ip over a forged x-forwarded-for", () => {
    const l = makeLimiter(1, 60_000, 100);
    const withReal = (xff: string) => ({ ip: "10.0.0.1", headers: { "x-forwarded-for": xff, "x-real-ip": "7.7.7.7" } });
    expect(l.hit(withReal("1.1.1.1"))).toBe(false);
    expect(l.hit(withReal("2.2.2.2"))).toBe(true);
  });

  it("still has a global cap against rotating addresses", () => {
    const l = makeLimiter(5, 60_000, 3);
    expect(l.hit(req("x", "1.0.0.1"))).toBe(false);
    expect(l.hit(req("x", "1.0.0.2"))).toBe(false);
    expect(l.hit(req("x", "1.0.0.3"))).toBe(false);
    expect(l.hit(req("x", "1.0.0.4"))).toBe(true);
  });

  it("forgets keys after the window", async () => {
    const l = makeLimiter(1, 20, 100);
    expect(l.hit(req("x", "1.0.0.1"))).toBe(false);
    expect(l.hit(req("x", "1.0.0.1"))).toBe(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(l.hit(req("x", "1.0.0.1"))).toBe(false);
  });
});
