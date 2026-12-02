// ABI of contracts/SealedOrderLedger.sol (compile: node scripts/build-contract.mjs).
export const LEDGER_ABI = [
  { type: "function", name: "record", stateMutability: "nonpayable", inputs: [
    { name: "orderHash", type: "bytes32" }, { name: "payee", type: "address" },
    { name: "amount", type: "uint256" }, { name: "signature", type: "bytes" }], outputs: [] },
  { type: "function", name: "recorded", stateMutability: "view", inputs: [{ name: "", type: "bytes32" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "entryCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "entryAt", stateMutability: "view", inputs: [{ name: "i", type: "uint256" }], outputs: [
    { name: "orderHash", type: "bytes32" }, { name: "payee", type: "address" },
    { name: "amount", type: "uint256" }, { name: "at", type: "uint64" }, { name: "sigHash", type: "bytes32" }] },
  { type: "function", name: "treasury", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "count", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "event", name: "OrderRecorded", inputs: [
    { indexed: true, name: "orderHash", type: "bytes32" }, { indexed: true, name: "payee", type: "address" },
    { indexed: false, name: "amount", type: "uint256" }, { indexed: false, name: "index", type: "uint256" },
    { indexed: false, name: "sigHash", type: "bytes32" }] },
] as const;
