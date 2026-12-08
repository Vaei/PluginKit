import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['.git', 'binaries', 'intermediate', 'node_modules', 'saved', 'deriveddatacache']);

export function pluginName(upluginPath: string): string {
  return path.basename(upluginPath, path.extname(upluginPath));
}

const filesWithExt = (dir: string, ext: string): string[] => {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith(ext))
      .map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
};

/**
 * Resolves a .uplugin from a file or a folder. A folder resolves to the .uplugin inside it, or the
 * nearest one above it, so any path inside a plugin works.
 */
export function findUplugin(target: string): string {
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) throw new Error(`Path not found: ${abs}`);
  if (fs.statSync(abs).isFile()) {
    if (!abs.toLowerCase().endsWith('.uplugin')) throw new Error(`Not a .uplugin file: ${abs}`);
    return abs;
  }
  for (let dir = abs; ; dir = path.dirname(dir)) {
    const found = filesWithExt(dir, '.uplugin');
    if (found.length === 1) return found[0];
    if (found.length > 1) throw new Error(`Several .uplugin files in ${dir}; pass one of them.`);
    if (filesWithExt(dir, '.uproject').length || path.dirname(dir) === dir) break;
  }
  const below = scanForPlugins(abs, 3);
  if (below.length === 1) return below[0];
  if (below.length > 1) {
    const shown = below.slice(0, 10).join('\n');
    const more = below.length > 10 ? `\n...and ${below.length - 10} more` : '';
    throw new Error(`${below.length} plugins under ${abs}; pass one of them:\n${shown}${more}`);
  }
  throw new Error(`No .uplugin found at or above ${abs}`);
}

/** Every .uplugin under a folder, skipping build output and VCS folders. */
export function scanForPlugins(root: string, maxDepth = 8): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const plugin = entries.find((e) => e.isFile() && e.name.toLowerCase().endsWith('.uplugin'));
    if (plugin) {
      out.push(path.join(dir, plugin.name));
      return;
    }
    if (depth >= maxDepth) return;
    for (const e of entries) {
      if (e.isDirectory() && !SKIP_DIRS.has(e.name.toLowerCase())) walk(path.join(dir, e.name), depth + 1);
    }
  };
  walk(path.resolve(root), 0);
  return out.sort((a, b) => a.localeCompare(b));
}

/** The .uproject that hosts a plugin, found by searching upward from the plugin folder. */
export function findHostProject(upluginPath: string): string | null {
  for (let dir = path.dirname(path.dirname(upluginPath)); ; dir = path.dirname(dir)) {
    const found = filesWithExt(dir, '.uproject');
    if (found.length) return found[0];
    if (path.dirname(dir) === dir) return null;
  }
}

const inside = (child: string, parent: string) => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** Why an output root is unusable for this plugin, or null when it is fine. */
export function outputProblem(outputRoot: string, upluginPath: string): string | null {
  if (!outputRoot.trim()) return 'No output folder is set.';
  const pluginDir = path.dirname(upluginPath);
  if (inside(outputRoot, pluginDir)) return 'The output folder is inside the plugin. Choose one outside it in Settings.';
  const host = findHostProject(upluginPath);
  if (host && inside(outputRoot, path.dirname(host))) return 'The output folder is inside the host project. Choose one outside it in Settings.';
  return null;
}

export interface OutputPaths {
  pluginRoot: string;
  logs: string;
  engineDir: (id: string) => string;
  zip: (id: string, binaries: boolean) => string;
  log: (key: string) => string;
}

export function outputPaths(outputRoot: string, upluginPath: string): OutputPaths {
  const name = pluginName(upluginPath);
  const pluginRoot = path.join(outputRoot, name);
  const logs = path.join(pluginRoot, 'Logs');
  return {
    pluginRoot,
    logs,
    engineDir: (id) => path.join(pluginRoot, id),
    zip: (id, binaries) => path.join(pluginRoot, `${name}_${id}${binaries ? '_Binaries' : ''}.zip`),
    log: (key) => path.join(logs, `${key}.log`)
  };
}
