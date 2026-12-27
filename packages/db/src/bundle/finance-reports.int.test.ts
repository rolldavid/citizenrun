import { civicId, financeReportSourceKey } from '@citizenrun/shared';
import type { BFinanceReportDeadline } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { revertBundle } from './load.ts';
import { clearStaging } from './stage.ts';

// B-finance_report_deadlines through loadBundle and revertBundle (D-945): upserted by id, retired
// when a full bundle no longer carries them, restored by a revert.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const LATEST = new Date('2027-01-17T06:00:00Z');
const REVERTED_AT = new Date('2027-01-18T06:00:00Z');

function report(
  ruleId: string,
  dueOn: string,
  election: { date: string; kind: 'general' } | null,
): BFinanceReportDeadline {
  const parts = {
    state: 'ZZ',
    level: 'county' as const,
    election_date: election?.date ?? null,
    election_kind: election?.kind ?? null,
    rule_id: ruleId,
    due_on: dueOn,
  };
  return {
    source_key: financeReportSourceKey(parts),
    ...parts,
    office_type_ids: null,
    name: `Fixture report ${ruleId}`,
    period_start: null,
    period_end: null,
    filed_with: 'local_filing_officer',
    agency_name: 'Fixture County Clerk',
    citation: 'Fixture Code 1-2-3',
    source_url: 'https://example.test/fixture-statute',
    quote: 'A fixture report is due on the fixture date.',
    calendar_source_url: null,
    calendar_agrees: null,
    checked_at: '2027-01-15T00:00:00.000Z',
    field_meta: {},
  };
}

const PRE_GENERAL = report('zz_pre_general', '2027-07-25', { date: '2027-08-03', kind: 'general' });
const YEAR_END = report('zz_year_end', '2028-01-31', null);

function input(minute: number, deadlines: readonly BFinanceReportDeadline[]) {
  const files: FixtureRows = {
    ...zzBundle({ today: TODAY, offices: 2 }),
    finance_report_deadlines: deadlines.map((row) => ({ ...row })),
  };
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files,
    geometry: zzGeometry(),
  };
}

type Live = { id: string; source_key: string; retired: boolean; name: string };

async function deadlines(): Promise<Live[]> {
  return getTestDb().execute<Live>(
    sql`select id, source_key, retired_at is not null as retired, name
        from finance_report_deadlines order by source_key`,
    'objects',
  );
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('finance report deadlines in a full bundle', () => {
  it('loads two rows, retires the one the next full bundle lacks, and a revert restores it', async () => {
    const db = getTestDb();
    const first = await loadFixture(db, input(0, [PRE_GENERAL, YEAR_END]), { now: NOW });
    expect(first.result.status).toBe('loaded');
    expect(first.result.stats.counts.finance_report_deadlines).toEqual({
      rows: 2,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    expect(await deadlines()).toEqual(
      [PRE_GENERAL, YEAR_END]
        .map((row) => ({
          id: civicId('finance_report_deadlines', row.source_key),
          source_key: row.source_key,
          retired: false,
          name: row.name,
        }))
        .sort((a, b) => a.source_key.localeCompare(b.source_key)),
    );
    const [stored] = await db.execute<{ election_date: string | null; level: string }>(
      sql`select election_date::text, level from finance_report_deadlines
          where source_key = ${PRE_GENERAL.source_key}`,
      'objects',
    );
    expect(stored).toEqual({ election_date: '2027-08-03', level: 'county' });

    const second = await loadFixture(db, input(1, [PRE_GENERAL]), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect(second.result.stats.counts.finance_report_deadlines?.retired).toBe(1);
    const afterSecond = await deadlines();
    expect(afterSecond.find((row) => row.source_key === YEAR_END.source_key)?.retired).toBe(true);
    expect(afterSecond.find((row) => row.source_key === PRE_GENERAL.source_key)?.retired).toBe(
      false,
    );

    await revertBundle(db, second.bundleId, REVERTED_AT);
    expect((await deadlines()).every((row) => !row.retired)).toBe(true);
  });

  it('a second load of the same rows writes nothing, and a changed row is updated', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, [PRE_GENERAL, YEAR_END]), { now: NOW });
    const same = await loadFixture(db, input(1, [PRE_GENERAL, YEAR_END]), { now: LATER });
    expect(same.result.stats.counts.finance_report_deadlines).toEqual({
      rows: 2,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
    const renamed = { ...YEAR_END, name: 'Fixture renamed report' };
    const changed = await loadFixture(db, input(2, [PRE_GENERAL, renamed]), { now: LATEST });
    expect(changed.result.stats.counts.finance_report_deadlines?.updated).toBe(1);
    expect((await deadlines()).map((row) => row.name)).toContain('Fixture renamed report');
  });

  it('a row holding an email address fails the personal_data gate', async () => {
    const db = getTestDb();
    const leaky = { ...YEAR_END, agency_name: 'Write to clerk@example.test' };
    const { result } = await loadFixture(db, input(0, [leaky]), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'personal_data')).toEqual({
      name: 'personal_data',
      passed: false,
      detail: 'finance_report_deadlines:1 agency_name',
    });
    expect(await deadlines()).toEqual([]);
  });

  it('the address of an official page passes with ten digits and fails with an email address or a written phone number', async () => {
    const db = getTestDb();
    const digits = { ...YEAR_END, source_url: 'https://example.test/pages/9195550100' };
    const email = { ...YEAR_END, source_url: 'https://example.test/?to=clerk%40example.test' };
    const phone = { ...YEAR_END, source_url: 'https://example.test/p/919-555-0100' };
    for (const [minute, row] of [email, phone].entries()) {
      const refused = await loadFixture(db, input(minute, [row]), { now: NOW });
      expect(refused.result.status).toBe('rejected');
      expect(refused.result.stats.gates.find((gate) => gate.name === 'personal_data')?.detail).toBe(
        'finance_report_deadlines:1 source_url',
      );
    }
    const passed = await loadFixture(db, input(2, [digits]), { now: LATER });
    expect(passed.result.status).toBe('loaded');
    expect(await deadlines()).toHaveLength(1);
  });
});
