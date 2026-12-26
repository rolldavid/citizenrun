import { ISSUE_IDS, LOWER48_STATES, MAP_LEGEND, tileOf } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  explainTargets,
  parseExplainArgs,
  preparedExplainText,
  printSqlInputs,
  printSqlText,
  sqlLiteral,
  targetQuery,
} from './tiles-explain.ts';
import { TILE_PERF_GROUPS, TILE_PERF_POINTS, TilesArgsError, buildRecord } from './tiles.ts';
import type { TileRecord } from './tiles.ts';

const FIRST = TILE_PERF_POINTS[0] ?? ([0, 0] as const);

function fixtureRecord(): TileRecord {
  return buildRecord({
    date: '2026-11-30T12:00:00.000Z',
    gitSha: 'c'.repeat(40),
    baseUrl: 'http://localhost:8080',
    device: 'Fixture CPU (darwin arm64)',
    tileVersion: 'abcdef123456',
    areas: ['lower48'],
    groups: TILE_PERF_GROUPS.map((group, g) => ({
      group,
      samples: Array.from({ length: group.size }, (_, i) => ({
        z: group.zooms[i % 2] ?? 9,
        x: 100 + i,
        y: 200 + i,
        status: 200,
        // The slowest sample of group g is its sample g.
        serverMs: i === g ? 90 : 10 + i,
        bytes: 10,
      })),
    })),
    prewarm: {
      version: 'abcdef123456',
      reason: 'score',
      tiles: { offices: { '3': 1, '4': 1 }, mask: { '3': 1, '7': 1 } },
      p95Ms: { offices: { '3': 12, '4': 30, '5': 20 }, mask: { '3': 8, '7': 41 } },
      total: 4,
      durationMs: 100,
    },
    notes: [],
  });
}

describe('explainTargets', () => {
  it('targets', () => {
    const record = fixtureRecord();
    const targets = explainTargets(record, FIRST);
    expect(targets).toHaveLength(12 + 2);
    TILE_PERF_GROUPS.forEach((group, g) => {
      expect(targets[g]).toMatchObject({
        layer: group.layer,
        z: group.zooms[g % 2],
        x: 100 + g,
        y: 200 + g,
      });
    });
    expect(targets[12]).toMatchObject({ layer: 'offices', ...tileOf(FIRST, 4) });
    expect(targets[13]).toMatchObject({ layer: 'mask', ...tileOf(FIRST, 7) });
    expect(explainTargets({ ...record, prewarm: null }, FIRST)).toHaveLength(12);
  });
});

describe('preparedExplainText', () => {
  it('prepared text', () => {
    expect(
      preparedExplainText(1, {
        sql: 'select $1::int, $2::text, $3::text[]',
        params: [3, "o'k", ['a', 'b']],
      }),
    ).toBe(
      [
        'PREPARE t1 AS select $1::int, $2::text, $3::text[];',
        "EXPLAIN (ANALYZE, BUFFERS) EXECUTE t1(3, 'o''k', ARRAY['a','b']::text[]);",
        'DEALLOCATE t1;',
      ].join('\n'),
    );
    expect(sqlLiteral(20037508.342789244)).toBe('20037508.342789244');
    expect(sqlLiteral(null)).toBe('NULL');
    expect(sqlLiteral([])).toBe('ARRAY[]::text[]');
    expect(() => sqlLiteral({ a: 1 })).toThrow(RangeError);
    expect(() => sqlLiteral([1, 2])).toThrow(RangeError);
  });

  it('every parameter of a tile statement becomes a literal', () => {
    const inputs = {
      version: 'abcdef123456',
      issues: ISSUE_IDS,
      now: new Date('2027-03-05T18:00:00.000Z'),
      legend: MAP_LEGEND,
      maskStates: ['NC'],
    };
    for (const layer of ['offices', 'districts-state', 'mask'] as const) {
      const query = targetQuery({ layer, z: 9, x: 143, y: 202, reason: 'fixture' }, inputs);
      const text = preparedExplainText(2, query);
      expect(query.params.length).toBeGreaterThan(0);
      expect(text).toContain(`$${String(query.params.length)}`);
      expect(text).not.toContain(`$${String(query.params.length + 1)}`);
    }
  });
});

describe('print-sql', () => {
  it('print-sql inputs', () => {
    const record = fixtureRecord();
    const inputs = printSqlInputs(record);
    expect(inputs.version).toBe(record.tileVersion);
    expect(inputs.issues).toEqual(ISSUE_IDS);
    expect(inputs.maskStates).toEqual([...LOWER48_STATES].sort());
    expect(LOWER48_STATES).toHaveLength(49);

    const maskTarget = explainTargets(record, FIRST).find((target) => target.layer === 'mask');
    if (maskTarget === undefined) throw new Error('no mask target');
    const query = targetQuery(maskTarget, inputs);
    const text = preparedExplainText(12, query);
    const array = `ARRAY[${[...LOWER48_STATES]
      .sort()
      .map((s) => `'${s}'`)
      .join(',')}]::text[]`;
    expect(text).toContain(array);
    // The mask reads the union stored for the record's version.
    expect(text).toContain(`'${record.tileVersion}'`);

    const file = printSqlText(record, FIRST);
    expect(file.startsWith('begin read only;\n')).toBe(true);
    expect(file.trimEnd().endsWith('rollback;')).toBe(true);
    expect(file.match(/^PREPARE t\d+ AS /gm)).toHaveLength(14);
    expect(file.match(/^DEALLOCATE t\d+;$/gm)).toHaveLength(14);
    expect(file).toContain(array);
    expect(file).toContain(`'${ISSUE_IDS[0]}'`);
  });
});

describe('parseExplainArgs', () => {
  it('refuses a non-local database', () => {
    const local = 'postgres://citizenrun:citizenrun@localhost:5432/citizenrun_standin';
    expect(
      parseExplainArgs(['--record', 'r.json', '--out', 'o.md', '--database-url', local]),
    ).toEqual({
      record: 'r.json',
      out: 'o.md',
      databaseUrl: local,
      printSql: false,
    });
    expect(
      parseExplainArgs([
        '--record',
        'r.json',
        '--out',
        'o.md',
        '--database-url',
        'postgresql://citizenrun:citizenrun@127.0.0.1:55432/citizenrun_standin',
      ]).databaseUrl,
    ).not.toBeNull();
    for (const url of [
      'postgres://u:p@db.example.test:5432/citizenrun_standin',
      'postgres://citizenrun:citizenrun@localhost:5432/citizenrun',
      'postgres://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      'postgres://citizenrun:citizenrun@127.0.0.1:5432/citizenrun_standin_copy',
      'mysql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
    ]) {
      expect(() =>
        parseExplainArgs(['--record', 'r.json', '--out', 'o.md', '--database-url', url]),
      ).toThrow(TilesArgsError);
    }
    expect(parseExplainArgs(['--record', 'r.json', '--out', 'o.sql', '--print-sql']).printSql).toBe(
      true,
    );
    expect(() => parseExplainArgs(['--record', 'r.json', '--out', 'o.sql'])).toThrow(
      TilesArgsError,
    );
    expect(() =>
      parseExplainArgs([
        '--record',
        'r.json',
        '--out',
        'o.sql',
        '--print-sql',
        '--database-url',
        'postgres://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
      ]),
    ).toThrow(TilesArgsError);
    expect(() => parseExplainArgs(['--out', 'o.sql', '--print-sql'])).toThrow(TilesArgsError);
  });
});
