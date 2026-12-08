import { useEffect, useMemo, useState } from 'react';
import { classify } from '../../core/parse';
import { RESAVE_KEY, type Engine, type PluginConfig, type Problem, type StepState, type ZipMode } from '../../core/types';
import type { AppState, PluginInfo } from '../../shared/api';
import { LogPane } from './LogPane';
import { runs, useRuns } from './runs';
import { Check, formatAgo, formatElapsed, Icon, Menu, Segmented, StatusGlyph, useNow } from './ui';

interface Props {
  app: AppState;
  plugin: PluginInfo;
  busyPlugin: string | null;
  onState: (s: AppState) => void;
  onSettings: () => void;
}

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const compareIds = (a: string, b: string) => {
  const [am, an] = a.split('.').map(Number);
  const [bm, bn] = b.split('.').map(Number);
  return am - bm || an - bn;
};

const ZIP_OPTIONS: Array<{ value: ZipMode; label: string; title: string }> = [
  { value: 'none', label: 'None', title: 'Leave the packaged folders unzipped' },
  { value: 'source', label: 'Source', title: 'Name_5.8.zip without Binaries, for Fab submissions' },
  { value: 'binaries', label: 'Binaries', title: 'Name_5.8_Binaries.zip with compiled Binaries, for people who cannot build from source' },
  { value: 'both', label: 'Both', title: 'Write the source zip and the binaries zip' }
];

export function PluginView({ app, plugin, busyPlugin, onState, onSettings }: Props) {
  useRuns();
  const run = runs.get(plugin.path);
  const running = Boolean(run?.running);
  const otherBusy = busyPlugin !== null && !sameId(busyPlugin, plugin.path);
  const config = plugin.config;
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [platforms, setPlatforms] = useState(config.targetPlatforms.join(', '));
  useEffect(() => setPlatforms(config.targetPlatforms.join(', ')), [plugin.path, config.targetPlatforms.join(',')]);
  useEffect(() => {
    setError(null);
    setSelected(null);
  }, [plugin.path]);

  const ids = useMemo(() => [...new Set([...Object.keys(app.chosen), ...config.engines])].sort(compareIds), [app.chosen, config.engines]);
  const engineFor = (id: string): Engine | undefined => app.engines.find((e) => e.root === app.chosen[id]);
  const chosenIds = config.engines.filter((id) => app.chosen[id]);

  const setConfig = async (patch: Partial<PluginConfig>) => onState(await window.pluginkit.setPluginConfig(plugin.path, { ...config, ...patch }));

  const toggleEngine = (id: string, on: boolean) => {
    const next = on ? [...config.engines, id] : config.engines.filter((x) => x !== id);
    void setConfig({ engines: [...new Set(next)].sort(compareIds) });
  };

  const build = async (engineIds: string[]) => {
    setError(null);
    runs.begin(plugin.path);
    setSelected(null);
    const res = await window.pluginkit.build(plugin.path, engineIds);
    if (res.error) {
      runs.discard(plugin.path);
      setError(res.error);
    }
  };

  // The log follows the step the user picked, else the running one, else the first failure.
  const steps = run ? run.order.map((k) => run.steps[k]) : [];
  const auto = steps.find((s) => s.status === 'running') ?? steps.find((s) => s.status === 'failed') ?? steps[steps.length - 1];
  const liveKey = selected && run?.steps[selected] ? selected : auto?.key;
  const savedKey = run ? undefined : selected && plugin.logs[selected] ? selected : selected ? undefined : ids.find((id) => plugin.logs[id]);
  const logKey = liveKey ?? savedKey ?? selected ?? undefined;
  const liveStep = liveKey ? run?.steps[liveKey] : undefined;
  const saved = useSavedLog(savedKey ? plugin.logs[savedKey] : undefined, plugin.last?.at);

  const primaryDisabled = !running && (otherBusy || !chosenIds.length || Boolean(plugin.outputProblem));
  const primaryTitle = running
    ? 'Stop every running build and kill its processes'
    : otherBusy
      ? 'Another plugin is building'
      : !chosenIds.length
        ? 'Choose at least one engine'
        : plugin.outputProblem ?? `Package for ${chosenIds.join(', ')}`;

  return (
    <div className="plugin-view">
      <header className="plugin-head">
        <div className="plugin-title">
          <h1>
            {plugin.name}
            {plugin.versionName && <span className="tag">{plugin.versionName}</span>}
          </h1>
          <button className="path" title="Open the plugin folder" onClick={() => window.pluginkit.showInFolder(plugin.path)}>
            {plugin.path}
          </button>
        </div>
        <div className="head-actions">
          <Menu
            align="right"
            trigger={(toggle) => (
              <button className="icon-btn" onClick={toggle} title="More actions" aria-label="More actions">
                <Icon name="more" />
              </button>
            )}
            items={[
              { label: 'Open Plugin Folder', onSelect: () => window.pluginkit.showInFolder(plugin.path) },
              { label: 'Open Output Folder', onSelect: () => window.pluginkit.openPath(outputDir(app, plugin)), disabled: !plugin.previousOutput.length && !run?.summary },
              { label: 'Remove from List', danger: true, disabled: running, onSelect: async () => onState(await window.pluginkit.removePlugin(plugin.path)) }
            ]}
          />
          <button
            className={`primary${running ? ' stop' : ''}`}
            disabled={primaryDisabled}
            title={primaryTitle}
            onClick={() => (running ? window.pluginkit.stop() : void build(chosenIds))}
          >
            <Icon name={running ? 'stop' : 'play'} size={14} />
            {running ? 'Stop' : chosenIds.length > 1 ? `Build ${chosenIds.length} Engines` : 'Build'}
          </button>
        </div>
      </header>

      {(error || plugin.outputProblem) && (
        <div className="banner bad">
          <Icon name="warn" size={14} />
          <span>{error ?? plugin.outputProblem}</span>
          {plugin.outputProblem && !error && (
            <button className="link" onClick={onSettings}>
              Open Settings
            </button>
          )}
        </div>
      )}

      <div className="plugin-body">
        <section className="section">
          <div className="section-head">
            <h2>Engines</h2>
            <span className="section-note">{run?.running ? (app.settings.parallel ? 'Building in parallel' : 'Building one at a time') : ''}</span>
          </div>
          <div className="engine-table" role="table">
            {run?.steps[RESAVE_KEY] && (
              <StepRow step={run.steps[RESAVE_KEY]} selected={logKey === RESAVE_KEY} onSelect={() => setSelected(RESAVE_KEY)} />
            )}
            {ids.map((id) => (
              <EngineRow
                key={id}
                id={id}
                engine={engineFor(id)}
                checked={config.engines.includes(id)}
                step={run?.steps[id]}
                plugin={plugin}
                selected={logKey === id}
                running={running}
                blocked={otherBusy || Boolean(plugin.outputProblem)}
                onToggle={(on) => toggleEngine(id, on)}
                onSelect={() => setSelected(id)}
                onBuild={() => void build([id])}
              />
            ))}
            {!ids.length && <div className="empty-row">No engines found. Add one in Settings.</div>}
          </div>
        </section>

        <section className="section options">
          <div className="section-head">
            <h2>Options</h2>
            <span className="section-note" title={`Saved in .pluginkit.json beside the .uplugin`}>
              {plugin.hasConfig ? 'Saved with the plugin' : 'Defaults, saved with the plugin on first change'}
            </span>
          </div>
          <div className="option-grid">
            <div className="option-col">
              <div className="field">
                <span className="field-label">Zip</span>
                <Segmented value={config.zip} options={ZIP_OPTIONS} onChange={(zip) => void setConfig({ zip })} disabled={running} />
              </div>
              <Check checked={config.filterPlugin} disabled={running} onChange={(filterPlugin) => void setConfig({ filterPlugin })} label="Include FilterPlugin.ini" title="Copy Config/FilterPlugin.ini into the package. When off, it is kept out of the zip" />
              <Check checked={config.engineVersion} disabled={running} onChange={(engineVersion) => void setConfig({ engineVersion })} label="Set EngineVersion" title="Set EngineVersion in the packaged .uplugin to Major.Minor.0 of the engine that built it" />
            </div>
            <div className="option-col">
              <Check checked={config.resave} disabled={running} onChange={(resave) => void setConfig({ resave })} label="Resave Unversioned Packages" title="Before building, resave unversioned packages in the plugin's Content with the oldest chosen engine, through the host project" />
              <Check checked={config.strictIncludes} disabled={running} onChange={(strictIncludes) => void setConfig({ strictIncludes })} label="Strict Includes" title="Pass -StrictIncludes to catch missing includes hidden by unity builds" />
              <div className="field">
                <span className="field-label">Platforms</span>
                <input
                  className="text"
                  value={platforms}
                  placeholder="Engine default"
                  disabled={running}
                  title="Target platforms, such as Win64, Linux. Leave empty for the engine default"
                  onChange={(e) => setPlatforms(e.target.value)}
                  onBlur={() => {
                    const list = platforms.split(/[,+\s]+/).map((s) => s.trim()).filter(Boolean);
                    if (list.join(',') !== config.targetPlatforms.join(',')) void setConfig({ targetPlatforms: list });
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              </div>
            </div>
          </div>
        </section>

        <CommandPreview commands={plugin.commands} app={app} />
      </div>

      {liveStep ? (
        <LogPane streamKey={liveStep.key} label={liveStep.label} logFile={liveStep.logFile} lines={run?.lines[liveStep.key] ?? []} problems={run?.problems[liveStep.key] ?? []} version={runs.version} empty="Waiting for output..." />
      ) : (
        <LogPane
          streamKey={savedKey}
          label={savedKey ? `${savedKey}, last run` : undefined}
          logFile={savedKey ? plugin.logs[savedKey] : undefined}
          lines={saved.lines}
          problems={saved.problems}
          version={saved.version}
          empty={logKey ? `No log for ${logKey} yet.` : 'Build to see the log here.'}
        />
      )}
    </div>
  );
}

/** The exact commands Build runs for the ticked engines, updated as options change. */
function CommandPreview({ commands, app }: { commands: PluginInfo['commands']; app: AppState }) {
  const [copied, setCopied] = useState(false);
  const runnable = commands.filter((c) => c.command);
  const copy = async () => {
    await navigator.clipboard.writeText(runnable.map((c) => c.command).join('\r\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <section className="section">
      <div className="section-head">
        <h2>Commands</h2>
        <span className="section-note">{app.settings.parallel && runnable.length > 1 ? 'Engines run in parallel' : 'Run in this order'}</span>
        <span className="head-tools">
          <button className="link" disabled={!runnable.length} onClick={() => void copy()} title="Copy the commands to the clipboard">
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>
      {commands.length ? (
        <div className="commands">
          {commands.map((c) => (
            <div className="command" key={c.key}>
              <span className="command-key">{c.key === RESAVE_KEY ? 'Resave' : c.key}</span>
              <span className={c.command ? 'command-text' : 'command-note'}>{c.command ?? c.note}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-row">Tick an engine to see the command.</div>
      )}
    </section>
  );
}

/** Lines and problems of a log file left by an earlier run, reloaded when the file or run time changes. */
function useSavedLog(file: string | undefined, stamp: number | undefined): { lines: string[]; problems: Problem[]; version: number } {
  const [data, setData] = useState({ lines: [] as string[], problems: [] as Problem[], version: 0 });
  useEffect(() => {
    let live = true;
    if (!file) {
      setData((d) => ({ lines: [], problems: [], version: d.version + 1 }));
      return;
    }
    void window.pluginkit.readLog(file).then((lines) => {
      if (!live) return;
      const problems: Problem[] = [];
      lines.forEach((text, i) => {
        const severity = i > 0 ? classify(text) : null;
        if (severity) problems.push({ severity, line: i + 1, text: text.trim() });
      });
      setData((d) => ({ lines, problems, version: d.version + 1 }));
    });
    return () => {
      live = false;
    };
  }, [file, stamp]);
  return data;
}

function outputDir(app: AppState, plugin: PluginInfo): string {
  const root = app.settings.outputRoot.replace(/[\\/]+$/, '');
  return `${root}\\${plugin.name}`;
}

function statusText(step: StepState | undefined, plugin: PluginInfo, id: string): { text: string; title?: string } {
  if (step) {
    switch (step.status) {
      case 'queued':
        return { text: 'Queued' };
      case 'running':
        return { text: step.reason ?? 'Building...' };
      case 'succeeded':
        return { text: step.zips.length ? `Packaged, ${step.zips.length} zip${step.zips.length > 1 ? 's' : ''}` : 'Packaged', title: [...step.zips, ...step.notes].join('\n') || undefined };
      case 'failed':
        return { text: step.reason ?? 'Failed', title: step.reason };
      case 'aborted':
        return { text: step.reason ?? 'Stopped' };
      default:
        return { text: '' };
    }
  }
  const last = plugin.last?.engines[id];
  if (last !== undefined && plugin.last) return { text: `${last ? 'Packaged' : 'Failed'} ${formatAgo(plugin.last.at)}` };
  if (plugin.previousOutput.includes(id)) return { text: 'Earlier output, replaced on build', title: 'Building clears this version\'s output folder and zips first' };
  return { text: '' };
}

function Elapsed({ step }: { step?: StepState }) {
  const now = useNow(step?.status === 'running');
  if (!step?.startedAt) return <span className="cell elapsed" />;
  return <span className="cell elapsed">{formatElapsed((step.endedAt ?? now) - step.startedAt)}</span>;
}

function Counts({ step }: { step?: StepState }) {
  if (!step || (!step.errors && !step.warnings)) return <span className="cell counts" />;
  return (
    <span className="cell counts">
      {step.errors > 0 && (
        <span className="count bad" title={`${step.errors} errors`}>
          <Icon name="cross" size={12} />
          {step.errors}
        </span>
      )}
      {step.warnings > 0 && (
        <span className="count warn" title={`${step.warnings} warnings`}>
          <Icon name="warn" size={12} />
          {step.warnings}
        </span>
      )}
    </span>
  );
}

function StepRow({ step, selected, onSelect }: { step: StepState; selected: boolean; onSelect: () => void }) {
  return (
    <div className={`engine-row${selected ? ' selected' : ''}`} onClick={onSelect} role="row">
      <span className="cell check-cell" />
      <span className="cell glyph-cell">
        <StatusGlyph status={step.status} />
      </span>
      <span className="cell id">{step.label}</span>
      <span className="cell status" title={step.reason ?? step.notes.join('\n')}>
        {step.status === 'running' ? 'Resaving...' : step.reason ?? step.notes[0] ?? (step.status === 'succeeded' ? 'Resaved' : step.status === 'queued' ? 'Queued' : '')}
      </span>
      <Counts step={step} />
      <Elapsed step={step} />
      <span className="cell action" />
    </div>
  );
}

function EngineRow(props: {
  id: string;
  engine?: Engine;
  checked: boolean;
  step?: StepState;
  plugin: PluginInfo;
  selected: boolean;
  running: boolean;
  blocked: boolean;
  onToggle: (on: boolean) => void;
  onSelect: () => void;
  onBuild: () => void;
}) {
  const { id, engine, checked, step, plugin, selected, running, blocked } = props;
  const status = statusText(step, plugin, id);
  const lastOk = plugin.last?.engines[id];
  const glyph = step ? step.status : !engine ? 'missing' : lastOk === undefined ? 'none' : lastOk ? 'succeeded' : 'failed';
  return (
    <div className={`engine-row${selected ? ' selected' : ''}${!engine ? ' missing' : ''}${!checked ? ' unchecked' : ''}`} onClick={props.onSelect} role="row">
      <span className="cell check-cell">
        <Check checked={checked} disabled={running} onChange={props.onToggle} title={checked ? `Leave ${id} out of Build` : `Include ${id} in Build`} />
      </span>
      <span className="cell glyph-cell">
        <StatusGlyph status={glyph} title={!engine ? 'Not installed' : undefined} />
      </span>
      <span className="cell id">
        UE {id}
        {engine && (
          <span className="engine-meta" title={engine.root}>
            {engine.version} {engine.installed ? '' : <span className="tag warn-tag">Source</span>}
          </span>
        )}
      </span>
      <span className={`cell status${step?.status === 'failed' ? ' bad' : ''}`} title={status.title ?? status.text}>
        {engine ? status.text : 'Not installed on this machine'}
      </span>
      <Counts step={step} />
      <Elapsed step={step} />
      <span className="cell action">
        <button
          className="icon-btn row-build"
          disabled={running || blocked || !engine}
          title={!engine ? 'Not installed' : `Build ${id} only`}
          aria-label={`Build ${id} only`}
          onClick={(e) => {
            e.stopPropagation();
            props.onBuild();
          }}
        >
          <Icon name="play" size={14} />
        </button>
      </span>
    </div>
  );
}
