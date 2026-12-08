const REPO = 'Vaei/PluginKit';

type Version = [number, number, number];

const parse = (v: string): Version | null => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The highest vMAJOR.MINOR.PATCH tag on GitHub when it is newer than current, else null. Throws when GitHub can't be reached. */
export async function newerTag(current: string): Promise<string | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/tags?per_page=100`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PluginKit' }
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const tags = (await res.json()) as Array<{ name: string }>;
  const mine = parse(current);
  const best = tags
    .map((t) => parse(t.name))
    .filter((v): v is Version => Boolean(v))
    .sort(compare)
    .pop();
  return best && mine && compare(best, mine) > 0 ? best.join('.') : null;
}
