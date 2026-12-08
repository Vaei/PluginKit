import { spawn, spawnSync } from 'node:child_process';

export const quote = (arg: string) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg);

/** The command line as cmd.exe receives it. */
export const commandLine = (exe: string, args: string[]) => [quote(exe), ...args.map(quote)].join(' ');

export interface Running {
  done: Promise<number>;
  kill: () => void;
}

/**
 * Runs a command line through cmd.exe and calls onLine for each line of stdout and stderr.
 * kill() ends the whole process tree, since RunUAT spawns dotnet, UBT and compilers below cmd.
 */
export function runLines(exe: string, args: string[], onLine: (line: string) => void, cwd?: string): Running {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"${commandLine(exe, args)}"`], {
    cwd,
    env,
    windowsHide: true,
    windowsVerbatimArguments: true
  });

  const splitter = () => {
    let rest = '';
    return {
      push: (chunk: Buffer) => {
        const text = rest + chunk.toString('utf8');
        const parts = text.split(/\r?\n/);
        rest = parts.pop() ?? '';
        parts.forEach(onLine);
      },
      flush: () => {
        if (rest) onLine(rest);
        rest = '';
      }
    };
  };
  const out = splitter();
  const err = splitter();
  child.stdout.on('data', out.push);
  child.stderr.on('data', err.push);

  const done = new Promise<number>((resolve) => {
    child.on('error', (e) => {
      onLine(`Could not start ${exe}: ${e.message}`);
      resolve(-1);
    });
    child.on('close', (code) => {
      out.flush();
      err.flush();
      resolve(code ?? -1);
    });
  });

  const kill = () => {
    if (child.pid && child.exitCode === null) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    }
  };

  return { done, kill };
}
