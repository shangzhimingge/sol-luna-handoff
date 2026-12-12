import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The old pair remains installable offline. Never invent a third agent offline.
export const defaults = Object.freeze({ sol: 'gpt-6.2-sol', luna: 'gpt-6-luna', astra: null });
export const preferred = Object.freeze({ ...defaults, astra: 'gpt-6.3-astra' });
const efforts = { sol: ['medium', 'high'], luna: ['low', 'medium'], astra: ['medium', 'high'] };
const families = Object.keys(efforts);
const slugPattern = (family) => new RegExp('^gpt-([1-9][0-9]{0,2})(?:\\.([0-9]{1,3}))?-' + family + '$');
export const policyPath = (home) => path.join(home, 'sol-luna-models.json');

function catalogInfo(home, now) {
  try {
    const file = path.join(home, 'models_cache.json');
    if (!lstatSync(file).isFile()) return { reason: 'not a regular file' };
    const { fetched_at, models, client_version } = JSON.parse(readFileSync(file, 'utf8'));
    const age = now - Date.parse(fetched_at);
    if (!Array.isArray(models) || !Number.isFinite(age) || age < 0) return { reason: 'invalid cache or timestamp' };
    if (age > 7 * 86400000) return { reason: 'expired cache' };
    // Desktop and an older CLI can overwrite the same cache minutes apart.
    // A pre-0.166 catalog is below the project's existing Sol 6.2 floor.
    // Keep unversioned catalogs usable via capability checks.
    const clientVersion = typeof client_version === 'string' ? client_version : null;
    const version = /^0\.(\d+)\./.exec(clientVersion);
    if (version && Number(version[1]) < 166) {
      return { clientVersion, reason: 'incompatible catalog client ' + clientVersion + '; refresh from a current Codex session' };
    }
    return { models, clientVersion };
  } catch (error) {
    return { reason: error.code === 'ENOENT' ? 'missing cache' : 'unreadable cache' };
  }
}

export function readCatalog(home, now = Date.now()) {
  return catalogInfo(home, now).models ?? null;
}

function candidatesFor(models, family) {
  const pattern = slugPattern(family);
  const eligible = new Map();
  for (const entry of models ?? []) {
    const match = typeof entry?.slug === 'string' && pattern.exec(entry.slug);
    if (!match || entry.visibility !== 'list' || entry.available === false || entry.disabled === true ||
        entry.is_preview === true || !Array.isArray(entry.supported_reasoning_levels)) continue;
    if (!efforts[family].every((effort) => entry.supported_reasoning_levels.some((level) => level?.effort === effort))) continue;
    eligible.set(entry.slug, Number(match[1]) * 1000 + Number(match[2] ?? 0));
  }
  return [...eligible.keys()].sort((a, b) => eligible.get(b) - eligible.get(a) || a.localeCompare(b));
}

const exactKeys = (object, names) => object !== null && typeof object === 'object' && !Array.isArray(object) &&
  Object.keys(object).length === names.length && names.every((name) => Object.hasOwn(object, name));

function validSelection(selection, legacy) {
  const keys = legacy ? ['sol', 'luna'] : families;
  return exactKeys(selection, keys) && keys.every((family) =>
    (family === 'astra' && selection.astra === null) ||
    (typeof selection[family] === 'string' && slugPattern(family).test(selection[family])));
}

// Only the published preference baselines are installer-owned. User choices
// belong in selected; never silently canonicalize a custom preference policy.
function managedPreference(value, legacy) {
  if (!validSelection(value, legacy)) return false;
  if (legacy) return value.sol === defaults.sol && [defaults.luna, 'gpt-6.2-luna'].includes(value.luna);
  return families.every((family) => value[family] === preferred[family]);
}

export function inspectPolicy(home) {
  const file = policyPath(home);
  try {
    if (!lstatSync(file).isFile()) throw new Error('expected a regular file');
    const text = readFileSync(file, 'utf8');
    const state = JSON.parse(text);
    const legacy = state?.schemaVersion === 1;
    const keys = ['mode', 'preferred', 'schemaVersion', 'selected'];
    if (!legacy) keys.push('astraPinned');
    if (!exactKeys(state, keys) || !['auto', 'pinned'].includes(state.mode) ||
        !validSelection(state.selected, legacy) || !managedPreference(state.preferred, legacy) ||
        (!legacy && (state.schemaVersion !== 2 || typeof state.astraPinned !== 'boolean' ||
          (state.astraPinned && (state.mode !== 'pinned' || !state.selected.astra))))) {
      throw new Error('unrecognized format');
    }
    return { text, state };
  } catch (error) {
    if (error.code === 'ENOENT') return { text: null, state: null };
    throw new Error('Model configuration collision: ' + file + ': ' + error.message);
  }
}

export function planModels(home, action = 'refresh', pinned) {
  const { text, state } = inspectPolicy(home);
  const catalog = catalogInfo(home, Date.now());
  const mode = action === 'set' ? 'pinned' : action === 'auto' ? 'auto' : (state?.mode ?? 'auto');
  const astraPinned = mode === 'pinned' && (action === 'set' ? pinned?.astra !== undefined : state?.astraPinned === true);
  const installed = state ? { ...defaults, ...state.selected } : null;
  const selected = {}, candidates = {}, availability = {}, reasons = {};
  for (const family of families) {
    const list = candidates[family] = candidatesFor(catalog.models, family);
    const fixed = mode === 'pinned' && (family !== 'astra' || astraPinned);
    if (fixed && action === 'set' && !list.includes(pinned?.[family])) {
      throw new Error('Model for ' + family + ' is not listed with the required reasoning levels in a fresh Codex model cache: ' + pinned?.[family]);
    }
    const previous = installed?.[family] ?? defaults[family];
    const id = selected[family] = fixed ? (action === 'set' ? pinned[family] : previous) : (list[0] ?? previous);
    if (list.includes(id)) {
      availability[family] = 'listed';
      reasons[family] = fixed ? 'pinned' : 'highest compatible local version';
    } else {
      availability[family] = catalog.models || !id ? 'unavailable' : 'unconfirmed';
      const reason = catalog.reason ?? (fixed ? 'pin absent or incompatible' : 'no compatible candidate');
      reasons[family] = reason + (id ? (installed?.[family] ? '; retained selection' : '; offline template only') : '; optional family skipped');
    }
  }
  const nextState = { schemaVersion: 2, mode, astraPinned, preferred, selected };
  const stateText = JSON.stringify(nextState, null, 2) + '\n';
  return {
    ...nextState, installed, candidates, availability, reasons, cacheFresh: !!catalog.models,
    catalogClient: catalog.clientVersion ?? null, runtime: 'unconfirmed',
    changed: stateText !== text, restartRequired: stateText !== text, stateText,
  };
}

export function renderAgent(template, model) {
  const modelLine = /^model = "gpt-[0-9.]+-(sol|luna|astra)"(?=\r?$)/m;
  const family = modelLine.exec(template)?.[1];
  if (!family || typeof model !== 'string' || !slugPattern(family).test(model)) {
    throw new Error('Invalid model or mismatched agent template: ' + model);
  }
  return template.replace(modelLine, 'model = "' + model + '"');
}

// Node resolves the entry module through symlinks, but argv[1] can still
// contain /var instead of /private/var on macOS, or a Windows junction.
export function isEntryModule(url) {
  const entry = process.argv[1];
  if (!entry || !existsSync(entry)) return false;
  return pathToFileURL(entry).href === url || pathToFileURL(realpathSync(entry)).href === url;
}

if (isEntryModule(import.meta.url)) {
  try {
    const [command, home] = process.argv.slice(2);
    if (command !== 'resolve' || !home || process.argv.length !== 4) throw new Error('Usage: model-policy.mjs resolve CODEX_HOME');
    console.log(JSON.stringify(planModels(home)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
