import path from 'node:path';
import {
  BuildRun,
  engineTable,
  findUplugin,
  hasPluginConfig,
  isZipMode,
  loadPluginConfig,
  loadSettings,
  pickEngines,
  pluginConfigFile,
  pluginName,
  previewCommands,
  saveSettings,
  savePluginConfig,
  type PluginConfig,
  type RunEvent,
  type StepState
} from '../core';

const USAGE = `PluginKit packages Unreal Engine code plugins with RunUAT BuildPlugin.

Usage:
  pluginkit engines [--json]
  pluginkit build [path] [--engines 5.7,5.8] [--zip none|source|binaries|both]
                  [--parallel] [--strict-includes on|off] [--verbose] [--dry-run] [--json]
  pluginkit config [path] [--engines 5.7,5.8] [--zip MODE] [--filter-plugin on|off]
                  [--engine-version on|off] [--resave on|off] [--strict-includes on|off]
                  [--target-platforms Win64,Linux]

path is a .uplugin or any folder inside a plugin; it defaults to the current folder.
build prints progress to stderr and a JSON summary to stdout with --json.
--dry-run prints the commands build would run, and runs nothing.
It exits with 0 when every engine succeeds, 1 when a build fails, 2 on bad input.`;

class UsageError extends Error {}

interface Parsed {
  positional: string[];
  flags: Map<string, string | true>;
}

function parse(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq > 0) {
      flags.set(a.slice(2, eq), a.slice(eq + 1));
    } else if (i + 1 < argv.length && takesValue(a.slice(2), argv[i + 1])) {
      flags.set(a.slice(2), argv[++i]);
    } else {
      flags.set(a.slice(2), true);
    }
  }
  return { positional, flags };
}

const VALUE_FLAGS = new Set(['engines', 'zip', 'target-platforms']);
const SWITCH_FLAGS = new Set(['filter-plugin', 'engine-version', 'resave', 'strict-includes']);
const ON_OFF = /^(on|off|true|false|yes|no|1|0)$/i;

/** Switches only take the next word when it is on or off, so "build --strict-includes Plugins/X" keeps its path. */
const takesValue = (flag: string, next: string) =>
  !next.startsWith('--') && (VALUE_FLAGS.has(flag) || (SWITCH_FLAGS.has(flag) && ON_OFF.test(next)));

const list = (v: string | true | undefined) =>
  typeof v === 'string'
    ? v
        .split(/[,+\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

function onOff(name: string, v: string | true | undefined): boolean | undefined {
  if (v === undefined) return undefined;
  if (v === true) return true;
  if (/^(on|true|yes|1)$/i.test(v)) return true;
  if (/^(off|false|no|0)$/i.test(v)) return false;
  throw new UsageError(`--${name} takes on or off, not "${v}".`);
}

function checkKnown(flags: Parsed['flags'], allowed: string[]): void {
  for (const k of flags.keys()) if (!allowed.includes(k)) throw new UsageError(`Unknown option --${k}.`);
}

const err = (s: string) => process.stderr.write(s + '\n');

async function engines(p: Parsed): Promise<number> {
  checkKnown(p.flags, ['json']);
  const settings = loadSettings();
  const { all, chosen } = await engineTable(settings);
  const rows = all.map((e) => ({ ...e, used: chosen.get(e.id) === e }));
  if (p.flags.has('json')) {
    process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    return 0;
  }
  if (!rows.length) {
    err('No engines found. Add one in the PluginKit app under Settings.');
    return 0;
  }
  for (const e of rows) {
    const kind = e.installed ? 'installed' : 'source';
    process.stdout.write(`${e.used ? '*' : ' '} ${e.id.padEnd(5)} ${e.version.padEnd(8)} ${kind.padEnd(9)} ${e.root}\n`);
  }
  process.stdout.write('\n* = used when building that version\n');
  return 0;
}

function applyFlags(config: PluginConfig, flags: Parsed['flags'], forBuild: boolean): PluginConfig {
  const next = { ...config };
  const ids = list(flags.get('engines'));
  if (flags.has('engines') && !ids?.length) throw new UsageError('--engines needs a list such as 5.7,5.8.');
  if (ids) next.engines = ids;
  const zip = flags.get('zip');
  if (zip !== undefined) {
    if (typeof zip !== 'string' || !isZipMode(zip)) throw new UsageError('--zip takes none, source, binaries or both.');
    next.zip = zip;
  }
  const bools: Array<[string, keyof PluginConfig]> = [
    ['filter-plugin', 'filterPlugin'],
    ['engine-version', 'engineVersion'],
    ['resave', 'resave'],
    ['strict-includes', 'strictIncludes']
  ];
  for (const [flag, key] of bools) {
    const v = onOff(flag, flags.get(flag));
    if (v !== undefined) (next[key] as boolean) = v;
  }
  if (forBuild && flags.get('strict-includes') === true) next.strictIncludes = true;
  const platforms = flags.get('target-platforms');
  if (platforms !== undefined) next.targetPlatforms = list(platforms) ?? [];
  return next;
}

function pluginFrom(p: Parsed): string {
  if (p.positional.length > 1) throw new UsageError(`Expected one path, got: ${p.positional.join(' ')}`);
  try {
    return findUplugin(p.positional[0] ?? process.cwd());
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

async function config(p: Parsed): Promise<number> {
  checkKnown(p.flags, ['json', 'engines', 'zip', 'filter-plugin', 'engine-version', 'resave', 'strict-includes', 'target-platforms']);
  const uplugin = pluginFrom(p);
  const settings = loadSettings();
  const { all } = await engineTable(settings);
  const current = loadPluginConfig(uplugin, all);
  const changing = [...p.flags.keys()].some((k) => k !== 'json');
  const next = changing ? applyFlags(current, p.flags, false) : current;
  if (changing) {
    savePluginConfig(uplugin, next);
    err(`Saved ${pluginConfigFile(uplugin)}`);
  } else if (!hasPluginConfig(uplugin)) {
    err(`No ${path.basename(pluginConfigFile(uplugin))} yet; showing defaults.`);
  }
  process.stdout.write(JSON.stringify({ plugin: uplugin, config: next }, null, 2) + '\n');
  return 0;
}

const fmtTime = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};

async function build(p: Parsed): Promise<number> {
  checkKnown(p.flags, ['json', 'engines', 'zip', 'parallel', 'strict-includes', 'verbose', 'dry-run']);
  const uplugin = pluginFrom(p);
  const settings = loadSettings();
  const { all, chosen } = await engineTable(settings);
  const config = applyFlags(loadPluginConfig(uplugin, all), p.flags, true);
  const { engines: picked, missing } = pickEngines(config, chosen);
  if (missing.length) throw new UsageError(`No engine found for ${missing.join(', ')}. Run "pluginkit engines" to see what is installed.`);
  if (!picked.length) throw new UsageError('No engines chosen. Pass --engines or set them with "pluginkit config".');

  const verbose = p.flags.has('verbose');
  const parallel = p.flags.has('parallel') || settings.parallel;
  if (p.flags.has('dry-run')) {
    const previews = previewCommands({ uplugin, config, engines: picked, outputRoot: settings.outputRoot, parallel, vs: settings.vs });
    if (p.flags.has('json')) process.stdout.write(JSON.stringify(previews, null, 2) + '\n');
    else previews.forEach((x) => process.stdout.write(`[${x.key}] ${x.command ?? x.note}\n`));
    return 0;
  }
  err(`Packaging ${pluginName(uplugin)} for ${picked.map((e) => `${e.id} (${e.root})`).join(', ')}${parallel && picked.length > 1 ? ' in parallel' : ''}`);

  const seen = new Map<string, StepState['status']>();
  const onEvent = (e: RunEvent) => {
    if (e.type === 'step') {
      const s = e.step;
      if (seen.get(s.key) === s.status) return;
      seen.set(s.key, s.status);
      if (s.status === 'running') err(`[${s.key}] started${s.logFile ? `, log: ${s.logFile}` : ''}`);
      if (s.status === 'succeeded' || s.status === 'failed' || s.status === 'aborted') {
        const took = s.startedAt && s.endedAt ? ` in ${fmtTime(s.endedAt - s.startedAt)}` : '';
        const counts = ` (${s.errors} errors, ${s.warnings} warnings)`;
        err(`[${s.key}] ${s.status}${took}${counts}${s.reason ? `: ${s.reason}` : ''}`);
        s.notes.forEach((n) => err(`[${s.key}]   ${n}`));
        s.zips.forEach((z) => err(`[${s.key}]   zip: ${z}`));
      }
    } else if (e.type === 'lines' && verbose) {
      e.lines.forEach((l) => err(`[${e.key}] ${l}`));
    } else if (e.type === 'problems' && !verbose) {
      e.problems.filter((x) => x.severity === 'error').forEach((x) => err(`[${e.key}] ${x.text}`));
    }
  };

  const run = new BuildRun({ uplugin, config, engines: picked, outputRoot: settings.outputRoot, parallel, vs: settings.vs }, onEvent);
  const stop = () => {
    err('Stopping...');
    run.abort();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const summary = await run.start();

  recordResult(uplugin, summary.ok, summary.steps);
  err(summary.ok ? `Done. Output: ${summary.outputRoot}` : summary.aborted ? 'Stopped.' : 'Failed.');
  if (p.flags.has('json')) process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  return summary.ok ? 0 : 1;
}

/** Updates the app's last result for this plugin when it is in the app's list. */
function recordResult(uplugin: string, ok: boolean, steps: StepState[]): void {
  try {
    const settings = loadSettings();
    const entry = settings.plugins.find((x) => path.resolve(x.path).toLowerCase() === uplugin.toLowerCase());
    if (!entry) return;
    entry.last = { ok, at: Date.now(), engines: Object.fromEntries(steps.map((s) => [s.key, s.status === 'succeeded'])) };
    saveSettings(settings);
  } catch {
    // The result still went to stdout and stderr.
  }
}

async function main(): Promise<number> {
  const [cmd, ...rest] = process.argv.slice(2);
  const p = parse(rest);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h' || p.flags.has('help')) {
    process.stdout.write(USAGE + '\n');
    return cmd ? 0 : 2;
  }
  try {
    if (cmd === 'engines') return await engines(p);
    if (cmd === 'build') return await build(p);
    if (cmd === 'config') return await config(p);
    throw new UsageError(`Unknown command "${cmd}".`);
  } catch (e) {
    err(`pluginkit: ${(e as Error).message}`);
    if (e instanceof UsageError) err('Run "pluginkit --help" for usage.');
    return e instanceof UsageError ? 2 : 1;
  }
}

main().then((code) => process.exit(code));
