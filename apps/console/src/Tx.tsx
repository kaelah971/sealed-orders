import { useEffect, useState } from "react";
import { api } from "./orders";
import { Shell } from "./Shell";

interface TxView {
  hash: string; code: number; height: string; time: string;
  gasWanted: string; gasUsed: string; memo: string;
  fee: { denom: string; amount: string }[];
  messages: string[]; rawLog: string;
  events: { type: string; attrs: { k: string; v: string }[] }[];
  error?: string;
}

export function Tx() {
  const hash = (window.location.pathname.replace(/^\/tx\/?/, "") || new URLSearchParams(location.search).get("hash") || "").trim();
  const [tx, setTx] = useState<TxView | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!hash) { setErr("no transaction hash in the link"); return; }
    api<TxView>(`/tx?hash=${encodeURIComponent(hash)}`).then((t) => (t.error ? setErr(t.error) : setTx(t))).catch((e) => setErr(e.message));
  }, [hash]);

  const events = tx?.events ?? [];
  const failed = events.some((e) => e.type === "abstractaccount_execution_failed");
  const verified = events.some((e) => e.type === "pqc_hybrid_verify");
  // the payment transfers carry msg_index; the fee transfer to the collector does not
  const transfers = events.filter((e) => e.type === "transfer" && e.attrs.some((a) => a.k === "msg_index"));

  return (
    <Shell>
    <div className="page">
      <header className="demo-head">
        <p className="eyebrow">( transaction · QoreChain testnet )</p>
        <h1>The chain's own record.</h1>
        <p className="lede">Read from the testnet node, not from the agent. A hash is enough.</p>
      </header>

      <div className="tx-wrap">
        {err && <div className="panel"><p style={{ color: "var(--bad)", margin: 0 }}>{err}</p></div>}
        {!tx && !err && <div className="panel"><p style={{ color: "var(--muted)", margin: 0 }}>Reading the testnet…</p></div>}
        {tx && (
          <>
            <div className="panel">
              <div className="tx-status">
                <span className={`pill ${failed ? "bad" : "good"}`}>{failed ? "EXECUTION REFUSED" : "CONFIRMED"}</span>
                {verified && <span className="pill good">ML-DSA-87 VERIFIED</span>}
                <code className="tx-hash">{tx.hash}</code>
              </div>
              <dl className="tx-grid">
                <div><dt>Block</dt><dd>{tx.height}</dd></div>
                <div><dt>Time</dt><dd>{new Date(tx.time).toLocaleString()}</dd></div>
                <div><dt>Gas used</dt><dd>{tx.gasUsed} / {tx.gasWanted}</dd></div>
                <div><dt>Fee</dt><dd>{(tx.fee ?? []).map((f) => `${(Number(f.amount) / 1e6).toFixed(6)} QOR`).join(", ") || "—"}</dd></div>
              </dl>
              {tx.memo && <p className="tx-memo"><span>memo</span><code>{tx.memo}</code></p>}
              <p className="tx-msgs">{(tx.messages ?? []).map((m) => m.split(".").pop()).join(" · ")}</p>
              {failed && (
                <p className="tx-fail">
                  {events.find((e) => e.type === "abstractaccount_execution_failed")?.attrs.find((a) => a.k === "reason")?.v}
                </p>
              )}
              {transfers.map((t, i) => (
                <p className="tx-transfer" key={i}>
                  {(Number((t.attrs.find((a) => a.k === "amount")?.v ?? "0").replace("uqor", "")) / 1e6).toFixed(2)} QOR
                  → <code>{t.attrs.find((a) => a.k === "recipient")?.v}</code>
                </p>
              ))}
            </div>

            <div className="panel">
              <h2>Events</h2>
              <ul className="tx-events">
                {events.map((e, i) => (
                  <li key={i}>
                    <span className="ev-type">{e.type}</span>
                    <span className="ev-attrs">{e.attrs.filter((a) => a.v && a.v.length < 90).slice(0, 4).map((a) => `${a.k}=${a.v}`).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="micro" style={{ textAlign: "center" }}>
              The public explorer opens on mainnet by default; switch its toggle to <b>Testnet</b>.{" "}
              <a href={`https://explore.qore.network/tx/${tx.hash}`} target="_blank" rel="noreferrer">Open it there ↗</a>
            </p>
          </>
        )}
      </div>
    </div>
    </Shell>
  );
}
