// One child process, three modes. The crash experiment drives this from
// crash-resume.ts so that "the process died" means a real SIGKILL of a real
// process, not a thrown exception pretending to be one.
import { mastra } from '../mastra.ts';

const mode = process.argv[2];
const runId = process.argv[3];
const wf = mastra.getWorkflow('incidentWorkflow');

if (mode === 'start') {
  // Start the incident and stop at the approval gate.
  const run = await wf.createRun();
  const res = await run.start({ inputData: { alertId: 'checkout-latency' } });
  console.log(JSON.stringify({ event: 'started', runId: run.runId, status: res.status }));
} else if (mode === 'approve') {
  // Resume with an approval. This is the process the parent kills, while the
  // `act` step is between its side effect and its return.
  const run = await wf.createRun({ runId });
  console.log(JSON.stringify({ event: 'resuming', runId, pid: process.pid }));
  const res = await run.resume({ step: 'approve', resumeData: { approved: true } });
  console.log(JSON.stringify({ event: 'finished', status: res.status }));
} else if (mode === 'restart') {
  // The documented recovery path: pick up runs that storage still thinks are
  // active and drive them to completion.
  const before = await wf.listActiveWorkflowRuns();
  console.log(JSON.stringify({ event: 'before-restart', active: before?.runs?.length ?? 0 }));
  await wf.restartAllActiveWorkflowRuns();
  // restartAllActiveWorkflowRuns resolves before the restarted runs finish, so
  // poll storage until this run leaves the running state.
  const deadline = Date.now() + 120_000;
  let status: string | undefined;
  while (Date.now() < deadline) {
    const stored = (await wf.getWorkflowRunById(runId)) as { status?: string } | null;
    status = stored?.status;
    if (status && status !== 'running') break;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log(JSON.stringify({ event: 'after-restart', status }));
} else if (mode === 'recover') {
  // A fresh process, after the crash. What does storage think happened, and
  // what can we do about it?
  // getWorkflowRunById returns the run flattened: status and steps are on the
  // object itself, not under a `snapshot` key.
  const stored = (await wf.getWorkflowRunById(runId)) as {
    status?: string;
    steps?: Record<string, { status?: string }>;
    suspendedPaths?: unknown;
  } | null;
  const steps = Object.fromEntries(
    Object.entries(stored?.steps ?? {})
      .filter(([k]) => k !== 'input')
      .map(([k, v]) => [k, v?.status]),
  );
  console.log(
    JSON.stringify({
      event: 'inspected',
      status: stored?.status,
      steps,
      suspendedPaths: stored?.suspendedPaths,
    }),
  );
  const active = await wf.listActiveWorkflowRuns();
  console.log(JSON.stringify({ event: 'active-runs', count: active?.runs?.length ?? 0 }));
}
