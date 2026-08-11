// Run one incident end to end, approving the proposal.
//   DO_INFERENCE_KEY=... npm run incident -- checkout-latency
import { mastra } from './mastra.ts';
import { reset, entries } from './ledger.ts';

const alertId = process.argv[2] ?? 'checkout-latency';
reset();

const wf = mastra.getWorkflow('incidentWorkflow');
const run = await wf.createRun();

const t0 = Date.now();
let result = await run.start({ inputData: { alertId } });
console.log(`[${Date.now() - t0}ms] status=${result.status}`);

if (result.status === 'suspended') {
  const payload = result.steps?.approve?.suspendPayload;
  console.log('suspended at approve:', JSON.stringify(payload, null, 2));
  result = await run.resume({ step: 'approve', resumeData: { approved: true } });
  console.log(`[${Date.now() - t0}ms] after resume: status=${result.status}`);
}

if (result.status === 'success') {
  console.log('\nresult:', JSON.stringify(result.result, null, 2));
}
console.log('\nledger entries:', entries().length);
