import { appendFileSync, readFileSync, existsSync, rmSync } from 'node:fs';

// The side-effect ledger. This is the whole point of the crash experiment: the
// `act` step appends here, so counting lines afterwards answers the only
// question that matters after a restart, which is whether the side effect
// happened once or twice.

const LEDGER = new URL('../.data/ledger.jsonl', import.meta.url).pathname;

export type LedgerEntry = {
  at: string;
  runId: string;
  action: string;
  target: string;
  pid: number;
  key?: string;
};

export function record(entry: Omit<LedgerEntry, 'at' | 'pid'>) {
  const line: LedgerEntry = { ...entry, at: new Date().toISOString(), pid: process.pid };
  appendFileSync(LEDGER, JSON.stringify(line) + '\n');
  return line;
}

// The fix for at-least-once execution. A step that is re-run after a crash
// calls this with the same key and the second call is a no-op. The key has to
// be derived from something stable across the restart (the run id), not from
// anything generated inside the step.
export function recordOnce(key: string, entry: Omit<LedgerEntry, 'at' | 'pid'>) {
  if (entries().some((e) => e.key === key)) return null;
  const line: LedgerEntry = { ...entry, key, at: new Date().toISOString(), pid: process.pid };
  appendFileSync(LEDGER, JSON.stringify(line) + '\n');
  return line;
}

export function entries(): LedgerEntry[] {
  if (!existsSync(LEDGER)) return [];
  return readFileSync(LEDGER, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LedgerEntry);
}

export function reset() {
  if (existsSync(LEDGER)) rmSync(LEDGER);
}

export function ledgerPath() {
  return LEDGER;
}
