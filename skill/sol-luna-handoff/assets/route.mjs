import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { planModels } from './model-policy.mjs';

// Inputs are evidence collected by the coordinator, not keyword matches on user prose.
const risks = new Set([
  'architecture', 'unknown-cause', 'unbounded', 'security', 'permissions', 'migration',
  'public-api', 'concurrency', 'state', 'destructive', 'deployment', 'compatibility',
  'complex-ui', 'large-project', 'full-verification',
]);
const executors = {
  'luna/low': 'luna_fast_executor', 'luna/medium': 'luna_executor',
  'sol/medium': 'sol_executor', 'sol/high': 'sol_high_executor',
  'astra/medium': 'astra_executor', 'astra/high': 'astra_high_executor',
};
const ladder = Object.keys(executors);

export function classify(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) throw new Error('Expected task facts');
  for (const flag of ['simple', 'acceptance', 'separable', 'coupled', 'missingEvidence', 'reviewOnly',
    'difficultPlan', 'lowRiskBrief', 'independentReview']) {
    if (task[flag] !== undefined && typeof task[flag] !== 'boolean') throw new Error('Invalid flag: ' + flag);
  }
  for (const key of ['files', 'lines', 'subsystems']) {
    const n = task[key];
    if (n != null && (!Number.isSafeInteger(n) || n < 0)) throw new Error('Invalid count: ' + key);
  }
  const flags = task.risks ?? [];
  if (!Array.isArray(flags) || flags.some((flag) => !risks.has(flag))) throw new Error('Unknown risk; clarify before dispatch');
  if (flags.length || task.files > 8) return 3;
  if (task.simple === true && task.acceptance === true && task.subsystems === 1 &&
      task.files != null && task.files <= 2 && task.lines != null && task.lines <= 100) return 1;
  return 2;
}

// A live list, when supplied, is an additional capability gate, not a new model source.
function pick(policy, task, level, name = executors[level]) {
  const [family, effort] = level.split('/');
  const model = policy.selected[family];
  const state = policy.availability[family];
  if (!model || state === 'unavailable' || task.unavailable?.includes(name)) return null;
  if (task.live != null || state !== 'listed') {
    const levels = task.live?.[model];
    if (!Array.isArray(levels) || !levels.includes(effort)) return null;
  }
  return { role: name, level, model, effort };
}

function first(policy, task, levels) {
  for (const level of levels) {
    const match = pick(policy, task, level);
    if (match) return match;
  }
  return null;
}

function blocked(reason, scope) {
  return { action: 'blocked', reason, scope, runtime: 'unconfirmed' };
}

export function route(task, policy) {
  const tier = classify(task);
  const flags = task.risks ?? [];
  const hard = flags.some((r) => ['architecture', 'unknown-cause', 'security', 'permissions'].includes(r));
  const separable = tier === 3 && task.separable === true && !task.coupled;
  const scout = tier > 1 && task.missingEvidence
    ? pick(policy, task, 'luna/low', 'luna_scout') ?? 'inline' : 'none';
  const review = () => pick(policy, task, 'astra/high', 'astra_planner') ??
    pick(policy, task, 'sol/high', 'sol_planner');
  const result = { tier, scout, runtime: 'unconfirmed' };
  const reason = tier === 3 ? flags.join(', ') || 'more than 8 files' :
    tier === 1 ? 'small, explicit low-risk change' : 'bounded implementation';

  if (task.reviewOnly) {
    const reviewer = tier === 1 ? 'inline' : tier === 3 ? review() : pick(policy, task, 'sol/high', 'sol_planner');
    if (!reviewer) return { ...result, ...blocked('No read-only reviewer', 'review') };
    return { ...result, strategy: 'direct', planner: 'none', executor: 'none', reviewer, reason: 'read-only review' };
  }
  let strategyReason = '';
  if (separable) {
    const planner = pick(policy, task, 'astra/high', 'astra_planner');
    const executor = first(policy, task, task.difficultPlan ? ['sol/high'] : ['sol/medium', 'sol/high']);
    if (planner && executor) {
      return { ...result, strategy: 'handoff', planner, executor, reviewer: planner, reason: reason + '; separable phases' };
    }
    strategyReason = '; handoff unavailable: ' + (planner ? 'Sol implementation' : 'Astra planning');
  }

  let levels;
  if (tier === 1) levels = ['luna/low', 'luna/medium', 'sol/medium'];
  if (tier === 2) levels = task.lowRiskBrief
    ? ['luna/medium', 'sol/medium', 'sol/high', 'astra/medium']
    : ['sol/medium', 'sol/high', 'astra/medium', 'astra/high'];
  if (tier === 3) levels = hard ? ['astra/high', 'sol/high'] : ['astra/medium', 'astra/high', 'sol/high'];
  const executor = first(policy, task, levels);
  if (!executor) return { ...result, ...blocked('No compatible executor for ' + reason, 'task') };
  const fallback = executor.level === levels[0] ? '' : '; ' + levels[0] + ' unavailable, using ' + executor.level;
  const planner = tier === 1 ? 'none' : 'inline';
  const reviewer = tier === 1 ? 'self' : task.independentReview ? review() : tier === 3 ? 'self' : 'conditional';
  if (!reviewer) return { ...result, ...blocked('Required independent review unavailable', 'review') };
  return { ...result, strategy: 'direct', planner, executor, reviewer, reason: reason + strategyReason + fallback };
}

const external = new Set(['permission', 'network', 'service', 'quota', 'approval', 'billing']);
const minimum = {
  'cross-module': 'sol/medium', architecture: 'astra/medium', security: 'astra/high',
  'unknown-cause': 'astra/medium', scope: 'sol/medium', tests: null, acceptance: null,
};

// The caller persists the returned correction count with the cause and subtask.
// Every non-correction transition strictly increases the rung; never restart a plan.
export function recover(task, policy) {
  const { from, cause, scope, corrections = 0 } = task.failure;
  if (typeof scope !== 'string' || !scope.trim()) throw new Error('Missing failed subtask');
  if (external.has(cause)) return blocked('External blocker: ' + cause, scope);
  if (!Object.hasOwn(minimum, cause) || !Object.hasOwn(executors, from) ||
      !Number.isSafeInteger(corrections) || corrections < 0) throw new Error('Invalid failure state');
  const current = pick(policy, task, from);
  if (!minimum[cause] && corrections === 0 && current && task.failure.newEvidence?.trim()) {
    return { action: 'correct', executor: current, scope, corrections: 1, reason: cause, runtime: 'unconfirmed' };
  }
  const start = Math.max(ladder.indexOf(from) + 1, ladder.indexOf(minimum[cause]));
  let executor = first(policy, task, ladder.slice(start));
  if (!executor && start >= 4 && ladder.indexOf(from) < 3) executor = pick(policy, task, 'sol/high');
  if (!executor) return blocked('No stronger suitable rung: ' + cause, scope);
  return { action: 'escalate', from, executor, scope, corrections, reason: cause, runtime: 'unconfirmed' };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [, , home, json] = process.argv;
    if (!home) throw new Error('Usage: route.mjs CODEX_HOME [JSON] (default stdin)');
    const task = JSON.parse(json ?? readFileSync(0, 'utf8'));
    const policy = planModels(home);
    console.log(JSON.stringify(task.failure ? recover(task, policy) : route(task, policy)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
