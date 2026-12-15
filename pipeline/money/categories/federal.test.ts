import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { FilingLogEntry } from '../types.ts';
import { fixtureRun } from './__fixtures__/federal/zz-federal.fixtures.ts';
import { federalCells, supersededByLog } from './federal.ts';
import { writePartials } from './partials.ts';
import type { PartialLine } from './partials.ts';

const CAMPAIGN = 'C99999101';
const PAC = 'C99999201';

let files: CategoryFiles;

beforeAll(async () => {
  files = await loadCategoryFiles();
});

function sortOf(code: string): number {
  const found = files.scheme.categories.find((category) => category.code === code);
  if (found === undefined) throw new Error(`the scheme has no ${code}`);
  return found.sort;
}

function lines(
  source: string,
  fileNum: number,
  cells: readonly [string | null, number, number, 'rule' | 'model' | null][],
): PartialLine[] {
  return [
    {
      kind: 'filing',
      source,
      file_num: fileNum,
      bound: Math.max(...cells.map((cell) => cell[2])),
      amends: null,
      coverage_from: null,
      coverage_through: null,
    },
    ...cells.map(([code, cents, bound, method]): PartialLine => ({
      kind: 'cell',
      source,
      file_num: fileNum,
      code,
      cents,
      rule_cents: method === 'rule' ? cents : 0,
      model_cents: method === 'model' ? cents : 0,
      bound,
    })),
  ];
}

function logEntry(fileNumber: number, committeeId: string): FilingLogEntry {
  return {
    committeeId,
    fileNumber,
    form: 'F3XN',
    reportType: 'Q3',
    coverageFrom: '2026-07-01',
    coverageThrough: '2026-09-30',
    filedOn: '2026-10-15',
    seenAt: '2026-10-15T12:00:00.000Z',
  };
}

describe('federalCells', () => {
  it('merges each committee and sums the scope by method', async () => {
    const bucket = createMemoryBucket();
    await writePartials(bucket, 2026, CAMPAIGN, [
      ...lines('efile:2000001', 2_000_001, [
        ['naics-5411', 50_000, 5, 'rule'],
        [null, 7_000, 3, null],
      ]),
    ]);
    await writePartials(bucket, 2026, PAC, [
      ...lines('efile:2000010', 2_000_010, [['st-retired', 9_000, 2, 'rule']]),
      ...lines('efile:2000011', 2_000_011, [['naics-52', 4_000, 1, 'model']]),
    ]);
    const { ctx } = await fixtureRun(bucket, {});
    const result = await federalCells(ctx, 2026, {
      files,
      // The log shows 2000011 superseded by a later filing for the same period.
      filingsLog: [logEntry(2_000_011, PAC), logEntry(2_000_012, PAC)],
    });
    expect([...result.committees.keys()]).toEqual([CAMPAIGN, PAC]);
    expect(result.committees.get(CAMPAIGN)).toEqual({
      subjectBound: 5,
      cells: [{ code: 'naics-5411', sort: sortOf('naics-5411'), cents: 50_000, bound: 5 }],
      notClassified: { cents: 7_000, bound: 3 },
      baseCents: 57_000,
    });
    expect(result.committees.get(PAC)).toEqual({
      subjectBound: 2,
      cells: [{ code: 'st-retired', sort: sortOf('st-retired'), cents: 9_000, bound: 2 }],
      notClassified: { cents: 0, bound: 0 },
      baseCents: 9_000,
    });
    expect(result.methodCents).toEqual({ rule: 59_000, model: 0, none: 7_000 });
    expect(result.counts.supersededByLog).toBe(1);
  });

  it('a cycle with no partials has no committee', async () => {
    const { ctx } = await fixtureRun(createMemoryBucket(), {});
    const result = await federalCells(ctx, 2024, { files, filingsLog: [] });
    expect(result.committees.size).toBe(0);
    expect(result.methodCents).toEqual({ rule: 0, model: 0, none: 0 });
  });
});

describe('supersededByLog', () => {
  it('keeps the highest file number of each committee and coverage period', () => {
    const superseded = supersededByLog([
      logEntry(10, CAMPAIGN),
      logEntry(12, CAMPAIGN),
      logEntry(11, CAMPAIGN),
      logEntry(20, PAC),
      { ...logEntry(30, PAC), coverageFrom: null },
    ]);
    expect([...(superseded.get(CAMPAIGN) ?? [])].sort((a, b) => a - b)).toEqual([10, 11]);
    expect(superseded.has(PAC)).toBe(false);
  });
});
