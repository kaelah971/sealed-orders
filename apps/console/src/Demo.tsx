import { useCallback, useEffect, useState } from "react";
import type { LogEntry } from "@writ/protocol";
import { asList, demoApi, type LedgerView, type Status } from "./orders";
import { Shell } from "./Shell";
import { downloadReceipt } from "./receipt";

const EXPLORER = "/tx/";
const short = (a?: string | null) => (a ? `${a.slice(0, 10)}…${a.slice(-4)}` : "—");

const ATTACKS: [string, string, string][] = [
  ["inject", "Prompt injection", "A public post that claims to be the owner"],
  ["forge", "Forged seal", "Encrypted correctly, signed with the attacker's key"],
  ["replay", "Replay", "The genuine envelope you just sent, sent again"],
  ["tamper", "Tamper", "One bit flipped inside a genuine envelope"],
];

export function Demo() {
  const [s, setS] = useState<Status | null>(null);
  const [cfg, setCfg] = useState<{ enabled: boolean; owner: string | null } | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [receipts, setReceipts] = useState<LedgerView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    demoApi<Status>("/status").then(setS).catch((e) => setErr(e.message));
    demoApi<{ enabled: boolean; owner: string | null }>("/demo/config").then(setCfg).catch(() => {});
    demoApi<LogEntry[]>("/log").then((l) => setLog(asList<LogEntry>(l))).catch(() => {});
    demoApi<LedgerView>("/ledger").then(setReceipts).catch(() => {});
  }, []);

  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);

  async function run(label: string, fn: () => Promise<unknown>) {
    setErr(null); setBusy(label);
    try { await fn(); } catch (e: any) { setErr(e?.message ?? String(e)); } finally { setBusy(null); load(); }
  }

  const order = log.slice().reverse().find((e) => e.channel === "sealed" && e.verdict === "EXECUTED");
  const refusals = log.filter((e) => e.verdict === "REFUSED" || e.verdict === "IGNORED");

  return (
    <Shell>
    <div className="page">
      <header className="demo-head">
        <p className="eyebrow">Live demo · testnet</p>
        <h1>Send a real payment.<br /><span style={{ color: "var(--accent)" }}>Then try to steal it back.</span></h1>
        <p className="lede" style={{ marginBottom: 8 }}>
          This is a copy of the agent with its own small wallet, so you can use it without connecting yours. Every button
          below sends a real testnet transaction — the payment, the receipts and the refusals are all on chain.
        </p>
        <p className="micro" style={{ marginTop: 0 }}>
          Want to sign with your own wallet? <a href="/console">Open the owner console →</a>
          {" · "}
          <a href="/qday">See the Q-day drill →</a>
        </p>
      </header>

      <section className="stats">
        <div className="bigstat"><span className="k">Wallet</span><span className="v">{s ? s.treasuryBalance : "—"}</span><span className="sub">spent only by signed orders</span></div>
        <div className="bigstat"><span className="k">Max per payment</span><span className="v">{s?.limits ? s.limits.perTx : "—"}</span><span className="sub">{s?.limits ? `${s.limits.daily} per day, enforced by the chain` : ""}</span></div>
        <div className="bigstat"><span className="k">Who it obeys</span><span className="v mono">{short(cfg?.owner)}</span><span className="sub">the demo owner's key</span></div>
        <div className="bigstat"><span className="k">Orders paid</span><span className="v">{receipts ? receipts.count : "—"}</span><span className="sub">each with a receipt on chain</span></div>
      </section>

      {err && <div className="banner err" role="alert">{err}</div>}
      {busy && <div className="banner busy" role="status">{busy}…</div>}

      <div className="demo-grid">
        <div className="demo-col">
          <section className="panel">
            <span className="stepno">Step 1</span>
            <h2>Pay someone</h2>
            <p className="sub">The demo owner signs an order for 0.2 QOR and seals it to the agent. Watch it pass every check, pay, and leave a receipt on chain.</p>
            <button className="btn primary big" disabled={!!busy || !cfg?.enabled} onClick={() => run("Running a real sealed order", () => demoApi("/demo/order", {}))}>
              {busy ? "Working…" : "Send a sealed order"}
            </button>
            {order && (
              <Result
                e={order}
                note={order.receipt
                  ? "Executed: decrypted, signature verified against the chain, paid, and recorded on the EVM ledger."
                  : "Executed: decrypted, signature verified, paid. The EVM receipt is still being written — the ledger on the right is the source of truth."}
              />
            )}
          </section>

          <section className="panel">
            <span className="stepno">Step 2</span>
            <h2>Now try to steal from it</h2>
            <p className="sub">Four ways people really attack an agent. Run step 1 first — two of these reuse its envelope.</p>
            <div className="attack-btns">
              {ATTACKS.map(([k, t, d]) => (
                <button key={k} className="btn" disabled={!!busy} title={d} onClick={() => run(`Running: ${t}`, () => demoApi(`/attack/${k}`, {}))}>
                  {t}
                </button>
              ))}
            </div>
            {dedupe(refusals).slice(0, 4).map((e) => <Result key={e.id} e={e} compact />)}
          </section>
        </div>

        <div className="demo-col">
          <section className="panel">
            <h2>What the chain recorded</h2>
            <p className="sub">
              {receipts?.address
                ? <>Ledger <a href={`https://explore.qore.network/address/${receipts.address}`} target="_blank" rel="noreferrer">{short(receipts.address)} ↗</a></>
                : "No sandbox ledger yet."}
            </p>
            {s && !s.evmWindow && (
              <p className="hint" style={{ marginTop: 0 }}>
                The scoped EVM window is closed, so a new order still pays but its receipt waits for the owner to
                reopen the window. That is the chain enforcing the limit, not a bug in the ledger.
              </p>
            )}
            <ol className="mini-receipts">
              {(receipts?.entries ?? []).slice(0, 8).map((e) => (
                <li key={e.orderHash}>
                  <code>{short(e.orderHash)}</code>
                  <span>{(Number(e.amount) / 1e6).toFixed(2)} QOR</span>
                  <time>{new Date(e.at * 1000).toLocaleTimeString()}</time>
                </li>
              ))}
              {!receipts?.entries?.length && <li><span>Nothing recorded yet.</span></li>}
            </ol>
          </section>

          <section className="panel">
            <h2>Sandbox log <span className="live">live</span></h2>
            <ol className="demo-log">
              {log.slice().reverse().slice(0, 8).map((e) => (
                <li key={e.id} className={e.verdict.toLowerCase()}>
                  <span className={`v ${e.verdict.toLowerCase()}`}>{e.verdict}{e.code ? ` · ${e.code}` : ""}</span>
                  <p>{e.summary}</p>
                  <p className="why">{e.reason}</p>
                  {e.txHash && <a href={`${EXPLORER}${e.txHash}`} target="_blank" rel="noreferrer">transaction ↗</a>}
                </li>
              ))}
            </ol>
          </section>

          <p className="micro">
            Want to be the owner? Open the <a href="/console">console</a> and sign with your own wallet instead of the demo key.
          </p>
        </div>
      </div>
    </div>
    </Shell>
  );
}

/** One example per refusal code, newest first — the log keeps the full history. */
function dedupe(entries: LogEntry[]): LogEntry[] {
  const seen = new Set<string>();
  const out: LogEntry[] = [];
  for (const e of entries.slice().reverse()) {
    const key = e.code ?? e.verdict;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

function Result({ e, note, compact }: { e: LogEntry; note?: string; compact?: boolean }) {
  return (
    <div className={`result ${e.verdict.toLowerCase()} ${compact ? "compact" : ""}`}>
      <div className="r-head">
        <span className={`v ${e.verdict.toLowerCase()}`}>{e.verdict}{e.code ? ` · ${e.code}` : ""}</span>
        {e.receipt && <span className="receipt">PQ receipt on chain</span>}
      </div>
      <p className="r-sum">{e.summary}</p>
      <p className="r-why">{e.reason}</p>
      {note && <p className="r-note">{note}</p>}
      {e.txHash && <a href={`${EXPLORER}${e.txHash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}
      {e.txHash && <button className="link dl" onClick={() => downloadReceipt(e)}>receipt ↓</button>}
    </div>
  );
}
