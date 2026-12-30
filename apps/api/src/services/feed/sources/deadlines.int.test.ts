import type { Db } from '@citizenrun/db';
import {
  insertBookmark,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { FEED_CONSTANTS, deadlineItemKey, localDateTimeIn } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { deadlineCards } from './deadlines.ts';
import { loadViewerContext } from './viewer-context.ts';

// S5 of L-feed-sources on fixture offices. `now` is a fixed instant passed to the source, and every
// date is placed relative to the office's local date at that instant.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;
const ZONE = 'America/Chicago';
// Noon in Chicago.
const NOW = new Date('2027-03-10T18:00:00Z');
const TODAY = localDateTimeIn(ZONE, NOW).date;
const ELECTION_DATE = '2027-12-31';

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

function plusDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type Place = { districtId: string };

async function placeIn(
  overrides: {
    state?: string;
    timezone?: string;
    geometryQuality?: 'exact' | 'county_approx';
  } = {},
): Promise<Place> {
  const jurisdiction = await insertJurisdiction(db, {
    state: overrides.state ?? 'ZZ',
    timezone: overrides.timezone ?? ZONE,
  });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    geometryQuality: overrides.geometryQuality ?? 'exact',
  });
  return { districtId: district.id };
}

type DeadlineOffice = { officeId: string; electionId: string; key: string };

/** An office whose next election's filing window opens and closes on the given local dates. */
async function officeWithWindow(
  place: Place,
  window: { closes: string; opens?: string | null },
): Promise<DeadlineOffice> {
  const office = await insertOffice(db, { districtId: place.districtId });
  const election = await insertElection(db, {
    officeId: office.id,
    electionDate: ELECTION_DATE,
    filingOpens: window.opens ?? null,
    filingDeadline: window.closes,
  });
  await db.execute(
    sql`update offices set next_election_id = ${election.id}::uuid,
               next_filing_deadline = ${window.closes}::date
        where id = ${office.id}::uuid`,
  );
  return { officeId: office.id, electionId: election.id, key: deadlineItemKey(election.id) };
}

async function viewerWith(places: readonly Place[]): Promise<string> {
  const viewer = await insertUser(db);
  await setUserDistricts(
    db,
    viewer.id,
    places.map((place) => place.districtId),
  );
  return viewer.id;
}

async function cardsFor(viewerId: string, now: Date = NOW): Promise<FeedCandidate[]> {
  return db.transaction(async (tx) =>
    deadlineCards(tx, await loadViewerContext(tx, viewerId, now), now),
  );
}

function cardOf(cards: readonly FeedCandidate[], office: DeadlineOffice): FeedCandidate {
  const found = cards.find((card) => card.officeId === office.officeId);
  if (found === undefined) {
    throw new Error('No card for the office.');
  }
  return found;
}

async function follow(viewerId: string, office: DeadlineOffice): Promise<void> {
  await insertFollow(db, { followerId: viewerId, targetType: 'office', targetId: office.officeId });
}

describe('deadlineCards', () => {
  it('closing within 45 days', async () => {
    const home = await placeIn();
    const viewerId = await viewerWith([home]);
    const in45 = await officeWithWindow(home, { closes: plusDays(TODAY, CAPS.deadlineWithinDays) });
    await officeWithWindow(home, { closes: plusDays(TODAY, CAPS.deadlineWithinDays + 1) });
    const cards = await cardsFor(viewerId);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      key: in45.key,
      cardType: 'deadline',
      source: 'deadline_cards',
      officeId: in45.officeId,
      officeIds: [in45.officeId],
      electionId: in45.electionId,
      trigger: 'closing',
      daysToDeadline: CAPS.deadlineWithinDays,
      pin: null,
      r: R.district,
    });
    expect(cards[0]?.daysSinceChange ?? -1).toBeGreaterThanOrEqual(0);
  });

  it('opened in the last 7 days', async () => {
    const home = await placeIn();
    const viewerId = await viewerWith([home]);
    const far = plusDays(TODAY, 60);
    const opened7 = await officeWithWindow(home, {
      opens: plusDays(TODAY, -CAPS.deadlineOpenedWithinDays),
      closes: far,
    });
    const opened8 = await officeWithWindow(home, {
      opens: plusDays(TODAY, -CAPS.deadlineOpenedWithinDays - 1),
      closes: far,
    });
    const both = await officeWithWindow(home, {
      opens: plusDays(TODAY, -3),
      closes: plusDays(TODAY, 10),
    });
    const cards = await cardsFor(viewerId);
    expect(cardOf(cards, opened7)).toMatchObject({ trigger: 'opened', daysToDeadline: 60 });
    expect(cards.some((card) => card.officeId === opened8.officeId)).toBe(false);
    expect(cardOf(cards, both)).toMatchObject({ trigger: 'closing', daysToDeadline: 10 });
    expect(cards).toHaveLength(2);
  });

  it('pins and their order', async () => {
    const home = await placeIn();
    const elsewhere = await placeIn();
    const viewerId = await viewerWith([home]);
    const declared = await officeWithWindow(elsewhere, { closes: plusDays(TODAY, 3) });
    const bookmarked = await officeWithWindow(elsewhere, { closes: plusDays(TODAY, 6) });
    const followed = await officeWithWindow(elsewhere, { closes: plusDays(TODAY, 2) });
    const district = await officeWithWindow(home, { closes: plusDays(TODAY, 1) });
    const declaredAndFollowed = await officeWithWindow(elsewhere, { closes: plusDays(TODAY, 4) });
    const followedLater = await officeWithWindow(elsewhere, {
      closes: plusDays(TODAY, FEED_CONSTANTS.pinnedDeadlineDays + 3),
    });
    await insertDeclaration(db, { userId: viewerId, officeId: declared.officeId });
    await insertBookmark(db, { userId: viewerId, officeId: bookmarked.officeId });
    await follow(viewerId, followed);
    await insertDeclaration(db, { userId: viewerId, officeId: declaredAndFollowed.officeId });
    await follow(viewerId, declaredAndFollowed);
    await follow(viewerId, followedLater);

    const cards = await cardsFor(viewerId);
    expect(cards.map((card) => card.officeId)).toEqual([
      followed.officeId,
      declared.officeId,
      declaredAndFollowed.officeId,
      bookmarked.officeId,
      district.officeId,
      followedLater.officeId,
    ]);
    expect(cardOf(cards, declared).pin).toEqual({ relation: 'declared', daysLeft: 3 });
    expect(cardOf(cards, bookmarked).pin).toEqual({ relation: 'bookmarked', daysLeft: 6 });
    expect(cardOf(cards, followed).pin).toEqual({ relation: 'followed', daysLeft: 2 });
    expect(cardOf(cards, declaredAndFollowed).pin).toEqual({ relation: 'declared', daysLeft: 4 });
    expect(cardOf(cards, district).pin).toBeNull();
    expect(cardOf(cards, followedLater).pin).toBeNull();
  });

  it('order and cap', async () => {
    const home = await placeIn();
    const elsewhere = await placeIn();
    const viewerId = await viewerWith([home]);
    const made: { office: DeadlineOffice; days: number; pinned: boolean }[] = [];
    for (const days of [5, 7]) {
      const office = await officeWithWindow(elsewhere, { closes: plusDays(TODAY, days) });
      await follow(viewerId, office);
      made.push({ office, days, pinned: true });
    }
    for (let i = 0; i < 20; i += 1) {
      const days = 1 + (i % 10);
      made.push({
        office: await officeWithWindow(home, { closes: plusDays(TODAY, days) }),
        days,
        pinned: false,
      });
    }
    expect(made).toHaveLength(CAPS.deadlineCap + 2);
    const expected = [...made]
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          a.days - b.days ||
          (a.office.key < b.office.key ? -1 : 1),
      )
      .slice(0, CAPS.deadlineCap)
      .map((entry) => entry.office.key);
    const cards = await cardsFor(viewerId);
    expect(cards.map((card) => card.key)).toEqual(expected);
  });

  it('zone of the office', async () => {
    await eachZone(async () => {
      const losAngeles = await placeIn({ timezone: 'America/Los_Angeles' });
      const viewerId = await viewerWith([losAngeles]);
      // 23:30 on 9 June in Los Angeles, already 10 June in UTC.
      const now = new Date('2027-06-10T06:30:00Z');
      const localToday = '2027-06-09';
      expect(localDateTimeIn('America/Los_Angeles', now)).toEqual({
        date: localToday,
        time: '23:30',
      });
      const in45 = await officeWithWindow(losAngeles, {
        closes: plusDays(localToday, CAPS.deadlineWithinDays),
      });
      // 45 days away by the UTC date, 46 by the office's.
      const in46 = await officeWithWindow(losAngeles, {
        closes: plusDays(localToday, CAPS.deadlineWithinDays + 1),
      });
      const cards = await cardsFor(viewerId, now);
      expect(cardOf(cards, in45).daysToDeadline).toBe(CAPS.deadlineWithinDays);
      expect(cards.some((card) => card.officeId === in46.officeId)).toBe(false);
      expect(cards).toHaveLength(1);
    });
  });

  it('R and reason refs', async () => {
    const home = await placeIn();
    const approx = await placeIn({ geometryQuality: 'county_approx' });
    const elsewhere = await placeIn();
    const viewerId = await viewerWith([home, approx]);
    const closes = plusDays(TODAY, 10);
    const followedAway = await officeWithWindow(elsewhere, { closes });
    const districtOffice = await officeWithWindow(home, { closes });
    const approxOffice = await officeWithWindow(approx, { closes });
    const followedHome = await officeWithWindow(home, { closes });
    const bookmarkedAway = await officeWithWindow(elsewhere, { closes });
    await officeWithWindow(elsewhere, { closes });
    await follow(viewerId, followedAway);
    await follow(viewerId, followedHome);
    await insertBookmark(db, { userId: viewerId, officeId: bookmarkedAway.officeId });

    const cards = await cardsFor(viewerId);
    expect(cards).toHaveLength(5);
    expect(cardOf(cards, followedAway)).toMatchObject({
      r: R.followedOffice,
      reasonRefs: {
        follow: { type: 'office', id: followedAway.officeId },
        district: null,
        state: null,
      },
    });
    expect(cardOf(cards, bookmarkedAway)).toMatchObject({
      r: R.followedOffice,
      reasonRefs: {
        follow: { type: 'office', id: bookmarkedAway.officeId },
        district: null,
        state: null,
      },
    });
    expect(cardOf(cards, districtOffice)).toMatchObject({
      r: R.district,
      reasonRefs: { follow: null, district: home.districtId, state: null },
    });
    expect(cardOf(cards, approxOffice)).toMatchObject({
      r: R.state,
      reasonRefs: { follow: null, district: approx.districtId, state: 'ZZ' },
    });
    expect(cardOf(cards, followedHome)).toMatchObject({
      r: R.followedOffice,
      reasonRefs: {
        follow: { type: 'office', id: followedHome.officeId },
        district: home.districtId,
        state: null,
      },
    });
  });

  it('a closing day two sources give differently makes no deadline card', async () => {
    const home = await placeIn();
    const viewerId = await viewerWith([home]);
    const closes = plusDays(TODAY, 10);
    const sure = await officeWithWindow(home, { closes });
    const disputed = await officeWithWindow(home, { closes });
    // As most elections have it: the write-in track closes on the same day.
    for (const track of ['nonpartisan', 'write_in'] as const) {
      await insertFilingTrack(db, {
        electionId: disputed.electionId,
        track,
        opensOn: null,
        closesOn: closes,
        closesTime: null,
        petitionDue: null,
      });
    }
    const dispute = (track: string) =>
      db.execute(
        sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
                'track', ${track}::text, 'field', 'closes_on',
                'computed', jsonb_build_object('value', ${closes}::text, 'rule_citation', 'Fixture Code 1-2'),
                'scraped', jsonb_build_object('value', ${plusDays(closes, 2)}::text)))
            where id = ${disputed.electionId}::uuid`,
      );
    await dispute('write_in');
    expect(await cardsFor(viewerId)).toHaveLength(2);
    await dispute('nonpartisan');
    const cards = await cardsFor(viewerId);
    expect(cards.map((card) => card.officeId)).toEqual([sure.officeId]);
  });

  it('retired and placeholder offices are never deadline cards', async () => {
    const home = await placeIn();
    const viewerId = await viewerWith([home]);
    const closes = plusDays(TODAY, 10);
    const live = await officeWithWindow(home, { closes });
    const retired = await officeWithWindow(home, { closes });
    const placeholder = await officeWithWindow(home, { closes });
    await db.execute(
      sql`update offices set retired_at = now() where id = ${retired.officeId}::uuid`,
    );
    await db.execute(
      sql`update offices set placeholder = true where id = ${placeholder.officeId}::uuid`,
    );
    const cards = await cardsFor(viewerId);
    expect(cards.map((card) => card.officeId)).toEqual([live.officeId]);
  });
});
