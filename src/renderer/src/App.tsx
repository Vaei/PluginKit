import { useEffect, useState } from 'react';
import type { AppState, UpdateStatus } from '../../shared/api';
import { PluginView } from './PluginView';
import { runs, useRuns } from './runs';
import { SettingsView } from './SettingsView';
import { Sidebar } from './Sidebar';
import { Icon } from './ui';

const VIEW_KEY = 'pluginkit.view';

export function App() {
  useRuns();
  const [app, setApp] = useState<AppState | null>(null);
  const [view, setView] = useState<string>(() => localStorage.getItem(VIEW_KEY) ?? '');
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' });
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void window.pluginkit.getState().then(setApp);
    const offs = [
      window.pluginkit.onState(setApp),
      window.pluginkit.onUpdate(setUpdate),
      window.pluginkit.onRun((env) => runs.apply(env.plugin, env.events))
    ];
    return () => offs.forEach((off) => off());
  }, []);

  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);

  // Delete removes the shown plugin from the list, unless a text field has focus.
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (e.key !== 'Delete' || !app || view === 'settings') return;
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return;
      const shown = app.plugins.find((p) => p.path === view) ?? app.plugins[0];
      if (!shown || runs.get(shown.path)?.running) return;
      setApp(await window.pluginkit.removePlugin(shown.path));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [app, view]);

  if (!app) return <div className="app" />;

  const busyPlugin = app.plugins.find((p) => runs.get(p.path)?.running)?.path ?? null;
  const plugin = app.plugins.find((p) => p.path === view) ?? (view === 'settings' ? undefined : app.plugins[0]);
  const current = view === 'settings' ? 'settings' : (plugin?.path ?? '');

  const added = (res: { added: string[]; skipped: string[] }, fresh: AppState) => {
    setApp(fresh);
    if (res.added.length) {
      setView(res.added[0]);
      setNotice(null);
    } else {
      setNotice(res.skipped.length ? 'Those plugins are already in the list.' : 'No .uplugin found there.');
    }
  };

  const add = async (how: 'file' | 'scan') => {
    const res = how === 'file' ? await window.pluginkit.addPluginFile() : await window.pluginkit.scanFolder();
    added(res, await window.pluginkit.getState());
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const paths = [...e.dataTransfer.files].map((f) => window.pluginkit.pathForFile(f)).filter(Boolean);
    if (!paths.length) return;
    const res = await window.pluginkit.addPaths(paths);
    added(res, await window.pluginkit.getState());
  };

  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <Sidebar app={app} view={current} onView={setView} onAdd={(how) => void add(how)} onState={setApp} />
      <main className="main">
        <div className="drag-strip" />
        {notice && (
          <div className="banner">
            <span>{notice}</span>
            <button className="link" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}
        {current === 'settings' ? (
          <SettingsView app={app} update={update} busy={busyPlugin !== null} onState={setApp} />
        ) : plugin && !plugin.exists ? (
          <MissingPlugin path={plugin.path} name={plugin.name} onState={setApp} />
        ) : plugin ? (
          <PluginView app={app} plugin={plugin} busyPlugin={busyPlugin} onState={setApp} onSettings={() => setView('settings')} />
        ) : (
          <div className="empty-main">
            <p>No plugins yet.</p>
            <p className="faint">Drop a plugin folder here, or add a .uplugin file.</p>
            <div className="empty-actions">
              <button className="primary" onClick={() => void add('file')}>
                <Icon name="plus" size={14} />
                Add Plugin...
              </button>
              <button className="btn" onClick={() => void add('scan')}>
                Scan Folder...
              </button>
            </div>
          </div>
        )}
      </main>
      {dragging && <div className="drop-overlay">Drop to add plugins</div>}
    </div>
  );
}

function MissingPlugin({ path, name, onState }: { path: string; name: string; onState: (s: AppState) => void }) {
  return (
    <div className="empty-main">
      <p>{name} was not found.</p>
      <p className="faint">{path}</p>
      <p className="faint">It may have moved. Locate its .uplugin to keep its place in the list.</p>
      <div className="empty-actions">
        <button className="primary" onClick={async () => onState(await window.pluginkit.locatePlugin(path))}>
          Locate...
        </button>
        <button className="btn" onClick={async () => onState(await window.pluginkit.removePlugin(path))}>
          Remove from List
        </button>
      </div>
    </div>
  );
}
