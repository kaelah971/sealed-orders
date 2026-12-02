// Rate limiting that survives a proxy. Behind Vercel every request carries the
// proxy's address in `req.ip`, so keying on it makes one bucket for the whole
// world. Use the first X-Forwarded-For hop when present, and keep a global cap
// as a backstop against someone rotating addresses.

export interface Limiter {
  hit(req: { ip: string; headers: Record<string, unknown> }): boolean;
  key(req: { ip: string; headers: Record<string, unknown> }): string;
}

export function clientKey(req: { ip: string; headers: Record<string, unknown> }): string {
  // One trusted proxy in front (Vercel). Prefer x-real-ip; if only XFF is present,
  // take the LAST hop, because a client can prepend a forged first hop.
  const real = req.headers["x-real-ip"];
  if (real) return (Array.isArray(real) ? real[0] : String(real)).trim();
  const raw = req.headers["x-forwarded-for"];
  const list = String(Array.isArray(raw) ? raw[0] : raw ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return list.length ? list[list.length - 1] : req.ip || "unknown";
}

export function makeLimiter(perKey: number, windowMs = 60_000, globalMax = perKey * 25): Limiter {
  const keys = new Map<string, number[]>();
  let global: number[] = [];

  const recent = (arr: number[], now: number) => arr.filter((t) => now - t < windowMs);

  return {
    key: clientKey,
    hit(req) {
      const now = Date.now();
      global = recent(global, now);
      global.push(now);
      // Trim the key map so a long-running process does not grow without bound.
      if (keys.size > 5000) {
        for (const [k, v] of keys) if (!recent(v, now).length) keys.delete(k);
      }
      const k = clientKey(req);
      const arr = recent(keys.get(k) ?? [], now);
      arr.push(now);
      keys.set(k, arr);
      if (global.length > globalMax) return true;
      return arr.length > perKey;
    },
  };
}
