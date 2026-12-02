// Accepts the owner's message signature in the shapes we may receive and returns
// QoreSign's MessageSignature. QoreX's signArbitrary is documented to feed
// verifyMessageWithChain directly; a Keplr-style StdSignature is mapped as a fallback.
export function normalizeSignature(sig: any): any {
  if (!sig || typeof sig !== "object") throw new Error("missing signature");
  if (sig.classical && sig.signatureType) return sig; // already QoreSign MessageSignature
  // Keplr-style { pub_key: { type, value }, signature, pqc?: { algorithm_id, signature } }
  if (sig.pub_key && sig.signature) {
    const pq = sig.pqc ?? sig.pq ?? sig.pqSignature;
    return {
      signatureType: pq ? "ml-dsa-87-hybrid" : "secp256k1",
      classical: {
        keyType: String(sig.pub_key.type ?? "").includes("eth") ? "eth_secp256k1" : "secp256k1",
        publicKey: sig.pub_key.value,
        signature: sig.signature,
      },
      pq: pq ? { algorithmId: Number(pq.algorithmId ?? pq.algorithm_id ?? 1), signature: pq.signature ?? pq } : undefined,
    };
  }
  return sig; // let the verifier report the exact problem
}
