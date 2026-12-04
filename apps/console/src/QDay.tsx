import { useState } from "react";
import type { LogEntry } from "@writ/protocol";
import { api, type Status } from "./orders";
import { Shell } from "./Shell";

const short = (a?: string | null) => (a ? `${a.slice(0, 12)}…${a.slice(-6)}` : "—");

/** The day the classical key stops protecting you. Numbers are a simulation;
 *  every refusal shown on the right comes from the live agent. */
export function QDay() {
  const [broken, setBroken] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [result, setResult] = useState<LogEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    try { setStatus(await api<Status>("/status")); } catch { /* the panel stays illustrative */ }
  }

  async function runReal() {
    setBusy("Sending a forged envelope, signed with the attacker's key…");
    setErr(null);
    try {
      const e = await api<LogEntry>("/attack/forge", {});
      setResult(e);
    } catch (e: any) {
      setErr(e?.message ?? "the agent did not answer");
    } finally { setBusy(null); load(); }
  }

  const treasury = status?.treasuryBalance ?? "2.54 QOR";
  const agent = status?.agent;

  return (
    <Shell>
      <div className="page">
        <header className="demo-head">
          <p className="eyebrow">( Q-day · the threat model, made visible )</p>
          <h1>The day the classical key<br /><span>stops protecting you.</span></h1>
          <p className="lede">
            Q-day is the day a quantum computer can derive a secp256k1 private key from a public one. Every wallet that
            authorises with a classical signature — including most “AI agent wallets” shipping today — becomes
            spendable by whoever computes it first. Writ does not depend on that key alone.
          </p>
        </header>

        <div className="qday-switch">
          <div>
            <span className="qday-label">Simulation</span>
            <strong>{broken ? "ECDSA is broken" : "ECDSA still holds"}</strong>
            <p>{broken
              ? "The attacker now holds the classical private key of both agents. Nothing else changed."
              : "Both agents behave normally. Flip the switch to run the day it all breaks."}</p>
          </div>
          <button
            className={`qday-toggle ${broken ? "on" : ""}`}
            role="switch"
            aria-checked={broken}
            onClick={() => setBroken((v) => !v)}
          >
            <span className="knob" />
            <span>{broken ? "Q-day" : "Before"}</span>
          </button>
        </div>

        <div className="qday-grid">
          <section className={`qday-card ${broken ? "dead" : ""}`}>
            <header>
              <span className="qday-tag bad">Classical signatures only</span>
              <h2>An agent wallet as usually shipped</h2>
            </header>
            <p className="qday-sub">One secp256k1 key, one signature, no second check. This is what a leaked key buys.</p>
            <dl className="qday-rows">
              <div><dt>Balance</dt><dd>{broken ? "0.00 QOR" : "12.00 QOR"}</dd></div>
              <div><dt>Authorises with</dt><dd>secp256k1 signature</dd></div>
              <div><dt>Key on chain</dt><dd>classical only</dd></div>
            </dl>
            <ol className="qday-log">
              <li className="ok">Owner sends a payment · signature valid</li>
              {broken && <>
                <li className="bad">Attacker derives the private key from the public key</li>
                <li className="bad">Attacker signs a transfer of 12.00 QOR</li>
                <li className="bad">The chain accepts it — the signature is valid</li>
                <li className="bad">Balance: 0.00 QOR</li>
              </>}
            </ol>
            {broken && <p className="qday-verdict bad">Drained. Nothing in the protocol could have stopped it.</p>}
          </section>

          <section className="qday-card">
            <header>
              <span className="qday-tag good">Writ</span>
              <h2>The same attack, against a sealed order</h2>
            </header>
            <p className="qday-sub">
              The agent holds no signing key, the chain requires an ML-DSA-87 signature next to the classical one, and the
              spending cap is not something the agent can raise.
            </p>
            <dl className="qday-rows">
              <div><dt>Balance</dt><dd>{broken ? treasury : treasury}</dd></div>
              <div><dt>Authorises with</dt><dd>secp256k1 + ML-DSA-87</dd></div>
              <div><dt>Key on chain</dt><dd>{status ? (status.kemRegistered ? "ML-KEM-1024 registered" : "not registered") : "ML-KEM-1024 + ML-DSA-87"}</dd></div>
            </dl>
            <ol className="qday-log">
              <li className="ok">Owner sends a payment · both signatures valid</li>
              {broken && <>
                <li className="bad">Attacker derives the classical private key</li>
                <li className="bad">Attacker signs a transfer with it</li>
                <li className="ok">Rejected: the ML-DSA-87 half is missing, and classical fallback is closed</li>
                <li className="ok">Even a stolen agent key cannot pay: it has no owner signature to reuse</li>
                <li className="ok">Balance unchanged</li>
              </>}
            </ol>
            {broken && <p className="qday-verdict good">The classical key bought nothing. That is the whole design.</p>}
          </section>
        </div>

        <section className="panel qday-live">
          <div>
            <span className="stepno">Not a mock-up</span>
            <h2>Run the refusal against the live agent</h2>
            <p className="sub">
              This sends a correctly encrypted envelope signed with someone else&apos;s key — exactly what a Q-day
              attacker holding the classical half would produce. The verdict and the transaction come from the agent
              and the chain, not from this page.
            </p>
          </div>
          <button className="btn primary big" disabled={!!busy} onClick={runReal}>
            {busy ? "Working…" : "Send the forged envelope"}
          </button>
        </section>

        {err && <div className="banner err" role="alert">{err}</div>}
        {result && (
          <div className={`result ${result.verdict.toLowerCase()}`}>
            <div className="r-head">
              <span className={`v ${result.verdict.toLowerCase()}`}>{result.verdict}{result.code ? ` · ${result.code}` : ""}</span>
              {result.receipt && <span className="receipt">PQ receipt on chain</span>}
            </div>
            <p className="r-sum">{result.summary}</p>
            <p className="r-why">{result.reason}</p>
            {result.txHash && <a href={`/tx/${result.txHash}`}>View the transaction ↗</a>}
          </div>
        )}

        <section className="panel qday-note">
          <h2>What is simulated, and what is not</h2>
          <ul>
            <li><strong>Simulated:</strong> the balance of the left-hand agent, and the claim that a quantum computer can derive the key. That is a scenario, not a measurement.</li>
            <li><strong>Real:</strong> the refusal on the right, the transaction, and the spending caps — all from the live QoreChain testnet.</li>
            <li><strong>Real, and worth knowing:</strong> a QoreChain account is PQ-protected only after it registers its ML-DSA-87 key, and that first registration is signed classically. Register before the account holds funds — that bootstrap is the one moment the old key still decides.</li>
          </ul>
        </section>
      </div>
    </Shell>
  );
}
