import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SPENDING_LINES_REVISION } from '@citizenrun/shared';
import { financeLinkKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import {
  FIXTURE_STATE,
  FIXTURE_STATE_CYCLE,
  FIXTURE_STATE_FILER,
  FIXTURE_STATE_HOST,
  TOTALS_AGREE,
  baseMoneyRows,
  spendKey,
  spendingLine,
  spendingPayee,
  spendingRows,
  stateOptions,
  totalsCheckRows,
} from './__fixtures__/money/build.ts';
import type { MoneyFixtureOptions, SpendingRows } from './__fixtures__/money/build.ts';
import {
  firstFailedGate,
  insertMoneyWorld,
  loadMoneyFixture,
  snapshotMoney,
  stagedCount,
} from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld, MoneyLoadInput } from './__fixtures__/money/world.ts';
import { MONEY_GATE_ORDER } from './money-gates.ts';

// money_gate_18 (D-942 O-O) through whole fixture bundles: the fixture campaign C99999811's own
// spending lines in 2026, and a fixture state ZZ filer's in 2025. No real committee or payee.

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-spending-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
function nextVersion(): string {
  minute += 1;
  return `20260601T12${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-money`;
}

const AT_REVISION: MoneyFixtureOptions = { schemaRevision: SPENDING_LINES_REVISION };

async function load(input: MoneyLoadInput) {
  return loadMoneyFixture(
    db,
    dir,
    { ...input, options: { version: nextVersion(), ...AT_REVISION, ...input.options } },
    { enqueue },
  );
}

async function expectLoaded(input: MoneyLoadInput): Promise<void> {
  const { bundleId, result } = await load(input);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
  expect(await stagedCount(db, bundleId)).toBe(0);
}

/** Loads the bundle and expects money_gate_18 to reject it, leaving every live table as it was. */
async function expectRejected(input: MoneyLoadInput): Promise<string> {
  const before = await snapshotMoney(db);
  const { bundleId, result } = await load(input);
  expect(result.status).toBe('rejected');
  expect(firstFailedGate(result)).toBe('money_gate_18');
  expect(await snapshotMoney(db)).toEqual(before);
  expect(await stagedCount(db, bundleId)).toBe(0);
  return result.stats.gates.find((gate) => gate.name === 'money_gate_18')?.detail ?? '';
}

function rowsWith(change: (rows: SpendingRows) => void): SpendingRows {
  const rows = spendingRows(world);
  change(rows);
  return rows;
}

async function storedLines(): Promise<{ key: string; amount: number }[]> {
  return db.execute(
    sql`select source_key as key, amount_cents::float8 as amount from money_spending_lines
        order by source_key`,
    'objects',
  );
}

describe('money_gate_18', () => {
  it('runs after money_gate_17 and before personal_data', () => {
    expect(MONEY_GATE_ORDER.slice(-3)).toEqual(['money_gate_17', 'money_gate_18', 'personal_data']);
  });

  it('a bundle with the campaign lines and an organisation payee loads them', async () => {
    await expectLoaded({ rows: spendingRows(world) });
    expect(await storedLines()).toEqual([
      { key: spendKey('advertising'), amount: 1_500_000 },
      { key: spendKey('travel'), amount: 50_000 },
    ]);
    const payees = await db.execute<{ name: string; line: string }>(
      sql`select payee_name as name, line_source_key as line from money_spending_payees`,
      'objects',
    );
    expect(payees).toEqual([{ name: 'FIXTURE MEDIA LLC', line: spendKey('advertising') }]);
  });

  it('a state filer line on the scope host loads', async () => {
    const rows = totalsCheckRows(world, TOTALS_AGREE) as SpendingRows;
    rows.money_spending_lines = [
      spendingLine({
        source_key: `${FIXTURE_STATE}:${String(FIXTURE_STATE_CYCLE)}:${FIXTURE_STATE_FILER}:spend:not_categorised`,
        scope: FIXTURE_STATE,
        cycle: FIXTURE_STATE_CYCLE,
        filer_kind: 'state_filer',
        fec_committee_id: null,
        state_filer_id: FIXTURE_STATE_FILER,
        purpose: 'not_categorised',
        basis: 'none',
        amount_cents: 70_000,
        filer_itemised_cents: 70_000,
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: 'no_second_source',
        built_from: 'state_file',
        source_url: `https://${FIXTURE_STATE_HOST}/report/7`,
        source_files: null,
      }),
    ];
    await expectLoaded({ rows, options: { ...AT_REVISION, ...stateOptions() } });
    expect(await storedLines()).toHaveLength(1);
  });

  it('a payee row whose line is not staged fails money_gate_18', async () => {
    const detail = await expectRejected({
      rows: rowsWith((rows) => {
        rows.money_spending_payees = [
          spendingPayee({
            source_key: `${spendKey('polling')}:payee:0123456789abcdef`,
            line_source_key: spendKey('polling'),
            purpose: 'polling',
          }),
        ];
      }),
    });
    expect(detail).toContain(`${spendKey('polling')}: a payee of no staged line`);
  });

  it('payee rows summing above their line fail money_gate_18', async () => {
    const detail = await expectRejected({
      rows: rowsWith((rows) => {
        rows.money_spending_payees.push(
          spendingPayee({
            source_key: `${spendKey('advertising')}:payee:fedcba9876543210`,
            payee_name: 'FIXTURE PRINT CO',
            amount_cents: 600_000,
          }),
        );
      }),
    });
    expect(detail).toContain(`${spendKey('advertising')}: its payees sum above its amount`);
    // Never an amount.
    expect(detail).not.toContain('1500000');
    expect(detail).not.toContain('1600000');
  });

  it("a payee named in a person's LAST, FIRST shape is refused and nothing loads", async () => {
    const before = await snapshotMoney(db);
    const { bundleId, result } = await load({
      rows: rowsWith((rows) => {
        rows.money_spending_payees = [spendingPayee({ payee_name: 'SMITH, JOHN' })];
      }),
    });
    expect(result.status).toBe('rejected');
    // The row schema refuses it as it is staged, before money_gate_18 reads the staged payees.
    expect(firstFailedGate(result)).toBe('schema_valid');
    const detail = result.stats.gates.find((gate) => gate.name === 'schema_valid')?.detail ?? '';
    expect(detail).toContain('money_spending_payees:1');
    expect(detail).not.toContain('SMITH');
    expect(await snapshotMoney(db)).toEqual(before);
    expect(await stagedCount(db, bundleId)).toBe(0);
    // An organisation's name with a comma loads.
    await expectLoaded({
      rows: rowsWith((rows) => {
        rows.money_spending_payees = [spendingPayee({ payee_name: 'FIXTURE MEDIA, LLC' })];
      }),
    });
  });

  it('a line whose committee has no P or A link fails money_gate_18', async () => {
    const other = 'C99999899';
    const detail = await expectRejected({
      rows: rowsWith((rows) => {
        rows.money_spending_lines.push(
          spendingLine({
            source_key: spendKey('polling', other),
            fec_committee_id: other,
            purpose: 'polling',
            amount_cents: 10_000,
            filer_itemised_cents: 10_000,
            second_source_cents: null,
            second_source_url: null,
            totals_agreement: 'no_second_source',
            source_url: `https://www.fec.gov/data/disbursements/?committee_id=${other}&two_year_transaction_period=2026`,
          }),
        );
      }),
    });
    expect(detail).toContain(`${spendKey('polling', other)}: no own campaign link`);
  });

  it('a leadership PAC link does not make a line its person own', async () => {
    const leadership = 'C99999898';
    await expectRejected({
      rows: rowsWith((rows) => {
        rows.finance_filer_links.push({
          ...rows.finance_filer_links[0],
          source_key: financeLinkKey({
            personKey: world.personA,
            filerId: leadership,
            cycle: 2026,
          }),
          fec_committee_id: leadership,
          fec_committee_type: 'Q',
          fec_designation: 'D',
          link_kind: 'leadership_pac',
          campaign_group: null,
        });
        rows.money_spending_lines = [
          spendingLine({
            source_key: spendKey('advertising', leadership),
            fec_committee_id: leadership,
            filer_itemised_cents: 1_500_000,
            source_url: `https://www.fec.gov/data/disbursements/?committee_id=${leadership}&two_year_transaction_period=2026`,
          }),
        ];
        rows.money_spending_payees = [];
      }),
    });
  });

  it('a filer total that is not the sum of its lines fails', async () => {
    const detail = await expectRejected({
      rows: rowsWith((rows) => {
        rows.money_spending_lines = rows.money_spending_lines.map((l) => ({
          ...l,
          filer_itemised_cents: 1_600_000,
        }));
      }),
    });
    expect(detail).toContain(`${spendKey('travel')}: filer_itemised_cents is not the sum`);
    expect(detail).not.toContain('1600000');
  });

  it('a stored agrees whose figures conflict fails', async () => {
    const detail = await expectRejected({
      rows: rowsWith((rows) => {
        rows.money_spending_lines = rows.money_spending_lines.map((l) => ({
          ...l,
          second_source_cents: 1_000_000,
        }));
      }),
    });
    expect(detail).toContain(
      `${spendKey('advertising')}: totals_agreement is not the spending rule's`,
    );
  });

  it('itemised spending below the summary agrees, and a stored conflict above it loads as filed', async () => {
    await expectLoaded({
      rows: rowsWith((rows) => {
        rows.money_spending_lines = rows.money_spending_lines.map((l) => ({
          ...l,
          second_source_cents: 1_000_000,
          totals_agreement: 'conflict',
        }));
      }),
    });
    const stored = await db.execute<{ agreement: string }>(
      sql`select distinct totals_agreement as agreement from money_spending_lines`,
      'objects',
    );
    expect(stored).toEqual([{ agreement: 'conflict' }]);
  });

  it('a source url off the FEC hosts fails', async () => {
    const detail = await expectRejected({
      rows: rowsWith((rows) => {
        rows.money_spending_lines = rows.money_spending_lines.map((l) => ({
          ...l,
          source_url: 'https://disbursements.example.test/C99999811',
        }));
      }),
    });
    expect(detail).toContain('source_url is off the money hosts');
  });

  it('a bundle of the previous revision loads with the table untouched', async () => {
    await expectLoaded({ rows: spendingRows(world) });
    const before = await storedLines();
    await expectLoaded({
      rows: baseMoneyRows(world),
      options: { schemaRevision: SPENDING_LINES_REVISION - 1 },
    });
    expect(await storedLines()).toEqual(before);
    // A file the previous revision does not know is refused before any gate.
    const { result } = await load({
      rows: spendingRows(world),
      options: { schemaRevision: SPENDING_LINES_REVISION - 1 },
    });
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
  });

  it('a later bundle without a line deletes it', async () => {
    await expectLoaded({ rows: spendingRows(world) });
    await expectLoaded({
      rows: rowsWith((rows) => {
        rows.money_spending_lines = [spendingLine({ filer_itemised_cents: 1_500_000 })];
      }),
    });
    expect(await storedLines()).toEqual([{ key: spendKey('advertising'), amount: 1_500_000 }]);
  });
});
