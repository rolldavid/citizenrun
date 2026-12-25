import type { Db } from '@citizenrun/db';
import {
  insertBookmark,
  insertCandidacy,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertReport,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { FEED_CONSTANTS, candidacyItemKey } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { newFilingCards } from './new-filings.ts';
import { loadViewerContext } from './viewer-context.ts';

// S6 of L-feed-sources on fixture rows. Candidacies are placed in the past relative to `now`,
// which the test passes to the source; nothing sleeps.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

type Fixture = { viewerId: string; districtId: string };

/** A viewer with one district of the fixture state. */
async function viewerWithDistrict(): Promise<Fixture> {
  const jurisdiction = await insertJurisdiction(db, { state: 'ZZ' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  const viewer = await insertUser(db);
  await setUserDistricts(db, viewer.id, [district.id]);
  return { viewerId: viewer.id, districtId: district.id };
}

/** An office (in the district when given) with one election; returns both ids. */
async function officeWithElection(
  districtId?: string,
): Promise<{ officeId: string; electionId: string }> {
  const office = await insertOffice(db, districtId === undefined ? {} : { districtId });
  const election = await insertElection(db, { officeId: office.id });
  return { officeId: office.id, electionId: election.id };
}

async function cardsFor(viewerId: string, now: Date): Promise<FeedCandidate[]> {
  return db.transaction(async (tx) =>
    newFilingCards(tx, await loadViewerContext(tx, viewerId, now), now),
  );
}

function keysOf(cards: readonly FeedCandidate[]): string[] {
  return cards.map((card) => card.key);
}

describe('newFilingCards', () => {
  it('no card for an election after the last day of its government', async () => {
    const now = new Date();
    const { viewerId, districtId } = await viewerWithDistrict();
    const made = async (endedOn: string) => {
      const place = await insertJurisdiction(db, { state: 'ZZ', endedOn });
      const office = await insertOffice(db, { jurisdictionId: place.id, districtId });
      const election = await insertElection(db, {
        officeId: office.id,
        electionDate: '2099-11-03',
      });
      return insertCandidacy(db, { electionId: election.id, createdAt: daysAgo(now, 1) });
    };
    const held = await made('2099-11-03');
    await made('2099-11-02');
    expect(keysOf(await cardsFor(viewerId, now))).toEqual([candidacyItemKey(held.id)]);
  });

  it('last 7 days of candidacies in districts and followed or declared offices', async () => {
    const now = new Date();
    const { viewerId, districtId } = await viewerWithDistrict();
    const home = await officeWithElection(districtId);
    const fresh = await insertCandidacy(db, {
      electionId: home.electionId,
      createdAt: daysAgo(now, CAPS.newFilingDays - 1),
    });
    const stale = await insertCandidacy(db, {
      electionId: home.electionId,
      createdAt: daysAgo(now, CAPS.newFilingDays + 1),
    });

    const followed = await officeWithElection();
    await insertFollow(db, {
      followerId: viewerId,
      targetType: 'office',
      targetId: followed.officeId,
    });
    const onFollowed = await insertCandidacy(db, {
      electionId: followed.electionId,
      createdAt: daysAgo(now, 1),
    });

    const declared = await officeWithElection();
    await insertDeclaration(db, { userId: viewerId, officeId: declared.officeId });
    const onDeclared = await insertCandidacy(db, {
      electionId: declared.electionId,
      createdAt: daysAgo(now, 2),
    });

    const bookmarked = await officeWithElection();
    await insertBookmark(db, { userId: viewerId, officeId: bookmarked.officeId });
    const onBookmarked = await insertCandidacy(db, {
      electionId: bookmarked.electionId,
      createdAt: daysAgo(now, 1),
    });

    const cards = await cardsFor(viewerId, now);
    const keys = keysOf(cards);
    expect(keys).toContain(candidacyItemKey(fresh.id));
    expect(keys).toContain(candidacyItemKey(onFollowed.id));
    expect(keys).toContain(candidacyItemKey(onDeclared.id));
    expect(keys).not.toContain(candidacyItemKey(stale.id));
    expect(keys).not.toContain(candidacyItemKey(onBookmarked.id));
    expect(cards).toHaveLength(3);

    const card = cards.find((c) => c.key === candidacyItemKey(fresh.id));
    expect(card).toMatchObject({
      cardType: 'new_filing',
      source: 'new_filing_cards',
      officeId: home.officeId,
      officeIds: [home.officeId],
      candidacyId: fresh.id,
      reasonRefs: { follow: null, district: districtId, state: null },
    });
    expect(card?.daysSinceChange).toBeCloseTo(CAPS.newFilingDays - 1, 6);
  });

  it("only elections still to come, by the date in the office's jurisdiction", async () => {
    // 03:00 UTC on 10 March is still 9 March in Los Angeles.
    const now = new Date('2031-03-10T03:00:00.000Z');
    const { viewerId, districtId } = await viewerWithDistrict();
    const pacific = await insertJurisdiction(db, {
      state: 'ZZ',
      timezone: 'America/Los_Angeles',
    });
    const office = await insertOffice(db, { jurisdictionId: pacific.id, districtId });
    const created = new Date(now.getTime() - HOUR_MS);
    const filedOn = async (electionDate: string): Promise<string> => {
      const election = await insertElection(db, { officeId: office.id, electionDate });
      return (await insertCandidacy(db, { electionId: election.id, createdAt: created })).id;
    };
    // A first load or a backfill creates today the filings of a contest already held.
    const held = await filedOn('2031-03-08');
    const today = await filedOn('2031-03-09');
    const coming = await filedOn('2031-04-01');

    const keys = keysOf(await cardsFor(viewerId, now));
    expect(keys).not.toContain(candidacyItemKey(held));
    expect(keys).toContain(candidacyItemKey(today));
    expect(keys).toContain(candidacyItemKey(coming));
    expect(keys).toHaveLength(2);
  });

  it('statuses and reports', async () => {
    const now = new Date();
    const { viewerId, districtId } = await viewerWithDistrict();
    const home = await officeWithElection(districtId);
    const created = daysAgo(now, 1);
    const left: string[] = [];
    for (const status of ['committee_registered', 'withdrawn', 'disqualified']) {
      const row = await insertCandidacy(db, {
        electionId: home.electionId,
        status,
        createdAt: created,
      });
      left.push(row.id);
    }
    const reported = await insertCandidacy(db, {
      electionId: home.electionId,
      createdAt: created,
    });
    await insertReport(db, { targetType: 'candidacy', targetId: reported.id, status: 'open' });
    const dismissed = await insertCandidacy(db, {
      electionId: home.electionId,
      createdAt: created,
    });
    await insertReport(db, {
      targetType: 'candidacy',
      targetId: dismissed.id,
      status: 'dismissed',
    });
    const rosterPerson = await insertPerson(db, { rosterOnly: true });
    const rosterOnly = await insertCandidacy(db, {
      electionId: home.electionId,
      personId: rosterPerson.id,
      createdAt: created,
    });
    const filed = await insertCandidacy(db, {
      electionId: home.electionId,
      status: 'qualified',
      createdAt: created,
    });

    const keys = keysOf(await cardsFor(viewerId, now));
    for (const id of [...left, reported.id, rosterOnly.id]) {
      expect(keys).not.toContain(candidacyItemKey(id));
    }
    expect(keys).toContain(candidacyItemKey(dismissed.id));
    expect(keys).toContain(candidacyItemKey(filed.id));
    expect(keys).toHaveLength(2);
  });

  it('cap 30, newest first', async () => {
    const now = new Date();
    const { viewerId, districtId } = await viewerWithDistrict();
    const home = await officeWithElection(districtId);
    const made: { id: string; createdAt: Date }[] = [];
    for (let i = 0; i < CAPS.newFilingCap + 1; i += 1) {
      const createdAt = new Date(now.getTime() - (i + 1) * HOUR_MS);
      const row = await insertCandidacy(db, { electionId: home.electionId, createdAt });
      made.push({ id: row.id, createdAt });
    }
    const cards = await cardsFor(viewerId, now);
    expect(cards).toHaveLength(CAPS.newFilingCap);
    // `made` is newest first already; the oldest one is cut.
    expect(keysOf(cards)).toEqual(
      made.slice(0, CAPS.newFilingCap).map((row) => candidacyItemKey(row.id)),
    );
  });

  it('R 0.8 followed or declared, else 0.7', async () => {
    const now = new Date();
    const { viewerId, districtId } = await viewerWithDistrict();
    const home = await officeWithElection(districtId);
    const followedHome = await officeWithElection(districtId);
    await insertFollow(db, {
      followerId: viewerId,
      targetType: 'office',
      targetId: followedHome.officeId,
    });
    const declared = await officeWithElection();
    await insertDeclaration(db, { userId: viewerId, officeId: declared.officeId });
    const created = daysAgo(now, 1);
    const onHome = await insertCandidacy(db, { electionId: home.electionId, createdAt: created });
    const onFollowedHome = await insertCandidacy(db, {
      electionId: followedHome.electionId,
      createdAt: created,
    });
    const onDeclared = await insertCandidacy(db, {
      electionId: declared.electionId,
      createdAt: created,
    });

    const cards = await cardsFor(viewerId, now);
    const byKey = new Map(cards.map((card) => [card.key, card]));
    expect(byKey.get(candidacyItemKey(onHome.id))).toMatchObject({
      r: R.district,
      reasonRefs: { follow: null, district: districtId, state: null },
    });
    expect(byKey.get(candidacyItemKey(onFollowedHome.id))).toMatchObject({
      r: R.followedOffice,
      reasonRefs: {
        follow: { type: 'office', id: followedHome.officeId },
        district: districtId,
        state: null,
      },
    });
    expect(byKey.get(candidacyItemKey(onDeclared.id))).toMatchObject({
      r: R.followedOffice,
      reasonRefs: {
        follow: { type: 'office', id: declared.officeId },
        district: null,
        state: null,
      },
    });
  });
});
