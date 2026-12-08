import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import electronUpdater from 'electron-updater';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  BuildRun,
  engineAt,
  engineTable,
  findUplugin,
  hasPluginConfig,
  loadPluginConfig,
  loadSettings,
  outputPaths,
  outputProblem,
  pickEngines,
  pluginName,
  previewCommands,
  RESAVE_KEY,
  saveSettings,
  savePluginConfig,
  scanForPlugins,
  type Engine,
  type GlobalSettings,
  type PluginConfig,
  type RunEvent
} from '../core';
import type { AddResult, AppState, PluginInfo, UpdateStatus } from '../shared/api';
import { binDir, installShim, type ShimStatus } from './shim';

const { autoUpdater } = electronUpdater;

let win: BrowserWindow | null = null;
let settings: GlobalSettings = loadSettings();
let engines: Engine[] = [];
let chosen = new Map<string, Engine>();
let run: BuildRun | null = null;
let shim: ShimStatus = { installed: false, path: path.join(binDir(), 'pluginkit.cmd'), note: 'Installed by the packaged app.' };

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const send = (channel: string, payload: unknown) => win?.webContents.send(channel, payload);

async function refreshEngines(): Promise<void> {
  const table = await engineTable(settings);
  engines = table.all;
  chosen = table.chosen;
}

function readUplugin(file: string): { versionName?: string } {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as { VersionName?: string };
    return { versionName: data.VersionName };
  } catch {
    return {};
  }
}

function pluginInfo(entry: GlobalSettings['plugins'][number]): PluginInfo {
  const exists = fs.existsSync(entry.path);
  const config = loadPluginConfig(entry.path, engines);
  const out = outputPaths(settings.outputRoot, entry.path);
  const ids = [...new Set(engines.map((e) => e.id).concat(config.engines))];
  const logs = Object.fromEntries([RESAVE_KEY, ...ids].map((k) => [k, out.log(k)]).filter(([, f]) => fs.existsSync(f)));
  return {
    path: entry.path,
    name: pluginName(entry.path),
    exists,
    versionName: exists ? readUplugin(entry.path).versionName : undefined,
    hasConfig: exists && hasPluginConfig(entry.path),
    config,
    previousOutput: ids.filter((id) => fs.existsSync(out.engineDir(id))),
    commands: exists
      ? previewCommands({ uplugin: entry.path, config, engines: pickEngines(config, chosen).engines, outputRoot: settings.outputRoot, parallel: settings.parallel, vs: settings.vs })
      : [],
    logs,
    outputProblem: exists ? outputProblem(settings.outputRoot, entry.path) : null,
    last: entry.last
  };
}

function state(): AppState {
  return {
    settings,
    engines,
    chosen: Object.fromEntries([...chosen].map(([id, e]) => [id, e.root])),
    plugins: settings.plugins.map(pluginInfo),
    version: app.getVersion(),
    cli: shim,
    packaged: app.isPackaged
  };
}

function save(): AppState {
  saveSettings(settings);
  return state();
}

function addPlugins(paths: string[]): AddResult {
  const added: string[] = [];
  const skipped: string[] = [];
  for (const p of paths) {
    if (settings.plugins.some((x) => same(x.path, p))) {
      skipped.push(p);
      continue;
    }
    settings.plugins.push({ path: path.resolve(p) });
    added.push(p);
  }
  settings.plugins.sort((a, b) => pluginName(a.path).localeCompare(pluginName(b.path)));
  saveSettings(settings);
  return { added, skipped };
}

/** Plugins named by dropped or picked paths: a .uplugin, or a folder scanned for them. */
function pluginsFrom(paths: string[]): string[] {
  const found: string[] = [];
  for (const p of paths) {
    try {
      if (fs.statSync(p).isDirectory()) {
        const below = scanForPlugins(p);
        found.push(...(below.length ? below : [findUplugin(p)]));
      } else if (p.toLowerCase().endsWith('.uplugin')) {
        found.push(p);
      }
    } catch {
      // Not a plugin; reported as nothing added.
    }
  }
  return found;
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    show: false,
    backgroundColor: '#141519',
    title: 'PluginKit',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#17181c', symbolColor: '#9aa0aa', height: 38 },
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'));
}

/** Electron opens folders with the "explore" verb, which always means Explorer; this uses the default verb, so a replacement file manager gets it. */
function openFolder(dir: string): void {
  spawn('cmd.exe', ['/d', '/s', '/c', `start "" "${dir}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
}

function startBuild(plugin: string, ids: string[]): { error?: string } {
  if (run) return { error: 'A build is already running.' };
  const entry = settings.plugins.find((p) => same(p.path, plugin));
  if (!entry) return { error: 'That plugin is not in the list.' };
  if (!fs.existsSync(plugin)) return { error: 'The plugin was not found. Locate it first.' };
  const config = loadPluginConfig(plugin, engines);
  const { engines: picked, missing } = pickEngines({ ...config, engines: ids }, chosen);
  if (missing.length) return { error: `No engine found for ${missing.join(', ')}.` };
  if (!picked.length) return { error: 'Choose at least one engine.' };

  let pending: RunEvent[] = [];
  let timer: NodeJS.Timeout | null = null;
  const flush = () => {
    timer = null;
    if (pending.length) send('run:events', { plugin, events: pending });
    pending = [];
  };
  const onEvent = (e: RunEvent) => {
    pending.push(e);
    if (e.type === 'done') return flush();
    timer ??= setTimeout(flush, 60);
  };

  const current = new BuildRun({ uplugin: plugin, config, engines: picked, outputRoot: settings.outputRoot, parallel: settings.parallel, vs: settings.vs }, onEvent);
  run = current;
  void current.start().then((summary) => {
    if (timer) clearTimeout(timer);
    flush();
    run = null;
    const latest = settings.plugins.find((p) => same(p.path, plugin));
    if (latest && !summary.aborted) {
      latest.last = { ok: summary.ok, at: Date.now(), engines: Object.fromEntries(summary.steps.map((s) => [s.key, s.status === 'succeeded'])) };
      saveSettings(settings);
    }
    send('run:summary', summary);
    send('state:changed', state());
    if (summary.ok && settings.openOutput && fs.existsSync(summary.outputRoot)) openFolder(summary.outputRoot);
    win?.flashFrame(!win.isFocused());
  });
  return {};
}

function setupUpdater(): void {
  const status = (s: UpdateStatus) => send('update:status', s);
  autoUpdater.autoDownload = true;
  autoUpdater.on('checking-for-update', () => status({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => status({ state: 'none' }));
  autoUpdater.on('update-available', (info) => status({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => status({ state: 'downloading', version: '', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => status({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (e) => status({ state: 'error', message: updateError(e) }));
}

/** One readable line for an updater failure; GitHub answers 404 while the repo has no public release. */
function updateError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/\b404\b/.test(text)) return 'No published release found on GitHub.';
  return text.split('\n')[0].slice(0, 200);
}

function checkForUpdates(): void {
  if (!app.isPackaged) {
    send('update:status', { state: 'unavailable', message: 'Updates work in the installed app only.' });
    return;
  }
  autoUpdater.checkForUpdates().catch((e: unknown) => send('update:status', { state: 'error', message: updateError(e) }));
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => state());
  ipcMain.handle('settings:set', (_e, patch: Partial<GlobalSettings>) => {
    const { plugins: _ignored, ...rest } = patch;
    settings = { ...settings, ...rest };
    return save();
  });
  ipcMain.handle('plugin:config', (_e, plugin: string, config: PluginConfig) => {
    savePluginConfig(plugin, config);
    return state();
  });
  ipcMain.handle('plugin:add-file', async () => {
    const res = await dialog.showOpenDialog(win!, { title: 'Add Plugin', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Unreal plugin', extensions: ['uplugin'] }] });
    return res.canceled ? { added: [], skipped: [] } : addPlugins(res.filePaths);
  });
  ipcMain.handle('plugin:scan', async () => {
    const res = await dialog.showOpenDialog(win!, { title: 'Scan Folder for Plugins', properties: ['openDirectory'] });
    return res.canceled ? { added: [], skipped: [] } : addPlugins(scanForPlugins(res.filePaths[0]));
  });
  ipcMain.handle('plugin:add-paths', (_e, paths: string[]) => addPlugins(pluginsFrom(paths)));
  ipcMain.handle('plugin:remove', (_e, plugin: string) => {
    settings.plugins = settings.plugins.filter((p) => !same(p.path, plugin));
    return save();
  });
  ipcMain.handle('plugin:locate', async (_e, plugin: string) => {
    const name = path.basename(plugin);
    const res = await dialog.showOpenDialog(win!, { title: `Locate ${name}`, properties: ['openFile'], filters: [{ name, extensions: ['uplugin'] }] });
    if (res.canceled) return state();
    const entry = settings.plugins.find((p) => same(p.path, plugin));
    if (entry) entry.path = res.filePaths[0];
    return save();
  });
  ipcMain.handle('engine:add', async () => {
    const res = await dialog.showOpenDialog(win!, { title: 'Add Engine', properties: ['openDirectory'] });
    if (res.canceled) return { state: state() };
    const root = res.filePaths[0];
    const engine = engineAt(root, 'manual') ?? engineAt(path.dirname(root), 'manual');
    if (!engine) return { state: state(), error: `No Engine/Build/Build.version in ${root}.` };
    if (!settings.manualEngines.some((r) => same(r, engine.root))) settings.manualEngines.push(engine.root);
    saveSettings(settings);
    await refreshEngines();
    return { state: state() };
  });
  ipcMain.handle('engine:remove', async (_e, root: string) => {
    settings.manualEngines = settings.manualEngines.filter((r) => !same(r, root));
    saveSettings(settings);
    await refreshEngines();
    return state();
  });
  ipcMain.handle('engine:refresh', async () => {
    await refreshEngines();
    return state();
  });
  ipcMain.handle('output:pick', async () => {
    const res = await dialog.showOpenDialog(win!, { title: 'Output Folder', defaultPath: settings.outputRoot, properties: ['openDirectory', 'createDirectory'] });
    if (!res.canceled) settings.outputRoot = res.filePaths[0];
    return save();
  });
  ipcMain.handle('build:start', (_e, plugin: string, ids: string[]) => startBuild(plugin, ids));
  ipcMain.on('build:stop', () => run?.abort());
  ipcMain.on('open:path', (_e, p: string) => {
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) openFolder(p);
    else void shell.openPath(p);
  });
  ipcMain.on('open:folder', (_e, p: string) => {
    if (fs.existsSync(p)) openFolder(fs.statSync(p).isDirectory() ? p : path.dirname(p));
  });
  ipcMain.handle('log:read', (_e, file: string) => {
    try {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      if (lines[lines.length - 1] === '') lines.pop();
      return lines;
    } catch {
      return [];
    }
  });
  ipcMain.on('update:check', () => checkForUpdates());
  ipcMain.on('update:install', () => autoUpdater.quitAndInstall(true, true));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.vaei.pluginkit');
    await refreshEngines();
    registerIpc();
    setupUpdater();
    createWindow();
    if (app.isPackaged) {
      const cli = path.join(app.getAppPath(), 'out', 'main', 'cli.js');
      void installShim(process.execPath, cli).then((s) => {
        shim = s;
        send('state:changed', state());
      });
      setTimeout(checkForUpdates, 5000);
    }
  });
  app.on('before-quit', () => run?.abort());
  app.on('window-all-closed', () => app.quit());
}
