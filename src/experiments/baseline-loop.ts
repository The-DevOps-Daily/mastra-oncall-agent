// The same incident, done without a framework: a plain tool loop against the
// same OpenAI-compatible endpoint. This exists so the post can compare like
// with like instead of asserting that a framework "saves code".
//
// What it deliberately does NOT do is anything durable. There is no storage, no
// suspend, no resume. If this process dies, the run is gone. That absence is
// the point of the comparison.
import { ALERTS, DEPLOYS, ERROR_RATES } from '../incident-data.ts';

const openaiKey = process.env.OPENAI_API_KEY;
const KEY = openaiKey ?? process.env.DO_INFERENCE_KEY;
if (!KEY) throw new Error('Set OPENAI_API_KEY or DO_INFERENCE_KEY');
const defaults = openaiKey
  ? { id: 'gpt-5', url: 'https://api.openai.com/v1' }
  : { id: 'deepseek-v4-pro', url: 'https://inference.do-ai.run/v1' };
const URL_ = process.env.MODEL_URL ?? defaults.url;
const MODEL = (process.env.MODEL_ID ?? defaults.id).replace(/^openai\//, '');

type Msg = { role: string; content: string | null; tool_calls?: any[]; tool_call_id?: string };

const tools = [
  {
    type: 'function',
    function: {
      name: 'get_recent_deploys',
      description: 'Recent deploys for a service',
      parameters: {
        type: 'object',
        properties: { service: { type: 'string' } },
        required: ['service'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_error_rate',
      description: 'Current and baseline error rate for a service',
      parameters: {
        type: 'object',
        properties: { service: { type: 'string' } },
        required: ['service'],
      },
    },
  },
];

function callTool(name: string, args: { service: string }) {
  if (name === 'get_recent_deploys') return DEPLOYS[args.service] ?? [];
  if (name === 'get_error_rate') return ERROR_RATES[args.service] ?? null;
  return { error: 'unknown tool' };
}

async function chat(messages: Msg[]) {
  const res = await fetch(`${URL_}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages, tools, max_tokens: 500 }),
  });
  const json = (await res.json()) as { choices?: { message: Msg }[] };
  if (!json.choices) throw new Error(JSON.stringify(json).slice(0, 300));
  return json.choices[0].message;
}

const alert = ALERTS['checkout-latency'];
const messages: Msg[] = [
  {
    role: 'system',
    content:
      'You are an on-call assistant. Investigate the alert with the tools, then state a severity (page/ticket/ignore) and one proposed first action.',
  },
  {
    role: 'user',
    content: `Alert on "${alert.service}": ${alert.summary}. Firing for ${alert.firingFor}.`,
  },
];

const t0 = Date.now();
let turns = 0;
// The loop. This is the part a framework replaces.
for (let i = 0; i < 6; i++) {
  turns++;
  const reply = await chat(messages);
  messages.push(reply);
  if (!reply.tool_calls?.length) {
    console.log(`\nfinal answer after ${turns} model turns, ${Date.now() - t0}ms:\n`);
    console.log(reply.content);
    break;
  }
  for (const tc of reply.tool_calls) {
    const args = JSON.parse(tc.function.arguments);
    const out = callTool(tc.function.name, args);
    console.log(`  tool: ${tc.function.name}(${JSON.stringify(args)})`);
    messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(out) });
  }
}

console.log('\nNote: no storage, no approval gate, no resume.');
console.log('If this process had died mid-run, there would be nothing to recover.');
