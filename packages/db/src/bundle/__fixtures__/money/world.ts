import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../../../client.ts';
import type { Enqueue } from '../../../queue/enqueue.ts';
import { insertElection, insertOffice, insertPerson } from '../../../testing/index.ts';
import { loadMoneyBundle } from '../../load-money.ts';
import type { MoneyLoadResult } from '../../load-money.ts';
import { diskReader } from '../../reader.ts';
import { buildMoneyFixture, corruptFile, writeMoneyFixture } from './build.ts';
import type { MoneyKindFileName } from '@citizenrun/shared/kinds';
import type { MoneyFixtureOptions, MoneyFixtureRows, MoneyFixtureWorld } from './build.ts';

// The live world a money fixture bundle names, and the load of one fixture bundle from disk.

/** The time every fixture load runs at. */
export const MONEY_LOAD_NOW = new Date('2026-06-01T12:00:00.000Z');
export const FIXTURE_OFFICE_KEY = 'zz-fixture-us-house';
export const FIXTURE_ELECTION_DATE = '2026-11-03';

export type InsertedMoneyWorld = MoneyFixtureWorld & {
  personAId: string;
  personBId: string;
  officeId: string;
  electionId: string;
};

/** Persons A and B, a `us-house` office keyed by its slug and its general election of 2026-11-03. */
export async function insertMoneyWorld(db: Db): Promise<InsertedMoneyWorld> {
  const a = await insertPerson(db);
  const b = await insertPerson(db);
  const office = await insertOffice(db, {
    officeTypeId: 'us-house',
    sourceKey: FIXTURE_OFFICE_KEY,
    slug: FIXTURE_OFFICE_KEY,
  });
  const election = await insertElection(db, {
    officeId: office.id,
    electionDate: FIXTURE_ELECTION_DATE,
    sourceKey: `${FIXTURE_OFFICE_KEY}|${FIXTURE_ELECTION_DATE}|general|`,
  });
  return {
    personA: a.sourceKey,
    personB: b.sourceKey,
    officeKey: office.sourceKey,
    electionKey: election.sourceKey,
    personAId: a.id,
    personBId: b.id,
    officeId: office.id,
    electionId: election.id,
  };
}

/** Inserts the `loading` money bundle row J-money.poll would insert. */
export async function insertLoadingMoneyBundle(db: Db, version: string): Promise<string> {
  const id = newId();
  await db.execute(
    sql`insert into data_bundles (id, version, kind, status) values (${id}::uuid, ${version}, 'money', 'loading')`,
  );
  return id;
}

export type MoneyLoadInput = {
  rows: MoneyFixtureRows;
  options?: MoneyFixtureOptions;
  corrupt?: MoneyKindFileName;
};

/** Builds, writes and loads one fixture bundle from `dir`; returns the bundle id and the result. */
export async function loadMoneyFixture(
  db: Db,
  dir: string,
  input: MoneyLoadInput,
  opts: { enqueue: Enqueue; approved?: boolean; now?: Date },
): Promise<{ bundleId: string; result: MoneyLoadResult }> {
  let fx = buildMoneyFixture(input.rows, input.options);
  if (input.corrupt !== undefined) {
    fx = corruptFile(fx, input.corrupt);
  }
  const path = await writeMoneyFixture(fx, dir);
  const bundleId = await insertLoadingMoneyBundle(db, fx.version);
  const result = await loadMoneyBundle(db, diskReader(path), path, {
    bundleId,
    approved: opts.approved ?? false,
    now: opts.now ?? MONEY_LOAD_NOW,
    enqueue: opts.enqueue,
  });
  return { bundleId, result };
}

/** The tables a money load writes, and the dispute tables its resolutions touch. */
export const MONEY_LIVE_TABLES = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'entity_topic_links',
  'issue_money_lists',
  'state_lobbying_rows',
  'money_spending_lines',
  'money_spending_payees',
  'money_reports',
  'money_seat_cycles',
  'label_changes',
  'record_reports',
  'record_holds',
  'record_overrides',
] as const;

/** Every row of every money table, as text per table, to compare before and after a load. */
export async function snapshotMoney(db: Db): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  for (const table of MONEY_LIVE_TABLES) {
    const [row] = await db.execute<{ rows: string }>(
      sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]'::jsonb)::text as rows
          from ${sql.identifier(table)} t`,
      'objects',
    );
    snapshot[table] = row?.rows ?? '[]';
  }
  return snapshot;
}

/** The staged rows a bundle still has. */
export async function stagedCount(db: Db, bundleId: string): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    'objects',
  );
  return row?.n ?? 0;
}

/** The first gate of a result's stats that failed, or null. */
export function firstFailedGate(result: MoneyLoadResult): string | null {
  return result.stats.gates.find((gate) => !gate.passed)?.name ?? null;
}
