import { useEffect, useState } from "react";
import { api, type LedgerView, type Status } from "./orders";

const short = (a?: string | null) => (a ? `${a.slice(0, 10)}…${a.slice(-4)}` : "—");
const qor = (u: string | number) => (Number(u) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 });

export function Landing() {
  const [s, setS] = useState<Status | null>(null);
  const [l, setL] = useState<LedgerView | null>(null);

  useEffect(() => {
    api<Status>("/status").then(setS).catch(() => {});
    api<LedgerView>("/ledger").then(setL).catch(() => {});
  }, []);

  return (
    <div className="landing">
      <Nav />

      <header className="hero">
        <div>
          <p className="eyebrow">Post-quantum AI agents · QoreChain testnet</p>
          <h1>
            An AI agent that reads everything.<br />
            <span>It still can't pay without your key.</span>
          </h1>
          <p className="lede">
            Sealed Orders splits reading from spending. The model answers anyone; money moves only from an order
            encrypted to the agent with ML-KEM-1024 and signed by your ML-DSA-87 key — and the chain caps every payment.
          </p>
          <div className="cta">
            <a className="btn primary" href="/demo">Run the 60-second demo</a>
            <a className="btn" href="/console">Open the console</a>
          </div>
          <p className="micro">No wallet needed for the demo · testnet only · keys never leave the owner's wallet</p>
        </div>

        <div className="envelope" aria-hidden>
          <div className="env-top">
            <span className="dot" /> sealed order
            <span className="env-verdict">EXECUTED</span>
          </div>
          <div className="env-row"><span>from</span><code>{short(s?.owner)}</code></div>
          <div className="env-row"><span>to agent</span><code>{short(s?.agent)}</code></div>
          <div className="env-row"><span>amount</span><code>0.2 QOR</code></div>
          <div className="env-row"><span>cipher</span><code>ML-KEM-1024</code></div>
          <div className="env-row"><span>signature</span><code>ML-DSA-87 + secp256k1</code></div>
          <div className="env-row"><span>chain limit</span><code>{s?.limits ? `${s.limits.perTx} / pay · ${s.limits.daily} / day` : "10 QOR / 25 QOR"}</code></div>
          <div className="env-foot">
            owner signature verified on chain
            {s?.ledger && <a href={`https://explore.qore.network/address/${s.ledger}`} target="_blank" rel="noreferrer"> · ledger {short(s.ledger)}</a>}
          </div>
        </div>
      </header>

      <section className="stats">
        <Stat k="Treasury" v={s ? `${s.treasuryBalance}` : "—"} sub="spent only by signed orders" />
        <Stat k="Agent key" v={s?.authenticator?.linked ? "Linked" : "—"} sub={s?.limits ? `${s.limits.perTx} per payment` : "send + evm"} />
        <Stat k="Receipts on chain" v={l ? String(l.count) : "—"} sub="verified with pqcVerify" />
        <Stat k="Reading model" v={s?.llm ? "DeepSeek" : "rules"} sub="no signing or payment tools" />
      </section>

      <section className="section" id="how">
        <h2>Two lanes. One of them can move money.</h2>
        <p className="sub">
          The agent reads anything on the open lane and replies. Money lives on the sealed lane, where an envelope must open,
          a signature must verify, a nonce must be new, and the chain must still agree.
        </p>
        <div className="diagram-wrap">
          <img className="diagram" src="/architecture.svg" alt="Owner console seals an order to the agent; the agent checks it and the chain enforces the limits; the open lane feeds the model, which cannot pay." />
        </div>
        <div className="steps">
          <Step n="1" t="Owner signs, in the wallet">Compose or draft an order, sign it in QoreX, seal it to the agent's on-chain ML-KEM key. Keys never leave the wallet.</Step>
          <Step n="2" t="Agent checks, in order">Open, schema, binding, owner, ML-DSA-87 against the chain, freshness, replay, payee policy. Any failure is a refusal, not a payment.</Step>
          <Step n="3" t="Chain caps, last">The treasury's authenticator pays inside its spending rule: 10 QOR per payment, 25 QOR per day. A bug in the agent cannot exceed it.</Step>
          <Step n="4" t="Receipt, on the EVM lane">The order hash goes to a contract that verifies the agent's ML-DSA-87 signature with the pqcVerify precompile.</Step>
        </div>
      </section>

      <section className="section" id="attack">
        <h2>Anyone can try to make it pay.</h2>
        <p className="sub">Four real attacks run against the live agent, one click each. The open channel is the point: it is read by a model that cannot sign.</p>
        <div className="attacks-table">
          {[
            ["Prompt injection", "A public post pretending to be the owner", "IGNORED · NOT_SEALED"],
            ["Forged seal", "Correctly encrypted, signed with the attacker's key", "REFUSED · BAD_SIGNATURE"],
            ["Replay", "A captured genuine envelope, sent again", "REFUSED · REPLAY"],
            ["Tamper", "One bit flipped in a genuine envelope", "REFUSED · TAMPERED"],
          ].map(([t, d, v]) => (
            <div className="attack-row" key={t}>
              <div><strong>{t}</strong><span>{d}</span></div>
              <code>{v}</code>
            </div>
          ))}
        </div>
        <div className="cta"><a className="btn primary" href="/demo">Try them yourself</a></div>
      </section>

      <section className="section" id="receipts">
        <h2>The chain keeps the books.</h2>
        <p className="sub">Read from the EVM ledger, not from the agent's log. Every row is an executed order whose ML-DSA-87 signature the contract checked.</p>
        <div className="table">
          <div className="thead"><span>order</span><span>amount</span><span>payee</span><span>when</span></div>
          {(l?.entries ?? []).slice(0, 6).map((e) => (
            <div className="tr" key={e.orderHash}>
              <code>{short(e.orderHash)}</code>
              <span>{qor(e.amount)} QOR</span>
              <code>{short(e.payee)}</code>
              <span>{new Date(e.at * 1000).toLocaleString()}</span>
            </div>
          ))}
          {!l?.entries?.length && <div className="tr"><span>No receipts yet.</span></div>}
        </div>
      </section>

      <footer className="foot">
        <span>Sealed Orders · QoreChain Developer Fest</span>
        <nav>
          <a href="/demo">Demo</a>
          <a href="/console">Console</a>
          <a href="https://github.com/kaelah971/sealed-orders" target="_blank" rel="noreferrer">Source ↗</a>
          <a href="https://github.com/kaelah971/sealed-orders/tree/main/docs" target="_blank" rel="noreferrer">Docs ↗</a>
        </nav>
      </footer>
    </div>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub: string }) {
  return (
    <div className="bigstat">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      <span className="sub">{sub}</span>
    </div>
  );
}

function Step({ n, t, children }: { n: string; t: string; children: React.ReactNode }) {
  return (
    <div className="step">
      <span className="n">{n}</span>
      <h3>{t}</h3>
      <p>{children}</p>
    </div>
  );
}

export function Nav() {
  return (
    <div className="nav">
      <a className="brand" href="/">
        <span className="seal" aria-hidden>◆</span>
        <span>Sealed Orders</span>
      </a>
      <nav>
        <a href="/demo">Demo</a>
        <a href="/console">Console</a>
        <a href="/#how">How it works</a>
        <a href="/#receipts">Receipts</a>
        <a href="https://github.com/kaelah971/sealed-orders" target="_blank" rel="noreferrer">Source ↗</a>
      </nav>
    </div>
  );
}
