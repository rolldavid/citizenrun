import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATE_LOBBYING_REVISION, civicId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  fixtureEnqueue,
  getTestDb,
  insertDonorEntity,
  insertPerson,
  insertStateLobbyingRow,
} from '../testing/index.ts';
import {
  FIXTURE_CHECKED_AT,
  FIXTURE_GIVER,
  MONEY_FIRST_REVISION,
  baseMoneyRows,
} from './__fixtures__/money/build.ts';
import type { MoneyFixtureRows } from './__fixtures__/money/build.ts';
import { firstFailedGate, insertMoneyWorld, loadMoneyFixture } from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld } from './__fixtures__/money/world.ts';
import type { MoneyLoadResult } from './load-money.ts';
import { MONEY_TOPICS_REVISION } from './load-money-stage.ts';

// T-state_lobbying_rows through PIPE-money-loader and money_gate_15: fixture rows in Washington's
// scope with Fixture-named employers, the fixture committee as the linked entity and the fixture
// world's people; no real lobbying record.

const URL = 'https://data.wa.gov/resource/zz-fixture.json';

/** An employer year of the fixture employer `n`, linked to the fixture giver committee. */
function employerYear(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: `lobby:WA:zz-fixture:employer-${String(n)}`,
    scope: 'WA',
    kind: 'employer_year',
    year: 2025,
    period_from: '2025-01-01',
    period_to: '2025-12-31',
    employer_display_name: `Fixture Employer ${String(n)}`,
    employer_names_as_filed: [`FIXTURE EMPLOYER ${String(n)}`],
    entity_key: `fec:${FIXTURE_GIVER}`,
    person_key: null,
    official_role_text: null,
    compensation_cents: 1_200_000,
    expenses_cents: 30_000,
    amount_cents: null,
    amount_text: null,
    benefit_kind: null,
    cross_check: 'agrees',
    cross_check_cents: 1_230_000,
    source_url: URL,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** An official's employment by the fixture employer `n`. */
function officialEmployment(
  n: number,
  personKey: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return employerYear(n, {
    source_key: `lobby:WA:zz-fixture-l7:official-${String(n)}`,
    kind: 'official_employment',
    period_from: null,
    period_to: null,
    entity_key: null,
    person_key: personKey,
    official_role_text: 'Legislator',
    compensation_cents: null,
    expenses_cents: null,
    amount_cents: 500_000,
    amount_text: '$5,000 per year',
    benefit_kind: 'employment',
    cross_check: 'single_source',
    cross_check_cents: null,
    ...overrides,
  });
}

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;
let second = 0;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-lobbying-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function nextVersion(): string {
  second += 1;
  return `20260601T1200${String(second % 60).padStart(2, '0')}Z-money`;
}

/** The base bundle with `lobbying` as its state_lobbying_rows file (omitted when null), at `revision`. */
async function load(
  lobbying: Record<string, unknown>[] | null,
  revision: number = STATE_LOBBYING_REVISION,
): Promise<MoneyLoadResult> {
  const rows: MoneyFixtureRows = { ...structuredClone(baseMoneyRows(world)) };
  if (lobbying !== null) {
    rows.state_lobbying_rows = lobbying;
  }
  const { result } = await loadMoneyFixture(
    db,
    dir,
    { rows, options: { version: nextVersion(), schemaRevision: revision } },
    { enqueue },
  );
  return result;
}

type Stored = {
  source_key: string;
  kind: string;
  person_id: string | null;
  entity_id: string | null;
  employer_names_as_filed: string[];
  compensation_cents: number | null;
  amount_text: string | null;
};

async function stored(): Promise<Stored[]> {
  return db.execute<Stored>(
    sql`select source_key, kind, person_id, entity_id, employer_names_as_filed,
               compensation_cents::float8 as compensation_cents, amount_text
        from state_lobbying_rows order by source_key`,
    'objects',
  );
}

function gateDetail(result: MoneyLoadResult, name: string): string | null {
  return result.stats.gates.find((gate) => gate.name === name)?.detail ?? null;
}

describe('state lobbying rows in the money load', () => {
  it('state lobbying rows load and are replaced', async () => {
    const first = await load([employerYear(1), officialEmployment(2, world.personA)]);
    expect(firstFailedGate(first)).toBeNull();
    expect(first.status).toBe('loaded');
    expect(first.stats.counts.state_lobbying_rows).toEqual({
      rows: 2,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    expect(first.stats.gates.find((gate) => gate.name === 'money_gate_15')).toEqual({
      name: 'money_gate_15',
      passed: true,
      detail: null,
    });
    const employerKey = 'lobby:WA:zz-fixture:employer-1';
    const officialKey = 'lobby:WA:zz-fixture-l7:official-2';
    expect(await stored()).toEqual([
      {
        source_key: employerKey,
        kind: 'employer_year',
        person_id: null,
        entity_id: civicId('donor_entities', `fec:${FIXTURE_GIVER}`),
        employer_names_as_filed: ['FIXTURE EMPLOYER 1'],
        compensation_cents: 1_200_000,
        amount_text: null,
      },
      {
        source_key: officialKey,
        kind: 'official_employment',
        person_id: world.personAId,
        entity_id: null,
        employer_names_as_filed: ['FIXTURE EMPLOYER 2'],
        compensation_cents: null,
        amount_text: '$5,000 per year',
      },
    ]);
    const [ids] = await db.execute<{ id: string }>(
      sql`select id from state_lobbying_rows where source_key = ${employerKey}`,
      'objects',
    );
    expect(ids?.id).toBe(civicId('state_lobbying_rows', employerKey));

    const next = await load([employerYear(1, { compensation_cents: 1_300_000 })]);
    expect(next.status).toBe('loaded');
    expect(next.stats.counts.state_lobbying_rows).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 1,
    });
    const after = await stored();
    expect(after.map((row) => [row.source_key, row.compensation_cents])).toEqual([
      [employerKey, 1_300_000],
    ]);
  });

  it('a pending person key is skipped and counted', async () => {
    const pending = 'filing:ZZ|fixture-src|2026-11-03|fixture office|Fixture Member 1';
    const result = await load([employerYear(1), officialEmployment(2, pending)]);
    expect(result.status).toBe('loaded');
    expect(result.stats.pending_filings).toBe(1);
    expect((await stored()).map((row) => row.source_key)).toEqual([
      'lobby:WA:zz-fixture:employer-1',
    ]);
  });

  it('a merged person resolves to the survivor', async () => {
    const survivor = await insertPerson(db);
    await db.execute(
      sql`update people set merged_into = ${survivor.id}::uuid where id = ${world.personBId}::uuid`,
    );
    const result = await load([officialEmployment(2, world.personB)]);
    expect(result.status).toBe('loaded');
    expect((await stored()).map((row) => row.person_id)).toEqual([survivor.id]);
  });

  it('money_gate_15 refuses an entity key not in the bundle', async () => {
    const result = await load([employerYear(1, { entity_key: 'state:WA:fixture-employer-9' })]);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('money_gate_15');
    expect(gateDetail(result, 'money_gate_15')).toBe(
      '1 failing rows: state_lobbying_rows:1; first lobby:WA:zz-fixture:employer-1: entity_key names no donor_entities row of the bundle',
    );
    expect(await stored()).toEqual([]);
  });

  it('money_gate_15 refuses a row whose amount_text looks personal', async () => {
    const result = await load([
      employerYear(1),
      officialEmployment(2, world.personA, { amount_text: 'paid through fixture@example.test' }),
    ]);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('money_gate_15');
    expect(gateDetail(result, 'money_gate_15')).toBe(
      '1 failing rows: state_lobbying_rows:2; first lobby:WA:zz-fixture-l7:official-2: a string field looks personal',
    );
    expect(result.stats.gates.find((gate) => gate.name === 'personal_data')?.passed).toBe(false);
  });

  it('money_gate_15 refuses a person key that does not resolve and a scope that is no state', async () => {
    const unknown = await load([officialEmployment(2, 'zz-no-such-person')]);
    expect(unknown.status).toBe('rejected');
    expect(firstFailedGate(unknown)).toBe('money_gate_15');
    expect(gateDetail(unknown, 'money_gate_15')).toContain('person_key does not resolve');

    const noState = await load([
      employerYear(1, { scope: 'ZZ', source_key: 'lobby:ZZ:zz-fixture:employer-1' }),
    ]);
    expect(noState.status).toBe('rejected');
    expect(firstFailedGate(noState)).toBe('money_gate_15');
    expect(gateDetail(noState, 'money_gate_15')).toContain('scope is not a state code');
  });

  it('a row that breaks its schema fails schema_valid at staging', async () => {
    const result = await load([employerYear(1, { person_key: world.personA })]);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
    expect(gateDetail(result, 'schema_valid')).toBe('1 failing rows: state_lobbying_rows:1');
  });

  it('a money bundle of the previous revision loads and leaves the table untouched', async () => {
    expect((await load([employerYear(1), officialEmployment(2, world.personA)])).status).toBe(
      'loaded',
    );
    const before = await stored();
    expect(before).toHaveLength(2);

    const previous = STATE_LOBBYING_REVISION - 1;
    expect(previous).toBeGreaterThanOrEqual(MONEY_TOPICS_REVISION);
    const older = await load(null, previous);
    expect(firstFailedGate(older)).toBeNull();
    expect(older.status).toBe('loaded');
    expect(older.stats.counts.state_lobbying_rows).toBeUndefined();
    expect(await stored()).toEqual(before);

    const first = await load(null, MONEY_FIRST_REVISION);
    expect(first.status).toBe('loaded');
    expect(await stored()).toEqual(before);
  });

  it('a bundle below the revision may not list the file', async () => {
    const result = await load([employerYear(1)], STATE_LOBBYING_REVISION - 1);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
    expect(gateDetail(result, 'schema_valid')).toBe('state_lobbying_rows');
  });
});

describe('the state_lobbying_rows table', () => {
  async function refused(overrides: Record<string, unknown>): Promise<string> {
    const row = {
      personId: null,
      ...overrides,
    } as Parameters<typeof insertStateLobbyingRow>[1];
    try {
      await insertStateLobbyingRow(db, row);
    } catch (error) {
      const cause = (error as { cause?: { constraint?: string } }).cause;
      return cause?.constraint ?? (error as { constraint?: string }).constraint ?? 'unknown';
    }
    return 'stored';
  }

  it('the factory rows store', async () => {
    const entity = await insertDonorEntity(db);
    const employer = await insertStateLobbyingRow(db, { entityId: entity.id });
    const official = await insertStateLobbyingRow(db, { personId: world.personAId });
    expect(employer.kind).toBe('employer_year');
    expect(official.kind).toBe('official_employment');
    expect(official.benefitKind).toBe('employment');
  });

  it('refuses each broken check by name', async () => {
    expect(await refused({ sourceKey: 'lobby:ZZ:zz-fixture:a/b' })).toBe(
      'state_lobbying_rows_source_key_check',
    );
    expect(await refused({ scope: 'Z1', sourceKey: 'lobby:ZZ:zz-fixture:scope' })).toBe(
      'state_lobbying_rows_scope_check',
    );
    expect(await refused({ kind: 'registration' })).toBe('state_lobbying_rows_kind_check');
    expect(await refused({ kind: 'official_benefit', benefitKind: 'gift' })).toBe(
      'state_lobbying_rows_person_check',
    );
    expect(await refused({ amountText: '$5,000' })).toBe('state_lobbying_rows_benefit_check');
    expect(await refused({ compensationCents: -1 })).toBe('state_lobbying_rows_amounts_check');
    expect(await refused({ crossCheck: 'conflict' })).toBe('state_lobbying_rows_cross_check');
    expect(await refused({ sourceUrl: 'http://data.example.test/x' })).toBe(
      'state_lobbying_rows_source_url_check',
    );
    expect(await refused({ year: 1999 })).toBe('state_lobbying_rows_year_check');
  });
});
