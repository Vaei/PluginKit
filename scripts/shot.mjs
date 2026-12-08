// Launches the built app with a throwaway APPDATA, drives it over CDP and saves screenshots to shots/.
// Usage: node scripts/shot.mjs [plugin.uplugin] [--build 5.8]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 9334;
const OUT = path.join(process.cwd(), 'shots');
const args = process.argv.slice(2);
const buildAt = args.indexOf('--build');
const buildIds = buildAt >= 0 ? args[buildAt + 1].split(',') : null;
const plugin = args.find((a, i) => !a.startsWith('--') && (buildAt < 0 || i !== buildAt + 1));
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'pluginkit-shot-'));
fs.mkdirSync(path.join(appData, 'PluginKit'), { recursive: true });
fs.writeFileSync(
  path.join(appData, 'PluginKit', 'settings.json'),
  JSON.stringify({ plugins: plugin ? [{ path: plugin }, { path: 'X:/Moved/Away/OldPlugin/OldPlugin.uplugin' }] : [], parallel: false, openOutput: false })
);
const electronPath = (await import('electron')).default;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {
      // Not up yet.
    }
    await sleep(250);
  }
  throw new Error('no page target');
}

const child = spawn(electronPath, ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(appData, 'PluginKit')}`], { env: { ...process.env, APPDATA: appData }, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => (stderr += d));
const ws = new WebSocket((await target()).webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
const events = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  } else if (m.method) events.push(m);
});
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(res.result.data, 'base64'));
  console.log('shot', name);
};
const click = (selector, text) =>
  evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => ${text ? `e.textContent.includes(${JSON.stringify(text)})` : 'true'}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);

try {
  fs.mkdirSync(OUT, { recursive: true });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 820, deviceScaleFactor: 1, mobile: false });
  await sleep(1500);
  await shot('01-plugin.png');
  await click('.side-item', 'OldPlugin');
  await sleep(300);
  await shot('02-missing.png');
  await evaluate(`(() => { const el = [...document.querySelectorAll('.side-item')].find(e => e.textContent.includes('OldPlugin')); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 60, clientY: r.y + 20 })); })()`);
  await sleep(300);
  await shot('02b-context.png');
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))`);
  await sleep(400);
  console.log('after Delete on OldPlugin:', await evaluate(`[...document.querySelectorAll('.side-name')].map(e => e.textContent).join(', ')`));
  await click('.side-item', 'Settings');
  await sleep(300);
  await shot('03-settings.png');
  if (plugin) {
    await click('.side-item', path.basename(plugin, '.uplugin'));
    await sleep(300);
    await click('.icon-btn[aria-label="More actions"]');
    await sleep(200);
    await shot('04-menu.png');
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    const added = await evaluate(`window.pluginkit.addPaths([${JSON.stringify(path.dirname(path.dirname(plugin)))}]).then(r => JSON.stringify({ added: r.added.length, skipped: r.skipped.length }))`);
    console.log('drop parent folder', added);
    await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 560, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    await shot('08-narrow.png');
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 820, deviceScaleFactor: 1, mobile: false });
  }
  if (plugin && buildIds) {
    const res = await evaluate(`window.pluginkit.build(${JSON.stringify(plugin)}, ${JSON.stringify(buildIds)}).then(r => JSON.stringify(r))`);
    console.log('build', res);
    await sleep(20000);
    await shot('05-running.png');
    if (args.includes('--stop')) {
      await evaluate('window.pluginkit.stop()');
      await sleep(3000);
      await shot('05b-stopped.png');
      const left = spawnSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*UE_5.8*' -and $_.CommandLine -like '*PluginKit*' }).Count"], { encoding: 'utf8' });
      console.log('processes left after stop:', left.stdout.trim());
    }
    for (let i = 0; i < 600; i++) {
      const busy = await evaluate(`!!document.querySelector('.primary.stop')`);
      if (!busy) break;
      await sleep(1000);
    }
    await sleep(800);
    await shot('06-done.png');
    console.log('view', await evaluate(`document.querySelector('.side-item.active')?.textContent`));
    await click('.tabs button', 'Warnings');
    await sleep(300);
    await shot('07-warnings.png');
  }
  const errors = events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'));
  console.log('console errors:', errors.length ? errors.map((e) => JSON.stringify(e.params).slice(0, 400)) : 'none');
  if (stderr.trim()) console.log('stderr:', stderr.slice(0, 1500));
} finally {
  ws.close();
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  await sleep(800);
  fs.rmSync(appData, { recursive: true, force: true });
}
process.exit(0);
