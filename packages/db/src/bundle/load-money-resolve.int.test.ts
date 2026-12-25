import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { getTestDb } from '../testing/index.ts';
import { checkReferences } from './load-money-resolve.ts';
import type { PersonResolution } from './load-money-resolve.ts';

// checkReferences over the staged change log (PIPE-money-loader step 3): a row of a donor the bundle
// no longer carries passes only when the log of its subject ends on or after that row.

const NOBODY: PersonResolution = { resolved: new Map(), pending: new Set(), unknown: new Set() };
const HERE = 'fixture:here';
const NOT_PLATFORM = { is_platform: false };

type Change = {
  subject: string;
  type?: string;
  on: string;
  value: unknown;
  issue?: string;
};

/** Stages one donor, HERE, and the changes, in lines from 1. */
async function stage(changes: readonly Change[]): Promise<string> {
  const db = getTestDb();
  const bundleId = newId();
  const rows = changes.map(({ subject, type, on, value, issue }) => ({
    subject_type: type ?? 'entity_display_name',
    subject_key: subject,
    entity_key: subject,
    issue_id: issue ?? null,
    new_value: value,
    changed_on: on,
  }));
  await db.execute(
    sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, source_key, data)
        values (${bundleId}::uuid, 'money', 'donor_entities', '', 1, ${HERE}, '{}'::jsonb)`,
  );
  await db.execute(
    sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, source_key, data)
        select ${bundleId}::uuid, 'money', 'label_changes', '', r.n, r.n::text, r.data
        from jsonb_array_elements(${JSON.stringify(rows)}::jsonb) with ordinality as r(data, n)`,
  );
  await db.execute(sql`analyze staging.money_records_rows`);
  return bundleId;
}

const refused = async (changes: readonly Change[]) => {
  const { failures, total } = await checkReferences(getTestDb(), await stage(changes), NOBODY);
  expect(total).toBe(failures.length);
  return failures.map(({ line }) => line);
};

afterEach(async () => {
  await getTestDb().execute(sql`delete from staging.money_records_rows`);
});

describe('checkReferences over label_changes', () => {
  it('accepts the rows of a missing donor up to the day its label ended, and no others', async () => {
    const named = { display_name: 'Fixture Name' };
    expect(
      await refused([
        { subject: HERE, on: '2026-05-01', value: named },
        // Ended by a removal, also on the day of the row itself.
        { subject: 'ended', on: '2026-04-01', value: named },
        { subject: 'ended', on: '2026-05-01', value: named },
        { subject: 'ended', on: '2026-05-01', value: null },
        // Given a label again after it ended.
        { subject: 'again', on: '2026-04-01', value: null },
        { subject: 'again', on: '2026-05-01', value: named }, // 6
        { subject: 'never', on: '2026-05-01', value: named }, // 7
        // The platform flag ends with false; the subject type is part of the subject.
        {
          subject: 'flag',
          type: 'entity_platform',
          on: '2026-04-01',
          value: { is_platform: true },
        },
        { subject: 'flag', type: 'entity_platform', on: '2026-05-01', value: NOT_PLATFORM },
        { subject: 'flag', on: '2026-04-01', value: named }, // 10
        { subject: 'more', on: '2026-04-01', value: { ...NOT_PLATFORM, note: 'kept' } }, // 11
        // Ended twice: the later end counts.
        { subject: 'twice', on: '2026-03-01', value: null },
        { subject: 'twice', on: '2026-04-01', value: named },
        { subject: 'twice', on: '2026-05-01', value: null },
        // An issue that does not exist is refused whatever the log says.
        { subject: 'ended', on: '2026-04-01', value: named, issue: 'not-an-issue' }, // 15
      ]),
    ).toEqual([6, 7, 10, 11, 15]);
  });

  it('checks thousands of rows of missing donors in one pass', { timeout: 120_000 }, async () => {
    const changes = Array.from({ length: 2_000 }, (_, n): Change[] => [
      { subject: `gone-${String(n)}`, on: '2026-04-01', value: { display_name: 'Fixture' } },
      { subject: `gone-${String(n)}`, on: '2026-05-01', value: null },
    ]).flat();
    const bundleId = await stage(changes);
    const started = performance.now();
    const { total } = await checkReferences(getTestDb(), bundleId, NOBODY);
    const ms = performance.now() - started;
    expect(total).toBe(0);
    // One look through the whole log for each row took over 10 seconds; one pass takes a fraction.
    expect(ms).toBeLessThan(4_000);
  });
});
