import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendAll } from './arrays.ts';

const PIPELINE = resolve(import.meta.dirname, '..');
/** More rows than a spread call can pass as arguments (about 120,000 on Node 24). */
const MANY = 250_000;

type VoteRow = { readonly rollCall: string; readonly member: number };

function voteRows(count: number): VoteRow[] {
  return Array.from({ length: count }, (_, member) => ({ rollCall: 'rc-1', member }));
}

/** The non-test `.ts` files under one pipeline folder, fixtures left out. */
function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__fixtures__') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      appendAll(files, sourceFiles(path));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      files.push(relative(PIPELINE, path).split('\\').join('/'));
    }
  }
  return files;
}

describe('appendAll', () => {
  it('appends more rows than a spread call can carry, in order, into the same array', () => {
    const target: VoteRow[] = [{ rollCall: 'rc-0', member: -1 }];
    const rows = voteRows(MANY);
    expect(() => [...target].push(...rows)).toThrow(RangeError);

    const returned = appendAll(target, rows);

    expect(returned).toBe(target);
    expect(target).toHaveLength(MANY + 1);
    expect(target[0]).toEqual({ rollCall: 'rc-0', member: -1 });
    expect(target[1]).toEqual({ rollCall: 'rc-1', member: 0 });
    expect(target[MANY]).toEqual({ rollCall: 'rc-1', member: MANY - 1 });
  });

  it('appends from an iterator and leaves the target alone for an empty source', () => {
    const target = [1];
    appendAll(target, new Set([2, 3]).values());
    appendAll(target, []);
    expect(target).toEqual([1, 2, 3]);
  });
});

describe('records code appends rows without spreading them into push', () => {
  const files = sourceFiles(join(PIPELINE, 'records'));

  it('reads the records sources', () => {
    expect(files).toContain('records/build.ts');
  });

  it('has no push(...rows) call', () => {
    const offenders = files.filter((file) =>
      /\.push\(\s*\.\.\./.test(readFileSync(join(PIPELINE, file), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
