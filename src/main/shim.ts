import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface ShimStatus {
  installed: boolean;
  path: string;
  note: string;
}

export function binDir(): string {
  return path.join(process.env.LOCALAPPDATA ?? '', 'PluginKit', 'bin');
}

/** Adds dir to the user PATH, keeping unexpanded %VARS% in it, and tells running shells about the change. */
const ADD_TO_PATH = `
$bin = $env:PLUGINKIT_BIN
$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
$p = [string]$k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
if (($p -split ';') -notcontains $bin) {
  $k.SetValue('Path', (($p.TrimEnd(';') + ';' + $bin).TrimStart(';')), [Microsoft.Win32.RegistryValueKind]::ExpandString)
  [Environment]::SetEnvironmentVariable('PLUGINKIT_PATH_REFRESH', '1', 'User')
  [Environment]::SetEnvironmentVariable('PLUGINKIT_PATH_REFRESH', $null, 'User')
  'added'
}`;

function userPathHas(dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKCU\\Environment', '/v', 'Path'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(false);
      const value = /REG_(?:EXPAND_)?SZ\s+(.*)$/m.exec(stdout)?.[1] ?? '';
      resolve(value.split(';').some((p) => p.trim().replace(/[\\/]+$/, '').toLowerCase() === dir.toLowerCase()));
    });
  });
}

function addToUserPath(dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ADD_TO_PATH],
      { windowsHide: true, env: { ...process.env, PLUGINKIT_BIN: dir } },
      (err) => (err ? reject(err) : resolve())
    );
  });
}

function writeIfChanged(file: string, body: string): void {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== body) fs.writeFileSync(file, body);
}

/**
 * Writes pluginkit.cmd for cmd and PowerShell, and an extensionless pluginkit script for Git Bash, which
 * only looks for .exe or extensionless files on PATH. Both run the bundled CLI with this app's Electron
 * acting as Node. Then puts the folder on PATH.
 */
export async function installShim(exePath: string, cliPath: string): Promise<ShimStatus> {
  const dir = binDir();
  const file = path.join(dir, 'pluginkit.cmd');
  const cmd = ['@echo off', 'setlocal', 'set ELECTRON_RUN_AS_NODE=1', `"${exePath}" "${cliPath}" %*`, ''].join('\r\n');
  const slash = (p: string) => p.split(path.sep).join('/');
  const sh = ['#!/bin/sh', `ELECTRON_RUN_AS_NODE=1 exec "${slash(exePath)}" "${slash(cliPath)}" "$@"`, ''].join('\n');
  try {
    fs.mkdirSync(dir, { recursive: true });
    writeIfChanged(file, cmd);
    writeIfChanged(path.join(dir, 'pluginkit'), sh);
    if (!(await userPathHas(dir))) {
      await addToUserPath(dir);
      return { installed: true, path: file, note: 'Added to PATH. Open a new terminal to use pluginkit.' };
    }
    return { installed: true, path: file, note: 'On PATH.' };
  } catch (e) {
    return { installed: false, path: file, note: `Could not install the command: ${(e as Error).message}` };
  }
}
