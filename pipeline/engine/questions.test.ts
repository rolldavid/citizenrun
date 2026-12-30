import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';

describe('the command the workflows ask', () => {
  it('prints its answer and nothing else, with the arguments as they were given', () => {
    const ask = (missedSince: string, ...args: string[]): string =>
      execFileSync(
        'bash',
        ['-c', 'MISSED_SINCE="$0" pnpm -s run engine:look-back "$@"', missedSince, ...args],
        { cwd: repoRoot(), encoding: 'utf8' },
      );
    expect(ask('', 'fired', '29 9 * * *')).toBe('false\n');
    expect(ask('2020-01-01T00:00:00.000Z', 'fired', '29 9 * * *')).toBe('true\n');
  }, 60_000);
});
