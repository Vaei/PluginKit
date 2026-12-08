export * from './types';
export * from './engines';
export * from './settings';
export * from './plugin';
export * from './parse';
export * from './zip';
export * from './build';

import { discoverEngines, resolveEngines } from './engines';
import type { Engine, GlobalSettings, PluginConfig } from './types';

/** The engines found on this machine and the one used for each id. */
export async function engineTable(settings: GlobalSettings): Promise<{ all: Engine[]; chosen: Map<string, Engine> }> {
  const all = await discoverEngines(settings.manualEngines);
  return { all, chosen: resolveEngines(all, settings.engineOverrides) };
}

/** Engines to build for a plugin's chosen ids, plus the ids no engine on this machine provides. */
export function pickEngines(config: PluginConfig, chosen: Map<string, Engine>): { engines: Engine[]; missing: string[] } {
  const engines: Engine[] = [];
  const missing: string[] = [];
  for (const id of config.engines) {
    const e = chosen.get(id);
    if (e) engines.push(e);
    else missing.push(id);
  }
  return { engines, missing };
}
