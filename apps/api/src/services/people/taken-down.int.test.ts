import { people } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertPostTag,
  insertSuppression,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { takeDown } from '@citizenrun/db/undo';
import { civicPhotoKey } from '@citizenrun/shared/storage';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { buildOgInput } from '../../web/og.ts';
import { resolvePublicMediaKey } from '../../web/media-redirect.ts';
import { filedCounts } from '../feed/read-page-facts.ts';
import { listRaceCandidates } from '../offices/list-candidates.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// D-1124: a person under a whole-row takedown has no page, and no list, count, card or image names
// them, also while the row is still live.

const NAME = 'Quillon Fixture';
const PHOTO = civicPhotoKey('a'.repeat(64));

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function world() {
  const { db, clock } = testApp.deps;
  const now = clock.now();
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/Chicago' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, seats: 1 });
  const election = await insertElection(db, {
    officeId: office.id,
    electionDate: new Date(now.getTime() + 60 * 86_400_000).toISOString().slice(0, 10),
  });
  const person = await insertPerson(db, {
    name: NAME,
    firstName: 'Quillon',
    lastName: 'Fixture',
    photoKey: PHOTO,
    photoWidth: 400,
    photoHeight: 500,
    photoCredit: 'Fixture Photographer',
    photoLicense: 'CC-BY-4.0',
    photoSourceUrl: 'https://example.test/photo',
  });
  const merged = await insertPerson(db, { mergedInto: person.id, retiredAt: now });
  const other = await insertPerson(db, { name: 'Perla Fixture' });
  await insertOfficeholder(db, { officeId: office.id, personId: person.id });
  const candidacy = await insertCandidacy(db, { electionId: election.id, personId: person.id });
  const rival = await insertCandidacy(db, { electionId: election.id, personId: other.id });
  const viewer = await insertUser(db);
  await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: person.id });
  const post = await insertPost(db, { status: 'live' });
  await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: person.id });
  return { office, election, person, other, merged, candidacy, rival, viewer, post };
}

type World = Awaited<ReturnType<typeof world>>;

/** The status and body of each public answer that can name the person. */
async function answers(w: World): Promise<Record<string, { status: number; text: string }>> {
  const auth = await signIn(testApp.deps.db, w.viewer, 'bearer');
  const paths = {
    profile: `/v1/people/${w.person.slug}`,
    profileById: `/v1/people/${w.person.id}`,
    mergedProfile: `/v1/people/${w.merged.slug}`,
    office: `/v1/offices/${w.office.slug}`,
    candidates: `/v1/offices/${w.office.id}/candidates`,
    electionCandidates: `/v1/offices/${w.office.id}/candidates?electionId=${w.election.id}`,
    search: `/v1/search?q=${encodeURIComponent(NAME)}`,
    post: `/v1/posts/${w.post.id}`,
    follows: `/v1/users/${w.viewer.handle ?? ''}/following`,
  };
  const out: Record<string, { status: number; text: string }> = {};
  for (const [name, path] of Object.entries(paths)) {
    const [route = '', query = ''] = path.split('?');
    const response = await testApp.request.get(route, {
      auth,
      query: Object.fromEntries(new URLSearchParams(query)),
    });
    out[name] = { status: response.status, text: await response.text() };
  }
  return out;
}

async function imageFound(w: World): Promise<boolean> {
  const params = { type: 'person', id: w.person.id, format: 'preview', theme: 'light' } as const;
  const now = testApp.deps.clock.now();
  return (await buildOgInput(testApp.deps, { ...params, locale: 'en', now })).found;
}

async function filed(w: World): Promise<number | null | undefined> {
  return testApp.deps.db.transaction(async (tx) =>
    (await filedCounts(tx, [w.rival.id])).get(w.rival.id),
  );
}

async function inRace(w: World): Promise<{ ids: string[]; unread: number }> {
  const today = testApp.deps.clock.now().toISOString().slice(0, 10);
  const race = await listRaceCandidates(testApp.deps.db, {
    officeId: w.office.id,
    today,
    limit: 1,
  });
  return { ids: race.candidates.map(({ personId }) => personId), unread: race.unread };
}

describe('a person under a takedown', () => {
  it.each(['taken down by the decision', 'still live until the next load'])(
    'is named by no public answer when %s',
    async (how) => {
      const { db } = testApp.deps;
      const w = await world();
      const before = await answers(w);
      expect(
        Object.entries(before)
          .filter(([, answer]) => answer.status !== 200 || !answer.text.includes(NAME))
          .map(([name, answer]) => [name, answer.status]),
      ).toEqual([]);
      expect(JSON.parse(before['office']?.text ?? '')).toMatchObject({ candidatesCount: 2 });
      expect(await imageFound(w)).toBe(true);
      expect(await resolvePublicMediaKey(db, PHOTO)).toBe(PHOTO);
      expect(await filed(w)).toBe(2);
      expect((await inRace(w)).unread).toBe(1);

      await insertSuppression(db, {
        targetTable: 'people',
        targetKey: w.person.sourceKey,
        field: '*',
      });
      if (how.startsWith('taken')) {
        await db.transaction((tx) =>
          takeDown(tx, {
            table: 'people',
            keys: [w.person.sourceKey],
            now: testApp.deps.clock.now(),
          }),
        );
      }

      const after = await answers(w);
      const naming = Object.entries(after).filter(
        ([name, { text }]) =>
          text.includes(w.person.slug) || (name !== 'search' && text.includes(NAME)),
      );
      expect(naming.map(([name]) => name)).toEqual([]);
      expect(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v.status]))).toEqual({
        profile: 404,
        profileById: 404,
        mergedProfile: 404,
        office: 200,
        candidates: 200,
        electionCandidates: 200,
        search: 200,
        post: 200,
        follows: 200,
      });
      expect(JSON.parse(after['office']?.text ?? '')).toMatchObject({ candidatesCount: 1 });
      expect(await imageFound(w)).toBe(false);
      expect(await resolvePublicMediaKey(db, PHOTO)).toBeNull();
      expect(await filed(w)).toBe(1);
      expect(await inRace(w)).toEqual({ ids: [w.other.id], unread: 0 });

      // Lifted, and brought back by a load.
      await db.execute(sql`delete from suppressions`);
      await db.update(people).set({ retiredAt: null }).where(eq(people.id, w.person.id));
      expect((await answers(w))['profile']?.status).toBe(200);
    },
  );

  it('keeps a claimed page until the claim is settled', async () => {
    const { db } = testApp.deps;
    const w = await world();
    const owner = await insertUser(db);
    await db.update(people).set({ claimedBy: owner.id }).where(eq(people.id, w.person.id));
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: w.person.sourceKey,
      field: '*',
    });
    expect((await answers(w))['profile']?.status).toBe(200);
    await db.update(people).set({ claimedBy: null }).where(eq(people.id, w.person.id));
    expect((await answers(w))['profile']?.status).toBe(404);
  });

  it('leaves the page of a person retired for another reason', async () => {
    const { db } = testApp.deps;
    const w = await world();
    await db
      .update(people)
      .set({ retiredAt: testApp.deps.clock.now() })
      .where(eq(people.id, w.person.id));
    expect((await answers(w))['profile']?.status).toBe(200);
  });
});
