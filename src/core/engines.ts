import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Engine, EngineSource, GlobalSettings } from './types';

const LAUNCHER_DAT = 'C:\\ProgramData\\Epic\\UnrealEngineLauncher\\LauncherInstalled.dat';
const BUILDS_KEY = 'HKCU\\Software\\Epic Games\\Unreal Engine\\Builds';

interface BuildVersion {
  MajorVersion: number;
  MinorVersion: number;
  PatchVersion: number;
}

/** Reads Engine/Build/Build.version under an engine root, or null when it is not an engine. */
export function readBuildVersion(root: string): BuildVersion | null {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(root, 'Engine', 'Build', 'Build.version'), 'utf8')) as BuildVersion;
    return Number.isInteger(v.MajorVersion) && Number.isInteger(v.MinorVersion) ? v : null;
  } catch {
    return null;
  }
}

export function isInstalledBuild(root: string): boolean {
  return fs.existsSync(path.join(root, 'Engine', 'Build', 'InstalledBuild.txt'));
}

export function engineAt(root: string, source: EngineSource): Engine | null {
  const normal = path.resolve(root);
  const v = readBuildVersion(normal);
  if (!v) return null;
  return {
    id: `${v.MajorVersion}.${v.MinorVersion}`,
    root: normal,
    version: `${v.MajorVersion}.${v.MinorVersion}.${v.PatchVersion ?? 0}`,
    major: v.MajorVersion,
    minor: v.MinorVersion,
    installed: isInstalledBuild(normal),
    source
  };
}

function launcherRoots(): string[] {
  try {
    const dat = JSON.parse(fs.readFileSync(LAUNCHER_DAT, 'utf8')) as { InstallationList?: Array<{ AppName?: string; InstallLocation?: string }> };
    // Everything else in the list is a marketplace plugin installed into an engine.
    return (dat.InstallationList ?? []).filter((e) => /^UE_\d/.test(e.AppName ?? '') && e.InstallLocation).map((e) => e.InstallLocation!);
  } catch {
    return [];
  }
}

function registryRoots(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('reg', ['query', BUILDS_KEY], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve([]);
      const roots = stdout
        .split(/\r?\n/)
        .map((l) => /^\s+\S+\s+REG_SZ\s+(.+?)\s*$/.exec(l)?.[1])
        .filter((p): p is string => Boolean(p));
      resolve(roots);
    });
  });
}

const sameDir = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Every engine found on this machine, one entry per distinct root, sorted by version then installed first. */
export async function discoverEngines(manual: string[] = []): Promise<Engine[]> {
  const found: Engine[] = [];
  const add = (root: string, source: EngineSource) => {
    if (found.some((e) => sameDir(e.root, root))) return;
    const engine = engineAt(root, source);
    if (engine) found.push(engine);
  };
  launcherRoots().forEach((r) => add(r, 'launcher'));
  (await registryRoots()).forEach((r) => add(r, 'registry'));
  manual.forEach((r) => add(r, 'manual'));
  return found.sort((a, b) => a.major - b.major || a.minor - b.minor || Number(b.installed) - Number(a.installed));
}

/** The engine used for each id: the override when it still exists, else an installed build, else the first found. */
export function resolveEngines(all: Engine[], overrides: GlobalSettings['engineOverrides']): Map<string, Engine> {
  const byId = new Map<string, Engine>();
  for (const id of [...new Set(all.map((e) => e.id))]) {
    const candidates = all.filter((e) => e.id === id);
    const chosen =
      (overrides[id] && candidates.find((e) => sameDir(e.root, overrides[id]))) ||
      candidates.find((e) => e.installed) ||
      candidates[0];
    byId.set(id, chosen);
  }
  return byId;
}

export function compareIds(a: string, b: string): number {
  const [am, an] = a.split('.').map(Number);
  const [bm, bn] = b.split('.').map(Number);
  return am - bm || an - bn;
}

export function editorCmd(engine: Engine): string {
  const exe = engine.major >= 5 ? 'UnrealEditor-Cmd.exe' : 'UE4Editor-Cmd.exe';
  return path.join(engine.root, 'Engine', 'Binaries', 'Win64', exe);
}

export function runUat(engine: Engine): string {
  return path.join(engine.root, 'Engine', 'Build', 'BatchFiles', 'RunUAT.bat');
}
