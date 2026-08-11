// The experiment this repo exists for.
//
// Sequence:
//   1. Start the incident. It suspends at the approval gate.
//   2. Approve it in a second process. That process is SIGKILLed the instant
//      the `act` step's side effect lands, while the step is still running.
//   3. In a third process, ask storage what it thinks happened, then try to
//      finish the run.
//
// The question is not "does it resume". It is "does the side effect happen
// twice", which is the thing that actually hurts in production.
import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync, existsSync } from 'node:fs';
import { reset, entries } from '../ledger.ts';

const CHILD = new URL('./child.ts', import.meta.url).pathname;
const DB = new URL('../../.data/oncall.db', import.meta.url).pathname;

type Result = { out: string; code: number | null; signal: string | null };

function spawnChild(args: string[], env: Record<string, string> = {}) {
  const child = spawn('node', [CHILD, ...args], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done: Promise<Result> = new Promise((resolve) =>
    child.on('exit', (code, signal) => resolve({ out: out.trim(), code, signal })),
  );
  return { child, done };
}

function events(out: string) {
  return out
    .split('\n')
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return {} as Record<string, unknown>;
      }
    })
    .filter((o) => o.event);
}

// Fresh state so the counts mean something.
reset();
for (const suffix of ['', '-shm', '-wal']) {
  if (existsSync(DB + suffix)) rmSync(DB + suffix);
}

console.log('=== 1. start the incident (runs to the approval gate) ===');
const start = spawnChild(['start']);
const started = await start.done;
const startEvent = events(started.out).find((e) => e.event === 'started');
if (!startEvent) {
  console.error(started.out);
  throw new Error('could not start the run');
}
const runId = startEvent.runId as string;
console.log(`runId=${runId} status=${startEvent.status}`);
console.log(`ledger after start: ${entries().length}\n`);

console.log('=== 2. approve in a second process, SIGKILL it the moment the action lands ===');
const ACT_DELAY_MS = process.env.ACT_DELAY_MS ?? '4000';
const approve = spawnChild(['approve', runId], { ACT_DELAY_MS });

let killed = false;
const deadline = Date.now() + 180_000;
while (Date.now() < deadline) {
  if (entries().length > 0) {
    // The side effect has landed and the step has not returned. This is the
    // dangerous window, so this is where we pull the plug.
    try {
      process.kill(approve.child.pid!, 'SIGKILL');
      killed = true;
    } catch {
      /* already exited */
    }
    break;
  }
  if (approve.child.exitCode !== null) break;
  await new Promise((r) => setTimeout(r, 25));
}
const approveResult = await approve.done;
console.log(
  `child exited code=${approveResult.code} signal=${approveResult.signal} (killed mid-action=${killed})`,
);
console.log(`ledger after crash: ${entries().length}`);
console.log(JSON.stringify(entries(), null, 2), '\n');

console.log('=== 3. a fresh process inspects storage ===');
const inspect = spawnChild(['recover', runId]);
console.log((await inspect.done).out || '(no output)');

console.log('\n=== 4. a fresh process restarts the orphaned run ===');
const restart = spawnChild(['restart', runId], { ACT_DELAY_MS: '0' });
console.log((await restart.done).out || '(no output)');

console.log('\n=== summary ===');
const n = entries().length;
console.log(`idempotency guard: ${process.env.IDEMPOTENT === '1' ? 'on' : 'off'}`);
console.log(`side effects recorded: ${n}`);
console.log(
  n === 1
    ? 'Exactly once. The action was not duplicated by the restart.'
    : n > 1
      ? `DUPLICATED: the action ran ${n} times. Recovery re-executed the step.`
      : 'The action never ran.',
);
