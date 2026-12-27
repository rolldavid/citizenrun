import { issues, officeTypes } from '@citizenrun/db';
import type { Db, NewOfficeRow, NewResultRow } from '@citizenrun/db';
import {
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertResult,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  FEED_CONSTANTS,
  localDateTimeIn,
  paidItemKey,
  resultItemKey,
  storyItemKey,
} from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { asc, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { ruleCards } from './rule-cards.ts';
import { loadViewerContext } from './viewer-context.ts';

// S8 of L-feed-sources on fixture offices in the fixture states ZZ, ZX and ZY. `NOW` is a fixed
// instant passed to the source; result dates are placed relative to the office's local date at
// that instant, and stories look at elections from that date to the end of its year.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;
const ZONE = 'America/Chicago';
// Noon in Chicago; the same calendar date in Pacific/Pago_Pago.
const NOW = new Date('2027-03-10T18:00:00Z');
const TODAY = localDateTimeIn(ZONE, NOW).date;
const YEAR = 2027;
const THIS_YEAR_ELECTION = '2027-11-02';
const NEXT_NEW_YEAR = '2028-01-01';
const THRESHOLD = CAPS.paidMinAnnualCents;

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
  // resetDb removes these rows after each case.
  await db.execute(
    sql`insert into state_rules (state) values ('ZX'), ('ZY') on conflict (state) do nothing`,
  );
});

function plusDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function firstOfficeTypes(count: number): Promise<string[]> {
  const rows = await db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .orderBy(asc(officeTypes.id))
    .limit(count);
  return rows.map((row) => row.id);
}

async function firstIssues(count: number): Promise<string[]> {
  const rows = await db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort))
    .limit(count);
  return rows.map((row) => row.id);
}

type Place = { state: string; jurisdictionId: string; districtId: string };

async function placeIn(state: string, level = 'county'): Promise<Place> {
  const jurisdiction = await insertJurisdiction(db, { state, timezone: ZONE });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level });
  return { state, jurisdictionId: jurisdiction.id, districtId: district.id };
}

async function officeIn(place: Place, overrides: Partial<NewOfficeRow> = {}): Promise<string> {
  const office = await insertOffice(db, {
    jurisdictionId: place.jurisdictionId,
    districtId: place.districtId,
    ...overrides,
  });
  return office.id;
}

/** A viewer whose one district is a state-level district of `state`, so the viewer's state is `state`. */
async function viewerIn(
  state: string,
  issueIds: readonly string[] = [],
): Promise<{ viewerId: string; home: Place }> {
  const home = await placeIn(state, 'state');
  const viewer = await insertUser(db);
  await setUserDistricts(db, viewer.id, [home.districtId]);
  await setUserIssues(
    db,
    viewer.id,
    issueIds.map((issueId) => ({ issueId })),
  );
  return { viewerId: viewer.id, home };
}

async function cardsFor(viewerId: string): Promise<FeedCandidate[]> {
  return db.transaction(async (tx) =>
    ruleCards(tx, await loadViewerContext(tx, viewerId, NOW), NOW),
  );
}

/** A scored office of `officeTypeId` with an election on `electionDate`, Opportunity growing with `scale`. */
async function storyOffice(
  place: Place,
  officeTypeId: string,
  scale: string,
  electionDate: string = THIS_YEAR_ELECTION,
  issueId?: string,
): Promise<string> {
  const id = await officeIn(place, {
    officeTypeId,
    scale,
    pivot: '1',
    termFactor: '1',
    ease: '50',
  });
  await insertElection(db, { officeId: id, electionDate });
  if (issueId !== undefined) {
    await setOfficeIssues(db, id, [{ issueId, relevance: 3 }]);
  }
  return id;
}

function ofType(cards: readonly FeedCandidate[], type: FeedCandidate['cardType']): FeedCandidate[] {
  return cards.filter((card) => card.cardType === type);
}

describe('ruleCards', () => {
  it('results of the last 30 days, newest per office', async () => {
    const { viewerId, home } = await viewerIn('ZZ');
    const elsewhere = await placeIn('ZZ');
    const officeA = await officeIn(home);
    const officeB = await officeIn(home);
    const officeC = await officeIn(home);
    const officeS = await officeIn(elsewhere);
    const at30 = await insertResult(db, {
      officeId: officeA,
      electionDate: plusDays(TODAY, -CAPS.resultsWithinDays),
    });
    const at31 = await insertResult(db, {
      officeId: officeB,
      electionDate: plusDays(TODAY, -CAPS.resultsWithinDays - 1),
    });
    const older = await insertResult(db, { officeId: officeC, electionDate: plusDays(TODAY, -10) });
    const newer = await insertResult(db, { officeId: officeC, electionDate: plusDays(TODAY, -5) });
    const inState = await insertResult(db, {
      officeId: officeS,
      electionDate: plusDays(TODAY, -5),
    });
    const tomorrow = await insertResult(db, {
      officeId: officeB,
      electionDate: plusDays(TODAY, 1),
    });

    const results = ofType(await cardsFor(viewerId), 'results');
    const keys = results.map((card) => card.key);
    expect(keys).not.toContain(resultItemKey(at31.id));
    expect(keys).not.toContain(resultItemKey(older.id));
    expect(keys).not.toContain(resultItemKey(tomorrow.id));
    // election_date desc, then R desc, then key.
    expect(keys).toEqual([
      resultItemKey(newer.id),
      resultItemKey(inState.id),
      resultItemKey(at30.id),
    ]);
    expect(results[0]).toMatchObject({
      source: 'rule_cards',
      officeId: officeC,
      resultId: newer.id,
      officeIds: [officeC],
      r: R.district,
      reasonRefs: { follow: null, district: home.districtId, state: null },
    });
    expect(results[1]).toMatchObject({
      officeId: officeS,
      r: R.state,
      reasonRefs: { follow: null, district: null, state: 'ZZ' },
    });
  });

  it('of two seats of one day the closest contest, and of two parties the first by id', async () => {
    const { viewerId, home } = await viewerIn('ZZ');
    const cardOf = async (rows: readonly Partial<NewResultRow>[]) => {
      const officeId = await officeIn(home);
      const ids: string[] = [];
      for (const row of rows) {
        const day = { officeId, electionDate: plusDays(TODAY, -5), certified: true };
        ids.push((await insertResult(db, { ...day, ...row })).id);
      }
      const card = ofType(await cardsFor(viewerId), 'results').find((c) => c.officeId === officeId);
      return { ids, resultId: card?.resultId };
    };
    // Each place in turn has the closest contest, so no order of the ids gives the answer.
    for (const closest of [0, 1, 2]) {
      const seats = [0, 1, 2].map((n) => ({
        seat: `ward-${String(n + 1)}`,
        contested: n === closest || (n + 1) % 3 === closest,
        marginVotes: n === closest ? 20 : (n + 1) % 3 === closest ? 300 : null,
      }));
      const { ids, resultId } = await cardOf(seats);
      expect(resultId).toBe(ids[closest]);
    }
    for (const close of ['democratic', 'republican']) {
      const { ids, resultId } = await cardOf(
        ['democratic', 'republican'].map((party) => ({
          kind: 'primary',
          party,
          contested: true,
          marginVotes: party === close ? 20 : 300,
        })),
      );
      expect(resultId).toBe(ids.toSorted()[0]);
    }
  });

  it('the $40,000 threshold', async () => {
    // Districts: three at or above the threshold and one just under it.
    const first = await viewerIn('ZZ');
    const at4 = await officeIn(first.home, { payAnnualCents: THRESHOLD });
    const at5 = await officeIn(first.home, { payAnnualCents: THRESHOLD + 1_000_000 });
    const at6 = await officeIn(first.home, { payAnnualCents: THRESHOLD + 2_000_000 });
    await officeIn(first.home, { payAnnualCents: THRESHOLD - 1 });
    const districts = ofType(await cardsFor(first.viewerId), 'paid_offices');
    expect(districts).toHaveLength(1);
    expect(districts[0]).toMatchObject({
      key: paidItemKey('districts'),
      source: 'rule_cards',
      scope: 'districts',
      officeIds: [at6, at5, at4],
      r: R.district,
      itemIssue: null,
      officeTypeId: null,
      reasonRefs: { follow: null, district: first.home.districtId, state: null },
    });

    // Two in the districts, three more in the state: the state's card.
    const second = await viewerIn('ZY');
    const zyElsewhere = await placeIn('ZY');
    await officeIn(second.home, { payAnnualCents: THRESHOLD });
    await officeIn(second.home, { payAnnualCents: THRESHOLD });
    const stateMembers: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      stateMembers.push(await officeIn(zyElsewhere, { payAnnualCents: THRESHOLD + 500_000 }));
    }
    const state = ofType(await cardsFor(second.viewerId), 'paid_offices');
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      key: paidItemKey('state'),
      scope: 'state',
      r: R.state,
      reasonRefs: { follow: null, district: null, state: 'ZY' },
    });
    expect(state[0]?.officeIds.slice(0, 3)).toEqual([...stateMembers].sort());
    expect(state[0]?.officeIds).toHaveLength(FEED_CONSTANTS.carouselMaxOffices);

    // None in the viewer's districts or state: the nation's card, best paid first, at most five.
    const third = await viewerIn('ZX');
    await officeIn(third.home, { payAnnualCents: THRESHOLD - 1 });
    const nationPlace = await placeIn('ZZ');
    const nationIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      nationIds.push(
        await officeIn(nationPlace, { payAnnualCents: THRESHOLD + 10_000_000 + i * 1_000_000 }),
      );
    }
    const nation = ofType(await cardsFor(third.viewerId), 'paid_offices');
    expect(nation).toHaveLength(1);
    expect(nation[0]).toMatchObject({
      key: paidItemKey('nation'),
      scope: 'nation',
      r: R.nation,
      officeIds: [...nationIds].reverse().slice(0, FEED_CONSTANTS.carouselMaxOffices),
      reasonRefs: { follow: null, district: null, state: null },
    });
  });

  it('story selection', async () => {
    const [typeA = '', typeB = '', typeC = '', typeD = ''] = await firstOfficeTypes(4);
    const [issueI = '', issueJ = ''] = await firstIssues(2);
    const zx = await placeIn('ZX');
    const zy = await placeIn('ZY');
    const zz = await placeIn('ZZ');

    // typeA: this year in ZX (two offices), ZY and ZZ; typeB: two states this year, a third next year.
    const zxLow = await storyOffice(zx, typeA, '0.1', THIS_YEAR_ELECTION, issueI);
    const zxHigh = await storyOffice(zx, typeA, '0.9', THIS_YEAR_ELECTION, issueI);
    const zyA = await storyOffice(zy, typeA, '0.3', THIS_YEAR_ELECTION, issueI);
    const zzA = await storyOffice(zz, typeA, '0.6', THIS_YEAR_ELECTION, issueI);
    await storyOffice(zx, typeB, '0.5');
    await storyOffice(zy, typeB, '0.5');
    await storyOffice(zz, typeB, '0.5', NEXT_NEW_YEAR);

    const viewer = await viewerIn('ZZ', [issueI]);
    const stories = ofType(await cardsFor(viewer.viewerId), 'nationwide_story');
    expect(stories).toHaveLength(1);
    expect(stories[0]).toMatchObject({
      key: storyItemKey(typeA, YEAR),
      source: 'rule_cards',
      r: R.nation,
      officeTypeId: typeA,
      electionYear: YEAR,
      states: ['ZX', 'ZY', 'ZZ'],
      storyOfficeIds: [zxHigh, zzA, zyA],
      officeIds: [],
      itemIssue: issueI,
      issueIds: [issueI],
      daysSinceChange: null,
    });
    expect(stories[0]?.storyOfficeIds).not.toContain(zxLow);

    // typeC and typeD qualify too; only typeD meets the second viewer's issue, so it comes first.
    for (const place of [zx, zy, zz]) {
      await storyOffice(place, typeC, '0.5');
      await storyOffice(place, typeD, '0.5', THIS_YEAR_ELECTION, issueJ);
    }
    const second = await viewerIn('ZZ', [issueJ]);
    const secondStories = ofType(await cardsFor(second.viewerId), 'nationwide_story');
    expect(secondStories).toHaveLength(CAPS.storyMax);
    expect(secondStories[0]?.key).toBe(storyItemKey(typeD, YEAR));
  });

  it('ten rule cards in all, in order', async () => {
    const [typeA = '', typeB = ''] = await firstOfficeTypes(2);
    const { viewerId, home } = await viewerIn('ZZ');
    const resultIds: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const officeId = await officeIn(home, i < 3 ? { payAnnualCents: THRESHOLD } : {});
      const result = await insertResult(db, { officeId, electionDate: plusDays(TODAY, -1 - i) });
      resultIds.push(result.id);
    }
    const places = [await placeIn('ZX'), await placeIn('ZY'), await placeIn('ZZ')];
    for (const place of places) {
      await storyOffice(place, typeA, '0.5');
      await storyOffice(place, typeB, '0.5');
    }

    const cards = await cardsFor(viewerId);
    expect(cards).toHaveLength(CAPS.ruleCardsCap);
    expect(cards.map((card) => card.cardType)).toEqual([
      'results',
      'results',
      'results',
      'results',
      'paid_offices',
      'nationwide_story',
      'nationwide_story',
      'results',
      'results',
      'results',
    ]);
    const resultKeys = ofType(cards, 'results').map((card) => card.key);
    expect(resultKeys).toEqual(resultIds.slice(0, 7).map((id) => resultItemKey(id)));
    expect(cards[4]?.key).toBe(paidItemKey('districts'));
    expect(ofType(cards, 'nationwide_story').map((card) => card.key)).toEqual(
      [typeA, typeB].map((type) => storyItemKey(type, YEAR)),
    );
  });
});
