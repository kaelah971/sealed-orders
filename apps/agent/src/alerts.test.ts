import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { notify, sign } from "./alerts.js";

let close: (() => void) | null = null;

afterEach(() => { close?.(); close = null; delete process.env.ALERT_WEBHOOK_URL; delete process.env.ALERT_WEBHOOK_SECRET; });

async function receiver(onBody: (body: string, headers: Record<string, string | string[] | undefined>) => void): Promise<string> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { onBody(body, req.headers); res.writeHead(200); res.end("ok"); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  close = () => server.close();
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/hook`;
}

describe("alerts", () => {
  it("posts a signed alert", async () => {
    let seen = { body: "", sig: "" };
    const url = await receiver((body, headers) => { seen = { body, sig: String(headers["x-sealed-signature"] ?? "") }; });
    process.env.ALERT_WEBHOOK_URL = url;
    process.env.ALERT_WEBHOOK_SECRET = "s3cret";
    expect(await notify({ kind: "blocked", summary: "test" })).toBe(true);
    expect(JSON.parse(seen.body).summary).toBe("test");
    expect(seen.sig).toBe(sign(seen.body, "s3cret"));
  });

  it("does nothing when no webhook is configured", async () => {
    expect(await notify({ kind: "executed", summary: "x" })).toBe(false);
  });

  it("never throws when the webhook is unreachable", async () => {
    process.env.ALERT_WEBHOOK_URL = "http://127.0.0.1:9/none";
    expect(await notify({ kind: "executed", summary: "x" })).toBe(false);
  });
});
