// Tiny durable store (JSON file). One agent process, synchronous writes: good enough for a testnet agent.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LogEntry } from "@sealed-orders/protocol";

const DIR = join(process.cwd(), "data");
const FILE = join(DIR, "state.json");

interface State {
  lastNonce: Record<string, number>;
  usedIds: string[];
  payees: { address: string; label: string }[];
  paused: boolean;
  log: LogEntry[];
  nextLogId: number;
}

const empty: State = { lastNonce: {}, usedIds: [], payees: [], paused: false, log: [], nextLogId: 1 };

let state: State = existsSync(FILE) ? { ...empty, ...JSON.parse(readFileSync(FILE, "utf8")) } : structuredClone(empty);

function save() {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE + ".tmp", JSON.stringify(state, null, 1));
  renameSync(FILE + ".tmp", FILE);
}

type Listener = (e: LogEntry) => void;
const listeners = new Set<Listener>();
export const onLog = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };

export const store = {
  /** Atomically claim (owner, nonce, id). Returns false on replay. */
  claim(owner: string, nonce: number, id: string): boolean {
    if (state.usedIds.includes(id)) return false;
    if (nonce <= (state.lastNonce[owner] ?? 0)) return false;
    state.lastNonce[owner] = nonce;
    state.usedIds.push(id);
    save();
    return true;
  },
  lastNonce: (owner: string) => state.lastNonce[owner] ?? 0,
  isPaused: () => state.paused,
  setPaused(p: boolean) { state.paused = p; save(); },
  payees: () => state.payees,
  isTrusted: (addr: string) => state.payees.some((p) => p.address === addr),
  addPayee(address: string, label: string) {
    if (!state.payees.some((p) => p.address === address)) { state.payees.push({ address, label }); save(); }
  },
  log(e: Omit<LogEntry, "id" | "ts">): LogEntry {
    const entry: LogEntry = { id: state.nextLogId++, ts: Date.now(), ...e };
    state.log.push(entry);
    if (state.log.length > 500) state.log = state.log.slice(-500);
    save();
    for (const l of listeners) l(entry);
    return entry;
  },
  update(id: number, patch: Partial<LogEntry>) {
    const e = state.log.find((x) => x.id === id);
    if (!e) return;
    Object.assign(e, patch);
    save();
    for (const l of listeners) l(e);
  },
  recent: (n = 100) => state.log.slice(-n),
};
