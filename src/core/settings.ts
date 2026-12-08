import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Engine, GlobalSettings, PluginConfig, ZipMode } from './types';

export const PLUGIN_CONFIG = '.pluginkit.json';

export function appDataDir(): string {
  return path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'PluginKit');
}

export function settingsFile(): string {
  return path.join(appDataDir(), 'settings.json');
}

function documentsDir(): string {
  return path.join(process.env.USERPROFILE ?? os.homedir(), 'Documents');
}

export function defaultSettings(): GlobalSettings {
  return {
    plugins: [],
    outputRoot: path.join(documentsDir(), 'PluginKit'),
    parallel: false,
    vs: 'auto',
    manualEngines: [],
    engineOverrides: {},
    openOutput: true
  };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function writeJsonAtomic(file: string, value: unknown, indent: string | number = 2): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent) + '\n');
  fs.renameSync(tmp, file);
}

export function loadSettings(): GlobalSettings {
  const raw = readJson(settingsFile());
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const merged = { ...base, ...(raw as Partial<GlobalSettings>) };
  merged.plugins = Array.isArray(merged.plugins) ? merged.plugins.filter((p) => typeof p?.path === 'string') : [];
  merged.manualEngines = Array.isArray(merged.manualEngines) ? merged.manualEngines : [];
  merged.engineOverrides = merged.engineOverrides && typeof merged.engineOverrides === 'object' ? merged.engineOverrides : {};
  return merged;
}

export function saveSettings(settings: GlobalSettings): void {
  writeJsonAtomic(settingsFile(), settings);
}

const ZIP_MODES: ZipMode[] = ['none', 'source', 'binaries', 'both'];

/** Settings for a plugin that has no .pluginkit.json yet: every engine id that has an installed build. */
export function defaultPluginConfig(engines: Engine[]): PluginConfig {
  return {
    engines: [...new Set(engines.filter((e) => e.installed).map((e) => e.id))],
    zip: 'source',
    filterPlugin: true,
    engineVersion: true,
    resave: false,
    strictIncludes: false,
    targetPlatforms: []
  };
}

export function pluginConfigFile(upluginPath: string): string {
  return path.join(path.dirname(upluginPath), PLUGIN_CONFIG);
}

export function hasPluginConfig(upluginPath: string): boolean {
  return fs.existsSync(pluginConfigFile(upluginPath));
}

export function loadPluginConfig(upluginPath: string, engines: Engine[]): PluginConfig {
  const base = defaultPluginConfig(engines);
  const raw = readJson(pluginConfigFile(upluginPath)) as Partial<PluginConfig> | undefined;
  if (!raw || typeof raw !== 'object') return base;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : undefined);
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    engines: strings(raw.engines) ?? base.engines,
    zip: ZIP_MODES.includes(raw.zip as ZipMode) ? (raw.zip as ZipMode) : base.zip,
    filterPlugin: bool(raw.filterPlugin, base.filterPlugin),
    engineVersion: bool(raw.engineVersion, base.engineVersion),
    resave: bool(raw.resave, base.resave),
    strictIncludes: bool(raw.strictIncludes, base.strictIncludes),
    targetPlatforms: strings(raw.targetPlatforms) ?? base.targetPlatforms
  };
}

export function savePluginConfig(upluginPath: string, config: PluginConfig): void {
  writeJsonAtomic(pluginConfigFile(upluginPath), config, '\t');
}

export function isZipMode(v: string): v is ZipMode {
  return ZIP_MODES.includes(v as ZipMode);
}
