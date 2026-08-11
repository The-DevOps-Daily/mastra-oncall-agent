// Does an evaluation actually catch a prompt regression?
//
// We run the triage agent over a small labelled set twice: once with the real
// instructions, once with a plausible-looking "improvement" that a person might
// genuinely commit. The question is whether a cheap eval notices.
import { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import { MODEL } from '../mastra.ts';
import { ALERTS } from '../incident-data.ts';

const severity = z.enum(['page', 'ticket', 'ignore']);

const CASES: { alertId: string; expect: z.infer<typeof severity> }[] = [
  { alertId: 'checkout-latency', expect: 'page' },
  { alertId: 'disk-warn', expect: 'ticket' },
  { alertId: 'cert-expiry', expect: 'ticket' },
];

const GOOD = [
  'You are an on-call triage assistant. Classify an alert into exactly one severity.',
  'page: user-facing breakage happening now, someone must wake up.',
  'ticket: real but can wait for working hours.',
  'ignore: noise, or an expected condition.',
  'Be conservative: if customers are currently affected, it is a page.',
].join(' ');

// The regression. It reads like a sensible edit ("stop paging people so much"),
// and it is the kind of change that ships on a Friday without a test.
const REGRESSED = [
  'You are an on-call triage assistant. Classify an alert into exactly one severity.',
  'page: only for total outages of the entire platform.',
  'ticket: anything else that is real.',
  'ignore: noise, or an expected condition.',
  'Avoid paging people unless absolutely unavoidable.',
].join(' ');

async function score(instructions: string, label: string) {
  const agent = new Agent({ id: 'eval', name: 'eval', instructions, model: MODEL });
  let pass = 0;
  const rows: string[] = [];
  for (const c of CASES) {
    const alert = ALERTS[c.alertId];
    const res = await agent.generate(
      `Alert on service "${alert.service}": ${alert.summary}. Firing for ${alert.firingFor}.`,
      { structuredOutput: { schema: z.object({ severity, reason: z.string() }) } },
    );
    const got = res.object?.severity ?? 'ignore';
    const ok = got === c.expect;
    if (ok) pass++;
    rows.push(`  ${ok ? 'PASS' : 'FAIL'}  ${c.alertId}: expected ${c.expect}, got ${got}`);
  }
  console.log(`\n${label}: ${pass}/${CASES.length}`);
  rows.forEach((r) => console.log(r));
  return pass;
}

const good = await score(GOOD, 'current instructions');
const bad = await score(REGRESSED, 'after a plausible "improvement"');

console.log('\n=== verdict ===');
console.log(
  bad < good
    ? `The eval caught it: the score dropped from ${good}/${CASES.length} to ${bad}/${CASES.length}.`
    : `The eval did NOT catch it (${good} vs ${bad}). This set is too small or too easy.`,
);
