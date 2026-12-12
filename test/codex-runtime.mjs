// Optional integration probe. No account, network model, or user configuration is needed.
// Pass an absolute path to a Codex CLI with multi_agent_v2 and Responses streaming.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preferred } from '../skill/sol-luna-handoff/assets/model-policy.mjs';

const binary = process.argv[2];
if (!binary || !path.isAbsolute(binary)) throw new Error('Pass an absolute path to the Codex executable');
const home = mkdtempSync(path.join(tmpdir(), 'handoff-runtime-'));
const env = { CODEX_HOME: home };
for (const key of ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'PATHEXT']) {
  if (process.env[key]) env[key] = process.env[key];
}

async function run(command, args) {
  const child = spawn(command, args, {
    cwd: home, env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 30000, windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (data) => { errors += data; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, errors.slice(-1000));
}

// Ask the real CLI to dispatch exactly one role per run. Inspect the outgoing
// child request, not just the tool description or the TOML model field.
let role;
let requests;
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/responses') {
    res.writeHead(404).end();
    return;
  }
  let body = '';
  req.setEncoding('utf8');
  for await (const part of req) body += part;
  const data = JSON.parse(body);
  const isChild = JSON.stringify(data.input).includes('Delegated role only.');
  requests.push({ model: data.model, effort: data.reasoning?.effort, isChild });
  const id = 'resp_' + requests.length;
  const event = (type, fields) => res.write('data: ' + JSON.stringify({ type, ...fields }) + '\n\n');
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  event('response.created', { response: { id } });
  const item = requests.length === 1 ? {
    type: 'function_call', namespace: 'collaboration', name: 'spawn_agent', id: 'fc_1', call_id: 'call_1',
    arguments: JSON.stringify({ agent_type: role, task_name: 'fixture', fork_turns: 'none', message: 'Reply OK. No tools.' }),
  } : { type: 'message', role: 'assistant', id: 'msg_' + id, content: [{ type: 'output_text', text: 'OK' }] };
  if (item.type === 'message' && !isChild) {
    // Give the child a chance to connect before the parent finishes.
    for (let i = 0; i < 100 && !requests.some((r) => r.isChild); i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  event('response.output_item.done', { item });
  event('response.completed', { response: { id, status: 'completed', output: [item] } });
  res.end();
});

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({
    fetched_at: new Date().toISOString(),
    models: Object.values(preferred).map((slug) => ({
      slug, visibility: 'list', supported_reasoning_levels: ['low', 'medium', 'high'].map((effort) => ({ effort })),
    })),
  }));
  await run(process.execPath, [fileURLToPath(new URL('../bin/cli.mjs', import.meta.url)), 'models', 'refresh']);
  writeFileSync(path.join(home, 'config.toml'), [
    'model_provider = "fixture"', 'model = "gpt-6-luna"', 'model_reasoning_effort = "low"',
    'approval_policy = "never"', '[model_providers.fixture]', 'name = "fixture"',
    'base_url = "http://127.0.0.1:' + server.address().port + '/v1"', 'wire_api = "responses"',
    'request_max_retries = 0', 'stream_max_retries = 0', '',
  ].join('\n'));
  for (const [name, effort] of Object.entries({
    luna_fast_executor: 'low', luna_executor: 'medium', sol_executor: 'medium',
    sol_high_executor: 'high', astra_executor: 'medium', astra_high_executor: 'high', astra_planner: 'high',
  })) {
    role = name;
    requests = [];
    await run(binary, ['exec', '--enable', 'multi_agent_v2', '--skip-git-repo-check', '--ephemeral',
      '--sandbox', 'read-only', '--json', 'Local routing probe']);
    const expected = { model: preferred[role.split('_')[0]], effort, isChild: true };
    assert.deepEqual(requests.find((r) => r.isChild), expected, role + ': ' + JSON.stringify(requests));
    console.log('PASS', role, expected.model, effort);
  }
} finally {
  server.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}
