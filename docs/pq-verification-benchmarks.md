# What it costs to verify a post-quantum signature on chain

*Written 3 December 2026, in response to the question “is there an audited Solidity library for
post-quantum signatures?”. Every number below is quoted from the source named next to it; nothing
here is our benchmark.*

## The numbers

| Where | Scheme | Cost per verification | Notes |
|---|---|---|---|
| QoreChain `x/pqc` / `pqcVerify` precompile | ML-DSA-87 (Dilithium-5) | native — priced as a precompile, not as contract execution | the signature check happens in consensus, next to the Ed25519-style checks; no verifier contract is deployed |
| Fireblocks `evm-ml-dsa-verifier` | ML-DSA-44 | **1,226,311 gas** | research code, **not audited**; 6.6× cheaper than the previous best (8,094,831 gas) |
| Fireblocks, key publication | — | ~4.11M gas, once per key | the prepared key is 20,545 bytes of contract code |
| Lamport / Winternitz | hash-based | cheap to verify, large keys and one-time signatures | the pragmatic fallback; key and signature sizes are the cost, not gas |
| secp256k1 (for scale) | ECDSA | ~3,000 gas | what we are all replacing |

Sources: Fireblocks, *Post-Quantum Signatures on Ethereum Just Got 6.6× Cheaper* (2 Sep 2026) and
`github.com/fireblocks-labs/evm-ml-dsa-verifier`; QoreChain docs, *Post-Quantum Security*
(`docs.qorechain.io/architecture/post-quantum-security`).

Two caveats matter more than the numbers:

- Fireblocks' figure covers `verify()` only. A real transaction adds the 21,000 base cost plus
  calldata for a 2,420-byte signature.
- “Not audited” is the actual bottleneck. The gas argument is mostly settled; trust is not.

## Why Writ does not ship a verifier

Writ runs where verification is native. On QoreChain every cosmos-path transaction already carries an
ML-DSA-87 signature beside the classical one, and the classical fallback is closed — the check is
part of block validity, not a contract anyone can get wrong. Adding a Solidity verifier would be
slower and less safe than the chain's own precompile, so the order format treats the check as a
protocol fact.

That is also the honest answer to “why not Ethereum?”: the same order would need the EVM verifier,
the key blob, and the gas — which is the bridge this repository would have to publish, not the
product it ships.

## What an audited library would actually require

If we publish one, these are the gates we would hold ourselves to:

1. **FIPS 204 test vectors**, all three parameter sets, plus malformed and edge-case encodings.
2. **Negative tests** by construction: wrong message, wrong public key, tampered hint bits, signature
   malleability, and a forger that tries the known lattice shortcuts.
3. **Differential testing** against a reference implementation (the PQClean / liboqs build) on
   generated vectors, not just the fixed ones.
4. **Constant-time review** of the rejection sampling and the NTT — a verifier is public-input, but
   the decode path still leaks on malformed input if written carelessly.
5. **Key handling**: who prepares the key blob, how it is bound to an identity, and what happens on
   rotation. Half of the Fireblocks cost is key publication, and none of it is the signature math.
6. **Replay binding**: an order hash, a nonce, and an expiry inside the signed text — a verifier that
   only answers “is this signature valid for these bytes” invites the Bybit failure again.
7. **An audit**, published with the report. Until then the README says “not audited” and the code
   says so in the first line.

## Where Writ is exposed today

One place, and it is documented rather than hidden: a QoreChain account is post-quantum protected only
after it registers an ML-DSA-87 key, and that first registration is signed with the classical key
alone. Register before the account holds funds. After registration the hybrid path is mandatory and
the classical downgrade is closed.
