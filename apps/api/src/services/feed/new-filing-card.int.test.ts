import {
  getTestDb,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUser,
  setUserDistricts,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { FeedPageSchema, PersonDetailSchema, candidacyItemKey } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// The card half of TEST-filings-match: a candidacy and its person written as the filing matcher
// writes them reach a follower of the office as a new-filing card, and the person page.

const DAY_MS = 24 * 60 * 60 * 1000;
const LONG_TIMEOUT_MS = 120_000;
const FILING_KEY = 'ZZ|fixture|2027-11-02|fixture office|Fixture Filer';

let testApp: TestApp;

beforeAll(async () => {
  // The template's partitions are from the day it was built; the feed read writes to both.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
});

describe('a new filing becomes a profile and a card', () => {
  it(
    'a follower of the office gets a new_filing card and the person page shows the filing origin',
    async () => {
      const { db } = testApp.deps;
      const now = testApp.deps.clock.now();
      // A state with no state_rules row: the office gets no office card of its own, which would
      // take the office's one place in the snapshot (L-feed-pace).
      const jurisdiction = await insertJurisdiction(db, { state: 'ZW' });
      const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
      const office = await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        districtId: district.id,
      });
      const election = await insertElection(db, { officeId: office.id });
      // A second filed candidacy of the same election, made earlier.
      await insertCandidacy(db, {
        electionId: election.id,
        createdAt: new Date(now.getTime() - 30 * DAY_MS),
      });
      const person = await insertPerson(db, {
        name: 'Fixture Filer',
        firstName: 'Fixture',
        lastName: 'Filer',
        slug: 'fixture-filer',
        origin: { created_by: 'filing', key: FILING_KEY, datasets: [] },
      });
      const candidacy = await insertCandidacy(db, {
        electionId: election.id,
        personId: person.id,
        filingKey: FILING_KEY,
        status: 'filed',
        createdAt: new Date(now.getTime() - DAY_MS),
      });

      // The follower lives elsewhere: the office reaches them through the follow alone.
      const elsewhere = await insertDistrict(db, {
        jurisdictionId: (await insertJurisdiction(db, { state: 'ZZ' })).id,
      });
      const user = await insertUser(db);
      await setUserDistricts(db, user.id, [elsewhere.id]);
      await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: office.id });
      const auth = await signIn(db, user, 'bearer');

      const response = await testApp.request.get('/v1/feed', {
        auth,
        query: { refresh: '1', limit: '30' },
      });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      const page = FeedPageSchema.parse(JSON.parse(text));
      const card = page.items.find((item) => item.key === candidacyItemKey(candidacy.id));
      if (card?.type !== 'new_filing') {
        throw new Error('The feed holds the new-filing card.');
      }
      expect(card.candidacy).toMatchObject({ id: candidacy.id, status: 'filed' });
      expect(card.candidacy.person).toMatchObject({ id: person.id, slug: 'fixture-filer' });
      expect(card.office.id).toBe(office.id);
      expect(card.filedCount).toBe(2);

      const personResponse = await testApp.request.get(`/v1/people/${person.slug}`, { auth });
      const personText = await personResponse.text();
      expect(personResponse.status, personText).toBe(200);
      expect(PersonDetailSchema.parse(JSON.parse(personText))).toMatchObject({
        id: person.id,
        origin: 'filing',
      });
    },
    LONG_TIMEOUT_MS,
  );
});
