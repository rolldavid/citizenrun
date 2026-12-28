import { civicId } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import {
  fixtureFilingRow,
  getTestDb,
  insertCandidacy,
  insertClaim,
  insertDataBundle,
  insertDeclaration,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
  insertUnmatchedFiling,
  insertUser,
} from '../testing/index.ts';
import { applyFilingDecision } from './apply-filing-decision.ts';
import { joinPeople, partPeople, takeBackPersonMerge, undoJoinsOf } from './join-people.ts';
import { revertBundle } from './load.ts';
import { noticeEnqueue, readNow, stageFilings, zzElection } from './match.fixtures.ts';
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
async function matched(
  now = AGAIN,
  rows: readonly BFiling[] = [row],
): Promise<{ bundleId: string; counts: MatchCounts }> {
  const bundle = await insertDataBundle(db, { kind: 'filings', status: 'loaded', loadedAt: now });
  await stageFilings(db, bundle.id, rows, readNow(rows, now));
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

  it('queues the filing of one the previous code retired for a takedown since lifted', async () => {
    const { bundleId } = await matched(NOW);
    // It left no mark, and the revert after it finds them retired.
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

  /** The takedown of a whole person. */
  const suppress = (targetKey: string) =>
    insertSuppression(db, { targetTable: 'people', targetKey, field: '*' });

  it('takes down one a filing made, and brings them back once the takedown is lifted', async () => {
    await matched(NOW);
    const suppression = await suppress(`filing:${row.filing_key}`);
    expect((await matched()).counts).toMatchObject({ known: 1, created: 0, queued: 0 });
    // Their candidacy stays theirs, so that no later filing makes them a second page. Another source's
    // filing may be of someone else with the name, so an admin decides.
    expect(await state()).toEqual({ live: false, runner: personId, waits: null });
    const first = row;
    row = { ...first, source_key: `${first.source_key}2`, filing_key: `${first.filing_key}2` };
    expect((await matched(REVERTED_AGAIN)).counts).toMatchObject({
      created: 0,
      queued: 1,
      skipped: 0,
    });
    expect(
      await count(sql`select count(*)::int as n from people where name = ${row.raw.name}`),
    ).toBe(1);

    await db.execute(sql`delete from suppressions where id = ${suppression.id}::uuid`);
    row = first;
    expect((await matched(new Date('2027-01-20T18:00:00Z'))).counts).toMatchObject({ known: 1 });
    expect(await state()).toEqual({ live: true, runner: personId, waits: null });
  });

  it('keeps out a live person under a takedown whom a merge leads to', async () => {
    const { bundleId } = await matched(NOW);
    const survivor = await merge();
    await revertBundle(db, bundleId, REVERTED_AT);
    const owner = await insertUser(db);
    // A claimed page is not retired, and still no filing may name its person.
    await db.execute(
      sql`update people set claimed_by = ${owner.id}::uuid where id = ${survivor}::uuid`,
    );
    const [{ key } = { key: '' }] = await db.execute<{ key: string }>(
      sql`select source_key as key from people where id = ${survivor}::uuid`,
      'objects',
    );
    await suppress(key);
    expect((await matched()).counts).toMatchObject({ created: 0, queued: 0, skipped: 1 });
    expect(await state()).toEqual({ live: false, runner: null, waits: null });
    expect(
      await count(
        sql`select count(*)::int as n from people where id = ${survivor}::uuid and retired_at is null`,
      ),
    ).toBe(1);
  });

  describe('when a revert deleted the candidacies of someone a takedown keeps out', () => {
    let second: BFiling;

    beforeEach(() => {
      second = { ...row, source: 'zz-other', filing_key: `${row.filing_key}|other` };
      second.source_key = second.filing_key;
    });

    const people = () =>
      count(sql`select count(*)::int as n from people where name = ${row.raw.name}`);
    const waiting = async () =>
      db.execute<{ key: string; reason: string; person: string | null }>(
        sql`select filing_key as key, reason, suggested -> 0 ->> 'person_id' as person
            from unmatched_filings order by filing_key`,
        'objects',
      );

    it.each([
      ['their own filing and then another source', () => [row, second]],
      ['another source and then their own filing', () => [second, row]],
      ['another source alone', () => [second]],
    ])('makes nobody of %s, and asks an admin about the other', async (_, rows) => {
      await matchedAndReverted();
      await suppress(`filing:${row.filing_key}`);
      const { counts } = await matched(AGAIN, rows());
      expect(counts).toMatchObject({ created: 0, queued: 1, skipped: rows().length - 1 });
      expect(await people()).toBe(1);
      expect(await waiting()).toEqual([
        { key: second.filing_key, reason: 'queue', person: personId },
      ]);
      expect(await state()).toMatchObject({ live: false });
    });

    it('makes nobody when only the older of two bundles is reverted', async () => {
      const { bundleId } = await matched(NOW);
      await matched(new Date('2027-01-15T20:00:00Z'), [second]);
      await suppress(`filing:${row.filing_key}`);
      await revertBundle(db, bundleId, REVERTED_AT);
      const { counts } = await matched(AGAIN, [row, second]);
      expect(counts).toMatchObject({ created: 0, queued: 1, skipped: 1 });
      expect(await people()).toBe(1);
    });

    it('knows someone a bundle made by the whole name, and one merged into them by their filing', async () => {
      const { bundleId } = await matched(NOW);
      const survivor = await insertPerson(db, {
        name: row.raw.name,
        firstName: row.raw.first_name,
        lastName: row.raw.last_name,
        sourceKey: 'fixture:made-by-a-bundle',
      });
      await suppress('fixture:made-by-a-bundle');
      await revertBundle(db, bundleId, REVERTED_AT);
      expect((await matched(AGAIN, [second])).counts).toMatchObject({ created: 0, queued: 1 });

      await db.execute(sql`delete from unmatched_filings`);
      await db.execute(
        sql`update people set name = 'Fixture Newcomers', last_name = 'Newcomers'
            where id = ${survivor.id}::uuid`,
      );
      await db.execute(
        sql`update people set merged_into = ${survivor.id}::uuid, reverted_at = null
            where id = ${personId}::uuid`,
      );
      await moved('merge', personId, survivor.id, REVERTED_AT);
      expect((await matched(AGAIN, [second])).counts).toMatchObject({ created: 0, queued: 1 });
    });

    it('knows them by an initial when the filing that made them names the same office', async () => {
      await matchedAndReverted();
      await suppress(`filing:${row.filing_key}`);
      const initial = (officeText: string) =>
        fixtureFilingRow({
          officeHint: zz.officeSlug,
          source: 'zz-other',
          raw: {
            name: 'F Newcomer',
            first_name: 'F',
            last_name: 'Newcomer',
            office_text: officeText,
          },
        });
      const { counts } = await matched(AGAIN, [initial('  FIXTURE  Council ')]);
      expect(counts).toMatchObject({ created: 0, queued: 1 });
      // Of another office of the state it is someone else.
      const elsewhere = await matched(REVERTED_AGAIN, [initial('Fixture Clerk')]);
      expect(elsewhere.counts).toMatchObject({ created: 1, queued: 0 });
    });

    it('knows someone with a seat in another place by the whole name', async () => {
      const person = await insertPerson(db, {
        name: row.raw.name,
        firstName: row.raw.first_name,
        lastName: row.raw.last_name,
      });
      await insertOfficeholder(db, { personId: person.id });
      await insertCandidacy(db, { personId: person.id });
      await suppress(person.sourceKey);
      expect((await matched(AGAIN, [second])).counts).toMatchObject({ created: 0, queued: 1 });
      expect(await waiting()).toMatchObject([{ person: person.id }]);
    });

    it('knows them by the filing of someone merged into them in two steps', async () => {
      const { bundleId } = await matched(NOW);
      const middle = await insertPerson(db, { name: 'Zelda Quux', retiredAt: NOW });
      const last = await insertPerson(db, {
        name: 'Fixture Newcomers',
        firstName: 'Fixture',
        lastName: 'Newcomers',
      });
      for (const [from, to] of [
        [personId, middle.id],
        [middle.id, last.id],
      ] as const) {
        await db.execute(
          sql`update people set merged_into = ${to}::uuid, retired_at = now()
              where id = ${from}::uuid`,
        );
        await moved('merge', from, to, REVERTED_AT);
      }
      await suppress(last.sourceKey);
      await revertBundle(db, bundleId, REVERTED_AT);
      expect((await matched(AGAIN, [second])).counts).toMatchObject({ created: 0, queued: 1 });
      expect(await waiting()).toMatchObject([{ person: last.id }]);
    });

    it('leaves a filing of another name, or one in another state, alone', async () => {
      await matchedAndReverted();
      await suppress(`filing:${row.filing_key}`);
      const stranger = fixtureFilingRow({
        officeHint: zz.officeSlug,
        raw: { name: 'Zelda Quux', first_name: 'Zelda', last_name: 'Quux' },
      });
      expect((await matched(AGAIN, [stranger])).counts).toMatchObject({ created: 1, queued: 0 });
      await db.execute(
        sql`update people set source_key = replace(source_key, 'filing:ZZ|', 'filing:YY|')
            where id = ${personId}::uuid`,
      );
      await db.execute(
        sql`update suppressions set target_key = replace(target_key, 'filing:ZZ|', 'filing:YY|')`,
      );
      await db.execute(sql`update people set name = 'Fixture Newcome', last_name = 'Newcome'
                           where id = ${personId}::uuid`);
      expect((await matched(REVERTED_AGAIN, [second])).counts).toMatchObject({
        created: 1,
        queued: 0,
      });
    });

    it('gives the filing to the live person a split gave it to', async () => {
      const { bundleId } = await matched(NOW);
      const target = await split(personId, new Date('2027-01-15T19:00:00Z'));
      await suppress(`filing:${row.filing_key}`);
      await revertBundle(db, bundleId, REVERTED_AT);
      expect((await matched()).counts).toMatchObject({ queued: 0, skipped: 0 });
      expect(await state()).toMatchObject({ live: false, runner: target });
    });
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

  it('counts the filing of a stored decision whose person a takedown keeps out', async () => {
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    await decidedFor(person.id);
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person.sourceKey,
      field: '*',
    });
    expect((await matched()).counts).toMatchObject({ known: 1, created: 0, skipped: 1 });
    expect(await state()).toMatchObject({ runner: null });
  });

  /** An admin's split that moves the filing's candidacy from one person to a new one (E-ADM-54). */
  async function split(from: string, createdAt: Date): Promise<string> {
    const made = await insertPerson(db, {
      name: 'Zelda Quux',
      firstName: 'Zelda',
      lastName: 'Quux',
    });
    await db.execute(
      sql`update candidacies set person_id = ${made.id}::uuid where id = ${candidacyId}::uuid`,
    );
    await moved('split', from, made.id, createdAt);
    return made.id;
  }

  async function moved(kind: string, from: string, to: string, createdAt: Date): Promise<void> {
    await db.execute(
      sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved, created_at)
          values (gen_random_uuid(), ${kind}, ${from}::uuid, ${to}::uuid,
                  ${JSON.stringify({ candidacy_ids: [candidacyId] })}::jsonb,
                  ${createdAt.toISOString()}::timestamptz)`,
    );
  }

  describe('after an admin split the person', () => {
    const FIRST = new Date('2027-01-15T19:00:00Z');
    const SECOND = new Date('2027-01-15T20:00:00Z');

    it.each(['a new match', 'a stored decision'])(
      'gives the filing to the person the split gave it to, by %s',
      async (how) => {
        const { bundleId } = await matched(NOW);
        const target = await split(personId, FIRST);
        await revertBundle(db, bundleId, REVERTED_AT);
        if (how === 'a stored decision') {
          await decidedFor(personId);
        }
        expect((await matched()).counts).toMatchObject({ queued: 0, skipped: 0 });
        expect(await state()).toEqual({ live: false, runner: target, waits: null });
      },
    );

    it('follows a second split, and a merge that undid the first', async () => {
      const { bundleId } = await matched(NOW);
      const first = await split(personId, FIRST);
      const second = await split(first, SECOND);
      await revertBundle(db, bundleId, REVERTED_AT);
      const again = await matched();
      expect(await state()).toMatchObject({ runner: second });

      await db.execute(
        sql`update candidacies set person_id = ${personId}::uuid where id = ${candidacyId}::uuid`,
      );
      await db.execute(
        sql`update people set merged_into = ${personId}::uuid, retired_at = now()
            where id = ${second}::uuid`,
      );
      await moved('merge', second, personId, AGAIN);
      await revertBundle(db, again.bundleId, REVERTED_AGAIN);
      await matched(new Date('2027-01-19T18:00:00Z'));
      expect(await state()).toEqual({ live: true, runner: personId, waits: null });
    });

    it('queues the filing when the person the split made is retired too', async () => {
      const { bundleId } = await matched(NOW);
      const target = await split(personId, FIRST);
      await revertBundle(db, bundleId, REVERTED_AT);
      await db.execute(sql`update people set retired_at = now() where id = ${target}::uuid`);
      expect((await matched()).counts).toMatchObject({ created: 0, queued: 1 });
      expect(await state()).toEqual({ live: false, runner: null, waits: 'person_retired' });
    });

    it('leaves a split that moved something else alone', async () => {
      const { bundleId } = await matched(NOW);
      const other = await insertPerson(db);
      await db.execute(
        sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved)
            values (gen_random_uuid(), 'split', ${personId}::uuid, ${other.id}::uuid,
                    '{"candidacy_ids": []}'::jsonb)`,
      );
      await revertBundle(db, bundleId, REVERTED_AT);
      await matched();
      expect(await state()).toEqual({ live: true, runner: personId, waits: null });
    });
  });
});

describe('a filing of one of two people who were one for a while', () => {
  const JOINED_AT = new Date('2027-01-15T19:00:00Z');
  const undo: [string, (tx: Tx, mergeId: string, bundleId: string) => Promise<unknown>][] = [
    [
      'an admin took it back',
      (tx, mergeId) => takeBackPersonMerge(tx, { mergeId, adminId: null, now: REVERTED_AT }),
    ],
    [
      'a later edition parted them',
      (tx, mergeId, bundleId) => partPeople(tx, [mergeId], { bundleId, now: REVERTED_AT }),
    ],
    [
      'the edition was undone',
      (tx, _, bundleId) => undoJoinsOf(tx, sql`array[${bundleId}::uuid]`, REVERTED_AT),
    ],
  ];

  it.each(undo)('goes to the one it names: %s', async (_, undoing) => {
    const person = async (firstName: string) => {
      const made = await insertPerson(db, {
        name: `${firstName} Fixture`,
        firstName,
        lastName: 'Fixture',
      });
      await insertOfficeholder(db, { officeId: zz.officeId, personId: made.id });
      return made;
    };
    const [donald, donna] = [await person('Donald'), await person('Donna')];
    const bundle = await insertDataBundle(db);
    await db.transaction((tx) =>
      joinPeople(tx, [{ from: donald.id, to: donna.id }], { bundleId: bundle.id, now: JOINED_AT }),
    );
    const [merge] = await db.execute<{ id: string }>(
      sql`select id from person_merges where from_person_id = ${donald.id}::uuid`,
      'objects',
    );
    await db.transaction((tx) => undoing(tx, merge?.id ?? '', bundle.id));
    const filing = fixtureFilingRow({
      officeHint: zz.officeSlug,
      raw: { name: 'Donald Fixture', first_name: 'Donald', last_name: 'Fixture' },
    });
    await matched(AGAIN, [filing]);
    expect(
      await db.execute(
        sql`select person_id from candidacies where filing_key = ${filing.filing_key}`,
        'objects',
      ),
    ).toEqual([{ person_id: donald.id }]);
  });
});
