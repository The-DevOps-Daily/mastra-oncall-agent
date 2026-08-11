import { Mastra } from '@mastra/core/mastra';
import { Agent } from '@mastra/core/agent';
import { LibSQLStore } from '@mastra/libsql';
import { incidentWorkflow } from './workflow.ts';

const apiKey = process.env.DO_INFERENCE_KEY;
if (!apiKey) throw new Error('DO_INFERENCE_KEY is not set. See README.');

// Any OpenAI-compatible endpoint works here. We point at DigitalOcean's
// inference gateway; swapping to OpenAI or Anthropic directly is a change to
// these three fields and nothing else in the codebase.
// Mastra types the model id as `provider/model`, so keep that shape when
// overriding via MODEL_ID.
export const MODEL = {
  id: (process.env.MODEL_ID ?? 'openai/deepseek-v4-pro') as `${string}/${string}`,
  url: process.env.MODEL_URL ?? 'https://inference.do-ai.run/v1',
  apiKey,
};

export const triageAgent = new Agent({
  id: 'triage',
  name: 'triage',
  instructions: [
    'You are an on-call triage assistant. Classify an alert into exactly one severity.',
    'page: user-facing breakage happening now, someone must wake up.',
    'ticket: real but can wait for working hours.',
    'ignore: noise, or an expected condition.',
    'Be conservative: if customers are currently affected, it is a page.',
    'Answer with the severity and one sentence of justification.',
  ].join(' '),
  model: MODEL,
});

export const remediationAgent = new Agent({
  id: 'remediation',
  name: 'remediation',
  instructions: [
    'You propose a single, specific, reversible first action for an incident.',
    'Prefer rolling back a recent deploy over speculative fixes.',
    'Never propose anything destructive or anything that loses data.',
    'Answer with the action and one sentence of justification.',
  ].join(' '),
  model: MODEL,
});

export const writeupAgent = new Agent({
  id: 'writeup',
  name: 'writeup',
  instructions:
    'You write a two-sentence incident note for a handover: what fired, what was done. Plain English, no headings.',
  model: MODEL,
});

export const storage = new LibSQLStore({
  id: 'oncall',
  url: process.env.STORE_URL ?? 'file:./.data/oncall.db',
});

export const mastra = new Mastra({
  storage,
  agents: { triageAgent, remediationAgent, writeupAgent },
  workflows: { incidentWorkflow },
});
