import { newId } from '@citizenrun/shared';
import type { KindManifest, MoneyKindFileName } from '@citizenrun/shared/kinds';
import { medianCents } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb } from '../testing/index.ts';
import {
  campaignLink,
  candidateLink,
  committeeEntity,
  comparisonRow,
  directReceipt,
  filerRow,
  filingRow,
  personCycle,
} from './__fixtures__/money/build.ts';
import { MoneyAssertionError, assertLiveMoney } from './load-money-after.ts';
import { skipPendingRows } from './load-money-resolve.ts';
import { moneyGate01, moneyGate12, moneyGate13 } from './money-gates.ts';
import type { MoneyGateContext } from './money-gates.ts';

// The checks that join the receipts of a bundle, over 30,000 receipts and 3,000 comparisons. Each is
// a few passes over the rows and answers in about a second. A check that looks through the receipts
// or the links once per row takes minutes at this size and days at the size of the country, so it
// runs into LIMIT_MS here.

const LIMIT_MS = 10_000;
const CYCLES = [2024, 2026];
const PEOPLE = 300;
const GIVERS = 500;
/** Each giver's receipts of a cycle. */
const GIFTS = 30;
const FILINGS = 50;

type Row = Record<string, unknown>;
type Staged = Map<MoneyKindFileName, Row[]>;

const committee = (prefix: number, n: number): string =>
  `C${String(prefix)}${String(n).padStart(7, '0')}`;
const personKey = (n: number): string => `fixture:scale:${String(n)}`;
const groupOf = (person: number): string => (person % 3 === 0 ? 'senate_2026' : 'house');

/** The rows of a bundle every check here passes. */
function scaleRows(peopleCount = PEOPLE, giversCount = GIVERS): Staged {
  const givers = Array.from({ length: giversCount }, (_, n) => n);
  const people = Array.from({ length: peopleCount }, (_, n) => n);
  const receipts: Row[] = [];
  const comparisons: Row[] = [];
  for (const cycle of CYCLES) {
    for (const n of givers) {
      const amounts = new Map<string, number[]>([
        ['house', []],
        ['senate_2026', []],
      ]);
      for (let gift = 0; gift < GIFTS; gift += 1) {
        const person = (n * 7 + gift) % peopleCount;
        const cents = 100_000 + ((n + gift * 31) % 97) * 100;
        amounts.get(groupOf(person))?.push(cents);
        receipts.push(
          directReceipt(committee(7, n), committee(8, person), cycle, 1 + (n % FILINGS), {
            amount_net_cents: cents,
            gross_cents: cents,
          }),
        );
      }
      const entity = `fec:${committee(7, n)}`;
      for (const [group, cents] of amounts) {
        comparisons.push(
          comparisonRow(entity, cycle, 'direct', group, {
            campaigns_count: cents.length,
            median_cents: medianCents(cents),
          }),
        );
      }
      comparisons.push(comparisonRow(entity, cycle, 'direct', 'all'));
    }
  }
  return new Map<MoneyKindFileName, Row[]>([
    ['donor_entities', givers.map((n) => committeeEntity(committee(7, n), 'FIXTURE PAC'))],
    ['money_filers', CYCLES.flatMap((c) => givers.map((n) => filerRow(committee(7, n), c)))],
    ['money_filings', people.slice(0, FILINGS).map((n) => filingRow(n + 1, committee(7, n), 2026))],
    [
      'finance_filer_links',
      CYCLES.flatMap((c) =>
        people.flatMap((n) => [
          campaignLink(personKey(n), committee(8, n), c, { campaign_group: groupOf(n) }),
          candidateLink(personKey(n), c),
        ]),
      ),
    ],
    ['money_receipts', receipts],
    ['money_person_cycles', CYCLES.flatMap((c) => people.map((n) => personCycle(personKey(n), c)))],
    ['money_comparisons', comparisons],
  ]);
}

async function stage(db: Db, bundleId: string, staged: Staged): Promise<void> {
  for (const [file, rows] of staged) {
    await db.execute(
      sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, source_key, data)
          select ${bundleId}::uuid, 'money', ${file}, '', t.line, t.data ->> 'source_key', t.data
          from unnest(${sql.param(rows.map((row) => JSON.stringify(row)))}::jsonb[])
            with ordinality as t(data, line)`,
    );
  }
  await db.execute(sql`analyze staging.money_records_rows`);
}

let c: MoneyGateContext;

/** Stages the rows of so many people and givers as the one bundle, `c`. */
async function prepare(people: number, givers: number): Promise<void> {
  const db = getTestDb();
  const bundleId = newId();
  await db.execute(sql`truncate staging.money_records_rows`);
  await stage(db, bundleId, scaleRows(people, givers));
  c = {
    db,
    bundleId,
    manifest: { schema_revision: 6, files: [], checks: [] } as unknown as KindManifest,
    now: new Date('2026-06-01T12:00:00.000Z'),
    persons: new Map(Array.from({ length: people }, (_, n) => [personKey(n), newId()])),
  };
}

beforeEach(() => prepare(PEOPLE, GIVERS));

/** Changes one staged row in place. */
async function change(file: MoneyKindFileName, line: number, fields: Row): Promise<void> {
  await c.db.execute(
    sql`update staging.money_records_rows set data = data || ${JSON.stringify(fields)}::jsonb
        where bundle_id = ${c.bundleId}::uuid and file = ${file} and line = ${line}`,
  );
}

/** Runs a check that must answer within the limit. */
async function timed<T>(check: () => Promise<T>, limitMs = LIMIT_MS): Promise<T> {
  const startedAt = performance.now();
  const answer = await check();
  expect(performance.now() - startedAt).toBeLessThan(limitMs);
  return answer;
}

/** The staged lines of a file whose row carries every one of `fields`. */
async function linesOf(file: MoneyKindFileName, fields: Row): Promise<number[]> {
  const rows = await c.db.execute<{ line: number }>(
    sql`select line from staging.money_records_rows
        where bundle_id = ${c.bundleId}::uuid and file = ${file}
          and data @> ${JSON.stringify(fields)}::jsonb
        order by line`,
    'objects',
  );
  return rows.map(({ line }) => line);
}

describe('the money checks over many receipts', { timeout: 60_000 }, () => {
  it('money_gate_01 finds the link of every receipt within the limit', async () => {
    expect(await timed(() => moneyGate01(c))).toMatchObject({ passed: true, detail: null });
    await change('money_receipts', 30_000, { recipient_committee_id: committee(9, 1) });
    expect((await moneyGate01(c)).detail).toBe('1 failing rows: money_receipts:30000');
  });

  it('money_gate_12 finds the person cycle of every receipt within the limit', async () => {
    expect(await timed(() => moneyGate12(c))).toMatchObject({ passed: true, detail: null });
    // The last person's 2026 cycle, line 600, now belongs to a person with no links.
    const last = committee(8, PEOPLE - 1);
    await change('money_person_cycles', 600, { person_key: 'fixture:scale:none' });
    const lines = await linesOf('money_receipts', { recipient_committee_id: last, cycle: 2026 });
    expect(lines.length).toBeGreaterThan(20);
    const { failures } = await moneyGate12(c);
    expect(failures).toEqual(lines.slice(0, 20).map((line) => ({ file: 'money_receipts', line })));
  });

  it('money_gate_13 recomputes 3,000 comparisons within the limit', async () => {
    expect(await timed(() => moneyGate13(c))).toMatchObject({ passed: true, detail: null });
    await change('money_comparisons', 2999, { campaigns_count: 1 });
    await change('money_comparisons', 3000, { officeholders_house: 1 });
    expect((await moneyGate13(c)).detail).toBe(
      '2 failing rows: money_comparisons:2999, money_comparisons:3000',
    );
  });

  it('the rows of 100 pending people are skipped within the limit', async () => {
    const pending = Array.from({ length: 100 }, (_, n) => n);
    let given = 0;
    for (const n of pending) {
      given += (await linesOf('money_receipts', { recipient_committee_id: committee(8, n) }))
        .length;
    }
    expect(given).toBeGreaterThan(5000);
    // The counts of house and Senate campaigns that hold one of theirs: a giver's, in both cycles.
    const waiting = new Set<string>();
    for (let n = 0; n < GIVERS; n += 1) {
      for (let gift = 0; gift < GIFTS; gift += 1) {
        const person = (n * 7 + gift) % PEOPLE;
        if (person < pending.length) {
          waiting.add(`${String(n)}|${groupOf(person)}`);
        }
      }
    }
    const skipped = await timed(() =>
      skipPendingRows(c.db, c.bundleId, new Set(pending.map(personKey))),
    );
    // Beside the receipts and the comparisons: two links and one person cycle of each person and cycle.
    expect(skipped).toBe(given + (waiting.size + 100 * 3) * CYCLES.length);
    expect(await moneyGate13(c)).toMatchObject({ passed: true, detail: null });
    expect(await linesOf('money_receipts', { recipient_committee_id: committee(8, 0) })).toEqual(
      [],
    );
    expect(await linesOf('money_receipts', {})).toHaveLength(30_000 - given);
  });

  it('the live check finds the link of every receipt within the limit', async () => {
    await c.db.transaction(async (tx) => {
      // Temporary tables of the same names stand in for the live ones, which need a whole load.
      await tx.execute(sql`
        create temporary table finance_filer_links on commit drop as
        select 'federal' as scope, 2024 + 2 * (n % 2) as cycle, 'fec_committee' as filer_kind,
               'C' || n as fec_committee_id, null::text as fec_candidate_id, null::text as state_filer_id
        from generate_series(1, 10000) n`);
      await tx.execute(sql`
        create temporary table money_receipts on commit drop as
        select 'federal' as scope, 2024 + 2 * (k.n % 2) as cycle, 'C' || k.n as recipient_committee_id,
               null::text as candidate_id, null::text as state_filer_id, false as small_group,
               null::text as committee_id, '' as source_url
        from generate_series(1, 300000) g cross join lateral (select 1 + g % 10000 as n) k`);
      await timed(() => assertLiveMoney(tx));
      await tx.execute(sql`delete from finance_filer_links where fec_committee_id = 'C7'`);
      await expect(assertLiveMoney(tx)).rejects.toEqual(
        new MoneyAssertionError('money_gate_01', 30),
      );
    });
  });

  it('money_gate_13 finds the people of 16,000 links a cycle in few seconds', async () => {
    // A look through the people for each link takes about 14 seconds here; a join takes one.
    await prepare(16_000, 200);
    expect(await timed(() => moneyGate13(c), 5_000)).toMatchObject({ passed: true, detail: null });
  });
});
