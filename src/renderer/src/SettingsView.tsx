import { useState } from 'react';
import type { Engine, VsFlag } from '../../core/types';
import type { AppState, UpdateStatus } from '../../shared/api';
import { Check, Icon, Segmented } from './ui';

interface Props {
  app: AppState;
  update: UpdateStatus;
  busy: boolean;
  onState: (s: AppState) => void;
}

const SOURCE_LABEL: Record<Engine['source'], string> = { launcher: 'Launcher', registry: 'Registered', manual: 'Added' };

function updateText(u: UpdateStatus): string {
  switch (u.state) {
    case 'checking':
      return 'Checking...';
    case 'none':
      return 'Up to date.';
    case 'downloading':
      return `Downloading${u.version ? ` ${u.version}` : ''}... ${u.percent}%`;
    case 'ready':
      return `Version ${u.version} is ready.`;
    case 'error':
      return `Update check failed: ${u.message}`;
    case 'unavailable':
      return u.message;
    default:
      return '';
  }
}

export function SettingsView({ app, update, busy, onState }: Props) {
  const { settings } = app;
  const [engineError, setEngineError] = useState<string | null>(null);
  const set = async (patch: Partial<typeof settings>) => onState(await window.pluginkit.setSettings(patch));
  const ids = [...new Set(app.engines.map((e) => e.id))];

  return (
    <div className="settings-view">
      <header className="plugin-head">
        <div className="plugin-title">
          <h1>Settings</h1>
        </div>
      </header>
      <div className="settings-body">
        <section className="section">
          <div className="section-head">
            <h2>Output</h2>
          </div>
          <div className="field-row">
            <button className="path wide" title="Open the output folder" onClick={() => window.pluginkit.openPath(settings.outputRoot)}>
              {settings.outputRoot}
            </button>
            <button className="btn" disabled={busy} onClick={async () => onState(await window.pluginkit.pickOutputRoot())}>
              Change...
            </button>
          </div>
          <p className="hint">Each plugin goes to its own folder here: one folder per engine version, the zips, and Logs.</p>
          <Check checked={settings.openOutput} onChange={(openOutput) => void set({ openOutput })} label="Open the output folder after a successful build" />
        </section>

        <section className="section">
          <div className="section-head">
            <h2>Building</h2>
          </div>
          <div className="field">
            <span className="field-label">Run Engines</span>
            <Segmented
              value={settings.parallel ? 'parallel' : 'serial'}
              disabled={busy}
              options={[
                { value: 'serial', label: 'One at a Time', title: 'Build one engine after another. Gentler on memory' },
                { value: 'parallel', label: 'In Parallel', title: 'Build every chosen engine at once. Faster with enough cores and memory' }
              ]}
              onChange={(v) => void set({ parallel: v === 'parallel' })}
            />
          </div>
          <div className="field">
            <span className="field-label">Visual Studio</span>
            <Segmented<VsFlag>
              value={settings.vs}
              disabled={busy}
              options={[
                { value: 'auto', label: 'Auto', title: 'Let UnrealBuildTool pick the compiler' },
                { value: 'VS2019', label: 'VS2019', title: 'Pass -VS2019 to RunUAT' },
                { value: 'VS2022', label: 'VS2022', title: 'Pass -VS2022 to RunUAT' }
              ]}
              onChange={(vs) => void set({ vs })}
            />
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <h2>Engines</h2>
            <span className="head-tools">
              <button className="link" onClick={async () => onState(await window.pluginkit.refreshEngines())}>
                Refresh
              </button>
              <button
                className="link"
                disabled={busy}
                onClick={async () => {
                  const res = await window.pluginkit.addEngine();
                  setEngineError(res.error ?? null);
                  onState(res.state);
                }}
              >
                Add Engine...
              </button>
            </span>
          </div>
          {engineError && <div className="banner bad">{engineError}</div>}
          {!ids.length && <div className="empty-row">No engines found. Click Add Engine and choose an engine folder.</div>}
          {ids.map((id) => {
            const list = app.engines.filter((e) => e.id === id);
            return (
              <div className="engine-group" key={id}>
                <div className="engine-group-id">UE {id}</div>
                {list.map((e) => {
                  const used = app.chosen[id] === e.root;
                  return (
                    <div key={e.root} className={`install${used ? ' used' : ''}`}>
                      {list.length > 1 ? (
                        <label className="radio" title={used ? 'Builds for this version use this install' : 'Use this install for this version'}>
                          <input type="radio" name={`engine-${id}`} checked={used} disabled={busy} onChange={() => void set({ engineOverrides: { ...settings.engineOverrides, [id]: e.root } })} />
                          <span className="dot" />
                        </label>
                      ) : (
                        <span className="radio-space" />
                      )}
                      <span className="install-path">{e.root}</span>
                      <span className="install-meta">
                        {e.version}
                        <span className={`tag${e.installed ? '' : ' warn-tag'}`} title={e.installed ? 'Installed build: packaged with -Rocket' : 'Source build: binaries it produces can differ from the ones Epic ships'}>
                          {e.installed ? 'Installed' : 'Source'}
                        </span>
                        <span className="faint">{SOURCE_LABEL[e.source]}</span>
                      </span>
                      {e.source === 'manual' ? (
                        <button className="icon-btn" title="Remove this engine" aria-label="Remove this engine" onClick={async () => onState(await window.pluginkit.removeEngine(e.root))}>
                          <Icon name="cross" size={14} />
                        </button>
                      ) : (
                        <span className="icon-space" />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          <p className="hint">Found from the Epic Games Launcher and registered source builds. When a version has several installs, an installed build is used unless you pick another.</p>
        </section>

        <section className="section">
          <div className="section-head">
            <h2>Command Line</h2>
          </div>
          <div className="code-line">pluginkit build [path] [--engines 5.7,5.8] [--zip both] [--json]</div>
          <p className="hint">
            {app.packaged ? (
              <>
                {app.cli.note} <span className="faint">{app.cli.path}</span>
              </>
            ) : (
              'The installed app puts pluginkit on PATH. In development, run node out/main/cli.js.'
            )}
          </p>
        </section>

        <section className="section">
          <div className="section-head">
            <h2>About</h2>
          </div>
          <div className="field-row">
            <span>PluginKit {app.version}</span>
            {update.state === 'ready' ? (
              <button className="btn" onClick={() => window.pluginkit.installUpdate()} disabled={busy} title={busy ? 'Wait for the build to finish' : undefined}>
                Restart to Update
              </button>
            ) : (
              <button className="btn" onClick={() => window.pluginkit.checkForUpdates()} disabled={update.state === 'checking' || update.state === 'downloading'}>
                Check for Updates
              </button>
            )}
            <span className={`hint inline${update.state === 'error' ? ' bad' : ''}`}>{updateText(update)}</span>
          </div>
        </section>
      </div>
    </div>
  );
}
