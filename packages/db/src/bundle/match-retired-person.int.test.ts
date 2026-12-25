import { civicId } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  fixtureFilingRow,
  getTestDb,
  insertClaim,
  insertDataBundle,
  insertDeclaration,
  insertPerson,
  insertSuppression,
  insertUnmatchedFiling,
  insertUser,
} from '../testing/index.ts';
import { applyFilingDecision } from './apply-filing-decision.ts';
import { revertBundle } from './load.ts';
import { noticeEnqueue, stageFilings, zzElection } from './match.fixtures.ts';
import type { ZzElection } from './match.fixtures.ts';
import { matchFilings } from './match.ts';
import type { MatchCounts } from './match.ts';

// A filing that names a person who is retired (PIPE-filing-match): one a revert retired comes back;
// one a merge, a takedown or anything else retired stays out, and no filing is dropped unsaid.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const REVERTED_AT = new Date('2027-01-16T18:00:00Z');
const AGAIN = new Date('2027-01-17T18:00:00Z');
const REVERTED_AGAIN = new Date('2027-01-18T18:00:00Z');

let db: Db;
let zz: ZzElection;
let row: BFiling;
let personId: string;
let candidacyId: string;

beforeEach(async () => {
  db = getTestDb();
  await db.execute(sql`delete from staging.bundle_rows`);
  zz = await zzElection(db, { today: TODAY, electionDate: '2027-11-02', window: 'none' });
  row = fixtureFilingRow({
    officeHint: zz.officeSlug,
    raw: { name: 'Fixture Newcomer', first_name: 'Fixture', last_name: 'Newcomer' },
  });
  personId = civicId('people', `filing:${row.filing_key}`);
  candidacyId = civicId('candidacies', row.filing_key);
});

/** The filing matched under a new loaded bundle. */
async function matched(now = AGAIN): Promise<{ bundleId: string; counts: MatchCounts }> {
  const bundle = await insertDataBundle(db, { kind: 'filings', status: 'loaded', loadedAt: now });
  await stageFilings(db, bundle.id, [row], []);
  const outcome = await matchFilings(db, bundle.id, {
    approved: true,
    now,
    enqueue: noticeEnqueue(),
  });
  expect(outcome.status).toBe('matched');
  const [stored] = await db.execute<{ match: unknown }>(
    sql`select stats -> 'match' as match from data_bundles where id = ${bundle.id}::uuid`,
    'objects',
  );
  expect(stored?.match).toEqual(outcome.match);
  return { bundleId: bundle.id, counts: outcome.match };
}

/** The first match, which creates the person, reverted. */
async function matchedAndReverted(): Promise<void> {
  const { bundleId, counts } = await matched(NOW);
  expect(counts).toMatchObject({ created: 1 });
  await revertBundle(db, bundleId, REVERTED_AT);
}

/** Whether the person is live, whom the filing's candidacy names, and why the filing waits. */
async function state(): Promise<{ live: boolean; runner: string | null; waits: string | null }> {
  const [found] = await db.execute<{ live: boolean; runner: string | null; waits: string | null }>(
    sql`select (select retired_at is null from people where id = ${personId}::uuid) as live,
               (select c.person_id::text from candidacy_filings f join candidacies c on c.id = f.candidacy_id
                where f.filing_key = ${row.filing_key}) as runner,
               (select reason from unmatched_filings
                where filing_key = ${row.filing_key} and resolved_at is null) as waits`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No row.');
  }
  return found;
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const [found] = await db.execute<{ n: number }>(query, 'objects');
  return found?.n ?? -1;
}

describe('a filing whose person is retired', () => {
  it('brings back one a revert retired, and a revert of that retires them again', async () => {
    await matchedAndReverted();
    expect(await state()).toEqual({ live: false, runner: null, waits: null });

    for (const [at, revertedAt] of [
      [AGAIN, REVERTED_AGAIN],
      [new Date('2027-01-19T18:00:00Z'), new Date('2027-01-20T18:00:00Z')],
    ] as const) {
      const again = await matched(at);
      expect(again.counts).toMatchObject({ created: 1, queued: 0 });
      expect(await state()).toEqual({ live: true, runner: personId, waits: null });
      await revertBundle(db, again.bundleId, revertedAt);
      expect(await state()).toEqual({ live: false, runner: null, waits: null });
    }
    await matched(new Date('2027-01-21T18:00:00Z'));
    expect(await state()).toEqual({ live: true, runner: personId, waits: null });
  });

  it('keeps one who came back when a revert keeps their candidacy', async () => {
    await matchedAndReverted();
    const again = await matched();
    await insertDeclaration(db, { officeId: zz.officeId, candidacyId });
    expect(await revertBundle(db, again.bundleId, REVERTED_AGAIN)).toEqual({ keptCandidacies: 1 });
    expect(await state()).toMatchObject({ live: true });
    expect(
      await count(sql`select count(*)::int as n from candidacies where id = ${candidacyId}::uuid`),
    ).toBe(1);
  });

  it('brings one back without the owner whose account was deleted before the revert', async () => {
    const { bundleId } = await matched(NOW);
    const owner = await insertUser(db);
    await insertClaim(db, { personId, userId: owner.id, status: 'approved' });
    await db.execute(
      sql`update people set claimed_by = ${owner.id}::uuid where id = ${personId}::uuid`,
    );
    // The last step of an account's deletion; the person stays, without an owner.
    await db.execute(sql`delete from users where id = ${owner.id}::uuid`);
    expect(await state()).toMatchObject({ live: true });
    await revertBundle(db, bundleId, REVERTED_AT);
    expect(await state()).toMatchObject({ live: false });
    await matched();
    expect(await state()).toEqual({ live: true, runner: personId, waits: null });
    expect(
      await count(
        sql`select count(*)::int as n from people where id = ${personId}::uuid and claimed_by is null`,
      ),
    ).toBe(1);
  });

  /** The admin merge of the filing's person, which moves the candidacy along (E-ADM-53). */
  async function merge(): Promise<string> {
    const survivor = await insertPerson(db, {
      name: 'Zelda Quux',
      firstName: 'Zelda',
      lastName: 'Quux',
    });
    await db.execute(
      sql`update candidacies set person_id = ${survivor.id}::uuid where person_id = ${personId}::uuid`,
    );
    await db.execute(
      sql`update people set merged_into = ${survivor.id}::uuid, retired_at = ${NOW.toISOString()}::timestamptz
          where id = ${personId}::uuid`,
    );
    return survivor.id;
  }

  it('leaves one an admin merged away, and gives the filing to the person they were merged into', async () => {
    const { bundleId } = await matched(NOW);
    const survivor = await merge();
    await revertBundle(db, bundleId, REVERTED_AT);
    expect((await matched()).counts).toMatchObject({ created: 1, queued: 0 });
    expect(await state()).toEqual({ live: false, runner: survivor, waits: null });
  });

  it('queues the filing when the person they were merged into is retired too', async () => {
    const { bundleId } = await matched(NOW);
    const survivor = await merge();
    await revertBundle(db, bundleId, REVERTED_AT);
    await db.execute(sql`update people set retired_at = now() where id = ${survivor}::uuid`);
    expect((await matched()).counts).toMatchObject({ created: 0, queued: 1 });
    expect(await state()).toEqual({ live: false, runner: null, waits: 'person_retired' });
  });

  it('leaves one a takedown keeps down, counts the filing and does not queue it', async () => {
    await matchedAndReverted();
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: `filing:${row.filing_key}`,
      field: '*',
    });
    expect((await matched()).counts).toMatchObject({ created: 0, queued: 0, skipped: 1 });
    expect(await state()).toEqual({ live: false, runner: null, waits: null });
  });

  it('leaves one a takedown retired in a revert or a load, also once it is lifted', async () => {
    const { bundleId } = await matched(NOW);
    // A load retires a suppressed person; the revert after it finds them retired.
    const suppression = await insertSuppression(db, {
      targetTable: 'people',
      targetKey: `filing:${row.filing_key}`,
      field: '*',
    });
    await db.execute(
      sql`update people set retired_at = ${NOW.toISOString()}::timestamptz where id = ${personId}::uuid`,
    );
    await revertBundle(db, bundleId, REVERTED_AT);
    await db.execute(sql`delete from suppressions where id = ${suppression.id}::uuid`);
    expect((await matched()).counts).toMatchObject({ created: 0, queued: 1 });
    expect(await state()).toEqual({ live: false, runner: null, waits: 'person_retired' });
  });

  it('counts a filing whose own candidacy a takedown keeps down', async () => {
    await insertSuppression(db, {
      targetTable: 'candidacies',
      targetKey: row.filing_key,
      field: '*',
    });
    expect((await matched()).counts).toMatchObject({ created: 0, queued: 0, skipped: 1 });
    expect(await state()).toMatchObject({ runner: null, waits: null });
  });

  it.each(['by the previous code, which left no mark', 'for another reason after they came back'])(
    'queues the filing of one retired %s, once, and an admin may bring them back',
    async (how) => {
      await matchedAndReverted();
      if (how.startsWith('by')) {
        await db.execute(sql`update people set reverted_at = null where id = ${personId}::uuid`);
      } else {
        await db.execute(
          sql`update people set retired_at = ${AGAIN.toISOString()}::timestamptz where id = ${personId}::uuid`,
        );
      }
      expect((await matched()).counts).toMatchObject({ created: 0, queued: 1 });
      expect(await state()).toEqual({ live: false, runner: null, waits: 'person_retired' });
      expect((await matched(REVERTED_AGAIN)).counts).toMatchObject({ known: 1, queued: 0 });

      const admin = await insertUser(db);
      const decide = async () => {
        const [open] = await db.execute<{ id: string }>(
          sql`select id from unmatched_filings where filing_key = ${row.filing_key}`,
          'objects',
        );
        return db.transaction((tx) =>
          applyFilingDecision(tx, {
            unmatchedId: open?.id ?? '',
            decision: {
              action: 'create',
              officeId: zz.officeId,
              electionId: zz.electionId,
              person: {
                name: row.raw.name,
                firstName: null,
                middleName: null,
                lastName: null,
                suffix: null,
                party: null,
              },
            },
            decidedBy: admin.id,
            features: null,
            now: REVERTED_AGAIN,
          }),
        );
      };
      const takedown = await insertSuppression(db, {
        targetTable: 'people',
        targetKey: `filing:${row.filing_key}`,
        field: '*',
      });
      await expect(decide()).rejects.toMatchObject({ code: 'person_unavailable' });
      await db.execute(sql`delete from suppressions where id = ${takedown.id}::uuid`);
      await expect(decide()).resolves.toMatchObject({ resolution: 'created', personId });
      expect(await state()).toEqual({ live: true, runner: personId, waits: null });
    },
  );

  /** An admin's stored decision that gives the filing to `chosen`, whose candidacy is gone. */
  async function decidedFor(chosen: string): Promise<void> {
    const admin = await insertUser(db);
    await insertUnmatchedFiling(db, {
      filingKey: row.filing_key,
      source: row.source,
      state: row.state,
      raw: row.raw,
      resolution: 'matched',
      officeId: zz.officeId,
      personId: chosen,
      decidedBy: admin.id,
      resolvedAt: NOW,
    });
  }

  it('brings back the person of a stored decision when a revert retired them', async () => {
    await matchedAndReverted();
    await decidedFor(personId);
    const again = await matched();
    expect(again.counts).toMatchObject({ known: 1, skipped: 0 });
    expect(await state()).toEqual({ live: true, runner: personId, waits: null });
    await revertBundle(db, again.bundleId, REVERTED_AGAIN);
    expect(await state()).toEqual({ live: false, runner: null, waits: null });
  });

  it('leaves the person of a stored decision retired when the office has no election left', async () => {
    await matchedAndReverted();
    await decidedFor(personId);
    await db.execute(
      sql`update elections set retired_at = now() where id = ${zz.electionId}::uuid`,
    );
    expect((await matched()).counts).toMatchObject({ known: 1, skipped: 1 });
    expect(await state()).toMatchObject({ live: false, runner: null });
  });

  it('counts the filing of a stored decision whose person a load retired by absence', async () => {
    const person = await insertPerson(db, { retiredAt: NOW });
    await decidedFor(person.id);
    expect((await matched()).counts).toMatchObject({ known: 1, created: 0, skipped: 1 });
    expect(await state()).toMatchObject({ runner: null });
    expect(
      await count(
        sql`select count(*)::int as n from people where id = ${person.id}::uuid and retired_at is not null`,
      ),
    ).toBe(1);
  });
});
