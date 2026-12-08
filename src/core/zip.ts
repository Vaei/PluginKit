import fs from 'node:fs';
import path from 'node:path';
import yazl from 'yazl';

/** Relative path, with forward slashes, to true when the file goes in the zip. */
export type ZipFilter = (rel: string) => boolean;

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

/** Zips the files under root that pass the filter, at the zip's top level. Returns the number of files written. */
export async function zipFolder(root: string, zipPath: string, filter: ZipFilter): Promise<number> {
  const files = listFiles(root).filter(filter);
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.rmSync(zipPath, { force: true });
  const zip = new yazl.ZipFile();
  for (const rel of files) zip.addFile(path.join(root, rel), rel);
  const written = new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(zipPath);
    out.on('close', resolve);
    out.on('error', reject);
    zip.outputStream.on('error', reject).pipe(out);
  });
  zip.end();
  await written;
  return files.length;
}

const top = (rel: string) => rel.split('/')[0].toLowerCase();

/** The filter for one zip of a packaged plugin. */
export function packageFilter(opts: { binaries: boolean; filterPlugin: boolean }): ZipFilter {
  return (rel) => {
    const lower = rel.toLowerCase();
    if (top(rel) === 'intermediate') return false;
    if (!opts.binaries && top(rel) === 'binaries') return false;
    if (lower === '.pluginkit.json') return false;
    if (!opts.filterPlugin && lower === 'config/filterplugin.ini') return false;
    return true;
  };
}
