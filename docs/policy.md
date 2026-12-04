# The policy the agent cannot argue with

Three layers bound what the agent can spend, and they are deliberately in
different places:

| Layer | Enforced by | Set by | Can the agent raise it? |
|---|---|---|---|
| Per payment / per day | `x/abstractaccount` spending rules on QoreChain | the owner, once, when linking the authenticator | no |
| Scoped EVM window | `MsgOpenEVMWindow` (blocks, txs, value, targets) | the owner or the treasury key, signed | no — it can be opened only by the key holder, and a PQC key rotation closes it |
| `data/policy.json` | the agent, before it pays | the operator, in the same directory as its keys | it could ignore the file, but then it is not paying either |

The third layer exists so the agent can be *stricter than the chain* without a
chain upgrade: fewer payees, smaller amounts, an earlier expiry.

```json
{
  "payees": ["qor1a8l5cmqh7v76ef9rlal47hcney5z7pflpe6lam"],
  "perTxUqor": "5000000",
  "perDayUqor": "20000000",
  "expiresAt": 1797000000,
  "signedBy": "qor1a8l5cmqh7v76ef9rlal47hcney5z7pflpe6lam",
  "note": "November invoices only"
}
```

Every order is checked against it between the replay check and execution, and
each failure has its own refusal code so the console can explain it:

- `PAYEE_NOT_ALLOWED` — the address is not in the list;
- `POLICY_LIMIT` — the amount is above `perTxUqor`;
- `POLICY_EXPIRED` — `expiresAt` has passed, so nothing is paid until a new
  policy lands.

A missing file means "no policy": the chain limits are then the only limits.
A malformed file is treated as missing, because a typo must not brick the agent —
the chain still holds.

`/status` exposes the policy as `policy: { payees, perTx, perDay, expiresAt, signedBy }`,
and the console prints it under **What the agent may do**.

## The scoped window

`MsgOpenEVMWindow` also takes `allowedTargets` and `nativeOnly`. A window that
names the receipt ledger as its only target means the agent's entire EVM lane can
write to that one contract and nothing else — no transfers, no other calls, no
contract creation. That is a target limit enforced by the chain, not by us.

The first window has to be unscoped, because the ledger is deployed through it.
Every renewal after that is scoped:

```bash
npx tsx src/cli/keeper.ts --force   # close, then open scoped to the ledger
```

A window lasts at most 17,280 blocks — about five hours on the testnet — so run
the keeper on a schedule:

```cron
*/20 * * * * cd ~/writ && PATH=$HOME/.local/node20/bin:$PATH npx tsx apps/agent/src/cli/keeper.ts >> ~/keeper.log 2>&1
```

Without a live window, payments still settle on the cosmos lane but the EVM
receipt is not written; the console shows **receipt pending** rather than
pretending otherwise.
