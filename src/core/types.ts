/** Step key of the resave that runs before the builds. */
export const RESAVE_KEY = 'Resave';

export type ZipMode = 'none' | 'source' | 'binaries' | 'both';
export type VsFlag = 'auto' | 'VS2019' | 'VS2022';

/** Where an engine was found. */
export type EngineSource = 'launcher' | 'registry' | 'manual';

export interface Engine {
  /** "5.8", from Build.version. */
  id: string;
  /** Engine root: the folder that holds Engine/. */
  root: string;
  /** "5.8.4". */
  version: string;
  major: number;
  minor: number;
  /** True when Engine/Build/InstalledBuild.txt exists (a launcher or installed build). */
  installed: boolean;
  source: EngineSource;
}

/** Per-plugin settings, stored in .pluginkit.json beside the .uplugin. */
export interface PluginConfig {
  engines: string[];
  zip: ZipMode;
  filterPlugin: boolean;
  engineVersion: boolean;
  resave: boolean;
  strictIncludes: boolean;
  targetPlatforms: string[];
}

export interface PluginEntry {
  /** Absolute path to the .uplugin. */
  path: string;
  last?: { ok: boolean; at: number; engines: Record<string, boolean> };
}

/** Global settings, stored in %APPDATA%\PluginKit\settings.json. */
export interface GlobalSettings {
  plugins: PluginEntry[];
  outputRoot: string;
  parallel: boolean;
  vs: VsFlag;
  manualEngines: string[];
  /** Engine id to engine root, chosen when several installs share an id. */
  engineOverrides: Record<string, string>;
  openOutput: boolean;
}

export type Severity = 'error' | 'warning';

export interface Problem {
  severity: Severity;
  /** 1-based line in the log. */
  line: number;
  text: string;
}

export type StepStatus = 'idle' | 'queued' | 'running' | 'succeeded' | 'failed' | 'aborted';

/** One log stream: the resave step or an engine build. */
export interface StepState {
  key: string;
  label: string;
  status: StepStatus;
  errors: number;
  warnings: number;
  startedAt?: number;
  endedAt?: number;
  logFile?: string;
  outputDir?: string;
  zips: string[];
  /** Why it failed, in one line. */
  reason?: string;
  notes: string[];
}

export interface RunSummary {
  ok: boolean;
  aborted: boolean;
  plugin: string;
  pluginPath: string;
  outputRoot: string;
  steps: StepState[];
  problems: Record<string, Problem[]>;
}

export type RunEvent =
  | { type: 'step'; step: StepState }
  | { type: 'lines'; key: string; lines: string[] }
  | { type: 'problems'; key: string; problems: Problem[] }
  | { type: 'done'; summary: RunSummary };
