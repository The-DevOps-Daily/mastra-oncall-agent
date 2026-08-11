import { Mastra } from '@mastra/core/mastra';
import { Agent } from '@mastra/core/agent';
import { LibSQLStore } from '@mastra/libsql';
import { incidentWorkflow } from './workflow.ts';

// Any OpenAI-compatible endpoint works. Set OPENAI_API_KEY to talk to OpenAI
// directly, or DO_INFERENCE_KEY to go through DigitalOcean's gateway. Nothing
// else in the codebase changes, which is what model neutrality buys you.
const openaiKey = process.env.OPENAI_API_KEY;
const gatewayKey = process.env.DO_INFERENCE_KEY;
const apiKey = openaiKey ?? gatewayKey;
if (!apiKey) throw new Error('Set OPENAI_API_KEY or DO_INFERENCE_KEY. See README.');

const defaults = openaiKey
  ? { id: 'openai/gpt-5', url: 'https://api.openai.com/v1' }
  : { id: 'openai/deepseek-v4-pro', url: 'https://inference.do-ai.run/v1' };

// Mastra types the model id as `provider/model`, so keep that shape when
// overriding via MODEL_ID.
export const MODEL = {
  id: (process.env.MODEL_ID ?? defaults.id) as `${string}/${string}`,
  url: process.env.MODEL_URL ?? defaults.url,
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
