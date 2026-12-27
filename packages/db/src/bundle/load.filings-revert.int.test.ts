import { civicId } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  fixtureFilingRow,
  fixtureFilingSource,
  getTestDb,
  insertBundleChange,
  insertCandidacy,
  insertClaim,
  insertDataBundle,
  insertDeclaration,
  insertPerson,
  insertResult,
  insertUser,
} from '../testing/index.ts';
import { revertBundle } from './load.ts';
import { matchFilings } from './match.ts';
import {
  forgetNoticeBoss,
  noticeEnqueue,
  stageFilings,
  stageResult,
  zzElection,
} from './match.fixtures.ts';
import type { ZzElection } from './match.fixtures.ts';
import { clearStaging } from './stage.ts';

// revertBundle over a bundle's filing match (PIPE-loader-hold-revert, PC04-19): what the match
// wrote is undone, except a candidacy a declaration or a live claim holds, its person, and an
// unmatched row an admin resolved.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const REVERTED_AT = new Date('2027-01-16T18:00:00Z');
const ELECTION_DATE = '2027-11-02';
const RESULTS_URL = 'https://example.test/zz-results';

let db: Db;
let zz: ZzElection;

/** The filing that becomes a new person and candidacy. */
function newcomer(): BFiling {
  return fixtureFilingRow({
    officeHint: zz.officeSlug,
    raw: { name: 'Fixture Newcomer', first_name: 'Fixture', last_name: 'Newcomer' },
  });
}

/** A filing no jurisdiction takes: it is queued. */
function stray(): BFiling {
  return fixtureFilingRow({
    raw: {
      name: 'Fixture Wanderer',
      first_name: 'Fixture',
      last_name: 'Wanderer',
      jurisdiction_text: 'Fixture Nowhere At All',
      office_text: 'Fixture Unknown Board',
    },
  });
}

/** A loaded bundle with the rows staged as the loader stages them, matched by the core. */
async function matchedBundle(rows: readonly BFiling[], withResult = false): Promise<string> {
  const bundle = await insertDataBundle(db, { kind: 'filings', status: 'loaded' });
  await stageFilings(db, bundle.id, rows, [
    { ...fixtureFilingSource('zz-list', rows.length), complete: true },
  ]);
  if (withResult) {
    const result = await insertResult(db, {
      officeId: zz.officeId,
      electionId: zz.electionId,
      electionDate: ELECTION_DATE,
      kind: 'general',
      certified: true,
      candidates: [{ name: 'Fixture Stranger', party: null, votes: 10, winner: true }],
      sourceUrl: RESULTS_URL,
    });
    await stageResult(db, bundle.id, 1, result.id, {
      source_key: result.sourceKey,
      office_key: zz.officeSlug,
      election_date: ELECTION_DATE,
      kind: 'general',
      candidates: [{ name: 'Fixture Stranger', party: null, votes: 10, winner: true }],
      certified: true,
    });
    await insertBundleChange(db, {
      bundleId: bundle.id,
      tableName: 'results',
      rowKey: { id: result.id },
      op: 'insert',
      before: null,
    });
  }
  const outcome = await matchFilings(db, bundle.id, {
    approved: true,
    now: NOW,
    enqueue: noticeEnqueue(),
  });
  expect(outcome.status).toBe('matched');
  return bundle.id;
}

async function one<T>(query: ReturnType<typeof sql>): Promise<T | undefined> {
  const [row] = await db.execute<T & Record<string, unknown>>(query, 'objects');
  return row;
}

async function candidacy(id: string) {
  return one<{ status: string; status_history: unknown }>(
    sql`select status, status_history from candidacies where id = ${id}::uuid`,
  );
}

async function personRetired(id: string): Promise<boolean | undefined> {
  return (
    await one<{ retired: boolean }>(
      sql`select retired_at is not null as retired from people where id = ${id}::uuid`,
    )
  )?.retired;
}

async function countOf(query: ReturnType<typeof sql>): Promise<number> {
  return (await one<{ n: number }>(query))?.n ?? -1;
}

function newcomerIds(): { key: string; candidacyId: string; personId: string } {
  const key = newcomer().filing_key;
  return {
    key,
    candidacyId: civicId('candidacies', key),
    personId: civicId('people', `filing:${key}`),
  };
}

beforeEach(async () => {
  db = getTestDb();
  await clearStaging(db);
  zz = await zzElection(db, { today: TODAY, electionDate: ELECTION_DATE, window: 'none' });
});

afterAll(() => {
  forgetNoticeBoss();
});

describe('revertBundle after a filing match', () => {
  it('undoes the candidacies, filings, aliases, unmatched rows, people, declarations and updates', async () => {
    // A candidacy of an earlier load whose key the full snapshot lacks: it becomes withdrawn.
    const incumbentKey = fixtureFilingRow({
      officeHint: zz.officeSlug,
      raw: { name: 'Fixture Incumbent', first_name: 'Fixture', last_name: 'Incumbent' },
    }).filing_key;
    const incumbent = await insertPerson(db, {
      name: 'Fixture Incumbent',
      firstName: 'Fixture',
      lastName: 'Incumbent',
    });
    const earlier = await insertCandidacy(db, {
      personId: incumbent.id,
      electionId: zz.electionId,
      filingKey: incumbentKey,
      source: 'zz-list',
      status: 'filed',
    });
    // The read of the day before lacked it too, so this one makes it gone.
    await db.execute(
      sql`update candidacy_filings
          set last_seen_at = '2027-01-10T05:00:00Z', missed_at = '2027-01-14T05:00:00Z'
          where filing_key = ${incumbentKey}`,
    );
    const declarer = await insertUser(db);
    const declaration = await insertDeclaration(db, {
      userId: declarer.id,
      officeId: zz.officeId,
      electionId: zz.electionId,
    });
    const before = await candidacy(earlier.id);

    const bundleId = await matchedBundle([newcomer(), stray()], true);
    const ids = newcomerIds();
    expect((await candidacy(earlier.id))?.status).toBe('withdrawn');
    expect(await candidacy(ids.candidacyId)).toBeDefined();
    expect(await personRetired(ids.personId)).toBe(false);
    expect(await countOf(sql`select count(*)::int as n from unmatched_filings`)).toBe(2); // the stray filing and the certified result's unknown name
    expect(
      await countOf(
        sql`select count(*)::int as n from declarations where id = ${declaration.id}::uuid and ended_at is not null`,
      ),
    ).toBe(1);

    expect(await revertBundle(db, bundleId, REVERTED_AT)).toEqual({ keptCandidacies: 0 });

    expect(await candidacy(ids.candidacyId)).toBeUndefined();
    expect(
      await countOf(
        sql`select count(*)::int as n from candidacy_filings where filing_key = ${ids.key}`,
      ),
    ).toBe(0);
    expect(
      await countOf(
        sql`select count(*)::int as n from person_aliases where person_id = ${ids.personId}::uuid`,
      ),
    ).toBe(0);
    expect(await personRetired(ids.personId)).toBe(true);
    expect(await countOf(sql`select count(*)::int as n from unmatched_filings`)).toBe(0);
    expect(await candidacy(earlier.id)).toEqual(before);
    expect(
      await countOf(
        sql`select count(*)::int as n from candidacy_filings
            where filing_key = ${incumbentKey} and gone_at is null
              and missed_at = '2027-01-14T05:00:00Z'`,
      ),
    ).toBe(1);
    expect(
      await countOf(
        sql`select count(*)::int as n from declarations where id = ${declaration.id}::uuid and ended_at is null`,
      ),
    ).toBe(1);
    expect(
      await countOf(sql`select count(*)::int as n from data_bundles
                        where id = ${bundleId}::uuid and status = 'reverted'`),
    ).toBe(1);
  });

  it('a candidacy linked to a declaration is kept', async () => {
    const bundleId = await matchedBundle([newcomer()]);
    const ids = newcomerIds();
    await insertDeclaration(db, { officeId: zz.officeId, candidacyId: ids.candidacyId });
    expect(await revertBundle(db, bundleId, REVERTED_AT)).toEqual({ keptCandidacies: 1 });
    expect(await candidacy(ids.candidacyId)).toBeDefined();
    expect(await personRetired(ids.personId)).toBe(false);
  });

  for (const status of ['pending', 'approved'] as const) {
    it(`a candidacy whose person has a ${status} claim is kept and its person stays live`, async () => {
      const bundleId = await matchedBundle([newcomer()]);
      const ids = newcomerIds();
      await insertClaim(db, { personId: ids.personId, status });
      expect(await revertBundle(db, bundleId, REVERTED_AT)).toEqual({ keptCandidacies: 1 });
      expect(await candidacy(ids.candidacyId)).toBeDefined();
      expect(await personRetired(ids.personId)).toBe(false);
    });
  }

  it('a rejected claim keeps nothing', async () => {
    const bundleId = await matchedBundle([newcomer()]);
    const ids = newcomerIds();
    await insertClaim(db, { personId: ids.personId, status: 'rejected' });
    expect(await revertBundle(db, bundleId, REVERTED_AT)).toEqual({ keptCandidacies: 0 });
    expect(await candidacy(ids.candidacyId)).toBeUndefined();
    expect(await personRetired(ids.personId)).toBe(true);
  });

  it('an unmatched row an admin resolved is kept', async () => {
    const bundleId = await matchedBundle([stray()]);
    const key = stray().filing_key;
    await db.execute(
      sql`update unmatched_filings set resolution = 'rejected', resolved_at = ${NOW.toISOString()}::timestamptz
          where filing_key = ${key}`,
    );
    await revertBundle(db, bundleId, REVERTED_AT);
    expect(
      await countOf(
        sql`select count(*)::int as n from unmatched_filings where filing_key = ${key} and resolution = 'rejected'`,
      ),
    ).toBe(1);
  });
});
