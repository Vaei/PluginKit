import fs from 'node:fs';
import path from 'node:path';
import { compareIds, editorCmd, runUat } from './engines';
import { classify } from './parse';
import { findHostProject, outputPaths, outputProblem, pluginName, type OutputPaths } from './plugin';
import { commandLine, runLines, type Running } from './proc';
import { RESAVE_KEY, type Engine, type PluginConfig, type Problem, type RunEvent, type RunSummary, type StepState, type VsFlag } from './types';
import { packageFilter, zipFolder } from './zip';

export interface BuildRequest {
  uplugin: string;
  config: PluginConfig;
  /** The engines to build, one per id. */
  engines: Engine[];
  outputRoot: string;
  parallel: boolean;
  vs: VsFlag;
}

const SUCCESS_MARK = 'BUILD SUCCESSFUL';
const FLUSH_MS = 80;
/**
 * UBT compiles rules for each engine's Marketplace plugins into one shared file under
 * %LOCALAPPDATA%\UnrealEngine, so engines building at the same time can lock each other out of it.
 */
const SHARED_RULES_LOCK = /being used by another process/i;
const SHARED_RULES_PATH = /Intermediate[\\/]Build[\\/]BuildRules/i;

/** Why a build cannot start, or null. */
export function validateRequest(req: BuildRequest): string | null {
  if (!fs.existsSync(req.uplugin)) return `Plugin not found: ${req.uplugin}`;
  if (!req.engines.length) return 'No engines chosen.';
  return outputProblem(req.outputRoot, req.uplugin);
}

export function buildArgs(req: BuildRequest, engine: Engine, packageDir: string): string[] {
  const args = ['BuildPlugin', `-Plugin=${req.uplugin}`, `-Package=${packageDir}`];
  if (req.vs !== 'auto') args.push(`-${req.vs}`);
  if (engine.installed) args.push('-Rocket');
  if (req.config.strictIncludes) args.push('-StrictIncludes');
  if (req.config.targetPlatforms.length) args.push(`-TargetPlatforms=${req.config.targetPlatforms.join('+')}`);
  return args;
}

export function resaveArgs(uplugin: string, uproject: string): string[] {
  return [uproject, '-run=ResavePackages', '-OnlyUnversioned', `-PackageFolder=${path.join(path.dirname(uplugin), 'Content')}`, '-unattended', '-nopause', '-nosplash'];
}

export interface CommandPreview {
  /** RESAVE_KEY or an engine id. */
  key: string;
  command?: string;
  /** Why this step runs no command. */
  note?: string;
}

/** The command lines a build would run, in order, without running anything. */
export function previewCommands(req: BuildRequest): CommandPreview[] {
  const engines = [...req.engines].sort((a, b) => compareIds(a.id, b.id));
  const out = outputPaths(req.outputRoot, req.uplugin);
  const previews: CommandPreview[] = [];
  if (req.config.resave && engines.length) {
    const uproject = findHostProject(req.uplugin);
    if (!fs.existsSync(path.join(path.dirname(req.uplugin), 'Content'))) previews.push({ key: RESAVE_KEY, note: 'The plugin has no Content folder; nothing to resave.' });
    else if (!uproject) previews.push({ key: RESAVE_KEY, note: 'No host .uproject found above the plugin; resave needs one.' });
    else previews.push({ key: RESAVE_KEY, command: commandLine(editorCmd(engines[0]), resaveArgs(req.uplugin, uproject)) });
  }
  for (const e of engines) previews.push({ key: e.id, command: commandLine(runUat(e), buildArgs(req, e, out.engineDir(e.id))) });
  return previews;
}

/** Sets EngineVersion in a .uplugin to Major.Minor.0, placed after VersionName when it is new. */
export function setEngineVersion(upluginFile: string, engine: Engine): string {
  const text = fs.readFileSync(upluginFile, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const data = JSON.parse(text.replace(/^﻿/, '')) as Record<string, unknown>;
  const version = `${engine.major}.${engine.minor}.0`;
  let out: Record<string, unknown> = data;
  if ('EngineVersion' in data) {
    data.EngineVersion = version;
  } else {
    out = {};
    const anchor = 'VersionName' in data ? 'VersionName' : 'Version' in data ? 'Version' : null;
    if (!anchor) out.EngineVersion = version;
    for (const [k, v] of Object.entries(data)) {
      out[k] = v;
      if (k === anchor) out.EngineVersion = version;
    }
  }
  fs.writeFileSync(upluginFile, JSON.stringify(out, null, '\t').replace(/\n/g, eol) + eol);
  return version;
}

const CLEAR_WAIT_MS = 60_000;
const isBusy = (e: unknown) => ['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '');

/**
 * Deletes a folder, waiting up to a minute while something holds files in it. After a stopped
 * build, compiler helpers can keep the HostProject's files open for a while.
 */
async function clearDir(dir: string, onWait: () => void, aborted: () => boolean): Promise<void> {
  const deadline = Date.now() + CLEAR_WAIT_MS;
  for (let waited = false; ; ) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      return;
    } catch (e) {
      if (!isBusy(e) || Date.now() > deadline || aborted()) throw e;
      if (!waited) onWait();
      waited = true;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

/** One packaging run: an optional resave, then a BuildPlugin per engine, then the per-engine post steps. */
export class BuildRun {
  private steps = new Map<string, StepState>();
  private problems: Record<string, Problem[]> = {};
  private running = new Map<string, Running>();
  private aborted = false;
  private readonly out: OutputPaths;
  private readonly name: string;

  constructor(
    private readonly req: BuildRequest,
    private readonly onEvent: (e: RunEvent) => void
  ) {
    this.out = outputPaths(req.outputRoot, req.uplugin);
    this.name = pluginName(req.uplugin);
  }

  private oldest(): Engine {
    return [...this.req.engines].sort((a, b) => compareIds(a.id, b.id))[0];
  }

  private update(key: string, patch: Partial<StepState>): void {
    const step = { ...this.steps.get(key)!, ...patch };
    this.steps.set(key, step);
    this.onEvent({ type: 'step', step: { ...step, zips: [...step.zips], notes: [...step.notes] } });
  }

  private note(key: string, text: string): void {
    const step = this.steps.get(key)!;
    this.update(key, { notes: [...step.notes, text] });
  }

  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    for (const r of this.running.values()) r.kill();
    for (const s of this.steps.values()) {
      if (s.status === 'queued') this.update(s.key, { status: 'aborted', reason: 'Stopped' });
    }
  }

  async start(): Promise<RunSummary> {
    const problem = validateRequest(this.req);
    const engines = [...this.req.engines].sort((a, b) => compareIds(a.id, b.id));
    const blank = (key: string, label: string): StepState => ({ key, label, status: 'queued', errors: 0, warnings: 0, zips: [], notes: [] });
    if (this.req.config.resave) this.steps.set(RESAVE_KEY, blank(RESAVE_KEY, 'Resave Unversioned'));
    for (const e of engines) this.steps.set(e.id, blank(e.id, e.id));
    for (const s of this.steps.values()) this.update(s.key, {});

    if (problem) {
      for (const s of this.steps.values()) this.update(s.key, { status: 'failed', reason: problem });
      return this.finish();
    }

    fs.mkdirSync(this.out.logs, { recursive: true });

    if (this.req.config.resave && !(await this.resave())) {
      for (const e of engines) {
        if (this.steps.get(e.id)!.status === 'queued') this.update(e.id, { status: 'aborted', reason: this.aborted ? 'Stopped' : 'Resave failed' });
      }
      return this.finish();
    }

    const queue = [...engines];
    const retry: Engine[] = [];
    const workers = Array.from({ length: this.req.parallel ? queue.length : 1 }, async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        if (this.aborted) break;
        if ((await this.buildEngine(e, this.req.parallel)) === 'retry') retry.push(e);
      }
    });
    await Promise.all(workers);
    for (const e of retry) {
      if (this.aborted) break;
      await this.buildEngine(e, false);
    }
    return this.finish();
  }

  private finish(): RunSummary {
    const steps = [...this.steps.values()];
    const summary: RunSummary = {
      ok: !this.aborted && steps.every((s) => s.status === 'succeeded'),
      aborted: this.aborted,
      plugin: this.name,
      pluginPath: this.req.uplugin,
      outputRoot: this.out.pluginRoot,
      steps,
      problems: this.problems
    };
    this.onEvent({ type: 'done', summary });
    return summary;
  }

  /** Runs a command into a step's log, streaming lines and problems. Resolves with the exit code and the lines seen. */
  private async runLogged(key: string, exe: string, args: string[]): Promise<{ code: number; success: boolean; rulesLocked: boolean }> {
    const logFile = this.out.log(key);
    const log = fs.createWriteStream(logFile, { encoding: 'utf8' });
    const header = `> ${commandLine(exe, args)}`;
    let lineNo = 0;
    let success = false;
    let rulesLocked = false;
    let pendingLines: string[] = [];
    let pendingProblems: Problem[] = [];
    const found: Problem[] = (this.problems[key] = []);
    let errors = 0;
    let warnings = 0;

    const flush = () => {
      if (pendingLines.length) this.onEvent({ type: 'lines', key, lines: pendingLines });
      if (pendingProblems.length) {
        this.onEvent({ type: 'problems', key, problems: pendingProblems });
        this.update(key, { errors, warnings });
      }
      pendingLines = [];
      pendingProblems = [];
    };
    const timer = setInterval(flush, FLUSH_MS);

    const onLine = (line: string) => {
      lineNo++;
      log.write(line + '\r\n');
      pendingLines.push(line);
      if (line.includes(SUCCESS_MARK)) success = true;
      if (SHARED_RULES_LOCK.test(line) && SHARED_RULES_PATH.test(line)) rulesLocked = true;
      const severity = lineNo > 1 ? classify(line) : null;
      if (severity) {
        const p: Problem = { severity, line: lineNo, text: line.trim() };
        found.push(p);
        pendingProblems.push(p);
        if (severity === 'error') errors++;
        else warnings++;
      }
    };

    onLine(header);
    this.update(key, { logFile });
    const run = runLines(exe, args, onLine, path.dirname(exe));
    this.running.set(key, run);
    const code = await run.done;
    this.running.delete(key);
    clearInterval(timer);
    flush();
    await new Promise<void>((resolve) => log.end(resolve));
    return { code, success, rulesLocked };
  }

  private async resave(): Promise<boolean> {
    const key = RESAVE_KEY;
    const engine = this.oldest();
    this.update(key, { status: 'running', startedAt: Date.now(), label: `Resave Unversioned (${engine.id})` });
    const contentDir = path.join(path.dirname(this.req.uplugin), 'Content');
    if (!fs.existsSync(contentDir)) {
      this.update(key, { status: 'succeeded', endedAt: Date.now(), notes: ['The plugin has no Content folder; nothing to resave.'] });
      return true;
    }
    const uproject = findHostProject(this.req.uplugin);
    if (!uproject) {
      this.update(key, { status: 'failed', endedAt: Date.now(), reason: 'No host .uproject found above the plugin; resave needs one.' });
      return false;
    }
    const exe = editorCmd(engine);
    if (!fs.existsSync(exe)) {
      this.update(key, { status: 'failed', endedAt: Date.now(), reason: `Editor not found: ${exe}` });
      return false;
    }
    const { code } = await this.runLogged(key, exe, resaveArgs(this.req.uplugin, uproject));
    if (this.aborted) {
      this.update(key, { status: 'aborted', endedAt: Date.now(), reason: 'Stopped' });
      return false;
    }
    const ok = code === 0;
    this.update(key, { status: ok ? 'succeeded' : 'failed', endedAt: Date.now(), reason: ok ? undefined : `Resave exited with code ${code}` });
    return ok;
  }

  /** Builds one engine. Returns 'retry' when it lost the shared rules file to another engine and can run again alone. */
  private async buildEngine(engine: Engine, canRetry: boolean): Promise<'retry' | void> {
    const key = engine.id;
    const dir = this.out.engineDir(engine.id);
    this.update(key, { status: 'running', startedAt: Date.now(), endedAt: undefined, reason: undefined, outputDir: dir, logFile: this.out.log(key), errors: 0, warnings: 0 });
    try {
      await clearDir(dir, () => this.update(key, { reason: 'Waiting for the old output to be released...' }), () => this.aborted);
      fs.rmSync(this.out.zip(engine.id, false), { force: true });
      fs.rmSync(this.out.zip(engine.id, true), { force: true });
      this.update(key, { reason: undefined });
    } catch (e) {
      if (this.aborted) {
        this.update(key, { status: 'aborted', endedAt: Date.now(), reason: 'Stopped' });
        return;
      }
      const reason = isBusy(e)
        ? `Old output is still in use, often by a stopped build that is still exiting. Try again in a minute. (${(e as Error).message})`
        : `Could not clear old output: ${(e as Error).message}`;
      this.update(key, { status: 'failed', endedAt: Date.now(), reason });
      return;
    }

    const uat = runUat(engine);
    if (!fs.existsSync(uat)) {
      this.update(key, { status: 'failed', endedAt: Date.now(), reason: `RunUAT not found: ${uat}` });
      return;
    }

    const { code, success, rulesLocked } = await this.runLogged(key, uat, buildArgs(this.req, engine, dir));
    if (this.aborted) {
      this.update(key, { status: 'aborted', endedAt: Date.now(), reason: 'Stopped' });
      return;
    }
    if (code !== 0 && rulesLocked && canRetry) {
      this.note(key, "Another engine held UnrealBuildTool's shared rules file; rebuilt on its own.");
      this.update(key, { status: 'queued', reason: 'Waiting to retry alone' });
      return 'retry';
    }
    if (code !== 0 || !success) {
      const reason = code !== 0 ? `RunUAT exited with code ${code}` : `RunUAT exited without ${SUCCESS_MARK}`;
      this.update(key, { status: 'failed', endedAt: Date.now(), reason });
      return;
    }

    try {
      await this.postBuild(engine, dir);
      this.update(key, { status: 'succeeded', endedAt: Date.now() });
    } catch (e) {
      this.update(key, { status: 'failed', endedAt: Date.now(), reason: (e as Error).message });
    }
  }

  private async postBuild(engine: Engine, dir: string): Promise<void> {
    const key = engine.id;
    const { config } = this.req;
    const filterSrc = path.join(path.dirname(this.req.uplugin), 'Config', 'FilterPlugin.ini');
    if (config.filterPlugin) {
      if (fs.existsSync(filterSrc)) {
        fs.mkdirSync(path.join(dir, 'Config'), { recursive: true });
        fs.copyFileSync(filterSrc, path.join(dir, 'Config', 'FilterPlugin.ini'));
      } else {
        this.note(key, 'Config/FilterPlugin.ini not found in the plugin; not copied.');
      }
    }

    if (config.engineVersion) {
      const file = path.join(dir, `${this.name}.uplugin`);
      if (fs.existsSync(file)) {
        const v = setEngineVersion(file, engine);
        this.note(key, `EngineVersion set to ${v}.`);
      } else {
        this.note(key, `${this.name}.uplugin not found in the output; EngineVersion not set.`);
      }
    }

    const zips: Array<{ binaries: boolean }> = [];
    if (config.zip === 'source' || config.zip === 'both') zips.push({ binaries: false });
    if (config.zip === 'binaries' || config.zip === 'both') zips.push({ binaries: true });
    const written: string[] = [];
    for (const z of zips) {
      const file = this.out.zip(engine.id, z.binaries);
      const count = await zipFolder(dir, file, packageFilter({ binaries: z.binaries, filterPlugin: config.filterPlugin }));
      if (!count) throw new Error(`Nothing to zip in ${dir}`);
      written.push(file);
    }
    this.update(key, { zips: written });
  }
}
