// Alerts: a signed webhook when something the owner should know about happens.
// Fire-and-forget by design — an unreachable webhook must never block a payment.
import { createHmac } from "node:crypto";

export interface Alert {
  kind: "blocked" | "quarantine" | "executed" | "receipt_failed";
  summary: string;
  detail?: string;
  href?: string;
  at?: string;
}

export function sign(body: string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

export function alertsConfigured(): boolean {
  return Boolean(process.env.ALERT_WEBHOOK_URL);
}

/** POST the alert, signed, with a short timeout. Returns whether it was delivered. */
export async function notify(alert: Alert): Promise<boolean> {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return false;
  const body = JSON.stringify({ type: "sealed-orders", ...alert, at: alert.at ?? new Date().toISOString() });
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const secret = process.env.ALERT_WEBHOOK_SECRET;
    if (secret) headers["x-sealed-signature"] = sign(body, secret);
    const r = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(5000) });
    return r.ok;
  } catch {
    return false;
  }
}
