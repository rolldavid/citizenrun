import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { recordsLiveOfficeIds } from '../sql/record-surface.ts';
import {
  FEATURE_TABLES,
  RECORDS_LIVE_MARKER,
  captureStatements,
  clearRecordTables,
  getTestDb,
  insertMoneySurfaceFixture,
  insertOffice,
  insertRecordSurfaceFixture,
  statementsNamingFeatureTables,
} from './index.ts';

// The SQL capture and the record surface fixture of the record boundary suites (CTL-109).

describe('statementsNamingFeatureTables', () => {
  it('a statement with the marker is admitted only when allowed', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const { statements } = await captureStatements(() =>
      recordsLiveOfficeIds(db, [office.id], { recordsOn: true }),
    );
    expect(statements).toHaveLength(1);
    expect(statements[0]?.startsWith(RECORDS_LIVE_MARKER)).toBe(true);
    expect(statementsNamingFeatureTables(statements)).toEqual(statements);
    expect(statementsNamingFeatureTables(statements, { allowRecordsLiveOfficeIds: true })).toEqual(
      [],
    );
    // The marker anywhere but at the start admits nothing.
    const moved = `select 1 from record_bodies ${RECORDS_LIVE_MARKER}`;
    expect(statementsNamingFeatureTables([moved], { allowRecordsLiveOfficeIds: true })).toEqual([
      moved,
    ]);
  });

  it('a record table named inside a word is not matched', () => {
    const named = 'SELECT id FROM Record_Bodies b';
    const indexComment = '/* index: record_bodies_scope */ select id from offices';
    const prefixed = 'select id from xrecord_bodies';
    expect(statementsNamingFeatureTables([named, indexComment, prefixed])).toEqual([named]);
  });

  it('names every record table of milestone 15', () => {
    for (const table of [
      'record_bodies',
      'issue_families',
      'measures',
      'measure_versions',
      'measure_labels',
      'measure_sponsors',
      'roll_calls',
      'member_votes',
      'position_claims',
      'position_claim_evidence',
      'record_body_members',
      'entity_topic_links',
      'issue_money_lists',
      'person_quotes',
      'person_replies',
      'record_scope_rules',
    ]) {
      expect(FEATURE_TABLES, table).toContain(table);
    }
  });

  it('the capture restores the client when the call throws', async () => {
    const db = getTestDb();
    await expect(
      captureStatements(async () => {
        await db.execute(sql`select 1`);
        throw new Error('fixture failure');
      }),
    ).rejects.toThrow('fixture failure');
    const { statements } = await captureStatements(() => db.execute(sql`select 2`));
    expect(statements).toHaveLength(1);
  });
});

describe('the record surface fixture', () => {
  it('inserts the rows and turns the switches, and clearRecordTables empties them', async () => {
    const db = getTestDb();
    await insertMoneySurfaceFixture(db);
    const fixture = await insertRecordSurfaceFixture(db);
    const live = await recordsLiveOfficeIds(db, [fixture.officeId], { recordsOn: true });
    expect([...live]).toEqual([fixture.officeId]);
    const flags = await db.execute<{ key: string; enabled: boolean }>(
      sql`select key, enabled from app_flags where key in ('records_on', 'topic_lines_on')
          order by key`,
      'objects',
    );
    expect(flags).toEqual([
      { key: 'records_on', enabled: true },
      { key: 'topic_lines_on', enabled: true },
    ]);
    await clearRecordTables(db);
    for (const table of [
      'record_bodies',
      'measures',
      'roll_calls',
      'member_votes',
      'person_quotes',
      'person_replies',
      'entity_topic_links',
    ]) {
      const [row] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table)}`,
        'objects',
      );
      expect(row?.n, table).toBe(0);
    }
    const off = await db.execute<{ enabled: boolean }>(
      sql`select enabled from app_flags where key in ('records_on', 'topic_lines_on')`,
      'objects',
    );
    expect(off.map((row) => row.enabled)).toEqual([false, false]);
    const [rules] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from record_scope_rules where lists <> 'on' or directions <> 'off'`,
      'objects',
    );
    expect(rules?.n).toBe(0);
  });
});
