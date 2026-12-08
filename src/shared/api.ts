import type { CommandPreview } from '../core/build';
import type { Engine, GlobalSettings, PluginConfig, RunEvent, RunSummary } from '../core/types';

export interface PluginInfo {
  path: string;
  name: string;
  exists: boolean;
  versionName?: string;
  hasConfig: boolean;
  config: PluginConfig;
  /** Engine ids with existing output from an earlier run. */
  previousOutput: string[];
  /** The commands Build would run for the chosen engines. */
  commands: CommandPreview[];
  /** Step key to the log file an earlier run left. */
  logs: Record<string, string>;
  /** Why the output folder cannot be used for this plugin. */
  outputProblem: string | null;
  last?: GlobalSettings['plugins'][number]['last'];
}

export interface AppState {
  settings: GlobalSettings;
  engines: Engine[];
  /** Engine id to the root used for it. */
  chosen: Record<string, string>;
  plugins: PluginInfo[];
  version: string;
  cli: { installed: boolean; path: string; note: string };
  packaged: boolean;
}

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
  | { state: 'unavailable'; message: string };

export interface RunEnvelope {
  plugin: string;
  events: RunEvent[];
}

export interface AddResult {
  added: string[];
  skipped: string[];
}

export interface PluginKitApi {
  getState(): Promise<AppState>;
  setSettings(patch: Partial<GlobalSettings>): Promise<AppState>;
  setPluginConfig(plugin: string, config: PluginConfig): Promise<AppState>;
  addPluginFile(): Promise<AddResult>;
  scanFolder(): Promise<AddResult>;
  addPaths(paths: string[]): Promise<AddResult>;
  removePlugin(plugin: string): Promise<AppState>;
  locatePlugin(plugin: string): Promise<AppState>;
  addEngine(): Promise<{ state: AppState; error?: string }>;
  removeEngine(root: string): Promise<AppState>;
  pickOutputRoot(): Promise<AppState>;
  refreshEngines(): Promise<AppState>;
  build(plugin: string, engineIds: string[]): Promise<{ error?: string }>;
  stop(): void;
  openPath(p: string): void;
  showInFolder(p: string): void;
  checkForUpdates(): void;
  installUpdate(): void;
  pathForFile(file: File): string;
  readLog(file: string): Promise<string[]>;
  onRun(cb: (env: RunEnvelope) => void): () => void;
  onRunSummary(cb: (summary: RunSummary) => void): () => void;
  onUpdate(cb: (status: UpdateStatus) => void): () => void;
  onState(cb: (state: AppState) => void): () => void;
}
