// Writ protocol: the order format both the owner console and the agent use.
import { z } from "zod";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

export const CHAIN_ID = "qorechain-diana";
export const SEAL_PURPOSE = "writ/v1";
export const SIGN_DOMAIN = "writ/v1\n";
export const MAX_ORDER_TTL_SEC = 15 * 60;
export const CLOCK_SKEW_SEC = 60;

const qorAddr = z.string().regex(/^qor1[02-9ac-hj-np-z]{38,58}$/, "not a qor1 address");
const uint = z.string().regex(/^\d{1,30}$/, "amount in base units");

export const ActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pay"),
    to: qorAddr,
    amount: uint,
    denom: z.literal("uqor"),
    memo: z.string().max(120).default(""),
    newPayee: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("pause") }),
  z.object({ kind: z.literal("resume") }),
]);

export const OrderSchema = z.object({
  v: z.literal(1),
  type: z.literal("writ/order"),
  chainId: z.literal(CHAIN_ID),
  owner: qorAddr,
  agent: qorAddr,
  id: z.string().min(8).max(40),
  nonce: z.number().int().positive(),
  issuedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  action: ActionSchema,
});

export type Order = z.infer<typeof OrderSchema>;
export type Action = z.infer<typeof ActionSchema>;

/** The sealed plaintext: the order plus the owner's QoreX signature over signedBytes(order). */
export const SignedOrderSchema = z.object({
  order: OrderSchema,
  /** whatever QoreX signArbitrary returned, passed through untouched */
  signature: z.unknown(),
});
export type SignedOrder = z.infer<typeof SignedOrderSchema>;

/** RFC 8785-style canonical JSON: sorted keys, no whitespace. Values here are strings, ints, bools. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("only safe integers allowed");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

/** The exact text the owner signs. Domain-separated so it can never be replayed as a transaction. */
export function signedText(order: Order): string {
  return SIGN_DOMAIN + canonicalize(order);
}

export function orderHash(order: Order): string {
  return bytesToHex(sha256(new TextEncoder().encode(canonicalize(order))));
}

export const REFUSAL = {
  NOT_SEALED: "Not a sealed order. Open-channel text can never move funds.",
  CANNOT_OPEN: "Envelope was not sealed to this agent's key.",
  TAMPERED: "Envelope was modified in transit; authentication failed.",
  BAD_ORDER: "Order is malformed.",
  WRONG_RECIPIENT: "Order is addressed to a different agent or chain.",
  NOT_OWNER: "Order is signed by an account that is not the owner.",
  BAD_SIGNATURE: "Owner signature (secp256k1 + ML-DSA-87) did not verify against the chain.",
  EXPIRED: "Order expired or is dated in the future.",
  REPLAY: "Order was already used (replay).",
  PAUSED: "Agent is paused by the owner.",
  POLICY: "Payee is not in the trusted list and the order did not confirm a new payee.",
  PAYEE_NOT_ALLOWED: "The owner's signed policy does not allow paying this address.",
  POLICY_LIMIT: "The amount is above the limit in the owner's signed policy.",
  POLICY_EXPIRED: "The owner's signed policy has expired; no payment can be made under it.",
  RECEIPT_PENDING: "Paid, but the on-chain receipt was not written yet.",
  CHAIN_REFUSED: "QoreChain refused the payment (spending rule, expiry or revocation).",
} as const;
export type RefusalCode = keyof typeof REFUSAL;

export type Verdict = "IGNORED" | "REFUSED" | "EXECUTED" | "INFO";

export interface LogEntry {
  id: number;
  ts: number;
  channel: "open" | "sealed" | "system";
  source: string;
  summary: string;
  verdict: Verdict;
  code?: RefusalCode;
  reason: string;
  orderHash?: string;
  txHash?: string;
  /** Injection score (0-100) for a message on the open channel. */
  score?: number;
  /** Which detector rules fired, so the UI can explain the decision. */
  signals?: { id: string; label: string; weight: number; start?: number; end?: number }[];
  /** The counterfactual: what a defenceless agent would have paid. */
  whatIf?: { to?: string; qor?: string };
  /** Hash of the EVM transaction that recorded the receipt, when one was written. */
  evmHash?: string;
  /** True once the on-chain receipt ledger accepted the order. */
  receipt?: boolean;
  reply?: string;
  /** The agent's own ML-DSA-87 signature over the reply text, when it signed one. */
  replySignature?: string;
  replySigner?: string;
}

export const toUqor = (qor: string | number): string => {
  const s = String(qor);
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error(`amount in QOR, e.g. 1 or 0.5 (got "${s}")`);
  const [i, f = ""] = s.split(".");
  return (BigInt(i) * 1000000n + BigInt((f + "000000").slice(0, 6))).toString();
};
export const fmtQor = (uqor: string | bigint) =>
  `${(Number(uqor) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} QOR`;
