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
import { moneyGate13 } from './money-gates.ts';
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
function scaleRows(): Staged {
  const givers = Array.from({ length: GIVERS }, (_, n) => n);
  const people = Array.from({ length: PEOPLE }, (_, n) => n);
  const receipts: Row[] = [];
  const comparisons: Row[] = [];
  for (const cycle of CYCLES) {
    for (const n of givers) {
      const amounts = new Map<string, number[]>([
        ['house', []],
        ['senate_2026', []],
      ]);
      for (let gift = 0; gift < GIFTS; gift += 1) {
        const person = (n * 7 + gift) % PEOPLE;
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

beforeEach(async () => {
  const db = getTestDb();
  const bundleId = newId();
  await db.execute(sql`truncate staging.money_records_rows`);
  await stage(db, bundleId, scaleRows());
  c = {
    db,
    bundleId,
    manifest: { schema_revision: 6, files: [], checks: [] } as unknown as KindManifest,
    now: new Date('2026-06-01T12:00:00.000Z'),
    persons: new Map(Array.from({ length: PEOPLE }, (_, n) => [personKey(n), newId()])),
  };
});

/** Changes one staged row in place. */
async function change(file: MoneyKindFileName, line: number, fields: Row): Promise<void> {
  await c.db.execute(
    sql`update staging.money_records_rows set data = data || ${JSON.stringify(fields)}::jsonb
        where bundle_id = ${c.bundleId}::uuid and file = ${file} and line = ${line}`,
  );
}

describe('the money checks over many receipts', () => {
  it(
    'money_gate_13 recomputes 3,000 comparisons within the limit',
    { timeout: 60_000 },
    async () => {
      const startedAt = performance.now();
      expect(await moneyGate13(c)).toMatchObject({ passed: true, detail: null });
      expect(performance.now() - startedAt).toBeLessThan(LIMIT_MS);
      await change('money_comparisons', 2999, { campaigns_count: 1 });
      await change('money_comparisons', 3000, { officeholders_house: 1 });
      expect((await moneyGate13(c)).detail).toBe(
        '2 failing rows: money_comparisons:2999, money_comparisons:3000',
      );
    },
  );
});
