// The owner's policy: a small, inspectable file the agent checks before it pays.
//
//   data/policy.json
//   { "payees": ["qor1…"], "perTxUqor": "5000000", "perDayUqor": "20000000",
//     "expiresAt": 1797000000, "signedBy": "qor1…" }
//
// The chain already caps what the treasury can spend. This file can only be
// *stricter*: fewer payees, smaller amounts, an earlier expiry. It is read on
// every order so editing it takes effect immediately, and a missing file means
// "no policy" — the chain limits are then the only limits.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Order, RefusalCode } from "@writ/protocol";

export interface Policy {
  payees: string[];
  perTxUqor: string | null;
  perDayUqor: string | null;
  expiresAt: number | null;
  signedBy: string | null;
  note?: string;
}

const FILE = process.env.POLICY_FILE ?? join(process.cwd(), "data", "policy.json");

export function currentPolicy(): Policy | null {
  try {
    if (!existsSync(FILE)) return null;
    const raw = JSON.parse(readFileSync(FILE, "utf8"));
    return {
      payees: Array.isArray(raw.payees) ? raw.payees.map(String) : [],
      perTxUqor: raw.perTxUqor == null ? null : String(raw.perTxUqor),
      perDayUqor: raw.perDayUqor == null ? null : String(raw.perDayUqor),
      expiresAt: raw.expiresAt == null ? null : Number(raw.expiresAt),
      signedBy: raw.signedBy == null ? null : String(raw.signedBy),
      note: raw.note,
    };
  } catch {
    return null; // a broken file must not stop the agent; the chain limits still hold
  }
}

/** Null when the order is inside the policy, otherwise the refusal to raise. */
export function checkPolicy(p: Policy | null, order: Order, nowSec = Math.floor(Date.now() / 1000)): { code: RefusalCode; detail?: string } | null {
  if (!p) return null;
  if (p.expiresAt && nowSec > p.expiresAt) {
    return { code: "POLICY_EXPIRED", detail: new Date(p.expiresAt * 1000).toISOString() };
  }
  if (order.action.kind !== "pay") return null;
  const a = order.action;
  if (p.payees.length && !p.payees.includes(a.to)) {
    return { code: "PAYEE_NOT_ALLOWED", detail: `${a.to.slice(0, 12)}…` };
  }
  if (p.perTxUqor && BigInt(a.amount) > BigInt(p.perTxUqor)) {
    return { code: "POLICY_LIMIT", detail: `${a.amount} > ${p.perTxUqor} uqor` };
  }
  return null;
}

/** Public shape for /status, so the console can show what the agent is bound to. */
export function policyView(p: Policy | null) {
  if (!p) return null;
  return {
    payees: p.payees,
    perTx: p.perTxUqor ? `${Number(p.perTxUqor) / 1e6} QOR` : null,
    perDay: p.perDayUqor ? `${Number(p.perDayUqor) / 1e6} QOR` : null,
    expiresAt: p.expiresAt ? new Date(p.expiresAt * 1000).toISOString() : null,
    signedBy: p.signedBy,
  };
}
