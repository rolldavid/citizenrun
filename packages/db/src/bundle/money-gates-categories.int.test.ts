import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DONOR_CATEGORIES_REVISION, civicId, newId } from '@citizenrun/shared';
import { categoryBreakdownKey } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import {
  FIXTURE_CHECKED_AT,
  FIXTURE_GIVER,
  baseMoneyRows,
  buildMoneyFixture,
} from './__fixtures__/money/build.ts';
import type { MoneyFixtureRows } from './__fixtures__/money/build.ts';
import {
  MONEY_LOAD_NOW,
  firstFailedGate,
  insertLoadingMoneyBundle,
  insertMoneyWorld,
  loadMoneyFixture,
} from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld } from './__fixtures__/money/world.ts';
import type { MoneyLoadResult } from './load-money.ts';
import { STATE_LOBBYING_REVISION } from '@citizenrun/shared';
import { moneyGate16 } from './money-gates.ts';

// T-donor_categories and T-money_category_breakdowns through PIPE-money-loader and money_gate_16
// (D-946): a fixture scheme of four made-up rows, the fixture world's people and committee, and
// fixture amounts; no real contributor, committee or scheme text.

const VERSION = 'fixture-1';
const URL = 'https://www.fec.gov/data/receipts/individual-contributions/';
const CATEGORY_URL = 'https://www.census.gov/naics/';
const GIVER = `fec:${FIXTURE_GIVER}`;

function category(
  code: string,
  kind: string,
  sort: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    code,
    kind,
    name: `Fixture category ${String(sort)}`,
    sort,
    basis_source: 'census-naics-2022',
    basis_code: code.replace(/^[a-z]+-/, ''),
    basis_url: CATEGORY_URL,
    scheme_version: VERSION,
    ...overrides,
  };
}

const SCHEME = (): Record<string, unknown>[] => [
  category('naics-11', 'industry', 10),
  category('naics-52', 'industry', 20),
  category('ig-labor', 'interest_group', 30),
  category('st-retired', 'status', 40),
];

type Subject = { kind: 'person' | 'committee'; key: string };

/** A 2026 federal breakdown of `subject`; `overrides` replaces any field. */
function breakdown(
  subject: Subject,
  givers: 'individuals' | 'committees',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const scope = (overrides.scope as string | undefined) ?? 'federal';
  const cycle = (overrides.cycle as number | undefined) ?? 2026;
  return {
    source_key: categoryBreakdownKey(scope, cycle, subject.kind, subject.key, givers),
    scope,
    cycle,
    subject_kind: subject.kind,
    person_key: subject.kind === 'person' ? subject.key : null,
    entity_key: subject.kind === 'committee' ? subject.key : null,
    givers,
    withheld: null,
    base_cents: 1_250,
    lines: [
      { code: 'naics-11', cents: 600 },
      { code: 'naics-52', cents: 300 },
    ],
    smaller_cents: 250,
    smaller_includes_not_classified: false,
    not_classified_cents: 100,
    agreement: 'no_second_source',
    second_source_cents: null,
    scheme_version: VERSION,
    source_url: URL,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;
let second = 0;
let personA: Subject;
const committee: Subject = { kind: 'committee', key: GIVER };

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-categories-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
  personA = { kind: 'person', key: world.personA };
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function nextVersion(): string {
  second += 1;
  return `20260601T1300${String(second % 60).padStart(2, '0')}Z-money`;
}

/** The four rows a good bundle carries: a person's two giver kinds, a committee's, a withheld period. */
function goodBreakdowns(): Record<string, unknown>[] {
  return [
    breakdown(personA, 'individuals'),
    breakdown(personA, 'committees', {
      base_cents: 500,
      lines: [{ code: 'ig-labor', cents: 500 }],
      smaller_cents: null,
      not_classified_cents: 0,
      agreement: 'agrees',
      second_source_cents: 505,
    }),
    breakdown(committee, 'individuals', {
      base_cents: 400,
      lines: [{ code: 'st-retired', cents: 400 }],
      smaller_cents: null,
      not_classified_cents: 0,
    }),
    breakdown(personA, 'individuals', {
      cycle: 2024,
      withheld: 'few_contributors',
      base_cents: null,
      lines: [],
      smaller_cents: null,
      not_classified_cents: null,
    }),
  ];
}

/** The base bundle with the two category files (a file is left out when null), at `revision`. */
async function load(
  categories: Record<string, unknown>[] | null,
  breakdowns: Record<string, unknown>[] | null,
  opts: { revision?: number; change?: (rows: MoneyFixtureRows) => void } = {},
): Promise<MoneyLoadResult> {
  const rows: MoneyFixtureRows = { ...structuredClone(baseMoneyRows(world)) };
  if (categories !== null) {
    rows.donor_categories = categories;
  }
  if (breakdowns !== null) {
    rows.money_category_breakdowns = breakdowns;
  }
  opts.change?.(rows);
  const { result } = await loadMoneyFixture(
    db,
    dir,
    {
      rows,
      options: {
        version: nextVersion(),
        schemaRevision: opts.revision ?? DONOR_CATEGORIES_REVISION,
      },
    },
    { enqueue },
  );
  return result;
}

type StoredBreakdown = {
  source_key: string;
  person_id: string | null;
  entity_id: string | null;
  lines: unknown;
  base_cents: number | null;
  smaller_includes_not_classified: boolean;
};

async function storedBreakdowns(): Promise<StoredBreakdown[]> {
  return db.execute<StoredBreakdown>(
    sql`select source_key, person_id, entity_id, lines, base_cents::float8 as base_cents,
               smaller_includes_not_classified
        from money_category_breakdowns order by source_key`,
    'objects',
  );
}

async function storedCategories(): Promise<{ code: string; sort: number }[]> {
  return db.execute<{ code: string; sort: number }>(
    sql`select code, sort from donor_categories order by sort`,
    'objects',
  );
}

function gateDetail(result: MoneyLoadResult, name: string): string | null {
  return result.stats.gates.find((gate) => gate.name === name)?.detail ?? null;
}

/** Loads one bundle that must fail money_gate_16 with `clause`; nothing is written. */
async function expectGate16(
  clause: string,
  categories: Record<string, unknown>[],
  breakdowns: Record<string, unknown>[],
): Promise<void> {
  const result = await load(categories, breakdowns);
  expect(result.status).toBe('rejected');
  expect(firstFailedGate(result)).toBe('money_gate_16');
  const detail = gateDetail(result, 'money_gate_16') ?? '';
  expect(detail).toContain(clause);
  // A person key never reaches the detail: a `filing:` key holds a name.
  expect(detail).not.toContain(world.personA);
  expect(await storedBreakdowns()).toEqual([]);
}

describe('category breakdowns in the money load', () => {
  it('a good bundle loads, and a second load deletes a row and a code the file dropped', async () => {
    const first = await load(SCHEME(), goodBreakdowns(), {
      change: (rows) => {
        const [scope] = rows.money_scopes ?? [];
        if (scope !== undefined) {
          scope.category_split = [
            {
              cycle: 2026,
              givers: 'individuals',
              rule_bp: 7_000,
              model_bp: 0,
              review_bp: 0,
              filed_code_bp: 0,
              not_classified_bp: 3_000,
            },
          ];
        }
      },
    });
    expect(firstFailedGate(first)).toBeNull();
    expect(first.status).toBe('loaded');
    expect(first.stats.gates.find((gate) => gate.name === 'money_gate_16')).toEqual({
      name: 'money_gate_16',
      passed: true,
      detail: null,
    });
    expect(first.stats.counts.money_category_breakdowns).toEqual({
      rows: 4,
      inserted: 4,
      updated: 0,
      retired: 0,
    });
    expect(first.stats.counts.donor_categories).toEqual({
      rows: 4,
      inserted: 4,
      updated: 0,
      retired: 0,
    });
    const personKey = categoryBreakdownKey('federal', 2026, 'person', world.personA, 'individuals');
    const stored = await storedBreakdowns();
    expect(stored).toHaveLength(4);
    expect(stored.find((row) => row.source_key === personKey)).toEqual({
      source_key: personKey,
      person_id: world.personAId,
      entity_id: null,
      lines: [
        { code: 'naics-11', cents: 600 },
        { code: 'naics-52', cents: 300 },
      ],
      base_cents: 1_250,
      smaller_includes_not_classified: false,
    });
    const committeeKey = categoryBreakdownKey('federal', 2026, 'committee', GIVER, 'individuals');
    expect(stored.find((row) => row.source_key === committeeKey)?.entity_id).toBe(
      civicId('donor_entities', GIVER),
    );
    const [ids] = await db.execute<{ id: string }>(
      sql`select id from money_category_breakdowns where source_key = ${personKey}`,
      'objects',
    );
    expect(ids?.id).toBe(civicId('money_category_breakdowns', personKey));
    const [split] = await db.execute<{ category_split: unknown }>(
      sql`select category_split from money_scopes where scope = 'federal'`,
      'objects',
    );
    expect(split?.category_split).toEqual([
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 7_000,
        model_bp: 0,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 3_000,
      },
    ]);
    expect(await storedCategories()).toEqual([
      { code: 'naics-11', sort: 10 },
      { code: 'naics-52', sort: 20 },
      { code: 'ig-labor', sort: 30 },
      { code: 'st-retired', sort: 40 },
    ]);

    // The second bundle drops a breakdown and the status code, and swaps two sorts.
    const next = await load(
      [
        category('naics-11', 'industry', 20),
        category('naics-52', 'industry', 10),
        category('ig-labor', 'interest_group', 30),
      ],
      [
        breakdown(personA, 'individuals', {
          lines: [
            { code: 'naics-52', cents: 300 },
            { code: 'naics-11', cents: 600 },
          ],
        }),
      ],
    );
    expect(firstFailedGate(next)).toBeNull();
    expect(next.status).toBe('loaded');
    expect(next.stats.counts.money_category_breakdowns).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 3,
    });
    expect(next.stats.counts.donor_categories).toEqual({
      rows: 3,
      inserted: 0,
      updated: 2,
      retired: 1,
    });
    expect((await storedBreakdowns()).map((row) => row.source_key)).toEqual([personKey]);
    expect(await storedCategories()).toEqual([
      { code: 'naics-52', sort: 10 },
      { code: 'naics-11', sort: 20 },
      { code: 'ig-labor', sort: 30 },
    ]);
    const [scope] = await db.execute<{ category_split: unknown }>(
      sql`select category_split from money_scopes where scope = 'federal'`,
      'objects',
    );
    expect(scope?.category_split).toBeNull();

    // The same content again writes nothing.
    const again = await load(
      [
        category('naics-11', 'industry', 20),
        category('naics-52', 'industry', 10),
        category('ig-labor', 'interest_group', 30),
      ],
      [
        breakdown(personA, 'individuals', {
          lines: [
            { code: 'naics-52', cents: 300 },
            { code: 'naics-11', cents: 600 },
          ],
        }),
      ],
    );
    expect(again.stats.counts.money_category_breakdowns).toEqual({
      rows: 1,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
    expect(again.stats.counts.donor_categories).toEqual({
      rows: 3,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
  });

  it('a pending person key is skipped and counted', async () => {
    const pending = 'filing:ZZ|fixture-src|2026-11-03|fixture office|Fixture Member 1';
    const result = await load(SCHEME(), [
      breakdown(personA, 'individuals'),
      breakdown({ kind: 'person', key: pending }, 'individuals'),
    ]);
    expect(result.status).toBe('loaded');
    expect(result.stats.pending_filings).toBe(1);
    expect((await storedBreakdowns()).map((row) => row.person_id)).toEqual([world.personAId]);
  });

  it('a bundle of the previous revision leaves the tables untouched and may not list the files', async () => {
    expect((await load(SCHEME(), goodBreakdowns())).status).toBe('loaded');
    const before = await storedBreakdowns();
    const previous = DONOR_CATEGORIES_REVISION - 1;
    expect(previous).toBeGreaterThanOrEqual(STATE_LOBBYING_REVISION);
    const older = await load(null, null, { revision: previous });
    expect(firstFailedGate(older)).toBeNull();
    expect(older.status).toBe('loaded');
    expect(older.stats.counts.money_category_breakdowns).toBeUndefined();
    expect(await storedBreakdowns()).toEqual(before);
    expect(await storedCategories()).toHaveLength(4);

    const listed = await load(SCHEME(), null, { revision: previous });
    expect(listed.status).toBe('rejected');
    expect(firstFailedGate(listed)).toBe('schema_valid');
    expect(gateDetail(listed, 'schema_valid')).toBe('donor_categories');
  });

  it('a row that breaks its schema fails schema_valid at staging', async () => {
    const result = await load(SCHEME(), [
      breakdown(personA, 'individuals', { employer: 'FIXTURE EMPLOYER 1' }),
    ]);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
    expect(gateDetail(result, 'schema_valid')).toBe('1 failing rows: money_category_breakdowns:1');
  });
});

describe('money_gate_16 refuses one bundle per clause', () => {
  it('a repeated source_key', async () => {
    await expectGate16('source_key is not unique', SCHEME(), [
      breakdown(personA, 'individuals'),
      breakdown(personA, 'individuals'),
    ]);
  });

  it('a source_key that is not the key of its fields', async () => {
    await expectGate16('source_key is not categoryBreakdownKey of the row', SCHEME(), [
      breakdown(personA, 'individuals', {
        source_key: categoryBreakdownKey('federal', 2024, 'person', world.personA, 'individuals'),
      }),
    ]);
  });

  it('a person key that does not resolve', async () => {
    await expectGate16('person_key does not resolve', SCHEME(), [
      breakdown({ kind: 'person', key: 'zz-no-such-person' }, 'individuals'),
    ]);
  });

  it('an entity key that names no staged entity', async () => {
    await expectGate16('entity_key names no donor_entities row of the bundle', SCHEME(), [
      breakdown({ kind: 'committee', key: 'fec:C99999999' }, 'committees'),
    ]);
  });

  it('a line code that is not a staged category', async () => {
    await expectGate16('a line code is not a staged donor category', SCHEME(), [
      breakdown(personA, 'individuals', {
        lines: [
          { code: 'naics-11', cents: 600 },
          { code: 'naics-21', cents: 300 },
        ],
      }),
    ]);
  });

  it('lines out of the scheme order, and a code twice', async () => {
    await expectGate16('lines are not in sort order, each code once', SCHEME(), [
      breakdown(personA, 'individuals', {
        lines: [
          { code: 'naics-52', cents: 300 },
          { code: 'naics-11', cents: 600 },
        ],
      }),
    ]);
    await expectGate16('lines are not in sort order, each code once', SCHEME(), [
      breakdown(personA, 'individuals', {
        lines: [
          { code: 'naics-11', cents: 600 },
          { code: 'naics-11', cents: 300 },
        ],
      }),
    ]);
  });

  it('a sum that is not the base', async () => {
    await expectGate16('lines, smaller and not classified do not sum to base_cents', SCHEME(), [
      breakdown(personA, 'individuals', { base_cents: 1_251 }),
    ]);
  });

  it('a committees row with a status code', async () => {
    await expectGate16('a committees row has a status code', SCHEME(), [
      breakdown(personA, 'committees', {
        base_cents: 400,
        lines: [{ code: 'st-retired', cents: 400 }],
        smaller_cents: null,
        not_classified_cents: 0,
      }),
    ]);
  });

  it('an agreement the figures do not give', async () => {
    await expectGate16('agreement is not what base_cents and second_source_cents give', SCHEME(), [
      breakdown(personA, 'individuals', { agreement: 'agrees', second_source_cents: 2_000 }),
    ]);
    await expectGate16('agreement is not what base_cents and second_source_cents give', SCHEME(), [
      breakdown(personA, 'individuals', { agreement: 'conflict', second_source_cents: 1_250 }),
    ]);
  });

  it('a scheme version that is not the staged one, or staged versions that differ', async () => {
    await expectGate16(
      'scheme_version is not the one version of the staged donor categories',
      SCHEME(),
      [breakdown(personA, 'individuals', { scheme_version: 'fixture-2' })],
    );
    await expectGate16(
      'scheme_version differs from the first category',
      [
        ...SCHEME().slice(0, 3),
        category('st-retired', 'status', 40, { scheme_version: 'fixture-2' }),
      ],
      [breakdown(personA, 'individuals')],
    );
  });

  it('a category whose sort repeats', async () => {
    await expectGate16(
      'sort is not unique',
      [...SCHEME().slice(0, 3), category('st-retired', 'status', 30)],
      [breakdown(personA, 'individuals')],
    );
  });

  it('a string that looks personal', async () => {
    await expectGate16(
      'a string field looks personal',
      [
        ...SCHEME().slice(0, 3),
        category('st-retired', 'status', 40, { name: 'fixture@example.test' }),
      ],
      [breakdown(personA, 'individuals')],
    );
  });

  it('a staged row that does not parse', async () => {
    // Staging refuses such a line first; the gate re-parses what it reads all the same.
    const bundleId = await insertLoadingMoneyBundle(db, nextVersion());
    const row = breakdown(personA, 'individuals', { lines: 'not lines' });
    await db.execute(
      sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
          values (${bundleId}::uuid, 'money', 'money_category_breakdowns', '', 1, ${newId()}::uuid,
                  ${String(row.source_key)}, ${JSON.stringify(row)}::jsonb)`,
    );
    const result = await moneyGate16({
      db,
      bundleId,
      manifest: buildMoneyFixture({}).manifest,
      now: MONEY_LOAD_NOW,
      persons: new Map([[world.personA, world.personAId]]),
    });
    expect(result).toEqual({
      name: 'money_gate_16',
      passed: false,
      detail:
        '1 failing rows: money_category_breakdowns:1; first money_category_breakdowns:1 row does not parse',
      failures: [{ file: 'money_category_breakdowns', line: 1 }],
    });
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
  });
});
