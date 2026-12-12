import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(root, 'bin', 'cli.mjs');
const bundledSkill = path.join(root, 'skill', 'sol-luna-handoff');
const assets = path.join(bundledSkill, 'assets');
const agentFiles = ['sol-planner.toml', 'sol-compact-planner.toml', 'luna-scout.toml', 'luna-executor.toml', 'luna-fast-executor.toml'];
const managedAgentFiles = [...agentFiles.slice(0, 2), 'sol-executor.toml', 'sol-high-executor.toml', ...agentFiles.slice(2)];
const astraAgentFiles = ['astra-planner.toml', 'astra-executor.toml', 'astra-high-executor.toml'];
const startMarker = '<!-- BEGIN SOL-LUNA-HANDOFF MANAGED BLOCK -->';
const endMarker = '<!-- END SOL-LUNA-HANDOFF MANAGED BLOCK -->';
const profileConfigName = 'sol-luna-handoff.json';

function makeCodexHome(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'sol-luna-cli-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function runCli(codexHome, args = [], env = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CODEX_HOME: codexHome, ...env },
  });
}

function modelCache(home, slugs, fetched = new Date()) {
  const supported_reasoning_levels = ['low', 'medium', 'high'].map((effort) => ({ effort }));
  writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({
    fetched_at: fetched.toISOString(),
    models: slugs.map((slug) => ({ slug, visibility: 'list', supported_reasoning_levels })),
  }));
}

test('model policy refreshes from a fresh catalogue, pins a pair, and resumes auto', (t) => {
  const home = makeCodexHome(t);
  const run = (args) => {
    const result = runCli(home, args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const status = () => JSON.parse(run(['models', 'status']));
  const modelFile = (agent) => readFileSync(path.join(home, 'agents', agent + '.toml'), 'utf8');
  run(['install']);
  assert.deepEqual(status().preferred, { sol: 'gpt-6.2-sol', luna: 'gpt-6-luna', astra: 'gpt-6.3-astra' });
  assert.match(modelFile('luna-executor'), /model = "gpt-6-luna"/);
  modelCache(home, ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-6.2-luna', 'gpt-6.99-luna-preview']);
  const before = snapshot(home);
  assert.equal(status().changed, true);
  assert.deepEqual(snapshot(home), before);
  run(['models', 'refresh']);
  assert.match(modelFile('luna-executor'), /model = "gpt-6.2-luna"/);
  assert.match(modelFile('sol-planner'), /model = "gpt-6.2-sol"/);
  const refreshed = snapshot(home);
  run(['models', 'refresh']);
  assert.deepEqual(snapshot(home), refreshed);
  assert.notEqual(runCli(home, ['models', 'set', '--sol', 'gpt-6-luna', '--luna', 'gpt-6.2-sol']).status, 0);
  assert.deepEqual(snapshot(home), refreshed);
  run(['models', 'set', '--sol', 'gpt-6.2-sol', '--luna', 'gpt-6-luna']);
  assert.equal(status().mode, 'pinned');
  modelCache(home, ['gpt-6.2-sol', 'gpt-6.10-sol', 'gpt-6-luna', 'gpt-6.2-luna'], new Date(0));
  run(['models', 'auto']);
  assert.deepEqual(status().installed, { sol: 'gpt-6.2-sol', luna: 'gpt-6-luna', astra: null });
  modelCache(home, ['gpt-6.2-sol', 'gpt-6.10-sol', 'gpt-6-luna', 'gpt-6.2-luna', 'gpt-6.9-sol']);
  run(['models', 'refresh']);
  assert.deepEqual(status().installed, { sol: 'gpt-6.10-sol', luna: 'gpt-6.2-luna', astra: null });
  run(['doctor']);
  run(['uninstall']);
  assert.equal(existsSync(path.join(home, 'sol-luna-models.json')), false);
});

test('model refresh rolls back agent and policy changes; preserves customized roles', (t) => {
  const home = makeCodexHome(t);
  assert.equal(runCli(home, ['install']).status, 0);
  modelCache(home, ['gpt-6.2-sol', 'gpt-6.2-luna']);
  const before = contentSnapshot(home);
  const failed = runCli(home, ['models', 'refresh'], { NODE_ENV: 'test', SOL_LUNA_HANDOFF_TEST_FAULT: 'after-config-write' });
  assert.match(failed.stderr, /Injected test fault/);
  assert.deepEqual(contentSnapshot(home), before);
  const file = path.join(home, 'agents', 'luna-executor.toml');
  writeFileSync(file, readFileSync(file, 'utf8').replace('workspace-write', 'read-only'));
  const customized = snapshot(home);
  assert.match(runCli(home, ['models', 'refresh']).stderr, /Custom-agent collision/);
  assert.deepEqual(snapshot(home), customized);
});

test('models refresh can independently provision agents without touching workflow activation', (t) => {
  const home = makeCodexHome(t);
  const workflow = path.join(home, profileConfigName);
  writeFileSync(workflow, 'not owned by model refresh');
  const result = runCli(home, ['models', 'refresh']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(workflow, 'utf8'), 'not owned by model refresh');
  assert.equal(existsSync(path.join(home, 'AGENTS.md')), false);
  assert.equal(existsSync(path.join(home, 'skills')), false);
});

test('upgrade recognizes the 2.0 skill and installed agent templates', (t) => {
  const old = '6df11dcac755081a3a6f8f6254ae7a467c4d8458';
  if (!hasGitCommit(old)) return t.skip('2.0 commit not present in checkout');
  const home = makeCodexHome(t);
  restoreTaggedSkill(old, path.join(home, 'skills', 'sol-luna-handoff'));
  for (const name of agentFiles) {
    restoreTaggedFile(old, 'skill/sol-luna-handoff/assets/' + name, path.join(home, 'agents', name));
  }
  const result = runCli(home, ['install']);
  assert.equal(result.status, 0, result.stderr);
  assertSkillInstalled(home);
  for (const name of agentFiles) {
    assert.equal(normalizedText(path.join(home, 'agents', name)), normalizedText(path.join(assets, name)));
  }
});

test('the exact 2.1.0 Skill refresh preserves auto mode and selected models', (t) => {
  const legacy = '449bc1a07d1f060e6be4d09da9e6ddd1ca6aaea5';
  if (!hasGitCommit(legacy)) return t.skip('2.1.0 commit not present in checkout');
  const home = makeCodexHome(t);
  restoreTaggedSkill(legacy, path.join(home, 'skills', 'sol-luna-handoff'));
  writeFileSync(path.join(home, 'sol-luna-models.json'), JSON.stringify({
    schemaVersion: 1,
    mode: 'auto',
    preferred: { sol: 'gpt-6.2-sol', luna: 'gpt-6.2-luna' },
    selected: { sol: 'gpt-6.2-sol', luna: 'gpt-6-luna' },
  }, null, 2) + '\n');
  const result = runCli(home, ['install']);
  assert.equal(result.status, 0, result.stderr);
  assertSkillInstalled(home);
  const state = JSON.parse(readFileSync(path.join(home, 'sol-luna-models.json'), 'utf8'));
  assert.equal(state.mode, 'auto');
  assert.deepEqual(state.selected, { sol: 'gpt-6.2-sol', luna: 'gpt-6-luna', astra: null });
  assert.deepEqual(state.preferred, { sol: 'gpt-6.2-sol', luna: 'gpt-6-luna', astra: 'gpt-6.3-astra' });
});

function listFiles(directory, prefix = '') {
  if (!existsSync(directory)) return [];
  const output = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...listFiles(absolute, relative));
    else output.push(relative.split(path.sep).join('/'));
  }
  return output.sort();
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function snapshot(directory) {
  if (!existsSync(directory)) return { exists: false };
  const files = {};
  for (const relative of listFiles(directory)) {
    const absolute = path.join(directory, relative);
    files[relative] = {
      hash: hashFile(absolute),
      mtimeMs: statSync(absolute).mtimeMs,
    };
  }
  return { exists: true, files };
}

function assertSkillInstalled(codexHome) {
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  assert.deepEqual(listFiles(installedSkill), listFiles(bundledSkill));
  for (const relative of listFiles(bundledSkill)) {
    assert.equal(
      hashFile(path.join(installedSkill, relative)),
      hashFile(path.join(bundledSkill, relative)),
      `Skill file differs: ${relative}`,
    );
  }
}

function assertManagedGlobalInstalled(codexHome) {
  const globalRules = readFileSync(path.join(codexHome, 'AGENTS.md'), 'utf8');
  assert.equal(globalRules.split(startMarker).length - 1, 1);
  assert.equal(globalRules.split(endMarker).length - 1, 1);
  assert.match(globalRules, /\$sol-luna-handoff/);
}

function normalizedText(file) {
  return readFileSync(file, 'utf8').replace(/\r\n?/gu, '\n');
}

function assertInstalled(codexHome) {
  assertSkillInstalled(codexHome);
  for (const fileName of managedAgentFiles) {
    assert.equal(
      hashFile(path.join(codexHome, 'agents', fileName)),
      hashFile(path.join(assets, fileName)),
      `Agent differs: ${fileName}`,
    );
  }
  assertManagedGlobalInstalled(codexHome);
}

function copyDirectory(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to);
    else copyFileSync(from, to);
  }
}

function readProfile(codexHome) {
  return JSON.parse(readFileSync(path.join(codexHome, profileConfigName), 'utf8'));
}

function restoreTaggedSkill(tag, destination) {
  const prefix = 'skill/sol-luna-handoff/';
  const listing = spawnSync('git', ['ls-tree', '-r', '--name-only', tag, 'skill/sol-luna-handoff'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(listing.status, 0, listing.stderr);
  for (const repositoryPath of listing.stdout.trim().split(/\r?\n/u)) {
    const relative = repositoryPath.slice(prefix.length);
    const file = spawnSync('git', ['show', `${tag}:${repositoryPath}`], {
      cwd: root,
      encoding: null,
    });
    assert.equal(file.status, 0, file.stderr?.toString());
    const target = path.join(destination, ...relative.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.stdout);
  }
}

function contentSnapshot(directory) {
  if (!existsSync(directory)) return { exists: false };
  const files = {};
  for (const relative of listFiles(directory)) {
    files[relative] = hashFile(path.join(directory, ...relative.split('/')));
  }
  return { exists: true, files };
}

function restoreTaggedFile(tag, repositoryPath, destination) {
  const file = spawnSync('git', ['show', `${tag}:${repositoryPath}`], {
    cwd: root,
    encoding: null,
  });
  assert.equal(file.status, 0, file.stderr?.toString());
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, file.stdout);
}

function hasGitTag(tag) {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], {
    cwd: root,
    encoding: 'utf8',
  }).status === 0;
}

test('no arguments performs a complete install and preserves unrelated global rules', (t) => {
  const codexHome = makeCodexHome(t);
  writeFileSync(path.join(codexHome, 'AGENTS.md'), '# Existing rules\n', 'utf8');

  const result = runCli(codexHome);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Installed Sol.*Luna Handoff/u);
  assertInstalled(codexHome);
  assert.deepEqual(readProfile(codexHome), { schemaVersion: 3, workflow: 'adaptive-multi-model' });
  assert.match(readFileSync(path.join(codexHome, 'AGENTS.md'), 'utf8'), /^# Existing rules\n/u);
});

for (const args of [
  ['install', '--profile'],
  ['install', '--profile', 'unknown'],
  ['install', '--profile', 'adaptive', '--profile', 'sol-luna'],
  ['uninstall', '--profile', 'sol-luna'],
]) {
  test(`invalid profile arguments ${args.join(' ')} fail before mutation`, (t) => {
    const codexHome = makeCodexHome(t);
    writeFileSync(path.join(codexHome, 'keep.txt'), 'preserve\n', 'utf8');
    const before = contentSnapshot(codexHome);

    const result = runCli(codexHome, args);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /profile|Unexpected arguments/i);
    assert.deepEqual(contentSnapshot(codexHome), before);
  });
}

function restoreManagedTerra(destination) {
  restoreTaggedFile('f59d7d14de6609000f339f826aef4b3869b98cd1', 'skill/sol-luna-handoff/assets/terra-executor.toml', destination);
}

function hasGitCommit(revision) {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], {
    cwd: root,
    encoding: 'utf8',
  }).status === 0;
}

test('reinstall is idempotent and leaves file timestamps unchanged', async (t) => {
  const codexHome = makeCodexHome(t);
  assert.equal(runCli(codexHome, ['install']).status, 0);
  const before = snapshot(codexHome);

  await new Promise((resolve) => setTimeout(resolve, 30));
  const result = runCli(codexHome, ['install']);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(snapshot(codexHome), before);
  assert.match(result.stdout, /already up to date/i);
});

test('agent collision aborts before any target is changed', (t) => {
  const codexHome = makeCodexHome(t);
  const agents = path.join(codexHome, 'agents');
  mkdirSync(agents, { recursive: true });
  writeFileSync(path.join(agents, 'terra-executor.toml'), 'custom definition\n', 'utf8');
  writeFileSync(path.join(codexHome, 'AGENTS.md'), '# Keep me\n', 'utf8');
  const before = snapshot(codexHome);

  const result = runCli(codexHome, ['install']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Retired-agent collision.*terra-executor\.toml/s);
  assert.deepEqual(snapshot(codexHome), before);
});

test('unknown installed Skill content aborts before any target is changed', (t) => {
  const codexHome = makeCodexHome(t);
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  copyDirectory(bundledSkill, installedSkill);
  writeFileSync(path.join(installedSkill, 'SKILL.md'), 'locally customized\n', 'utf8');
  const before = snapshot(codexHome);

  const result = runCli(codexHome, ['install']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Installed Skill collision/);
  assert.deepEqual(snapshot(codexHome), before);
});

test('a Skill target that is a file fails closed without touching other targets', (t) => {
  const codexHome = makeCodexHome(t);
  const skillTarget = path.join(codexHome, 'skills', 'sol-luna-handoff');
  mkdirSync(path.dirname(skillTarget), { recursive: true });
  writeFileSync(skillTarget, 'occupied by a file\n', 'utf8');
  writeFileSync(path.join(codexHome, 'AGENTS.md'), '# Keep me\n', 'utf8');
  const before = contentSnapshot(codexHome);

  const result = runCli(codexHome, ['install']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Installed Skill collision.*sol-luna-handoff/s);
  assert.deepEqual(contentSnapshot(codexHome), before);
});

test('an agent target that is a directory fails closed without touching other targets', (t) => {
  const codexHome = makeCodexHome(t);
  const target = path.join(codexHome, 'agents', 'terra-executor.toml');
  mkdirSync(target, { recursive: true });
  writeFileSync(path.join(codexHome, 'AGENTS.md'), '# Keep me\n', 'utf8');
  const before = snapshot(codexHome);

  const result = runCli(codexHome, ['install']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Retired-agent collision.*terra-executor\.toml/s);
  assert.deepEqual(snapshot(codexHome), before);
});

test('an exact v1.1 Skill tree is recognized and upgraded', (t) => {
  if (!hasGitTag('v1.1.0')) {
    t.skip('v1.1.0 tag is absent in this checkout');
    return;
  }
  const codexHome = makeCodexHome(t);
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  restoreTaggedSkill('v1.1.0', installedSkill);

  const result = runCli(codexHome, ['install']);

  assert.equal(result.status, 0, result.stderr);
  assertInstalled(codexHome);
});

for (const fixture of [
  { label: 'LF', newline: '\n', terraHash: 'A347C7596F1794A6B91B8E55A4B6C2B411B282E07288E9A5955C18933D7EAD26' },
  { label: 'CRLF', newline: '\r\n', terraHash: '721B9C4A60F66A729B409792FC6BF173678D7F62DEF82B36CA1123CC247515AC' },
]) {
  test(`an exact v1.3.1 ${fixture.label} installation is atomically upgraded`, (t) => {
    if (!hasGitTag('v1.3.1')) {
      t.skip('v1.3.1 tag is absent in this checkout');
      return;
    }
    const codexHome = makeCodexHome(t);
    const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
    restoreTaggedSkill('v1.3.1', installedSkill);
    for (const fileName of agentFiles) {
      const restoredAgent = path.join(codexHome, 'agents', fileName);
      restoreTaggedFile('v1.3.1', `skill/sol-luna-handoff/assets/${fileName}`, restoredAgent);
      const lfContent = readFileSync(restoredAgent, 'utf8').replace(/\r\n?/gu, '\n');
      writeFileSync(restoredAgent, lfContent.replace(/\n/gu, fixture.newline), 'utf8');
    }
    const legacyTerra = path.join(codexHome, 'agents', 'terra-executor.toml');
    restoreTaggedFile('v1.3.1', 'skill/sol-luna-handoff/assets/terra-executor.toml', legacyTerra);
    const terraContent = readFileSync(legacyTerra, 'utf8').replace(/\r\n?/gu, '\n');
    writeFileSync(legacyTerra, terraContent.replace(/\n/gu, fixture.newline), 'utf8');
    assert.equal(hashFile(legacyTerra).toUpperCase(), fixture.terraHash);
    const unrelatedRules = '# Keep this user rule\n\n';
    writeFileSync(path.join(codexHome, 'AGENTS.md'), unrelatedRules, 'utf8');

    const result = runCli(codexHome, ['install']);

    assert.equal(result.status, 0, result.stderr);
    assertSkillInstalled(codexHome);
    for (const fileName of ['sol-planner.toml', 'sol-compact-planner.toml', 'luna-scout.toml', 'luna-fast-executor.toml']) {
      assert.equal(
        normalizedText(path.join(codexHome, 'agents', fileName)),
        normalizedText(path.join(assets, fileName)),
        `Agent differs after newline normalization: ${fileName}`,
      );
    }
    for (const fileName of ['luna-executor.toml']) {
      assert.equal(
        hashFile(path.join(codexHome, 'agents', fileName)),
        hashFile(path.join(assets, fileName)),
        `Changed agent is not canonical: ${fileName}`,
      );
    }
    assert.equal(existsSync(legacyTerra), false);
    assertManagedGlobalInstalled(codexHome);
    assert.match(readFileSync(path.join(codexHome, 'AGENTS.md'), 'utf8'), /^# Keep this user rule\n\n/u);
  });
}

test('an exact v1.4.0 CRLF installation is atomically upgraded', (t) => {
  const legacyCommit = '322d106facaccfb7f78d6a5b0f67f0b1c810f4ea';
  if (!hasGitCommit(legacyCommit)) {
    t.skip(`${legacyCommit} is absent in this checkout`);
    return;
  }
  const codexHome = makeCodexHome(t);
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  restoreTaggedSkill(legacyCommit, installedSkill);
  for (const relative of listFiles(installedSkill)) {
    const file = path.join(installedSkill, ...relative.split('/'));
    const content = readFileSync(file, 'utf8').replace(/\r\n?|\n/gu, '\n');
    writeFileSync(file, content.replace(/\n/gu, '\r\n'), 'utf8');
  }

  for (const fileName of agentFiles) {
    const target = path.join(codexHome, 'agents', fileName);
    restoreTaggedFile(legacyCommit, `skill/sol-luna-handoff/assets/${fileName}`, target);
    const content = readFileSync(target, 'utf8').replace(/\r\n?|\n/gu, '\n');
    writeFileSync(target, content.replace(/\n/gu, '\r\n'), 'utf8');
  }
  restoreTaggedFile(legacyCommit, 'skill/sol-luna-handoff/assets/terra-executor.toml', path.join(codexHome, 'agents', 'terra-executor.toml'));
  writeFileSync(path.join(codexHome, 'AGENTS.md'), '# Preserve this rule\r\n', 'utf8');

  const result = runCli(codexHome, ['install']);

  assert.equal(result.status, 0, result.stderr);
  assertInstalled(codexHome);
  assert.deepEqual(readProfile(codexHome), { schemaVersion: 3, workflow: 'adaptive-multi-model' });
  assert.match(readFileSync(path.join(codexHome, 'AGENTS.md'), 'utf8'), /^# Preserve this rule\r\n/u);
});

test('an exact v1.5.0 Skill tree is atomically upgraded to the default Sol-Luna profile', (t) => {
  const legacyCommit = 'f59d7d14de6609000f339f826aef4b3869b98cd1';
  if (!hasGitCommit(legacyCommit)) {
    t.skip(`${legacyCommit} is absent in this checkout`);
    return;
  }
  const codexHome = makeCodexHome(t);
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  restoreTaggedSkill(legacyCommit, installedSkill);

  const result = runCli(codexHome, ['install']);

  assert.equal(result.status, 0, result.stderr);
  assertInstalled(codexHome);
  assert.deepEqual(readProfile(codexHome), { schemaVersion: 3, workflow: 'adaptive-multi-model' });
});

test('an exact v1.6 Skill tree is atomically upgraded to the default Sol-Luna profile', (t) => {
  const legacyCommit = '17f01bd';
  if (!hasGitCommit(legacyCommit)) {
    t.skip(`${legacyCommit} is absent in this checkout`);
    return;
  }
  const codexHome = makeCodexHome(t);
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  restoreTaggedSkill(legacyCommit, installedSkill);

  const result = runCli(codexHome, ['install']);

  assert.equal(result.status, 0, result.stderr);
  assertInstalled(codexHome);
  assert.deepEqual(readProfile(codexHome), { schemaVersion: 3, workflow: 'adaptive-multi-model' });
});

test('v1.6 Luna executor LF, CRLF, and mixed checkout hashes are allowlisted', () => {
  const cli = readFileSync(path.join(bundledSkill, 'scripts', 'installer.mjs'), 'utf8');
  for (const hash of [
    '7F6E96C0A70D268E14B80C9C97A14B8A85F92BD29269613F325DAC65D927BE0A',
    'A3E0F1D48B537A0F6A5E48D1F952438E4F2149E8CB76DB0FF24A629231CD1984',
    '076A1C969AD06409017500DB4321779DAE41B6A6BD1639078C52CD06901624A3',
  ]) {
    assert.match(cli, new RegExp(hash), `missing approved Luna executor hash ${hash}`);
  }
});

test('malformed managed markers abort before any target is changed', (t) => {
  const codexHome = makeCodexHome(t);
  writeFileSync(path.join(codexHome, 'AGENTS.md'), `${startMarker}\npartial\n`, 'utf8');
  const before = snapshot(codexHome);

  const result = runCli(codexHome, ['install']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /managed global rule markers/i);
  assert.deepEqual(snapshot(codexHome), before);
});

for (const newline of ['\n', '\r\n']) {
  const label = newline === '\n' ? 'LF' : 'CRLF';
  test(`install, reinstall, and uninstall preserve ${label} plus the auto-resume managed block`, (t) => {
    const codexHome = makeCodexHome(t);
    const autoResumeBlock = [
      '<!-- BEGIN CODEX-AUTO-RESUME MANAGED BLOCK -->',
      '## Codex automatic resume preflight',
      '',
      'Keep this independent managed block byte-for-byte.',
      '<!-- END CODEX-AUTO-RESUME MANAGED BLOCK -->',
      '',
    ].join(newline);
    const original = ['# User rules', '', autoResumeBlock, '## Other rules', 'Keep this too.', ''].join(newline);
    const globalPath = path.join(codexHome, 'AGENTS.md');
    writeFileSync(globalPath, original, 'utf8');

    const installed = runCli(codexHome, ['install']);
    assert.equal(installed.status, 0, installed.stderr);
    const afterInstall = readFileSync(globalPath, 'utf8');
    assert.ok(afterInstall.includes(autoResumeBlock));
    assert.equal(afterInstall.split('<!-- BEGIN CODEX-AUTO-RESUME MANAGED BLOCK -->').length - 1, 1);
    assert.equal(afterInstall.split(startMarker).length - 1, 1);
    if (newline === '\r\n') assert.doesNotMatch(afterInstall, /(?<!\r)\n/u);
    else assert.doesNotMatch(afterInstall, /\r/u);

    const once = readFileSync(globalPath);
    const reinstalled = runCli(codexHome, ['install']);
    assert.equal(reinstalled.status, 0, reinstalled.stderr);
    assert.deepEqual(readFileSync(globalPath), once);

    const uninstalled = runCli(codexHome, ['uninstall']);
    assert.equal(uninstalled.status, 0, uninstalled.stderr);
    assert.equal(readFileSync(globalPath, 'utf8'), original);
  });
}

test('a failure after all install writes rolls Skill, agents, and global rules back exactly', (t) => {
  if (!hasGitTag('v1.1.0')) {
    t.skip('v1.1.0 tag is absent in this checkout');
    return;
  }
  const codexHome = makeCodexHome(t);
  const installedSkill = path.join(codexHome, 'skills', 'sol-luna-handoff');
  restoreTaggedSkill('v1.1.0', installedSkill);
  for (const fileName of ['sol-planner.toml', 'sol-compact-planner.toml', 'luna-executor.toml', 'luna-fast-executor.toml']) {
    restoreTaggedFile(
      'v1.1.0',
      `skill/sol-luna-handoff/assets/${fileName}`,
      path.join(codexHome, 'agents', fileName),
    );
  }
  const originalGlobal = [
    '# Existing rules',
    '<!-- BEGIN CODEX-AUTO-RESUME MANAGED BLOCK -->',
    'preserve me',
    '<!-- END CODEX-AUTO-RESUME MANAGED BLOCK -->',
    '',
  ].join('\r\n');
  writeFileSync(path.join(codexHome, 'AGENTS.md'), originalGlobal, 'utf8');
  const before = contentSnapshot(codexHome);

  const result = runCli(codexHome, ['install'], {
    NODE_ENV: 'test',
    SOL_LUNA_HANDOFF_TEST_FAULT: 'after-global-write',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Injected test fault: after-global-write/);
  assert.deepEqual(contentSnapshot(codexHome), before);
  assert.equal(readFileSync(path.join(codexHome, 'AGENTS.md'), 'utf8'), originalGlobal);
});

test('doctor is read-only and detects drift', (t) => {
  const codexHome = makeCodexHome(t);
  assert.equal(runCli(codexHome, ['install']).status, 0);

  const healthy = runCli(codexHome, ['doctor']);
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.match(healthy.stdout, /Installation is healthy/);

  writeFileSync(path.join(codexHome, 'agents', 'luna-scout.toml'), 'drift\n', 'utf8');
  const before = snapshot(codexHome);
  const drifted = runCli(codexHome, ['doctor']);
  assert.notEqual(drifted.status, 0);
  assert.match(drifted.stdout, /luna-scout\.toml.*changed/s);
  assert.deepEqual(snapshot(codexHome), before);
});

test('doctor requires the exact v3 workflow configuration', (t) => {
  const codexHome = makeCodexHome(t);
  assert.equal(runCli(codexHome, ['install']).status, 0);
  assert.deepEqual(readProfile(codexHome), { schemaVersion: 3, workflow: 'adaptive-multi-model' });
  assert.equal(runCli(codexHome, ['doctor']).status, 0);
  writeFileSync(path.join(codexHome, profileConfigName), '{\n  "schemaVersion": 1,\n  "executionProfile": "sol-luna"\n}\n', 'utf8');
  const legacy = runCli(codexHome, ['doctor']);
  assert.notEqual(legacy.status, 0);
  assert.match(legacy.stdout, /Workflow config: legacy/);
});

test('customized workflow configuration aborts install and uninstall before mutation', (t) => {
  const codexHome = makeCodexHome(t);
  assert.equal(runCli(codexHome, ['install']).status, 0);
  const configPath = path.join(codexHome, profileConfigName);
  writeFileSync(configPath, '{"schemaVersion":1,"executionProfile":"adaptive"}\n', 'utf8');
  const before = snapshot(codexHome);

  for (const args of [['install'], ['uninstall']]) {
    const result = runCli(codexHome, args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /workflow configuration|customized/i);
    assert.deepEqual(snapshot(codexHome), before);
  }
});

test('a failure after the config write restores the exact legacy config', (t) => {
  const codexHome = makeCodexHome(t);
  writeFileSync(path.join(codexHome, profileConfigName), '{\n  "schemaVersion": 1,\n  "executionProfile": "adaptive"\n}\n', 'utf8');
  const before = contentSnapshot(codexHome);

  const result = runCli(codexHome, ['install'], {
    NODE_ENV: 'test',
    SOL_LUNA_HANDOFF_TEST_FAULT: 'after-config-write',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Injected test fault: after-config-write/);
  assert.deepEqual(contentSnapshot(codexHome), before);
});

test('uninstall removes exact managed content and preserves unrelated AGENTS.md text', (t) => {
  const codexHome = makeCodexHome(t);
  writeFileSync(path.join(codexHome, 'AGENTS.md'), '# Existing rules\n', 'utf8');
  assert.equal(runCli(codexHome, ['install']).status, 0);

  const result = runCli(codexHome, ['uninstall']);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(path.join(codexHome, 'skills', 'sol-luna-handoff')), false);
  assert.equal(existsSync(path.join(codexHome, profileConfigName)), false);
  for (const fileName of managedAgentFiles) {
    assert.equal(existsSync(path.join(codexHome, 'agents', fileName)), false);
  }
  const remaining = readFileSync(path.join(codexHome, 'AGENTS.md'), 'utf8');
  assert.equal(remaining, '# Existing rules\n');
  assert.doesNotMatch(remaining, /SOL-LUNA-HANDOFF MANAGED BLOCK/);
});

test('uninstall aborts without mutation when managed content was customized', (t) => {
  const codexHome = makeCodexHome(t);
  assert.equal(runCli(codexHome, ['install']).status, 0);
  writeFileSync(path.join(codexHome, 'agents', 'sol-planner.toml'), 'customized\n', 'utf8');
  const before = snapshot(codexHome);

  const result = runCli(codexHome, ['uninstall']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Refusing to uninstall.*sol-planner\.toml/s);
  assert.deepEqual(snapshot(codexHome), before);
});

test('help succeeds and an unknown command is rejected', (t) => {
  const codexHome = makeCodexHome(t);
  const help = runCli(codexHome, ['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /install\|doctor\|uninstall/);
  assert.match(help.stdout, /Sol.*Luna Handoff installer/);
  assert.doesNotMatch(help.stdout, /--profile|Profiles:/);

  const unknown = runCli(codexHome, ['surprise']);
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /Unknown command: surprise/);
});

const v2Config = '{\n  "schemaVersion": 2,\n  "workflow": "sol-luna"\n}\n';
const workflowV3Config = '{\n  "schemaVersion": 3,\n  "workflow": "adaptive-multi-model"\n}\n';

for (const legacyProfile of ['adaptive', 'sol-luna']) {
  test(`exact v1 ${legacyProfile} configuration migrates to the v3 workflow`, (t) => {
    const codexHome = makeCodexHome(t);
    writeFileSync(
      path.join(codexHome, profileConfigName),
      `{\n  "schemaVersion": 1,\n  "executionProfile": "${legacyProfile}"\n}\n`,
      'utf8',
    );

    const result = runCli(codexHome, ['install']);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(path.join(codexHome, profileConfigName), 'utf8'), workflowV3Config);
  });
}

for (const invalidConfig of [
  '{\n  "schemaVersion": 2,\n  "workflow": "sol-luna",\n  "extra": true\n}\n',
  '{\n  "schemaVersion": 3,\n  "workflow": "sol-luna"\n}\n',
  '{\n  "schemaVersion": 2,\n  "workflow": "adaptive"\n}\n',
]) {
  test(`unrecognized configuration fails before writes: ${invalidConfig.trim()}`, (t) => {
    const codexHome = makeCodexHome(t);
    writeFileSync(path.join(codexHome, profileConfigName), invalidConfig, 'utf8');
    const before = snapshot(codexHome);

    const result = runCli(codexHome, ['install']);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /configuration collision|unrecognized/i);
    assert.deepEqual(snapshot(codexHome), before);
  });
}

test('install removes an exact managed Terra agent while preserving seven core agents', (t) => {
  const codexHome = makeCodexHome(t);
  const retiredTerra = path.join(codexHome, 'agents', 'terra-executor.toml');
  mkdirSync(path.dirname(retiredTerra), { recursive: true });
  restoreManagedTerra(retiredTerra);

  const result = runCli(codexHome, ['install']);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(retiredTerra), false);
  assert.equal(readdirSync(path.join(codexHome, 'agents')).filter((name) => name.endsWith('.toml')).length, 7);
});

for (const fault of ['after-legacy-agent-removal', 'after-config-write']) {
  test(`${fault} restores exact v1 configuration and managed Terra bytes`, (t) => {
    const codexHome = makeCodexHome(t);
    const config = path.join(codexHome, profileConfigName);
    const retiredTerra = path.join(codexHome, 'agents', 'terra-executor.toml');
    writeFileSync(config, '{\n  "schemaVersion": 1,\n  "executionProfile": "adaptive"\n}\n', 'utf8');
    mkdirSync(path.dirname(retiredTerra), { recursive: true });
    restoreManagedTerra(retiredTerra);
    const before = contentSnapshot(codexHome);

    const result = runCli(codexHome, ['install'], {
      NODE_ENV: 'test',
      SOL_LUNA_HANDOFF_TEST_FAULT: fault,
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(fault));
    assert.deepEqual(contentSnapshot(codexHome), before);
  });
}

test('profile options are rejected before mutation', (t) => {
  const codexHome = makeCodexHome(t);
  const before = snapshot(codexHome);
  for (const args of [['install', '--profile', 'adaptive'], ['doctor', '--profile', 'sol-luna']]) {
    const result = runCli(codexHome, args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unexpected arguments/i);
    assert.deepEqual(snapshot(codexHome), before);
  }
});

test('uninstall removes exact legacy config and managed Terra residue', (t) => {
  const codexHome = makeCodexHome(t);
  const config = path.join(codexHome, profileConfigName);
  const retiredTerra = path.join(codexHome, 'agents', 'terra-executor.toml');
  writeFileSync(config, '{\n  "schemaVersion": 1,\n  "executionProfile": "sol-luna"\n}\n', 'utf8');
  mkdirSync(path.dirname(retiredTerra), { recursive: true });
  restoreManagedTerra(retiredTerra);

  const result = runCli(codexHome, ['uninstall']);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(config), false);
  assert.equal(existsSync(retiredTerra), false);
});

test('v2.1.1 migration preserves non-default pair pins, global rules and rollback metadata', (t) => {
  const home = makeCodexHome(t);
  const head = 'e889044d19c004ca7758dcca84393005e92fc220';
  if (!hasGitCommit(head)) return t.skip('2.1.1 commit not present in checkout');
  restoreTaggedSkill(head, path.join(home, 'skills', 'sol-luna-handoff'));
  const oldAssets = path.join(home, 'skills', 'sol-luna-handoff', 'assets');
  const global = path.join(home, 'AGENTS.md');
  writeFileSync(global, '# local rules\n' + readFileSync(path.join(oldAssets, 'global-agents.md'), 'utf8'));
  writeFileSync(path.join(home, profileConfigName), v2Config);
  const selected = { sol: 'gpt-6.9-sol', luna: 'gpt-6.4-luna' };
  writeFileSync(path.join(home, 'sol-luna-models.json'), JSON.stringify({
    schemaVersion: 1, mode: 'pinned', preferred: { sol: 'gpt-6.2-sol', luna: 'gpt-6-luna' }, selected,
  }, null, 2) + '\n');
  mkdirSync(path.join(home, 'agents'));
  for (const name of agentFiles) {
    const template = readFileSync(path.join(oldAssets, name), 'utf8');
    writeFileSync(path.join(home, 'agents', name), template.replace(/^model = .+$/m, 'model = "' + selected[name.split('-')[0]] + '"'));
  }
  const before = snapshot(home);
  for (const args of [['models', 'refresh'], ['models', 'auto'], ['models', 'set', '--sol', selected.sol, '--luna', selected.luna], ['install', '--agents-only']]) {
    const partial = runCli(home, args);
    assert.notEqual(partial.status, 0);
    assert.match(partial.stderr, /full install/);
    assert.deepEqual(snapshot(home), before);
  }
  const failed = runCli(home, ['install'], { NODE_ENV: 'test', SOL_LUNA_HANDOFF_TEST_FAULT: 'after-config-write' });
  assert.match(failed.stderr, /Injected test fault/);
  assert.deepEqual(snapshot(home), before);
  const result = runCli(home, ['install']);
  assert.match(readFileSync(global, 'utf8'), /^# local rules\n/);
  assert.match(readFileSync(path.join(home, 'agents', 'sol-executor.toml'), 'utf8'), /gpt-6\.9-sol/);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readProfile(home), { schemaVersion: 3, workflow: 'adaptive-multi-model' });
  assert.deepEqual(readdirSync(path.join(home, 'agents')).filter((name) => name.endsWith('.toml')).sort(), managedAgentFiles.slice().sort());
  assert.equal(JSON.parse(readFileSync(path.join(home, 'sol-luna-models.json'))).mode, 'pinned');
});

test('Astra agents are optional, provision on discovery, and remain installed when cache goes stale', (t) => {
  const home = makeCodexHome(t);
  assert.equal(runCli(home, ['install']).status, 0);
  for (const name of astraAgentFiles) assert.equal(existsSync(path.join(home, 'agents', name)), false);
  modelCache(home, ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-6.3-astra']);
  const refreshed = runCli(home, ['models', 'refresh']);
  assert.equal(refreshed.status, 0, refreshed.stderr);
  assert.match(refreshed.stdout, /"restartRequired": true/);
  for (const name of astraAgentFiles) assert.equal(existsSync(path.join(home, 'agents', name)), true);
  const selected = JSON.parse(runCli(home, ['models', 'status']).stdout).selected.astra;
  assert.equal(selected, 'gpt-6.3-astra');
  modelCache(home, [], new Date(0));
  assert.equal(runCli(home, ['models', 'refresh']).status, 0);
  assert.equal(JSON.parse(runCli(home, ['models', 'status']).stdout).selected.astra, selected);
  for (const name of astraAgentFiles) assert.equal(existsSync(path.join(home, 'agents', name)), true);
});

test('customized global managed blocks conflict on install and uninstall without mutation', (t) => {
  const home = makeCodexHome(t);
  assert.equal(runCli(home, ['install']).status, 0);
  const global = path.join(home, 'AGENTS.md');
  writeFileSync(global, readFileSync(global, 'utf8').replace('Select the adaptive Tier 1', 'Select a customized route'));
  const before = snapshot(home);
  for (const command of ['install', 'uninstall']) {
    const result = runCli(home, [command]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /global rule|managed content/i);
    assert.deepEqual(snapshot(home), before);
  }
});

test('triple pin, invalid options, and uninstall rollback preserve the complete installed tree', (t) => {
  const home = makeCodexHome(t);
  modelCache(home, ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-6.3-astra', 'gpt-7-astra']);
  assert.equal(runCli(home).status, 0);
  const pair = ['--sol', 'gpt-6.2-sol', '--luna', 'gpt-6-luna'];
  const set = runCli(home, ['models', 'set', '--astra', 'gpt-6.3-astra', ...pair]);
  assert.equal(set.status, 0, set.stderr);
  assert.equal(JSON.parse(set.stdout).astraPinned, true);
  assert.match(readFileSync(path.join(home, 'agents', 'astra-planner.toml'), 'utf8'), /gpt-6\.3-astra/);
  const before = snapshot(home);
  for (const flags of [['--astra', 'gpt-7-astra'], [...pair, '--sol', 'gpt-6.2-sol'], [...pair, '--astra', 'gpt-8-astra']]) {
    assert.notEqual(runCli(home, ['models', 'set', ...flags]).status, 0);
    assert.deepEqual(snapshot(home), before);
  }
  const failed = runCli(home, ['uninstall'], { NODE_ENV: 'test', SOL_LUNA_HANDOFF_TEST_FAULT: 'after-uninstall-writes' });
  assert.match(failed.stderr, /Injected test fault/);
  assert.deepEqual(snapshot(home), before);
  assert.equal(runCli(home, ['uninstall']).status, 0);
  assert.deepEqual(readdirSync(path.join(home, 'agents')), []);
});

test('a linked agents directory is never followed for mutation', (t) => {
  const home = makeCodexHome(t);
  const outside = makeCodexHome(t);
  symlinkSync(outside, path.join(home, 'agents'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const args of [['install'], ['models', 'refresh'], ['uninstall']]) {
    assert.match(runCli(home, args).stderr, /symbolic link/);
    assert.deepEqual(readdirSync(outside), []);
  }
});

test('global rules round-trip UTF-8 BOM and missing final newline byte for byte', (t) => {
  const home = makeCodexHome(t);
  const global = path.join(home, 'AGENTS.md');
  for (const original of ['\uFEFF# 私有规则\r\n', '# no final newline', '\uFEFF# no final newline']) {
    writeFileSync(global, original);
    assert.equal(runCli(home, ['install']).status, 0);
    assert.equal(readFileSync(global, 'utf8').startsWith('\uFEFF'), original.startsWith('\uFEFF'));
    const before = snapshot(home);
    assert.equal(runCli(home, ['install']).status, 0);
    assert.deepEqual(snapshot(home), before);
    assert.equal(runCli(home, ['uninstall']).status, 0);
    assert.deepEqual(readFileSync(global), Buffer.from(original));
  }
});

test('installed route and resolver emit JSON when launched through a linked directory', (t) => {
  const home = makeCodexHome(t);
  assert.equal(runCli(home).status, 0);
  const alias = path.join(home, 'linked-skill');
  symlinkSync(path.join(home, 'skills', 'sol-luna-handoff'), alias, process.platform === 'win32' ? 'junction' : 'dir');
  const invoke = (script, args) => {
    const result = spawnSync(process.execPath, [path.join(alias, 'assets', script), ...args], {
      encoding: 'utf8', input: JSON.stringify({ live: { 'gpt-6.2-sol': ['medium'] } }),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.trim(), script + ' did not run through the alias');
    return JSON.parse(result.stdout);
  };
  assert.equal(invoke('model-policy.mjs', ['resolve', home]).selected.sol, 'gpt-6.2-sol');
  assert.equal(invoke('route.mjs', [home]).executor.role, 'sol_executor');
});

test('the initial 3.0 main snapshot upgrades without accepting modified files', (t) => {
  const initial = 'b1747e8728ecc242de27bf884a4b193195d5a887';
  if (!hasGitCommit(initial)) return t.skip('initial 3.0 commit absent');
  const home = makeCodexHome(t);
  const target = path.join(home, 'skills', 'sol-luna-handoff');
  restoreTaggedSkill(initial, target);
  const route = path.join(target, 'assets', 'route.mjs');
  const original = readFileSync(route);
  writeFileSync(route, Buffer.concat([original, Buffer.from('// local change')]));
  const before = snapshot(home);
  assert.match(runCli(home).stderr, /Installed Skill collision/);
  assert.deepEqual(snapshot(home), before);
  writeFileSync(route, original);
  const installed = runCli(home);
  assert.equal(installed.status, 0, installed.stderr);
  assertInstalled(home);
});
