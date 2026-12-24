import { ISSUE_IDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { PerfArgsError } from './api.ts';
import {
  SCRATCH_DATABASE,
  assertScratchDatabase,
  main,
  parseSuggestionsArgs,
  summariseBatches,
  syntheticViewer,
} from './suggestions.ts';
import type { SuggestionsDeps } from './suggestions.ts';

const LOCAL = 'postgresql://citizenrun:citizenrun@localhost:5432';
const SCRATCH = `${LOCAL}/citizenrun_perf_scratch`;
const OUT = '/tmp/s.json';

function range(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i + 1);
}

describe('assertScratchDatabase', () => {
  it('scratch database only', () => {
    expect(SCRATCH_DATABASE).toBe('citizenrun_perf_scratch');
    for (const url of [SCRATCH, SCRATCH.replace('localhost', '127.0.0.1')]) {
      expect(() => {
        assertScratchDatabase(url);
      }).not.toThrow();
    }
    for (const url of [
      `${LOCAL}/citizenrun_standin`,
      `${LOCAL}/citizenrun`,
      `${LOCAL}/citizenrun_e2e`,
      SCRATCH.replace('localhost', 'db.example.org'),
      `${SCRATCH}?host=db.example.org`,
      SCRATCH.replace('postgresql:', 'https:'),
      'not a url',
    ]) {
      expect(() => {
        assertScratchDatabase(url);
      }, url).toThrow(PerfArgsError);
    }
  });
});

describe('syntheticViewer', () => {
  it('synthetic viewer', () => {
    const viewers = [1, 20, 12345].map((n) => syntheticViewer(n));
    expect(viewers.map((viewer) => viewer.handle)).toEqual([
      'perfsyn00001',
      'perfsyn00020',
      'perfsyn12345',
    ]);
    expect(viewers.map((viewer) => viewer.pointIndex)).toEqual([1, 0, 5]);
    for (const viewer of viewers) {
      expect(viewer.handle).toMatch(/^[a-z0-9_.]{3,20}$/);
      expect(viewer.email).toBe(`${viewer.handle}@example.test`);
    }
    expect(viewers[0]?.issueIds).toEqual([ISSUE_IDS[1], ISSUE_IDS[7], ISSUE_IDS[13]]);
    for (const bad of [0, 1.5, 100_000]) {
      expect(() => syntheticViewer(bad)).toThrow(RangeError);
    }
  });

  it('three distinct issues', () => {
    const known: ReadonlySet<string> = new Set(ISSUE_IDS);
    for (const n of range(500)) {
      const { issueIds } = syntheticViewer(n);
      expect(new Set(issueIds).size).toBe(3);
      expect(issueIds.every((id) => known.has(id))).toBe(true);
    }
  });

  it('handles are unique', () => {
    const viewers = range(1_500).map((n) => syntheticViewer(n));
    expect(new Set(viewers.map((viewer) => viewer.handle)).size).toBe(1_500);
    expect(new Set(viewers.map((viewer) => viewer.email)).size).toBe(1_500);
  });
});

describe('summariseBatches', () => {
  it('batch statistic', () => {
    expect(summariseBatches([41_000, 59_999, 60_000])).toEqual({
      statistic: 'max',
      valueMs: 60_000,
      pass: true,
    });
    expect(summariseBatches([1_000, 60_001])).toEqual({
      statistic: 'max',
      valueMs: 60_001,
      pass: false,
    });
    expect(() => summariseBatches([])).toThrow();
  });
});

describe('parseSuggestionsArgs', () => {
  it('arguments', () => {
    const base = ['--database-url', SCRATCH, '--out', OUT];
    expect(parseSuggestionsArgs(base)).toEqual({
      databaseUrl: SCRATCH,
      out: OUT,
      batchSize: 500,
      batches: 3,
    });
    expect(parseSuggestionsArgs([...base, '--batch-size', '250', '--batches', '2'])).toMatchObject({
      batchSize: 250,
      batches: 2,
    });
    for (const [argv, flag] of [
      [['--out', OUT], '--database-url'],
      [['--database-url', SCRATCH], '--out'],
      [['--database-url', SCRATCH, '--out', '/tmp/s.txt'], '--out'],
      [[...base, '--batch-size', '0'], '--batch-size'],
      [[...base, '--batches', 'two'], '--batches'],
      [[...base, '--batch-size', '50000'], '--batch-size'],
      [[...base, '--batches'], '--batches'],
      [[...base, '--out', OUT], '--out'],
      [[...base, '--fast'], '--fast'],
    ] as const) {
      let error: unknown = null;
      try {
        parseSuggestionsArgs(argv);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(PerfArgsError);
      expect((error as PerfArgsError).message).toContain(flag);
      expect((error as PerfArgsError).message).not.toContain('postgresql');
    }
  });
});

describe('main', () => {
  it('refuses another database before it connects', async () => {
    const errors: string[] = [];
    const deps: SuggestionsDeps = {
      openDb: () => {
        throw new Error('a refused database was opened');
      },
      nowMs: () => 0,
      now: () => new Date('2026-11-30T12:00:00.000Z'),
      gitSha: () => 'a'.repeat(40),
      device: () => ({ kind: 'host', model: null, cpu: null, memoryGb: null }),
      writeFile: () => Promise.reject(new Error('no record is written')),
      print: () => {
        throw new Error('nothing is printed');
      },
      printError: (line) => errors.push(line),
    };
    const url = `${LOCAL}/citizenrun_standin`;
    expect(await main(['--database-url', url, '--out', OUT], deps)).toBe(2);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('--database-url');
    expect(errors[0]).not.toContain(LOCAL);
  });
});
