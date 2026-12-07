import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { DataFileError } from '../../lib/yaml.ts';
import { STATE_STATISTICS_READERS } from './index.ts';
import { STATE_STATISTICS_FILE, StateStatisticsFileSchema, loadStateStatistics } from './schema.ts';

const ENTRY = {
  id: 'zz-registration-stats',
  state: 'ZZ',
  list_format: 'xlsx_file',
  sheet: 'Fixture Sheet',
  levels: [
    {
      level: 'county',
      label_column: 'County',
      count_column: 'Total',
      active_column: 'Active',
      filter: { column: 'Level', value: 'County' },
    },
    {
      level: 'sldl',
      label_column: 'District',
      count_column: 'Total',
      active_column: null,
      filter: null,
    },
  ],
  as_of: { kind: 'url_date', pattern: '(\\d{4}-\\d{2}-\\d{2})' },
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'registration-schema-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('StateStatisticsFileSchema', () => {
  it('accepts an entry with two levels and each kind of as-of rule', () => {
    expect(StateStatisticsFileSchema.safeParse({ states: [ENTRY] }).success).toBe(true);
    for (const as_of of [
      { kind: 'column', column: 'As Of' },
      { kind: 'url_date', pattern: '(\\d{8})' },
      { kind: 'page_text', pattern: 'as of (\\w+ \\d+, \\d{4})' },
    ]) {
      expect(StateStatisticsFileSchema.safeParse({ states: [{ ...ENTRY, as_of }] }).success).toBe(
        true,
      );
    }
  });

  it('refuses an unknown key, an unknown level, no level or more than four', () => {
    const bad = [
      { ...ENTRY, url: 'https://example.test/zz' },
      { ...ENTRY, levels: [{ ...ENTRY.levels[0], level: 'precinct' }] },
      { ...ENTRY, levels: [] },
      { ...ENTRY, levels: [...ENTRY.levels, ...ENTRY.levels, ...ENTRY.levels] },
      { ...ENTRY, list_format: 'pdf' },
      { ...ENTRY, state: 'zz' },
      { ...ENTRY, as_of: { kind: 'column', pattern: 'x' } },
    ];
    for (const entry of bad) {
      expect(StateStatisticsFileSchema.safeParse({ states: [entry] }).success).toBe(false);
    }
  });

  it('refuses more than 51 entries', () => {
    const states = Array.from({ length: 52 }, (_, i) => ({ ...ENTRY, id: `zz-${String(i)}` }));
    expect(StateStatisticsFileSchema.safeParse({ states }).success).toBe(false);
  });
});

describe("StateStatisticsFileSchema, the reader's further fields", () => {
  const LINK = '/stats_(?<yyyy>\\d{4})_(?<mm>\\d{2})\\.csv$';

  it('accepts a listing or template source, per-level sheets, patterns and aggregation', () => {
    const levels = [
      { ...ENTRY.levels[0], sheet: 'By County', label_pattern: '^(\\d{3}) ', aggregate: 'sum' },
      { ...ENTRY.levels[1], sheet: null, aggregate: 'repeated', link_pattern: LINK },
    ];
    for (const entry of [
      { ...ENTRY, source: { kind: 'listing', link_pattern: LINK }, levels },
      {
        ...ENTRY,
        source: { kind: 'listing', page: 'https://example.test/zz/', link_pattern: LINK },
      },
      {
        ...ENTRY,
        source: { kind: 'template', template: 'https://example.test/{yyyy}/{mm}-{Month}.xlsx' },
      },
    ]) {
      expect(StateStatisticsFileSchema.safeParse({ states: [entry] }).success).toBe(true);
    }
  });

  it('refuses a level link pattern without a listing, an unnamed year, a bad placeholder or regex', () => {
    const bad = [
      { ...ENTRY, levels: [{ ...ENTRY.levels[0], link_pattern: LINK }] },
      { ...ENTRY, source: { kind: 'listing', link_pattern: '/stats_(\\d{4})\\.csv$' } },
      { ...ENTRY, source: { kind: 'listing', page: 'http://example.test/', link_pattern: LINK } },
      { ...ENTRY, source: { kind: 'template', template: 'https://example.test/{dd}.xlsx' } },
      { ...ENTRY, source: { kind: 'template', template: 'http://example.test/{yyyy}.xlsx' } },
      { ...ENTRY, levels: [{ ...ENTRY.levels[0], label_pattern: '(' }] },
      { ...ENTRY, levels: [{ ...ENTRY.levels[0], aggregate: 'max' }] },
      { ...ENTRY, as_of: { kind: 'url_date', pattern: '\\d{8}' } },
      { ...ENTRY, as_of: { kind: 'page_text', pattern: '[' } },
    ];
    for (const entry of bad) {
      expect(
        StateStatisticsFileSchema.safeParse({ states: [entry] }).success,
        JSON.stringify(entry),
      ).toBe(false);
    }
  });
});

describe('loadStateStatistics', () => {
  it('an absent file is an empty list', async () => {
    expect(await loadStateStatistics(dir)).toEqual({ states: [] });
  });

  it('reads a valid file and names the line of a problem', async () => {
    await mkdir(join(dir, 'registration'));
    const path = join(dir, STATE_STATISTICS_FILE);
    await writeFile(
      path,
      [
        'states:',
        '  - id: zz-registration-stats',
        '    state: ZZ',
        '    list_format: csv_file',
        '    sheet: null',
        '    levels:',
        '      - { level: county, label_column: County, count_column: Total, active_column: null, filter: null }',
        '    as_of: { kind: column, column: Date }',
        '',
      ].join('\n'),
    );
    const read = await loadStateStatistics(dir);
    expect(read.states.map((entry) => [entry.id, entry.state, entry.levels.length])).toEqual([
      ['zz-registration-stats', 'ZZ', 1],
    ]);
    await writeFile(path, 'states:\n  - id: zz\n    state: ZZ\n');
    await expect(loadStateStatistics(dir)).rejects.toThrow(DataFileError);
  });

  it("the repository's register, when present, is valid and its readers are its entries", async () => {
    const register = await loadStateStatistics();
    if (!existsSync(join(dataDir(), STATE_STATISTICS_FILE))) {
      expect(register.states).toEqual([]);
    }
    const ids = new Set(register.states.map((entry) => entry.id));
    expect(ids.size).toBe(register.states.length);
    for (const id of Object.keys(STATE_STATISTICS_READERS)) {
      expect(ids.has(id), id).toBe(true);
    }
  });
});
