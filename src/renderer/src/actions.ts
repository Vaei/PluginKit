import type { AppState, PluginInfo } from '../../shared/api';
import { runs } from './runs';
import type { MenuItem } from './ui';

export function outputDir(app: AppState, plugin: PluginInfo): string {
  const root = app.settings.outputRoot.replace(/[\\/]+$/, '');
  return `${root}\\${plugin.name}`;
}

/** The actions on one plugin, shared by the sidebar's right-click menu and the plugin header's menu. */
export function pluginActions(app: AppState, p: PluginInfo, onState: (s: AppState) => void): MenuItem[] {
  const run = runs.get(p.path);
  return [
    { label: 'Open Plugin Folder', disabled: !p.exists, onSelect: () => window.pluginkit.showInFolder(p.path) },
    { label: 'Open Output Folder', disabled: !p.previousOutput.length && !run?.summary, onSelect: () => window.pluginkit.openPath(outputDir(app, p)) },
    { label: 'Remove from List', hint: 'Del', danger: true, disabled: Boolean(run?.running), onSelect: async () => onState(await window.pluginkit.removePlugin(p.path)) }
  ];
}
