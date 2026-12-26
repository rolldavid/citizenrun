import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CATEGORY_CURSOR_KEY,
  CategoryCursorSchema,
  PassCells,
  categoryPartialsKey,
  listPartialCommittees,
  mergePartials,
  readCategoryCursor,
  readPartials,
  supersededFiles,
  writePartials,
} from './partials.ts';
import type { PartialLine } from './partials.ts';

const SORTS: ReadonlyMap<string, number> = new Map([
  ['naics-52', 100],
  ['naics-5411', 200],
  ['st-retired', 900],
]);
const BULK = 'bulk:2026-12-14';
const CMTE = 'C99999001';

function cell(
  source: string,
  fileNum: number,
  code: string | null,
  cents: number,
  bound: number,
  method: 'rule' | 'model' | null = 'rule',
): PartialLine {
  return {
    kind: 'cell',
    source,
    file_num: fileNum,
    code,
    cents,
    rule_cents: method === 'rule' ? cents : 0,
    model_cents: method === 'model' ? cents : 0,
    bound,
  };
}

function filing(
  source: string,
  fileNum: number,
  bound: number,
  opts: { amends?: number; from?: string; through?: string } = {},
): PartialLine {
  return {
    kind: 'filing',
    source,
    file_num: fileNum,
    bound,
    amends: opts.amends ?? null,
    coverage_from: opts.from ?? null,
    coverage_through: opts.through ?? null,
  };
}

/** A bulk edition over two files, each with fewer than five contributors per category, but five over the cycle. */
function bulkLines(): PartialLine[] {
  return [
    filing(BULK, 1001, 3),
    cell(BULK, 1001, 'naics-52', 30_000, 3),
    filing(BULK, 1002, 2),
    cell(BULK, 1002, 'naics-52', 20_000, 2),
    { kind: 'cycle', source: BULK, code: 'naics-52', bound: 5 },
    { kind: 'subject', source: BULK, bound: 5 },
  ];
}

describe('mergePartials', () => {
  it('the bulk cycle bound stands while its files are live', () => {
    const merged = mergePartials(bulkLines(), { sorts: SORTS });
    expect(merged.cells).toEqual({
      subjectBound: 5,
      cells: [{ code: 'naics-52', sort: 100, cents: 50_000, bound: 5 }],
      notClassified: { cents: 0, bound: 0 },
      baseCents: 50_000,
    });
    expect(merged.methodCents).toEqual({ rule: 50_000, model: 0, none: 0 });
  });

  it('a superseded file drops the cycle bound to per-filing bounds', () => {
    // File 1001 is amended by electronic filing 1003, which holds two contributors.
    const lines = [
      ...bulkLines(),
      filing('efile:1003', 1003, 2, { amends: 1001 }),
      cell('efile:1003', 1003, 'naics-52', 25_000, 2),
    ];
    const merged = mergePartials(lines, { sorts: SORTS });
    expect(merged.cells.subjectBound).toBe(2);
    expect(merged.cells.cells).toEqual([{ code: 'naics-52', sort: 100, cents: 45_000, bound: 2 }]);
    // The same, when only the filings log knows of the amendment.
    const byLog = mergePartials(bulkLines(), { sorts: SORTS, superseded: new Set([1002]) });
    expect(byLog.cells.cells).toEqual([{ code: 'naics-52', sort: 100, cents: 30_000, bound: 3 }]);
    expect(byLog.cells.subjectBound).toBe(3);
  });

  it('cents never count a file twice', () => {
    // An electronic filing read before the bulk edition covered it, then the edition: the bulk
    // lines count; and two electronic filings for one coverage period: the later counts.
    const lines = [
      ...bulkLines(),
      filing('efile:1002', 1002, 2),
      cell('efile:1002', 1002, 'naics-52', 20_000, 2),
      filing('efile:2001', 2001, 1, { from: '2026-07-01', through: '2026-09-30' }),
      cell('efile:2001', 2001, 'naics-5411', 10_000, 1),
      filing('efile:2002', 2002, 1, { from: '2026-07-01', through: '2026-09-30' }),
      cell('efile:2002', 2002, 'naics-5411', 12_000, 1),
    ];
    const merged = mergePartials(lines, { sorts: SORTS });
    expect(merged.cells.cells).toEqual([
      { code: 'naics-52', sort: 100, cents: 50_000, bound: 5 },
      { code: 'naics-5411', sort: 200, cents: 12_000, bound: 1 },
    ]);
    expect(merged.cells.baseCents).toBe(62_000);
  });

  it('only the newest bulk edition counts', () => {
    const older = 'bulk:2026-11-01';
    const lines = [...bulkLines(), filing(older, 900, 1), cell(older, 900, 'naics-52', 99_900, 1)];
    expect(mergePartials(lines, { sorts: SORTS }).cells.baseCents).toBe(50_000);
  });

  it('not classified, unknown codes and negative sums', () => {
    const merged = mergePartials(
      [
        filing('efile:3001', 3001, 4),
        cell('efile:3001', 3001, null, 7_000, 2, null),
        cell('efile:3001', 3001, 'naics-99', 1_000, 1, 'model'),
        cell('efile:3001', 3001, 'st-retired', -500, 1),
        cell('efile:3001', 3001, 'naics-5411', 4_000, 2, 'model'),
      ],
      { sorts: SORTS },
    );
    expect(merged.cells).toEqual({
      subjectBound: 4,
      cells: [
        { code: 'naics-5411', sort: 200, cents: 4_000, bound: 2 },
        { code: 'st-retired', sort: 900, cents: 0, bound: 1 },
      ],
      notClassified: { cents: 8_000, bound: 2 },
      baseCents: 12_000,
    });
    expect(merged.unknownCodeLines).toBe(1);
    expect(merged.flooredCells).toBe(1);
    expect(merged.methodCents).toEqual({ rule: 0, model: 4_000, none: 8_000 });
  });
});

describe('supersededFiles', () => {
  it('an amendment and a later filing for the same period supersede', () => {
    expect(
      [
        ...supersededFiles([
          filing('efile:5', 5, 1, { amends: 3 }),
          filing('efile:7', 7, 1, { from: '2026-01-01', through: '2026-03-31' }),
          filing('efile:9', 9, 1, { from: '2026-01-01', through: '2026-03-31' }),
          filing(BULK, 11, 1, { amends: 2 }),
        ]),
      ].sort((a, b) => a - b),
    ).toEqual([3, 7]);
  });
});

describe('PassCells and the stored partials', () => {
  it('counts distinct contributors up to five and writes no contributor', async () => {
    const cells = new PassCells(BULK);
    for (const contributor of [11, 11, 12, 13, 14, 15, 16]) {
      cells.add(CMTE, 1001, 'naics-52', 'rule', 100, contributor);
    }
    cells.add(CMTE, 1002, null, null, 50, 11);
    const lines = cells.linesFor(CMTE);
    expect(lines).toEqual([
      { kind: 'subject', source: BULK, bound: 5 },
      { kind: 'cycle', source: BULK, code: null, bound: 1 },
      { kind: 'cycle', source: BULK, code: 'naics-52', bound: 5 },
      filing(BULK, 1001, 5),
      filing(BULK, 1002, 1),
      { ...cell(BULK, 1001, 'naics-52', 700, 5) },
      cell(BULK, 1002, null, 50, 1, null),
    ]);
    const bucket = createMemoryBucket();
    await writePartials(bucket, 2026, CMTE, lines);
    expect(await readPartials(bucket, 2026, CMTE)).toEqual(lines);
    expect(await listPartialCommittees(bucket, 2026)).toEqual([CMTE]);
    expect(bucket.keys()).toEqual([categoryPartialsKey(2026, CMTE)]);
    await writePartials(bucket, 2026, CMTE, []);
    expect(bucket.keys()).toEqual([]);
  });

  it('keys refuse what is not a committee id or a cycle', () => {
    expect(() => categoryPartialsKey(2026, '../x')).toThrow(RangeError);
    expect(() => categoryPartialsKey(2025, CMTE)).toThrow(RangeError);
    expect(categoryPartialsKey(2026, CMTE)).toBe(
      'funding-private/categories/partials/2026/C99999001.ndjson.gz',
    );
  });

  it('CategoryCursorSchema accepts both legacy cursors and cursors with content_length and rule_version', async () => {
    const bucket = createMemoryBucket();
    const base2024 = {
      last_modified: 'Mon, 14 Dec 2026 06:00:00 GMT',
      edition: '2026-12-14',
      streamed_at: '2026-12-15T13:07:00.000Z',
      file_numbers: [1001],
    };
    const legacy: import('./partials.ts').CategoryCursor = {
      version: 1,
      rss: { last_file_number: null, read_at: null },
      pending: [],
      indiv: {
        '2024': base2024,
      },
    };
    await bucket.putJson(CATEGORY_CURSOR_KEY, legacy, CategoryCursorSchema);
    expect(await readCategoryCursor(bucket)).toEqual(legacy);

    const upgraded: import('./partials.ts').CategoryCursor = {
      ...legacy,
      indiv: {
        '2024': {
          ...base2024,
          content_length: 2_500_000_000,
          rule_version: '0123456789abcdef',
        },
        '2022': {
          ...base2024,
          content_length: null,
          rule_version: '0123456789abcdef',
        },
      },
    };
    await bucket.putJson(CATEGORY_CURSOR_KEY, upgraded, CategoryCursorSchema);
    expect(await readCategoryCursor(bucket)).toEqual(upgraded);
  });
});
