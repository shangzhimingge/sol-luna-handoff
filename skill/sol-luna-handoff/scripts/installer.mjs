#!/usr/bin/env node

import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defaults, inspectPolicy, planModels, policyPath, renderAgent } from '../assets/model-policy.mjs';

const bundledSkill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assetsDirectory = path.join(bundledSkill, 'assets');
const coreAgentFiles = ['sol-planner.toml', 'sol-compact-planner.toml', 'sol-executor.toml', 'sol-high-executor.toml', 'luna-scout.toml', 'luna-executor.toml', 'luna-fast-executor.toml'];
const optionalAgentFiles = ['astra-planner.toml', 'astra-executor.toml', 'astra-high-executor.toml'];
const agentFiles = (selected) => [...coreAgentFiles, ...(selected?.astra ? optionalAgentFiles : [])];
const retiredTerraFile = 'terra-executor.toml';
const startMarker = '<!-- BEGIN SOL-LUNA-HANDOFF MANAGED BLOCK -->';
const endMarker = '<!-- END SOL-LUNA-HANDOFF MANAGED BLOCK -->';
// Exact managed blocks from 2.x, 1.0 and later 1.x, normalized to LF.
const historicalBlockHashes = new Set([
  '42a9b1b6b9cb1458f3039a108f576d7309ec9bc73c1bce9ea31a4e2ab15b70b6',
  '4ee4824a7f9467b5e1f7e13def102a2874b339bf0775790ba751b574c51a82cd',
  '9dacdf34925284d58840311292824e5db4241c56925dab05b094db1e3cc9df74',
]);
const workflowConfigText = `${JSON.stringify({ schemaVersion: 3, workflow: 'adaptive-multi-model' }, null, 2)}\n`;
const legacyConfigTexts = new Set([
  { schemaVersion: 2, workflow: 'sol-luna' },
  { schemaVersion: 1, executionProfile: 'adaptive' },
  { schemaVersion: 1, executionProfile: 'sol-luna' },
].map((config) => JSON.stringify(config, null, 2) + '\n'));

const retiredTerraHashes = new Set([
  'A347C7596F1794A6B91B8E55A4B6C2B411B282E07288E9A5955C18933D7EAD26',
  '721B9C4A60F66A729B409792FC6BF173678D7F62DEF82B36CA1123CC247515AC',
  '71EAC578F0925EB11C358E2AD1C65A69BD784966A16A798DFBD05A71F97F87D3',
  '49BAA5F4707F6F97117A106BC6380E63CD71D4A5EE79DE4257B9F0742D18C16A',
]);
const knownLegacySkillDigests = new Set([
  // First 3.0 main snapshot (b1747e8), before the linked-entrypoint fix.
  '3da1efc1a4bb92b415c51b3f5a4ab0e09bff0812ba95b04a726b28caa84a1fb9',
  '23030ef008cfc7f8d82b61f9fc9639b0de0e5ecc4a8f27b4b8d7dc0f6fe18e00',
  '04ed8cc9f7cd7361d423fc03db7fce6dd9916615e9fe3c0a9e56e221e1858600',
  '9bd7838e897c033d600f7caa93a282c36284034f4d8e9215f68fb8edac879baa',
  '0f10693ea535ea263d25dcf7f7f503bee3c705847e9b10b2eb1272db4f71b1ee',
  '023d90536d5974e510910bb18fd11834386b5a8365116aa0218e911d1033f304',
  '164f8325b78527cf1aa0eff8427807cb2e8d8d84160df89f2e73504781e2986f',
  '4c4fc1fd9226d561aafb039891f0bb7706d25653f56326e1fd5377abfe547a06',
  '7433d000650a6bc5c605d579243bedce99a0dda135867cb110d6d12b4b9efe6c',
  'ee42c317f9dbb55094f1a38e26bdfdf54c41f894ab5fcea578629363e40db5df',
  'b9dc1b26145cc4e1bf074df16498dbc4d855665757be7a93470a7c0f8657c39e',
]);
const knownLegacyAgentHashes = new Map([
  ['sol-planner.toml', new Set([
    '7B6FB8A14C22354125C08BC255F4203B7BF8EBF505209402FA8A7BBD91EBA431',
    '140A285E3485546848294A9DE46AA96E7B021B24AA8A83BC8E546854D9B93B4F',
  ])],
  ['sol-compact-planner.toml', new Set([
    'E8E9F21443434F523AA71DF343965ACDE93AD8ECEC3293F90F8386E4A5046A36',
    '2C7A9FE24E737DC1DD3D6E97CAC9745EB42CA0174587DEB083FC66C7C07DAA8A',
    '0C229A4CECAAFB49E25F4692D135B13ADFBEDB29B49E0CF1370C0EA619C65F6E',
    '05388D699131011FE00D09F7D9751EADD51473CDC1E6B9B2F8A944B3CC68DD15',
  ])],
  ['luna-scout.toml', new Set([
    '0E28C2F9ADA075DBD227505BE63F7F2712D16DD9065056062CC1C524DA1C6FD5',
    '4FEAE9C04F1D3D79F9D739F5850962B59EF8DFBB004B784EE69CC20932AE6D9D',
  ])],
  ['luna-executor.toml', new Set([
    '292F88AA10D75147F3287AB54E73F0C4C2CE4BF98211F1A8944C789DDF7A7D8F',
    '5BC8230908773356A53BD51F148F8DE116FD8A0283636215ABEA046BB62E2EFA',
    '91AA121E7248CA507FFB594D7768595E1E0C6267BD5435745DC2573DAB9957FA',
    '89864C97A3DC252F684CA46BC405E414D4811465517F5D721AABC9C8AAE2669D',
    '0903CA65A7383DF809F0F35C628E6D83B799552F83FE2867B07C65609B238891',
    '27C613C0ADA5C041EC073DE1DC54926DE80C949691D74C5D1836AFE88A7BF909',
    '7F6E96C0A70D268E14B80C9C97A14B8A85F92BD29269613F325DAC65D927BE0A',
    'A3E0F1D48B537A0F6A5E48D1F952438E4F2149E8CB76DB0FF24A629231CD1984',
    '076A1C969AD06409017500DB4321779DAE41B6A6BD1639078C52CD06901624A3',
  ])],
  ['luna-fast-executor.toml', new Set([
    '5400B0F6F9EE8CAAD4678779A6FB89F99C59835669BF579DD0A70F1F05BF9393',
    '099C58C9F0AF4B6B2A0F923782E0953BB798FB8AA48ED29EDF7E2550EAA3F5A6',
  ])],
]);
// 2.x templates after LF normalization and replacing only the model line.
// Earlier fixed-model variants are matched by the byte hashes above.
const v2TemplateHashes = {
  'sol-planner.toml': '4936CA4A6D06816F0A35F185179FA8D053762197E2F59A436604F9B24AF0EA13',
  'sol-compact-planner.toml': 'C12522D1F3EAFEB20BC54DBD230B3F11A37BB0CD2479138DFBDB141CE5DA4FF5',
  'luna-scout.toml': 'A5CBE25579344A15CA01882CE84E85CA383EEF7F9AC5D8D9F0B4C91A195D3811',
  'luna-executor.toml': '19C9FDC58892408BCFEA3850A944064DCDAB5714F73BF3F5B283270B3C6B278B',
  'luna-fast-executor.toml': '9B10BA5193DEBB1BA28AF1F39EEE3FF3CF01EB5F0440601637D34DDFFD7E86B8',
};
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function usage() {
  return `Sol → Luna Handoff installer

Usage:
  sol-luna-handoff [install|doctor|uninstall]
  sol-luna-handoff models [status|refresh|auto]
  sol-luna-handoff models set --sol MODEL --luna MODEL [--astra MODEL]
  sol-luna-handoff --help

Commands:
  install    Install or safely upgrade the Skill, managed agents, and global rule (default)
  doctor     Check the complete installation without changing files
  uninstall  Remove only exact managed content

Environment:
  CODEX_HOME  Target Codex directory (default: ~/.codex)
`;
}

function parseArguments(argv) {
  const [command = 'install', ...extra] = argv;
  if (command === 'models') {
    const [action = 'status', ...options] = extra;
    if (['status', 'refresh', 'auto'].includes(action) && options.length === 0) return { command, action };
    if (action === 'set' && [4, 6].includes(options.length)) {
      const pinned = {};
      for (let i = 0; i < options.length; i += 2) {
        const flag = options[i];
        if (!['--sol', '--luna', '--astra'].includes(flag) || Object.hasOwn(pinned, flag.slice(2))) {
          throw new Error('Invalid or duplicate model option: ' + flag);
        }
        pinned[flag.slice(2)] = options[i + 1];
      }
      if (pinned.sol && pinned.luna) return { command, action, pinned };
    }
    throw new Error('Expected models status|refresh|auto or models set --sol MODEL --luna MODEL [--astra MODEL]');
  }
  if (command === '--help' || command === '-h' || command === 'help') {
    if (extra.length > 0) throw new Error(`Unexpected arguments: ${extra.join(' ')}`);
    return { command: 'help' };
  }
  if (command === 'install' && extra.every((flag) => ['--agents-only', '--what-if'].includes(flag))) {
    return { command, agentsOnly: extra.includes('--agents-only'), whatIf: extra.includes('--what-if') };
  }
  if (!['install', 'doctor', 'uninstall'].includes(command)) throw new Error(`Unknown command: ${command}`);
  if (extra.length > 0) throw new Error(`Unexpected arguments: ${extra.join(' ')}`);
  return { command };
}

function codexPaths() {
  const codexHome = path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
  // Reject junctions and dangling links before following any managed target.
  for (const name of ['agents', 'skills', 'skills/sol-luna-handoff', 'AGENTS.md', 'sol-luna-handoff.json',
    ...[...coreAgentFiles, ...optionalAgentFiles, retiredTerraFile].map((file) => 'agents/' + file)]) {
    const target = path.join(codexHome, name);
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Managed path collision: symbolic link at ' + target);
    }
  }
  return {
    codexHome,
    skillTarget: path.join(codexHome, 'skills', 'sol-luna-handoff'),
    agentsDirectory: path.join(codexHome, 'agents'),
    globalAgentsPath: path.join(codexHome, 'AGENTS.md'),
    profileConfigPath: path.join(codexHome, 'sol-luna-handoff.json'),
  };
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readUtf8(file) {
  return utf8Decoder.decode(readFileSync(file));
}

function normalizeText(value) {
  return value.replace(/\r\n?/g, '\n');
}

function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(absolute, relative));
    else if (entry.isFile()) files.push(relative.split(path.sep).join('/'));
    else throw new Error(`Unsupported file type in bundled Skill: ${absolute}`);
  }
  return files.sort();
}

function treeDigest(directory) {
  const digest = createHash('sha256');
  for (const relative of listFiles(directory)) {
    const absolute = path.join(directory, ...relative.split('/'));
    let content;
    try {
      content = normalizeText(readUtf8(absolute));
    } catch {
      content = readFileSync(absolute);
    }
    digest.update(relative);
    digest.update('\0');
    digest.update(content);
    digest.update('\0');
  }
  return digest.digest('hex');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function markerCount(content, marker) {
  return [...content.matchAll(new RegExp(`^[ \\t]*${escapeRegExp(marker)}[ \\t]*\\r?$`, 'gm'))].length;
}

function inspectGlobalContent(content, fileLabel) {
  const starts = markerCount(content, startMarker);
  const ends = markerCount(content, endMarker);
  if (starts === 0 && ends === 0) return { kind: 'absent' };
  if (starts !== 1 || ends !== 1) {
    throw new Error(`Expected zero or one managed global rule block; managed global rule markers are malformed in ${fileLabel}`);
  }
  const pattern = new RegExp(
    `^[ \\t]*${escapeRegExp(startMarker)}[ \\t]*\\r?\\n[\\s\\S]*?^[ \\t]*${escapeRegExp(endMarker)}[ \\t]*(?:\\r?\\n)?`,
    'm',
  );
  const match = pattern.exec(content);
  if (!match) throw new Error(`Managed global rule markers are malformed in ${fileLabel}`);
  return { kind: 'present', index: match.index, text: match[0] };
}

function bundledManagedBlock() {
  const file = path.join(assetsDirectory, 'global-agents.md');
  const content = readUtf8(file);
  const inspection = inspectGlobalContent(content, file);
  if (inspection.kind !== 'present' || inspection.index !== 0 || inspection.text.trimEnd() !== content.trimEnd()) {
    throw new Error(`Managed global rule must contain exactly one complete marker-delimited block: ${file}`);
  }
  return content;
}

function newlineFor(content) {
  return content.includes('\r\n') ? '\r\n' : '\n';
}

function normalizeBlock(block, newline) {
  return normalizeText(block).trimEnd().replace(/\n/g, newline) + newline;
}

function installGlobalContent(existing, block, fileLabel) {
  const inspection = inspectGlobalContent(existing, fileLabel);
  const newline = newlineFor(existing);
  const normalizedBlock = normalizeBlock(block, newline);
  if (inspection.kind === 'present') {
    return existing.slice(0, inspection.index) + normalizedBlock + existing.slice(inspection.index + inspection.text.length);
  }
  // If no separator exists, put the block first so removing it is byte-exact.
  return existing.endsWith('\n') ? existing + normalizedBlock : normalizedBlock + existing;
}

function uninstallGlobalContent(existing, block, fileLabel) {
  const inspection = inspectGlobalContent(existing, fileLabel);
  if (inspection.kind === 'absent') return existing;
  const normalized = normalizeText(inspection.text).trimEnd();
  if (normalized !== normalizeText(block).trimEnd() && !historicalBlockHashes.has(sha256(normalized))) {
    throw new Error(`Refusing to uninstall: managed global rule was customized in ${fileLabel}`);
  }
  return existing.slice(0, inspection.index) + existing.slice(inspection.index + inspection.text.length);
}

function inspectSkill(target) {
  if (!existsSync(target)) return { state: 'missing' };
  if (!lstatSync(target).isDirectory()) return { state: 'changed' };
  const targetDigest = treeDigest(target);
  const sourceDigest = treeDigest(bundledSkill);
  if (targetDigest === sourceDigest) return { state: 'current', digest: targetDigest };
  if (knownLegacySkillDigests.has(targetDigest)) return { state: 'legacy', digest: targetDigest };
  return { state: 'changed', digest: targetDigest };
}

function inspectAgent(fileName, target, selected, installed = null) {
  const family = fileName.split('-')[0];
  const template = readUtf8(path.join(assetsDirectory, fileName));
  const desired = renderAgent(template, selected[family]);
  if (!existsSync(target)) return { state: 'missing' };
  if (!selected?.[family]) return { state: 'changed' };
  if (!lstatSync(target).isFile()) return { state: 'changed' };
  let actual;
  try { actual = normalizeText(readUtf8(target)); } catch { return { state: 'changed' }; }
  if (normalizeText(desired) === actual) return { state: 'current' };
  const recognizedModels = [defaults[family], selected?.[family], installed?.[family]];
  if (recognizedModels.some((model) => model && normalizeText(renderAgent(template, model)) === actual)) {
    return { state: 'legacy' };
  }
  const modelLine = /^model = "(gpt-[0-9.]+-(?:sol|luna|astra))"(?=\r?$)/m;
  const modelMatch = modelLine.exec(actual);
  const normalized = actual.replace(modelLine, 'model = "MODEL"');
  const normalizedHash = sha256(Buffer.from(normalized, 'utf8')).toUpperCase();
  if (family === 'sol') recognizedModels.push('gpt-6.1-sol');
  if (modelMatch && recognizedModels.includes(modelMatch[1]) && v2TemplateHashes[fileName] === normalizedHash) {
    return { state: 'legacy' };
  }
  const hash = sha256(readFileSync(target)).toUpperCase();
  if (knownLegacyAgentHashes.get(fileName)?.has(hash)) return { state: 'legacy' };
  return { state: 'changed' };
}

function inspectGlobal(file, block) {
  if (!existsSync(file)) return { state: 'missing', content: '' };
  if (!lstatSync(file).isFile()) return { state: 'changed' };
  const bytes = readFileSync(file);
  const content = utf8Decoder.decode(bytes);
  // TextDecoder strips the UTF-8 BOM. Keep it outside the marker offsets.
  const prefix = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? '\uFEFF' : '';
  const inspection = inspectGlobalContent(content, file);
  if (inspection.kind === 'absent') return { state: 'missing', content, prefix };
  const normalized = normalizeText(inspection.text).trimEnd();
  const current = normalized === normalizeText(block).trimEnd();
  const legacy = historicalBlockHashes.has(sha256(normalized));
  return { state: current ? 'current' : legacy ? 'legacy' : 'changed', content, prefix };
}

function inspectConfig(file) {
  if (!existsSync(file)) return { state: 'missing' };
  if (!lstatSync(file).isFile()) return { state: 'changed' };
  const content = readUtf8(file);
  if (content === workflowConfigText) return { state: 'current', content };
  if (legacyConfigTexts.has(content)) return { state: 'legacy', content };
  return { state: 'changed', content };
}

function inspectRetiredTerra(file) {
  if (!existsSync(file)) return { state: 'missing' };
  if (!lstatSync(file).isFile()) return { state: 'changed' };
  const hash = sha256(readFileSync(file)).toUpperCase();
  return { state: retiredTerraHashes.has(hash) ? 'legacy' : 'changed', hash };
}

function ensureDirectory(directory) {
  mkdirSync(directory, { recursive: true });
}

function removeDirectoryIfNewAndEmpty(directory, existed) {
  if (!existed && existsSync(directory) && statSync(directory).isDirectory() && readdirSync(directory).length === 0) {
    rmdirSync(directory);
  }
}

function copyDirectory(source, destination) {
  ensureDirectory(destination);
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to);
    else if (entry.isFile()) copyFileSync(from, to);
    else throw new Error(`Unsupported file type in bundled Skill: ${from}`);
  }
}

// Keep original entries (including Windows timestamp precision and ACLs)
// until all checks pass. A cleanup failure must never undo a committed install.
function transaction() {
  const journal = [];
  function stage(target, directory, produce) {
    const suffix = '.' + randomUUID();
    const temporary = target + suffix + '.tmp';
    const backup = existsSync(target) ? target + suffix + '.rollback' : null;
    try {
      if (produce) {
        ensureDirectory(path.dirname(target));
        produce(temporary);
      }
      if (backup) renameSync(target, backup);
      journal.push({ target, backup, directory });
      if (produce) renameSync(temporary, target);
    } catch (error) {
      rmSync(temporary, { recursive: directory, force: true });
      throw error;
    }
  }
  return {
    write: (target, bytes) => stage(target, false, (file) => writeFileSync(file, bytes, { flag: 'wx' })),
    installSkill: (target) => stage(target, true, (folder) => copyDirectory(bundledSkill, folder)),
    remove: (target, directory = false) => stage(target, directory),
    rollback() {
      for (const { target, backup, directory } of journal.reverse()) {
        rmSync(target, { recursive: directory, force: true });
        if (backup) renameSync(backup, target);
      }
    },
    commit() {
      for (const { backup, directory } of journal) {
        if (!backup) continue;
        try { rmSync(backup, { recursive: directory, force: true }); }
        catch (error) { console.warn('Committed; could not clean up backup: ' + error.message); }
      }
    },
  };
}

function injectTestFault(point) {
  if (
    process.env.NODE_ENV === 'test'
    && process.env.SOL_LUNA_HANDOFF_TEST_FAULT === point
  ) {
    throw new Error(`Injected test fault: ${point}`);
  }
}

function planInstall(paths, action = 'refresh', pinned, agentsOnly = false) {
  const installedSkill = inspectSkill(paths.skillTarget);
  // A 2.x resolver cannot read the new model policy. Never leave it activated
  // with 3.x roles; standalone agent provisioning in a blank home is still OK.
  if (agentsOnly && (installedSkill.state === 'legacy' || inspectConfig(paths.profileConfigPath).state === 'legacy')) {
    throw new Error('Legacy workflow detected: run a full install before changing models or agents');
  }
  const modelPlan = planModels(paths.codexHome, action, pinned);
  const block = agentsOnly ? null : bundledManagedBlock();
  const skill = agentsOnly ? { state: 'current' } : installedSkill;
  if (installedSkill.state === 'changed') throw new Error(`Installed Skill collision: destination contains unrecognized content: ${paths.skillTarget}`);

  const files = agentFiles(modelPlan.selected);
  const agents = files.map((fileName) => {
    const target = path.join(paths.agentsDirectory, fileName);
    const inspection = inspectAgent(fileName, target, modelPlan.selected, modelPlan.installed);
    if (inspection.state === 'changed') throw new Error(`Custom-agent collision: destination exists with different content: ${target}`);
    return { fileName, target, state: inspection.state };
  });

  const retiredTerraTarget = path.join(paths.agentsDirectory, retiredTerraFile);
  const retiredTerra = inspectRetiredTerra(retiredTerraTarget);
  if (retiredTerra.state === 'changed') {
    throw new Error(`Retired-agent collision: destination contains custom content: ${retiredTerraTarget}`);
  }

  const global = agentsOnly ? { content: '' } : inspectGlobal(paths.globalAgentsPath, block);
  const prefix = global.prefix ?? '';
  const existingGlobal = prefix + global.content;
  if (global.state === 'changed') throw new Error(`Managed global rule collision: customized content in ${paths.globalAgentsPath}`);
  const updatedGlobal = agentsOnly ? '' : prefix + installGlobalContent(global.content, block, paths.globalAgentsPath);
  const installedConfig = agentsOnly ? { content: workflowConfigText } : inspectConfig(paths.profileConfigPath);
  if (installedConfig.state === 'changed') {
    throw new Error(`Workflow configuration collision: destination contains unrecognized content: ${paths.profileConfigPath}`);
  }
  return {
    agentsOnly,
    block,
    skill,
    agents,
    retiredTerra: { ...retiredTerra, target: retiredTerraTarget },
    existingGlobal,
    updatedGlobal,
    installedConfig,
    modelPlan,
    updatedConfig: workflowConfigText,
    changed: modelPlan.changed || skill.state !== 'current'
      || agents.some((agent) => agent.state !== 'current')
      || retiredTerra.state !== 'missing'
      || updatedGlobal !== existingGlobal
      || installedConfig.content !== workflowConfigText,
  };
}

function applyInstall(paths, plan) {
  const codexHomeExisted = existsSync(paths.codexHome);
  const skillParent = path.dirname(paths.skillTarget);
  const skillParentExisted = existsSync(skillParent);
  const agentsDirectoryExisted = existsSync(paths.agentsDirectory);
  const modelFile = policyPath(paths.codexHome);
  const tx = transaction();
  try {
    if (plan.skill.state !== 'current') tx.installSkill(paths.skillTarget);
    for (const agent of plan.agents) {
      if (agent.state === 'current') continue;
      const template = readUtf8(path.join(assetsDirectory, agent.fileName));
      const family = agent.fileName.split('-')[0];
      tx.write(agent.target, renderAgent(template, plan.modelPlan.selected[family]));
    }
    injectTestFault('after-agent-writes');
    if (plan.retiredTerra.state === 'legacy') tx.remove(plan.retiredTerra.target);
    injectTestFault('after-legacy-agent-removal');
    if (plan.updatedGlobal !== plan.existingGlobal) tx.write(paths.globalAgentsPath, plan.updatedGlobal);
    injectTestFault('after-global-write');
    if (plan.installedConfig.content !== plan.updatedConfig) tx.write(paths.profileConfigPath, plan.updatedConfig);
    if (plan.modelPlan.changed) tx.write(modelFile, plan.modelPlan.stateText);
    injectTestFault('after-config-write');
    const healthy = plan.agentsOnly
      ? inspectPolicy(paths.codexHome).text === plan.modelPlan.stateText &&
        plan.agents.every(({ fileName, target }) => inspectAgent(fileName, target, plan.modelPlan.selected).state === 'current') &&
        inspectRetiredTerra(plan.retiredTerra.target).state === 'missing'
      : collectHealth(paths, plan.block).healthy;
    if (!healthy) throw new Error('Post-install verification failed');
  } catch (error) {
    tx.rollback();
    removeDirectoryIfNewAndEmpty(paths.agentsDirectory, agentsDirectoryExisted);
    removeDirectoryIfNewAndEmpty(skillParent, skillParentExisted);
    removeDirectoryIfNewAndEmpty(paths.codexHome, codexHomeExisted);
    throw error;
  }
  tx.commit();
}

function collectHealth(paths, block = bundledManagedBlock()) {
  const { state: models } = inspectPolicy(paths.codexHome);
  const skill = inspectSkill(paths.skillTarget);
  const files = agentFiles(models?.selected ?? defaults);
  const agents = files.map((fileName) => ({
    fileName,
    state: inspectAgent(fileName, path.join(paths.agentsDirectory, fileName), models?.selected ?? defaults).state,
  }));
  let global;
  try {
    global = inspectGlobal(paths.globalAgentsPath, block);
  } catch (error) {
    global = { state: 'changed', error: error.message };
  }
  const config = inspectConfig(paths.profileConfigPath);
  const retiredTerra = inspectRetiredTerra(path.join(paths.agentsDirectory, retiredTerraFile));
  return {
    skill,
    agents,
    global,
    config,
    retiredTerra,
    healthy: skill.state === 'current'
      && models !== null
      && agents.every((agent) => agent.state === 'current')
      && global.state === 'current'
      && config.state === 'current'
      && retiredTerra.state === 'missing',
  };
}

function install(agentsOnly = false, whatIf = false) {
  const paths = codexPaths();
  const plan = planInstall(paths, 'refresh', undefined, agentsOnly);
  if (!plan.changed) {
    console.log('Sol → Luna Handoff is already up to date.');
    return;
  }
  if (whatIf) {
    console.log('Installation changes: ' + plan.agents.length + ' agents' + (agentsOnly ? '' : ', Skill, global rule, workflow config'));
    return;
  }
  applyInstall(paths, plan);
  if (agentsOnly) {
    console.log('Refreshed Sol-Luna-Handoff agents. Start a new task to reload cached agent discovery.');
    return;
  }
  console.log('Installed Sol → Luna Handoff.');
  console.log(`  Skill: ${paths.skillTarget}`);
  console.log(`  Agents: ${paths.agentsDirectory} (${plan.agents.length})`);
  console.log(`  Global rule: ${paths.globalAgentsPath}`);
  console.log('Start a new Codex task if the current app session has cached agent discovery.');
}

function doctor() {
  const paths = codexPaths();
  const health = collectHealth(paths, bundledManagedBlock());
  const modelPlan = planModels(paths.codexHome);
  console.log(`Models: ${modelPlan.mode}; installed ${JSON.stringify(modelPlan.installed)}; preferred ${JSON.stringify(modelPlan.preferred)}`);
  if (modelPlan.changed) console.log(`Models refresh pending: ${JSON.stringify(modelPlan.selected)}`);
  console.log(`Skill: ${health.skill.state}`);
  for (const agent of health.agents) console.log(`Agent ${agent.fileName}: ${agent.state}`);
  console.log(`Global rule: ${health.global.state}`);
  console.log(`Workflow config: ${health.config.state}`);
  console.log(`Retired ${retiredTerraFile}: ${health.retiredTerra.state}`);
  if (health.global.error) console.log(`  ${health.global.error}`);
  if (!health.healthy) {
    process.exitCode = 1;
    return;
  }
  console.log('Installation is healthy.');
}

function planUninstall(paths) {
  if (path.resolve(paths.skillTarget) === bundledSkill) {
    throw new Error('Uninstall from a separate trusted checkout or npx package to verify the installed Skill');
  }
  const { state: models } = inspectPolicy(paths.codexHome);
  const block = bundledManagedBlock();
  const skill = inspectSkill(paths.skillTarget);
  if (skill.state === 'changed') throw new Error(`Refusing to uninstall: installed Skill was customized: ${paths.skillTarget}`);
  const files = agentFiles(models?.selected ?? defaults);
  const agents = files.map((fileName) => {
    const target = path.join(paths.agentsDirectory, fileName);
    const inspection = inspectAgent(fileName, target, models?.selected ?? defaults);
    if (inspection.state === 'changed') throw new Error(`Refusing to uninstall: managed agent was customized: ${target}`);
    return { fileName, target, state: inspection.state };
  });
  const retiredTerraTarget = path.join(paths.agentsDirectory, retiredTerraFile);
  const retiredTerra = inspectRetiredTerra(retiredTerraTarget);
  if (retiredTerra.state === 'changed') {
    throw new Error(`Refusing to uninstall: retired agent was customized: ${retiredTerraTarget}`);
  }
  const global = inspectGlobal(paths.globalAgentsPath, block);
  if (global.state === 'changed') throw new Error('Refusing to uninstall: managed global rule was customized in ' + paths.globalAgentsPath);
  const prefix = global.prefix ?? '';
  const existingGlobal = prefix + global.content;
  const updatedGlobal = prefix + uninstallGlobalContent(global.content, block, paths.globalAgentsPath);
  const config = inspectConfig(paths.profileConfigPath);
  if (config.state === 'changed') {
    throw new Error(`Refusing to uninstall: workflow configuration was customized: ${paths.profileConfigPath}`);
  }
  return { skill, agents, retiredTerra: { ...retiredTerra, target: retiredTerraTarget }, existingGlobal, updatedGlobal, config, models };
}

function uninstall() {
  const paths = codexPaths();
  const plan = planUninstall(paths);
  if (plan.skill.state === 'missing'
    && plan.agents.every((agent) => agent.state === 'missing')
    && plan.retiredTerra.state === 'missing'
    && plan.updatedGlobal === plan.existingGlobal
    && plan.config.state === 'missing' && !plan.models) {
    console.log('Sol → Luna Handoff is not installed.');
    return;
  }
  const modelFile = policyPath(paths.codexHome);
  const tx = transaction();
  try {
    if (plan.skill.state !== 'missing') tx.remove(paths.skillTarget, true);
    for (const agent of plan.agents) {
      if (agent.state !== 'missing') tx.remove(agent.target);
    }
    if (plan.retiredTerra.state !== 'missing') tx.remove(plan.retiredTerra.target);
    if (plan.updatedGlobal !== plan.existingGlobal) tx.write(paths.globalAgentsPath, plan.updatedGlobal);
    if (plan.config.state !== 'missing') tx.remove(paths.profileConfigPath);
    if (plan.models) tx.remove(modelFile);
    injectTestFault('after-uninstall-writes');
    if (existsSync(paths.skillTarget)
      || plan.agents.some((agent) => existsSync(agent.target))
      || existsSync(plan.retiredTerra.target)
      || existsSync(paths.profileConfigPath) || existsSync(modelFile)) {
      throw new Error('Post-uninstall verification failed: managed files remain');
    }
    const remainingGlobal = existsSync(paths.globalAgentsPath) ? readUtf8(paths.globalAgentsPath) : '';
    if (inspectGlobalContent(remainingGlobal, paths.globalAgentsPath).kind !== 'absent') {
      throw new Error('Post-uninstall verification failed: managed global rule remains');
    }
  } catch (error) {
    tx.rollback();
    throw error;
  }
  tx.commit();
  console.log('Uninstalled Sol → Luna Handoff managed content.');
}

function main() {
  const { command, action, pinned, agentsOnly, whatIf } = parseArguments(process.argv.slice(2));
  if (command === 'help') {
    console.log(usage());
    return;
  }
  if (command === 'install') install(agentsOnly, whatIf);
  else if (command === 'doctor') doctor();
  else if (command === 'uninstall') uninstall();
  else if (command === 'models') {
    const paths = codexPaths();
    let restartRequired = false;
    if (action !== 'status') {
      const plan = planInstall(paths, action, pinned, true);
      if (plan.changed) { applyInstall(paths, plan); restartRequired = true; }
    }
    const { stateText, ...status } = planModels(paths.codexHome);
    console.log(JSON.stringify({ ...status, restartRequired: restartRequired || status.changed }, null, 2));
  }
}

try {
  main();
} catch (error) {
  console.error(`sol-luna-handoff: ${error.message}`);
  process.exitCode = 1;
}
