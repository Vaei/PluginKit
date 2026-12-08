import { classify } from '../../core/parse';

/** CSS class for a log line, from the same rules that count errors and warnings. */
export function classifyClass(line: string): string {
  const s = classify(line);
  if (s) return s;
  return line.includes('BUILD SUCCESSFUL') ? 'success' : '';
}
