import type { AppState, PluginInfo } from '../../shared/api';
import { runs, useRuns } from './runs';
import { formatAgo, Icon, Menu, StatusGlyph } from './ui';

interface Props {
  app: AppState;
  view: string;
  onView: (v: string) => void;
  onAdd: (how: 'file' | 'scan') => void;
}

function subtitle(p: PluginInfo, running: boolean): string {
  if (!p.exists) return 'Not found';
  if (running) return 'Building...';
  if (p.last) return `${p.last.ok ? 'Packaged' : 'Failed'} ${formatAgo(p.last.at)}`;
  return p.versionName ? `v${p.versionName}` : 'Not built yet';
}

export function Sidebar({ app, view, onView, onAdd }: Props) {
  useRuns();
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">PluginKit</span>
      </div>
      <div className="side-head">
        <span>Plugins</span>
        <Menu
          align="right"
          trigger={(toggle) => (
            <button className="icon-btn" onClick={toggle} title="Add plugins" aria-label="Add plugins">
              <Icon name="plus" />
            </button>
          )}
          items={[
            { label: 'Add .uplugin File...', onSelect: () => onAdd('file') },
            { label: 'Scan Folder for Plugins...', onSelect: () => onAdd('scan') }
          ]}
        />
      </div>
      <div className="side-scroll">
        {app.plugins.map((p) => {
          const running = Boolean(runs.get(p.path)?.running);
          const status = !p.exists ? 'missing' : running ? 'running' : p.last ? (p.last.ok ? 'succeeded' : 'failed') : 'none';
          return (
            <button key={p.path} className={`side-item${view === p.path ? ' active' : ''}${!p.exists ? ' missing' : ''}`} onClick={() => onView(p.path)} title={p.path}>
              <StatusGlyph status={status} />
              <span className="side-text">
                <span className="side-name">{p.name}</span>
                <span className="side-sub">{subtitle(p, running)}</span>
              </span>
            </button>
          );
        })}
        {!app.plugins.length && <div className="side-empty">No plugins. Click + or drop a plugin folder here.</div>}
      </div>
      <button className={`side-item settings-item${view === 'settings' ? ' active' : ''}`} onClick={() => onView('settings')}>
        <Icon name="gear" />
        <span className="side-name">Settings</span>
      </button>
    </aside>
  );
}
