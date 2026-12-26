import {
  civicId,
  filingKey,
  MATCHER_FEATURES,
  MATCHER_MODEL_NAME,
  parseName,
} from '@citizenrun/shared';
import type {
  AllowedFilingRow,
  BFiling,
  LinearModelFile,
  MatcherFeature,
} from '@citizenrun/shared';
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
  insertModelVersion,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonMerge,
} from '../testing/index.ts';
import type { FilingSourceEntry } from './match-staged.ts';

// Test helpers of the match core: staged rows written exactly as the loader writes them
// (PIPE-loader), fixture filing rows of the state ZZ, a ZZ office with an election, the world of
// one name pair, and filing matcher models.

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

/** A full source entry of the manifest's filing_sources, read at `fetchedAt`. */
export function fullSource(
  source: string,
  state = 'ZZ',
  rows = 0,
  fetchedAt = '2027-01-15T05:00:00.000Z',
): FilingSourceEntry {
  return { source, state, snapshot: 'full', fetched_at: fetchedAt, rows, complete: true };
}

/** The entries of a manifest whose lists were all read in full at `now`: one per source and state. */
export function readNow(rows: readonly BFiling[], now: Date): FilingSourceEntry[] {
  const counts = new Map<string, FilingSourceEntry>();
  for (const { source, state } of rows) {
    const key = `${source}|${state}`;
    const rowsSoFar = counts.get(key)?.rows ?? 0;
    counts.set(key, fullSource(source, state, rowsSoFar + 1, now.toISOString()));
  }
  return [...counts.values()];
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

const NAME_PAIR_TODAY = '2027-01-15';
const NAME_PAIR_ELECTION_DATE = '2027-11-02';

/** The fields of a name-pair fixture row that place its people and stage its filing. */
export type NamePairRow = {
  readonly filing: string;
  readonly person: string | null;
  readonly sameOffice: boolean;
  readonly notSamePerson: boolean;
  readonly twoPeople: boolean;
};

export type NamePairWorld = {
  officeId: string;
  officeSlug: string;
  electionId: string;
  electionDate: string;
  personIds: readonly string[];
};

/** A fresh ZZ jurisdiction, office, election and track (zzElection) with the row's people placed as the fixture says. */
export async function namePairWorld(db: Db, row: NamePairRow): Promise<NamePairWorld> {
  const zz = await zzElection(db, {
    today: NAME_PAIR_TODAY,
    electionDate: NAME_PAIR_ELECTION_DATE,
  });
  const personIds: string[] = [];
  if (row.person !== null) {
    const seat = row.sameOffice
      ? zz
      : await zzElection(db, {
          today: NAME_PAIR_TODAY,
          jurisdictionId: zz.jurisdictionId,
          window: 'none',
        });
    const parts = parseName(row.person);
    for (let i = 0; i < (row.twoPeople ? 2 : 1); i += 1) {
      const person = await insertPerson(db, {
        name: row.person,
        firstName: parts.first,
        middleName: parts.middle,
        lastName: parts.last,
        suffix: parts.suffix,
      });
      personIds.push(person.id);
      await insertOfficeholder(db, { officeId: seat.officeId, personId: person.id });
      if (row.notSamePerson) {
        await insertPersonMerge(db, {
          kind: 'split',
          fromPersonId: person.id,
          moved: {
            candidacy_ids: [],
            officeholder_ids: [],
            aliases: [row.filing],
            follower_ids: [],
            tag_post_ids: [],
            claim_id: null,
          },
        });
      }
    }
  }
  return {
    officeId: zz.officeId,
    officeSlug: zz.officeSlug,
    electionId: zz.electionId,
    electionDate: NAME_PAIR_ELECTION_DATE,
    personIds,
  };
}

/** The staged filing of the row's filing text for that world: office_hint the office's slug, raw.election_date the election's. */
export function namePairFiling(world: NamePairWorld, row: NamePairRow): BFiling {
  const parts = parseName(row.filing);
  return fixtureFiling({
    // Several rows hold the same name: a source per office keeps their filing keys apart.
    source: `zz-${world.officeSlug}`,
    office_hint: world.officeSlug,
    raw: {
      name: row.filing,
      first_name: parts.first,
      middle_name: parts.middle,
      last_name: parts.last,
      suffix: parts.suffix,
      election_date: world.electionDate,
    },
  });
}

const TEST_MATCHER_VERSION = '20270401-abcdef0';

/** A filing_matcher linear-v1 file for tests: every mean 0, scale 1, sign 0; intercept -5 and name_sim 10 unless given. */
export function testMatcherModel(
  input: {
    intercept?: number;
    coefs?: Partial<Record<MatcherFeature, number>>;
    version?: string;
  } = {},
): LinearModelFile {
  const coefs: Partial<Record<MatcherFeature, number>> = { name_sim: 10, ...input.coefs };
  return {
    format: 'linear-v1',
    name: MATCHER_MODEL_NAME,
    version: input.version ?? TEST_MATCHER_VERSION,
    link: 'logit',
    intercept: input.intercept ?? -5,
    features: MATCHER_FEATURES.map((name) => ({
      name,
      coef: coefs[name] ?? 0,
      mean: 0,
      scale: 1,
      sign: 0,
    })),
    metrics: {},
  };
}

/** Inserts a filing_matcher model_versions row through insertModelVersion. */
export async function insertTestMatcher(
  db: Db,
  model: unknown,
  input: { version?: string; status?: 'candidate' | 'active' | 'retired' } = {},
): Promise<{ id: string }> {
  const version = input.version ?? TEST_MATCHER_VERSION;
  const status = input.status ?? 'active';
  const row = await insertModelVersion(db, {
    name: MATCHER_MODEL_NAME,
    version,
    objectKey: `models/${MATCHER_MODEL_NAME}/${version}/model.json`,
    // Any JSON, so a test can store a malformed model.
    model: model as Record<string, unknown> | null,
    metrics: {},
    status,
    ...(status === 'active' ? { activatedAt: new Date() } : {}),
  });
  return { id: row.id };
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
