import { createWorkflow, createStep } from '@mastra/core/workflows';
import { z } from 'zod';
import { ALERTS, DEPLOYS, ERROR_RATES } from './incident-data.ts';
import { record, recordOnce } from './ledger.ts';

const severity = z.enum(['page', 'ticket', 'ignore']);

// Schemas are declared here rather than read back off each step, so that every
// step's input is literally the previous step's output type.
const alertIn = z.object({ alertId: z.string() });
const triaged = z.object({
  alertId: z.string(),
  service: z.string(),
  severity,
  reason: z.string(),
});
const gathered = triaged.extend({
  evidence: z.object({
    recentDeploy: z.string().nullable(),
    errorRate: z.number(),
    baseline: z.number(),
  }),
});
const proposed = gathered.extend({ proposal: z.string() });
const approved = proposed.extend({ approved: z.boolean() });
const acted = approved.extend({ acted: z.boolean() });
const written = z.object({
  alertId: z.string(),
  severity,
  proposal: z.string(),
  acted: z.boolean(),
  note: z.string(),
});

// 1. Triage. The model decides how bad this is.
const triage = createStep({
  id: 'triage',
  inputSchema: alertIn,
  outputSchema: triaged,
  execute: async ({ inputData, mastra }) => {
    const alert = ALERTS[inputData.alertId];
    if (!alert) throw new Error(`unknown alert: ${inputData.alertId}`);

    const agent = mastra.getAgent('triageAgent');
    const res = await agent.generate(
      `Alert on service "${alert.service}": ${alert.summary}. Firing for ${alert.firingFor}.`,
      {
        structuredOutput: {
          schema: z.object({ severity, reason: z.string() }),
        },
      },
    );
    const out = res.object ?? { severity: 'ticket' as const, reason: 'model returned no object' };
    return { alertId: alert.id, service: alert.service, severity: out.severity, reason: out.reason };
  },
});

// 2. Gather evidence. Deterministic lookups, no model involved.
const gather = createStep({
  id: 'gather',
  inputSchema: triaged,
  outputSchema: gathered,
  execute: async ({ inputData }) => {
    const deploys = DEPLOYS[inputData.service] ?? [];
    const rates = ERROR_RATES[inputData.service] ?? { current: 0, baseline: 0 };
    const recent = deploys.find((d) => d.minutesAgo < 60);
    return {
      ...inputData,
      evidence: {
        recentDeploy: recent ? `${recent.sha} by ${recent.author}, ${recent.minutesAgo}m ago` : null,
        errorRate: rates.current,
        baseline: rates.baseline,
      },
    };
  },
});

// 3. Propose a fix. Model again, now with the evidence in hand.
const propose = createStep({
  id: 'propose',
  inputSchema: gathered,
  outputSchema: proposed,
  execute: async ({ inputData, mastra }) => {
    const { evidence } = inputData;
    const agent = mastra.getAgent('remediationAgent');
    const res = await agent.generate(
      [
        `Service ${inputData.service} has a ${inputData.severity} incident: ${inputData.reason}`,
        `Error rate ${evidence.errorRate}% against a baseline of ${evidence.baseline}%.`,
        evidence.recentDeploy
          ? `Most recent deploy: ${evidence.recentDeploy}.`
          : 'No deploy in the last hour.',
        'Propose one first action.',
      ].join(' '),
      { structuredOutput: { schema: z.object({ action: z.string(), why: z.string() }) } },
    );
    const proposal = res.object ? `${res.object.action} (${res.object.why})` : 'no proposal';
    return { ...inputData, proposal };
  },
});

// 4. The approval gate. This is the step that suspends, and the reason the run
// has to survive longer than the process that started it: a human might take
// minutes or hours to answer.
const approve = createStep({
  id: 'approve',
  inputSchema: proposed,
  outputSchema: approved,
  suspendSchema: z.object({ question: z.string(), proposal: z.string() }),
  resumeSchema: z.object({ approved: z.boolean() }),
  execute: async ({ inputData, resumeData, suspend }) => {
    if (!resumeData) {
      return await suspend({
        question: `Approve this action on ${inputData.service}?`,
        proposal: inputData.proposal,
      });
    }
    return { ...inputData, approved: resumeData.approved };
  },
});

// 5. The side effect. In a real system this pages someone or rolls a deploy
// back. Here it appends one line to a ledger, which makes "did this run twice?"
// a question with a countable answer.
const act = createStep({
  id: 'act',
  inputSchema: approved,
  outputSchema: acted,
  execute: async ({ inputData, runId }) => {
    if (!inputData.approved) return { ...inputData, acted: false };
    // With IDEMPOTENT=1 the action is guarded by a key derived from the run id,
    // so re-executing this step after a crash is a no-op. Without it, a restart
    // performs the action a second time. See experiments/crash-resume.ts.
    if (process.env.IDEMPOTENT === '1') {
      recordOnce(`${runId}:act`, { runId, action: inputData.proposal, target: inputData.service });
    } else {
      record({ runId, action: inputData.proposal, target: inputData.service });
    }
    // Simulate the action taking a moment. The crash experiment kills the
    // process during this window on the first attempt.
    await new Promise((r) => setTimeout(r, Number(process.env.ACT_DELAY_MS ?? 0)));
    return { ...inputData, acted: true };
  },
});

// 6. Write it up for the handover.
const writeup = createStep({
  id: 'writeup',
  inputSchema: acted,
  outputSchema: written,
  execute: async ({ inputData, mastra }) => {
    const agent = mastra.getAgent('writeupAgent');
    const res = await agent.generate(
      `Alert ${inputData.alertId} on ${inputData.service} was classified ${inputData.severity}. ` +
        `Action taken: ${inputData.acted ? inputData.proposal : 'none, not approved'}.`,
    );
    return {
      alertId: inputData.alertId,
      severity: inputData.severity,
      proposal: inputData.proposal,
      acted: inputData.acted,
      note: res.text,
    };
  },
});

export const incidentWorkflow = createWorkflow({
  id: 'incidentWorkflow',
  inputSchema: alertIn,
  outputSchema: written,
})
  .then(triage)
  .then(gather)
  .then(propose)
  .then(approve)
  .then(act)
  .then(writeup)
  .commit();
