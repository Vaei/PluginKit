import type { Severity } from './types';

/** Lines that mention errors or warnings without being one. */
const SAFE: RegExp[] = [/Running UnrealHeaderTool/i, /\b0 errors?\b/i, /\b0 warnings?\b/i, /-WarningsAsErrors/i, /\bWarningsAsErrors\b/];

// The lookahead skips file names such as Error.cpp in UBT's unity file listings.
const ERROR = /\berror\b(?!\.\w)|^\s*BUILD FAILED\b|Unhandled exception|^Result: Failed\b/i;
const WARNING = /\bwarning\b(?!\.\w)/i;

/** Classifies one log line, or null when it is neither an error nor a warning. */
export function classify(line: string): Severity | null {
  const error = ERROR.test(line);
  const warning = !error && WARNING.test(line);
  if (!error && !warning) return null;
  if (SAFE.some((re) => re.test(line))) return null;
  return error ? 'error' : 'warning';
}
