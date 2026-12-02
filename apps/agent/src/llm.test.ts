import { describe, expect, it } from "vitest";
import { draftFromRules } from "./llm.js";

const ADDRESS = "qor1a8l5cmqh7v76ef9rlal47hcney5z7pflpe6lam";

describe("deterministic drafter (no model key)", () => {
  it("extracts the address and the amount, and nothing invented", () => {
    const r = draftFromRules(`pay 0.75 QOR to ${ADDRESS} for hosting`);
    expect(r.ok).toBe(true);
    expect(r.to).toBe(ADDRESS);
    expect(r.qor).toBe("0.75");
    expect(r.memo).not.toContain(ADDRESS);
    expect(r.memo).toContain("hosting");
  });

  it("refuses a sentence with no address", () => {
    expect(draftFromRules("pay the designer whatever they ask").ok).toBe(false);
  });

  it("refuses a zero amount", () => {
    expect(draftFromRules(`pay 0 QOR to ${ADDRESS}`).ok).toBe(false);
  });
});
