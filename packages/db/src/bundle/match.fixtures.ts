import { civicId, filingKey } from '@citizenrun/shared';
import type { AllowedFilingRow, BFiling } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { fromDrizzle } from 'pg-boss';
import type { PgBoss } from 'pg-boss';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  createTestBoss,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
} from '../testing/index.ts';
import type { FilingSourceEntry } from './match-staged.ts';

// Test helpers of the match core: staged rows written exactly as the loader writes them
// (PIPE-loader), fixture filing rows of the state ZZ, and a ZZ office with an election.

const DAY_MS = 86_400_000;

function datePlus(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Stages filings rows and filing sources of a bundle as the loader does. */
export async function stageFilings(
  db: Db,
  bundleId: string,
  rows: readonly BFiling[],
  sources: readonly FilingSourceEntry[],
): Promise<void> {
  const values = [
    ...rows.map(
      (row, line) =>
        sql`(${bundleId}::uuid, 'filings', ${line}, ${civicId('candidacies', row.filing_key)}::uuid,
             ${row.filing_key}, ${JSON.stringify(row)}::jsonb)`,
    ),
    ...sources.map(
      (source, line) =>
        sql`(${bundleId}::uuid, 'filing_sources', ${line}, null, ${`${source.source}|${source.state}`},
             ${JSON.stringify(source)}::jsonb)`,
    ),
  ];
  for (let start = 0; start < values.length; start += 1000) {
    await db.execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          values ${sql.join(values.slice(start, start + 1000), sql`, `)}`,
    );
  }
}

/** Stages one results row of a bundle as the loader does: `id` the result's civic id. */
export async function stageResult(
  db: Db,
  bundleId: string,
  line: number,
  resultId: string,
  data: Record<string, unknown> & { source_key: string },
): Promise<void> {
  await db.execute(
    sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
        values (${bundleId}::uuid, 'results', ${line}, ${resultId}::uuid, ${data.source_key},
                ${JSON.stringify(data)}::jsonb)`,
  );
}

/** A full source entry of the manifest's filing_sources. */
export function fullSource(source: string, state = 'ZZ', rows = 0): FilingSourceEntry {
  return { source, state, snapshot: 'full', fetched_at: '2027-01-15T05:00:00.000Z', rows };
}

export type FixtureFilingOverrides = {
  state?: string;
  source?: string;
  election_kind?: BFiling['election_kind'];
  office_hint?: string | null;
  raw?: Partial<AllowedFilingRow>;
};

/** A `filed` filings row of state ZZ from the source `zz-list`, its key built by filingKey. */
export function fixtureFiling(overrides: FixtureFilingOverrides = {}): BFiling {
  const raw: AllowedFilingRow = {
    name: 'Fixture Filer',
    first_name: 'Fixture',
    middle_name: null,
    last_name: 'Filer',
    suffix: null,
    office_text: 'Fixture Council',
    district_text: null,
    jurisdiction_text: 'Fixture County',
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2027-11-02',
    source_url: 'https://example.test/zz-list',
    ...overrides.raw,
  };
  const state = overrides.state ?? 'ZZ';
  const source = overrides.source ?? 'zz-list';
  const key = filingKey({
    state,
    source,
    electionDate: raw.election_date,
    officeText: raw.office_text,
    rawName: raw.name,
  });
  return {
    source_key: key,
    filing_key: key,
    source,
    state,
    election_kind: overrides.election_kind ?? 'general',
    office_hint: overrides.office_hint ?? null,
    raw,
  };
}

export type ZzElection = {
  jurisdictionId: string;
  districtId: string;
  officeId: string;
  officeSlug: string;
  electionId: string;
};

export type ZzElectionOptions = {
  /** Today's date for the filing window, `YYYY-MM-DD`. */
  today: string;
  electionDate?: string;
  kind?: 'primary' | 'general' | 'primary_runoff' | 'general_runoff' | 'special';
  party?: string | null;
  /** A track open 10 days either side of today (default), or none. */
  window?: 'open' | 'none';
  state?: string;
  jurisdictionId?: string;
  jurisdictionName?: string;
  districtId?: string;
  districtName?: string;
  officeId?: string;
  officeTitle?: string;
  officeSlug?: string;
  officeTypeId?: string;
};

/** A `Fixture` jurisdiction, district, office and election in ZZ, reusing the parents given. */
export async function zzElection(db: Db, opts: ZzElectionOptions): Promise<ZzElection> {
  const state = opts.state ?? 'ZZ';
  const jurisdictionId =
    opts.jurisdictionId ??
    (
      await insertJurisdiction(db, {
        state,
        ...(opts.jurisdictionName === undefined ? {} : { name: opts.jurisdictionName }),
      })
    ).id;
  const districtId =
    opts.districtId ??
    (
      await insertDistrict(db, {
        jurisdictionId,
        ...(opts.districtName === undefined ? {} : { name: opts.districtName }),
      })
    ).id;
  let officeId = opts.officeId;
  let officeSlug = opts.officeSlug ?? '';
  if (officeId === undefined) {
    const office = await insertOffice(db, {
      jurisdictionId,
      districtId,
      state,
      ...(opts.officeTitle === undefined ? {} : { title: opts.officeTitle }),
      ...(opts.officeSlug === undefined ? {} : { slug: opts.officeSlug }),
      ...(opts.officeTypeId === undefined ? {} : { officeTypeId: opts.officeTypeId }),
    });
    officeId = office.id;
    officeSlug = office.slug;
  }
  const election = await insertElection(db, {
    officeId,
    electionDate: opts.electionDate ?? '2027-11-02',
    kind: opts.kind ?? 'general',
    party: opts.party ?? null,
  });
  if ((opts.window ?? 'open') === 'open') {
    await insertFilingTrack(db, {
      electionId: election.id,
      opensOn: datePlus(opts.today, -10),
      closesOn: datePlus(opts.today, 10),
    });
  }
  return { jurisdictionId, districtId, officeId, officeSlug, electionId: election.id };
}

let noticeBoss: Promise<PgBoss> | null = null;

/**
 * An Enqueue that sends any payload as given on this worker's harness pg-boss, inside the
 * caller's transaction when one is passed, with its start delay; the jobs are read back with
 * noticeJobs.
 */
export function noticeEnqueue(): Enqueue {
  return async (name, payload, options = {}) => {
    noticeBoss ??= createTestBoss();
    const boss = await noticeBoss;
    return boss.send(name, payload as object, {
      ...(options.tx === undefined ? {} : { db: fromDrizzle(options.tx, sql) }),
      ...(options.startAfter === undefined ? {} : { startAfter: options.startAfter }),
    });
  };
}

/** Forgets the harness pg-boss of noticeEnqueue, which the harness stops after each file. */
export function forgetNoticeBoss(): void {
  noticeBoss = null;
}

/** The notify.event jobs, oldest first, with each one's delay in whole seconds. */
export async function noticeJobs(db: Db): Promise<{ data: unknown; delaySeconds: number }[]> {
  const rows = await db.execute<{ data: unknown; delay: number }>(
    sql`select data, round(extract(epoch from (start_after - created_on)))::int as delay
        from pgboss.job where name = 'notify.event' order by created_on, id`,
    'objects',
  );
  return rows.map((r) => ({ data: r.data, delaySeconds: r.delay }));
}
