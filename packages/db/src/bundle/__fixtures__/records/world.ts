import { ISSUE_IDS, civicId, newId } from '@citizenrun/shared';
import type { CivicTable } from '@citizenrun/shared';
import type { RecordsLoadFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { Db } from '../../../client.ts';
import type { Enqueue } from '../../../queue/enqueue.ts';
import { insertPerson } from '../../../testing/factories/people.ts';
import { insertMoneyReceipt } from '../../../testing/factories-money.ts';
import { loadRecordsBundle } from '../../load-records.ts';
import type { RecordsLoadResult } from '../../load-records.ts';
import { resolvePersonKeys } from '../../load-money-resolve.ts';
import { fileKey } from '../../load-records-stage.ts';
import type { RecordsGateContext } from '../../records-gates.ts';
import { diskReader } from '../../reader.ts';
import { buildRecordsFixture, corruptFile, writeRecordsFixture } from './build.ts';
import type {
  RecordsFixture,
  RecordsFixtureOptions,
  RecordsFixtureRows,
  RecordsFixtureWorld,
} from './build.ts';

// The live world a records fixture bundle names, the load of one fixture bundle from disk, and
// the direct staging of rows the row schemas would refuse, for the gates that repeat a schema rule.

/** The time every fixture load runs at. */
export const RECORDS_LOAD_NOW = new Date('2026-06-01T12:00:00.000Z');

export type InsertedRecordsWorld = RecordsFixtureWorld & {
  personAId: string;
  personBId: string;
  receiptKey: string;
};

/** Persons A and B, the first issue, and one live money receipt. */
export async function insertRecordsWorld(db: Db): Promise<InsertedRecordsWorld> {
  const a = await insertPerson(db);
  const b = await insertPerson(db);
  const receipt = await insertMoneyReceipt(db);
  return {
    personA: a.sourceKey,
    personB: b.sourceKey,
    issueId: ISSUE_IDS[0],
    receiptKey: receipt.sourceKey,
    personAId: a.id,
    personBId: b.id,
  };
}

/** Inserts the `loading` records bundle row J-records.poll would insert. */
export async function insertLoadingRecordsBundle(db: Db, version: string): Promise<string> {
  const id = newId();
  await db.execute(
    sql`insert into data_bundles (id, version, kind, status) values (${id}::uuid, ${version}, 'records', 'loading')`,
  );
  return id;
}

export type RecordsLoadInput = {
  rows: RecordsFixtureRows;
  options?: RecordsFixtureOptions;
  corrupt?: [RecordsLoadFileName, string];
  /** Changes the built bundle before it is written. */
  edit?: (fx: RecordsFixture) => RecordsFixture;
};

/** Builds, writes and loads one fixture bundle from `dir`; returns the bundle id and the result. */
export async function loadRecordsFixture(
  db: Db,
  dir: string,
  input: RecordsLoadInput,
  opts: { enqueue: Enqueue; approved?: boolean; now?: Date },
): Promise<{ bundleId: string; result: RecordsLoadResult }> {
  let fx = buildRecordsFixture(input.rows, input.options);
  if (input.corrupt !== undefined) {
    fx = corruptFile(fx, input.corrupt[0], input.corrupt[1]);
  }
  if (input.edit !== undefined) {
    fx = input.edit(fx);
  }
  const path = await writeRecordsFixture(fx, dir);
  const bundleId = await insertLoadingRecordsBundle(db, fx.version);
  const result = await loadRecordsBundle(db, diskReader(path), path, {
    bundleId,
    approved: opts.approved ?? false,
    now: opts.now ?? RECORDS_LOAD_NOW,
    enqueue: opts.enqueue,
  });
  return { bundleId, result };
}

/** The tables a records load writes, and the dispute tables its resolutions touch. */
export const RECORDS_LIVE_TABLES = [
  'record_bodies',
  'issue_families',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'record_body_members',
  'position_claims',
  'position_claim_evidence',
  'person_quotes',
  'label_changes',
  'person_documents',
  'position_summaries',
  'executive_actions',
  'executive_action_labels',
  'record_committees',
  'committee_seats',
  'member_attendance',
  'record_reports',
  'record_holds',
  'record_overrides',
] as const;

/** Every row of every record table, as text per table, to compare before and after a load. */
export async function snapshotRecords(db: Db): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  for (const table of RECORDS_LIVE_TABLES) {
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
export function firstFailedGate(result: RecordsLoadResult): string | null {
  return result.stats.gates.find((gate) => !gate.passed)?.name ?? null;
}

const CIVIC: Readonly<Partial<Record<RecordsLoadFileName, CivicTable>>> = {
  record_bodies: 'record_bodies',
  issue_families: 'issue_families',
  measures: 'measures',
  measure_versions: 'measure_versions',
  measure_labels: 'measure_labels',
  roll_calls: 'roll_calls',
  record_body_members: 'record_body_members',
  position_claims: 'position_claims',
  person_quotes: 'person_quotes',
  label_changes: 'label_changes',
  person_documents: 'person_documents',
  executive_actions: 'executive_actions',
  record_committees: 'record_committees',
  executive_action_labels: 'executive_action_labels',
  position_summaries: 'position_summaries',
};

/**
 * Stages `rows` straight into staging as bundle `bundleId`, past the row schemas, numbering lines
 * per file part from 1, and returns the gate context of every part staged.
 */
export async function stageRecordsDirectly(
  db: Db,
  bundleId: string,
  rows: RecordsFixtureRows,
  now: Date = RECORDS_LOAD_NOW,
): Promise<RecordsGateContext> {
  await db.execute(sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`);
  const stagedParts = new Set<string>();
  const personKeys = new Set<string>();
  for (const [name, entries] of Object.entries(rows) as [RecordsLoadFileName, RecordsFixtureRows[RecordsLoadFileName]][]) {
    const lines = new Map<string, number>();
    for (const entry of entries ?? []) {
      const line = (lines.get(entry.part) ?? 0) + 1;
      lines.set(entry.part, line);
      stagedParts.add(fileKey(name, entry.part));
      const key = String(entry.row.source_key ?? entry.row.key);
      if (typeof entry.row.person_key === 'string') {
        personKeys.add(entry.row.person_key);
      }
      const table = CIVIC[name];
      await db.execute(
        sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
            values (${bundleId}::uuid, 'records', ${name}, ${entry.part}, ${line},
                    ${table === undefined ? null : civicId(table, key)}::uuid, ${key},
                    ${JSON.stringify(entry.row)}::jsonb)`,
      );
    }
  }
  const persons = await resolvePersonKeys(db, [...personKeys]);
  return {
    db,
    bundleId,
    manifest: buildRecordsFixture(rows).manifest,
    now,
    persons: persons.resolved,
    stagedParts,
  };
}
