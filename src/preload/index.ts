import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { PluginKitApi } from '../shared/api';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_event: unknown, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: PluginKitApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  setPluginConfig: (plugin, config) => ipcRenderer.invoke('plugin:config', plugin, config),
  addPluginFile: () => ipcRenderer.invoke('plugin:add-file'),
  scanFolder: () => ipcRenderer.invoke('plugin:scan'),
  addPaths: (paths) => ipcRenderer.invoke('plugin:add-paths', paths),
  removePlugin: (plugin) => ipcRenderer.invoke('plugin:remove', plugin),
  locatePlugin: (plugin) => ipcRenderer.invoke('plugin:locate', plugin),
  addEngine: () => ipcRenderer.invoke('engine:add'),
  removeEngine: (root) => ipcRenderer.invoke('engine:remove', root),
  pickOutputRoot: () => ipcRenderer.invoke('output:pick'),
  refreshEngines: () => ipcRenderer.invoke('engine:refresh'),
  build: (plugin, engineIds) => ipcRenderer.invoke('build:start', plugin, engineIds),
  stop: () => ipcRenderer.send('build:stop'),
  openPath: (p) => ipcRenderer.send('open:path', p),
  showInFolder: (p) => ipcRenderer.send('open:folder', p),
  checkForUpdates: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  readLog: (file) => ipcRenderer.invoke('log:read', file),
  onRun: (cb) => subscribe('run:events', cb),
  onRunSummary: (cb) => subscribe('run:summary', cb),
  onUpdate: (cb) => subscribe('update:status', cb),
  onState: (cb) => subscribe('state:changed', cb)
};

contextBridge.exposeInMainWorld('pluginkit', api);
