import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Problem } from '../../core/types';
import { classifyClass } from './severity';
import { Icon } from './ui';

const ROW = 18;
const OVERSCAN = 20;

type Tab = 'log' | 'error' | 'warning';

interface Props {
  /** Identifies the stream shown; changing it resets the jump target. */
  streamKey?: string;
  label?: string;
  logFile?: string;
  lines: string[];
  problems: Problem[];
  version: number;
  empty: string;
}

export function LogPane({ streamKey, label, logFile, lines, problems, version, empty }: Props) {
  const [tab, setTab] = useState<Tab>('log');
  const [jump, setJump] = useState<{ line: number; seq: number } | null>(null);
  const errors = problems.filter((p) => p.severity === 'error');
  const warnings = problems.filter((p) => p.severity === 'warning');
  const list = tab === 'error' ? errors : warnings;

  useEffect(() => setJump(null), [streamKey]);

  const open = (line: number) => {
    setTab('log');
    setJump({ line, seq: Date.now() });
  };

  return (
    <section className="log-pane">
      <div className="log-head">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'log'} className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')}>
            Log{label ? <span className="tab-sub">{label}</span> : null}
          </button>
          <button role="tab" aria-selected={tab === 'error'} className={tab === 'error' ? 'on' : ''} onClick={() => setTab('error')}>
            Errors<span className={`count${errors.length ? ' bad' : ''}`}>{errors.length}</span>
          </button>
          <button role="tab" aria-selected={tab === 'warning'} className={tab === 'warning' ? 'on' : ''} onClick={() => setTab('warning')}>
            Warnings<span className={`count${warnings.length ? ' warn' : ''}`}>{warnings.length}</span>
          </button>
        </div>
        <div className="log-actions">
          {logFile && (
            <button className="link" onClick={() => window.pluginkit.openPath(logFile)} title="Open the full log in the default text editor">
              Open Log File
            </button>
          )}
        </div>
      </div>
      {tab === 'log' ? (
        <LogLines lines={lines} version={version} jump={jump} empty={empty} />
      ) : (
        <ProblemList items={list} kind={tab} onOpen={open} />
      )}
    </section>
  );
}

function LogLines({ lines, version, jump, empty }: { lines: string[]; version: number; jump: { line: number; seq: number } | null; empty: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(300);
  const follow = useRef(true);
  const [highlight, setHighlight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && follow.current && !jump) el.scrollTop = el.scrollHeight;
  }, [version, lines, jump]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !jump) return;
    follow.current = false;
    el.scrollTop = Math.max(0, (jump.line - 1) * ROW - el.clientHeight / 3);
    setScroll(el.scrollTop);
    setHighlight(jump.line);
  }, [jump]);

  const onScroll = () => {
    const el = ref.current!;
    setScroll(el.scrollTop);
    follow.current = el.scrollTop + el.clientHeight >= el.scrollHeight - ROW * 2;
  };

  if (!lines.length) return <div className="log-empty">{empty}</div>;

  const first = Math.max(0, Math.floor(scroll / ROW) - OVERSCAN);
  const last = Math.min(lines.length, Math.ceil((scroll + height) / ROW) + OVERSCAN);
  const gutter = String(lines.length).length;

  return (
    <div className="log-lines" ref={ref} onScroll={onScroll} tabIndex={0}>
      <div style={{ height: lines.length * ROW, position: 'relative' }}>
        {lines.slice(first, last).map((text, i) => {
          const n = first + i + 1;
          return (
            <div key={n} className={`log-line ${classifyClass(text)}${n === highlight ? ' hl' : ''}`} style={{ top: (n - 1) * ROW }}>
              <span className="ln" style={{ width: `${gutter + 1}ch` }}>
                {n}
              </span>
              <span className="lt">{text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ProblemList({ items, kind, onOpen }: { items: Problem[]; kind: 'error' | 'warning'; onOpen: (line: number) => void }) {
  if (!items.length) return <div className="log-empty">{kind === 'error' ? 'No errors.' : 'No warnings.'}</div>;
  return (
    <div className="problems">
      {items.map((p) => (
        <button key={p.line} className="problem" onClick={() => onOpen(p.line)} title="Show in log">
          <span className={`glyph ${kind === 'error' ? 'bad' : 'warn'}`}>
            <Icon name={kind === 'error' ? 'cross' : 'warn'} size={13} />
          </span>
          <span className="problem-text">{p.text}</span>
          <span className="problem-line">{p.line}</span>
        </button>
      ))}
    </div>
  );
}
