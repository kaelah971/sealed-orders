// Accepts the owner's message signature in the shapes wallets return and turns it into
// QoreSign's MessageSignature. QoreX documents signArbitrary as feeding verifyMessageWithChain
// directly; Keplr-style StdSignature and a few flat shapes are mapped as fallbacks. A forwarded
// signature that already matches QoreSign is passed through untouched.

type KeyType = "secp256k1" | "eth_secp256k1";

function toB64(v: unknown): string {
  if (typeof v === "string") {
    // Already base64 (or hex — convert a 0x-hex signature so the verifier sees bytes).
    if (/^0x[0-9a-f]+$/i.test(v)) return Buffer.from(v.slice(2), "hex").toString("base64");
    return v;
  }
  if (v instanceof Uint8Array) return Buffer.from(v).toString("base64");
  if (Array.isArray(v)) return Buffer.from(Uint8Array.from(v)).toString("base64");
  if (v && typeof v === "object" && typeof (v as any).data === "string") return toB64((v as any).data);
  throw new Error("signature part is not bytes, base64 or a byte array");
}

/** Chain account pubkey type -> the keyType QoreSign verifies with. */
export function keyTypeFromChain(pubKeyType?: string | null): KeyType {
  return String(pubKeyType ?? "").toLowerCase().includes("eth") ? "eth_secp256k1" : "secp256k1";
}

export function normalizeSignature(sig: any, chainKeyType?: string | null): any {
  if (!sig || typeof sig !== "object") {
    if (typeof sig === "string" || sig instanceof Uint8Array || Array.isArray(sig)) sig = { signature: sig };
    else throw new Error("missing signature");
  }
  const chainType = keyTypeFromChain(chainKeyType);

  // { signature: { classical, pq } } — a wallet that wraps the QoreSign object.
  if (sig.signature && typeof sig.signature === "object" && !Array.isArray(sig.signature) && !(sig.signature instanceof Uint8Array)) {
    sig = sig.signature;
  }

  // QoreSign MessageSignature (possibly missing signatureType/keyType).
  if (sig.classical?.publicKey && sig.classical?.signature) {
    return {
      ...sig,
      signatureType: sig.signatureType ?? (sig.pq ? "ml-dsa-87-hybrid" : "secp256k1"),
      classical: { ...sig.classical, keyType: sig.classical.keyType ?? chainType },
    };
  }

  // Keplr-style StdSignature or a flat variant: pubkey somewhere, signature somewhere.
  const pub = sig.pub_key?.value ?? sig.pubKey ?? sig.publicKey ?? sig.public_key ?? sig.pubkey;
  const raw = sig.signature ?? sig.sig;
  const pq = sig.pqc ?? sig.pq ?? sig.pqSignature ?? sig.pq_signature ?? sig.mlDsa;
  if (pub && raw) {
    const declared = String(sig.pub_key?.type ?? sig.pubKeyType ?? sig.keyType ?? "").toLowerCase();
    return {
      signatureType: pq ? "ml-dsa-87-hybrid" : "secp256k1",
      classical: {
        keyType: declared.includes("eth") ? "eth_secp256k1" : chainType,
        publicKey: toB64(pub),
        signature: toB64(raw),
      },
      pq: pq ? { algorithmId: Number(pq.algorithmId ?? pq.algorithm_id ?? 1), signature: toB64(pq.signature ?? pq) } : undefined,
    };
  }

  return sig; // let the verifier report the exact problem
}
