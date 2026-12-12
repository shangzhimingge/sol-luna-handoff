import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { defaults, planModels, policyPath, preferred, readCatalog, renderAgent } from '../skill/sol-luna-handoff/assets/model-policy.mjs';

function fixture(t) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'adaptive-policy-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cache = (entries, when = Date.now(), client_version) => writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({
    fetched_at: new Date(when).toISOString(), client_version,
    models: entries.map((entry) => ({
      visibility: 'list', supported_reasoning_levels: ['low', 'medium', 'high'].map((effort) => ({ effort })),
      ...(typeof entry === 'string' ? { slug: entry } : entry),
    })),
  }));
  const save = (plan) => writeFileSync(policyPath(home), plan.stateText);
  return { home, cache, save };
}

test('numeric compatible discovery excludes hidden, malformed and special variants', (t) => {
  const { home, cache } = fixture(t);
  cache([
    ...Object.values(preferred), 'gpt-6.9-astra', 'gpt-6.10-astra', 'gpt-6.10-astra',
    'gpt-7-astra-fast', 'gpt-7-astra-preview', 'gpt-7-astra-ultrafast', 'gpt-7-astra-persistent', 'gpt-8-terra',
    { slug: 'gpt-9-astra', visibility: 'hide' }, { slug: 'gpt-8-astra', available: false },
    { slug: 'gpt-7-astra', supported_reasoning_levels: [{ effort: 'medium' }] },
    { slug: 'gpt-7-sol', disabled: true }, { slug: 'gpt-7-luna', is_preview: true },
    { slug: 'gpt-8-luna', supported_reasoning_levels: [{ effort: 'high' }] },
  ]);
  const plan = planModels(home);
  assert.deepEqual(plan.selected, { ...preferred, astra: 'gpt-6.10-astra' });
  assert.deepEqual(plan.candidates.astra, ['gpt-6.10-astra', 'gpt-6.9-astra', 'gpt-6.3-astra']);
  assert.equal(plan.runtime, 'unconfirmed');
  assert.equal(plan.restartRequired, true);
});

test('cold start, seven-day boundary, future and stale caches preserve choices without asserting availability', (t) => {
  const { home, cache, save } = fixture(t);
  const cold = planModels(home);
  assert.deepEqual(cold.selected, defaults);
  assert.equal(cold.availability.astra, 'unavailable');
  assert.match(cold.reasons.sol, /missing cache/);
  const now = Date.now();
  cache(Object.values(preferred), now);
  assert.equal(readCatalog(home, now + 7 * 86400000).length, 3);
  assert.equal(readCatalog(home, now + 7 * 86400000 + 1), null);
  assert.equal(readCatalog(home, now - 1), null);
  save(planModels(home));
  cache(['gpt-8-astra'], 0);
  const stale = planModels(home);
  assert.equal(stale.changed, false);
  assert.equal(stale.availability.astra, 'unconfirmed');
  assert.match(stale.reasons.astra, /expired cache/);
  cache([preferred.sol, preferred.luna]);
  const missing = planModels(home);
  assert.equal(missing.selected.astra, preferred.astra);
  assert.equal(missing.availability.astra, 'unavailable');
  assert.match(missing.reasons.astra, /no compatible/);
});

test('legacy pair pin migrates without making Astra mandatory; triple pin survives disappearance', (t) => {
  const { home, cache, save } = fixture(t);
  const pair = { sol: preferred.sol, luna: preferred.luna };
  writeFileSync(policyPath(home), JSON.stringify({ schemaVersion: 1, mode: 'pinned', preferred: pair, selected: pair }));
  cache([...Object.values(preferred), 'gpt-7-sol', 'gpt-7-astra']);
  const migrated = planModels(home);
  assert.deepEqual(migrated.selected, { ...pair, astra: 'gpt-7-astra' });
  assert.equal(migrated.astraPinned, false);
  save(migrated);
  assert.equal(planModels(home).changed, false);
  assert.throws(() => planModels(home, 'set', { ...pair, astra: pair.sol }), /astra/);
  save(planModels(home, 'set', preferred));
  cache([...Object.values(pair), 'gpt-7-astra']);
  const pinned = planModels(home);
  assert.equal(pinned.astraPinned, true);
  assert.equal(pinned.selected.astra, preferred.astra);
  assert.match(pinned.reasons.astra, /pin absent/);
  assert.equal(planModels(home, 'auto').selected.astra, 'gpt-7-astra');
  assert.equal(planModels(home, 'set', pair).astraPinned, false);
});

test('unknown policy content and cross-family template substitutions fail closed', (t) => {
  const { home } = fixture(t);
  const state = JSON.parse(planModels(home).stateText);
  for (const variant of [{ ...state, extra: true }, { ...state, preferred: { ...preferred, sol: 'gpt-8-sol' } }, { ...state, schemaVersion: 99 }, { ...state, astraPinned: true },
    { ...state, selected: { ...defaults, sol: preferred.luna } }]) {
    const text = JSON.stringify(variant);
    writeFileSync(policyPath(home), text);
    assert.throws(() => planModels(home), /configuration collision/);
    assert.equal(readFileSync(policyPath(home), 'utf8'), text);
  }
  assert.throws(() => renderAgent('model = "gpt-6.3-astra"', preferred.sol), /mismatched/);
});

test('a fresh cache from the older co-installed CLI does not downgrade desktop roles', (t) => {
  const { home, cache, save } = fixture(t);
  cache(Object.values(preferred), Date.now(), '0.177.1');
  save(planModels(home));
  cache(['gpt-5.6-luna', { slug: 'gpt-5.6-sol', visibility: 'hide' }], Date.now(), '0.144.6');
  const older = planModels(home);
  assert.equal(older.catalogClient, '0.144.6');
  assert.equal(older.changed, false);
  assert.deepEqual(older.selected, preferred);
  assert.match(older.reasons.luna, /incompatible catalog client/);
  assert.equal(older.availability.astra, 'unconfirmed');
  assert.throws(() => planModels(home, 'set', preferred), /fresh Codex/);
  cache(Object.values(preferred), Date.now(), '0.177.1');
  assert.equal(planModels(home).availability.astra, 'listed');
});
