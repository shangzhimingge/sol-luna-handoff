import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { classify, recover, route } from '../skill/sol-luna-handoff/assets/route.mjs';
import { preferred } from '../skill/sol-luna-handoff/assets/model-policy.mjs';

const policy = { selected: preferred, availability: { luna: 'listed', sol: 'listed', astra: 'listed' } };
const simple = { files: 2, lines: 100, subsystems: 1, acceptance: true, simple: true };
const read = (file) => readFileSync(new URL('../skill/sol-luna-handoff/' + file, import.meta.url), 'utf8');
const without = (...families) => ({
  ...policy,
  availability: { ...policy.availability, ...Object.fromEntries(families.map((family) => [family, 'unavailable'])) },
});

for (const [example, task, tier, level] of [
  ['README typo', { ...simple, files: 1, lines: 1 }, 1, 'luna/low'],
  ['simple config at inclusive limits', simple, 1, 'luna/low'],
  ['ordinary Python plugin feature', { files: 4 }, 2, 'sol/medium'],
  ['Java method, not mechanical', { ...simple, simple: false }, 2, 'sol/medium'],
  ['bounded WebUI', { files: 8, subsystems: 2 }, 2, 'sol/medium'],
  ['complex plugin compatibility', { ...simple, risks: ['compatibility'] }, 3, 'astra/medium'],
  ['hard unknown bug', { risks: ['unknown-cause'] }, 3, 'astra/high'],
  ['large coupled redesign', { files: 15, risks: ['architecture'], coupled: true, separable: true }, 3, 'astra/high'],
  ['explicitly bounded low-risk subtask', { lowRiskBrief: true }, 2, 'luna/medium'],
]) {
  test(example, () => {
    const result = route(task, policy);
    assert.equal(result.tier, tier);
    assert.equal(result.strategy, 'direct');
    assert.equal(result.executor.level, level);
    assert.equal(result.scout, 'none');
    assert.equal(result.runtime, 'unconfirmed');
    assert.equal(result.reviewer, tier === 2 ? 'conditional' : 'self');
  });
}

test('tier precedence and missing bounds', () => {
  for (const key in simple) assert.equal(classify({ ...simple, [key]: undefined }), 2);
  for (const change of [{ files: 3 }, { lines: 101 }, { subsystems: 2 }]) assert.equal(classify({ ...simple, ...change }), 2);
  for (const risk of ['security', 'permissions', 'state', 'migration', 'public-api', 'concurrency', 'deployment', 'unbounded']) {
    assert.equal(classify({ ...simple, risks: [risk] }), 3);
  }
  assert.equal(classify({ files: 9 }), 3);
  assert.throws(() => classify({ files: -1 }));
  assert.throws(() => classify({ risks: ['typo'] }));
});

test('handoff reuses the planner; scout and independent review require evidence', () => {
  const task = { files: 12, risks: ['architecture'], separable: true, missingEvidence: true };
  const result = route(task, policy);
  assert.equal(result.strategy, 'handoff');
  assert.equal(result.scout.role, 'luna_scout');
  assert.equal(result.planner.level, 'astra/high');
  assert.equal(result.executor.level, 'sol/medium');
  assert.equal(result.reviewer, result.planner);
  assert.equal(route({ ...task, difficultPlan: true }, policy).executor.level, 'sol/high');
  assert.equal(route({ ...simple, missingEvidence: true }, policy).scout, 'none');
  assert.equal(route({ files: 9, independentReview: true }, policy).reviewer.role, 'astra_planner');
  const review = route({ ...task, reviewOnly: true }, policy);
  assert.equal(review.executor, 'none');
  assert.equal(review.reviewer.role, 'astra_planner');
});

test('no unsuitable fallback, even when catalogue and client differ', () => {
  const fallback = route({ files: 9, separable: true }, without('astra'));
  assert.equal(fallback.executor.level, 'sol/high');
  assert.match(fallback.reason, /unavailable/);
  assert.equal(route({ files: 9 }, without('astra', 'sol')).action, 'blocked');
  assert.equal(route(simple, without('luna', 'sol')).action, 'blocked');
  assert.equal(route({}, without('sol')).executor.level, 'astra/medium');
  assert.equal(route({ unavailable: ['sol_executor'] }, policy).executor.level, 'sol/high');
  assert.equal(route({ live: { [preferred.sol]: ['high'] }, files: 10 }, policy).executor.level, 'sol/high');
  assert.equal(route({ live: {} }, policy).action, 'blocked');
  const stale = { ...policy, availability: { sol: 'unconfirmed' } };
  assert.equal(route({}, stale).action, 'blocked');
  assert.equal(route({ live: { [preferred.sol]: ['medium'] } }, stale).executor.role, 'sol_executor');
});

const retry = (from, cause, extra = {}, models = policy) =>
  recover({ failure: { from, cause, scope: 'parser', ...extra } }, models);

test('only one evidence-backed correction per cause; strictly bounded escalation', () => {
  const attempt = retry('luna/low', 'tests', { newEvidence: 'empty input' });
  assert.equal(attempt.action, 'correct');
  let from = attempt.executor.level;
  for (const next of ['luna/medium', 'sol/medium', 'sol/high', 'astra/medium', 'astra/high']) {
    const result = retry(from, 'tests', { newEvidence: 'empty input', corrections: attempt.corrections });
    assert.equal(result.action, 'escalate');
    assert.equal(result.scope, 'parser');
    assert.equal(result.executor.level, next);
    from = next;
  }
  assert.equal(retry(from, 'tests', { corrections: 1 }).action, 'blocked');
  assert.equal(retry('luna/low', 'tests').action, 'escalate');
  assert.equal(retry('luna/low', 'cross-module').executor.level, 'sol/medium');
  assert.equal(retry('sol/medium', 'architecture').executor.level, 'astra/medium');
  assert.equal(retry('sol/medium', 'architecture', {}, without('astra')).executor.level, 'sol/high');
  assert.equal(retry('sol/high', 'architecture', {}, without('astra')).action, 'blocked');
  for (const cause of ['permission', 'approval', 'network', 'service', 'quota', 'billing']) {
    assert.equal(retry('luna/low', cause, { newEvidence: 'GitHub permission denied' }).action, 'blocked');
  }
});

test('role names, models, efforts, sandbox requests and non-recursion match routing', () => {
  for (const [name, effort] of Object.entries({
    sol_planner: 'high', sol_compact_planner: 'medium', sol_executor: 'medium', sol_high_executor: 'high',
    luna_fast_executor: 'low', luna_executor: 'medium', luna_scout: 'low',
    astra_planner: 'high', astra_executor: 'medium', astra_high_executor: 'high',
  })) {
    const text = read('assets/' + name.replaceAll('_', '-') + '.toml');
    const value = (field) => new RegExp('^' + field + ' = "([^"]+)"', 'm').exec(text)?.[1];
    assert.equal(value('name'), name);
    assert.equal(value('model'), preferred[name.split('_')[0]]);
    assert.equal(value('model_reasoning_effort'), effort);
    assert.equal(value('sandbox_mode'), name.endsWith('executor') ? 'workspace-write' : 'read-only');
    assert.match(text, /Do not spawn agents/);
    assert.doesNotMatch(text, /service_tier|approval_policy|danger-full-access/);
  }
  assert.match(read('SKILL.md'), /route\.mjs/);
  assert.match(read('assets/global-agents.md'), /never start a nested workflow/);
  assert.match(read('agents/openai.yaml'), /Astra/);
});
