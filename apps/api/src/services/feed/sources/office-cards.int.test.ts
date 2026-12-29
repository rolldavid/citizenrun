import { issues, officeIssues, officeTypes, offices } from '@citizenrun/db';
import type { Db, NewOfficeRow } from '@citizenrun/db';
import {
  insertBookmark,
  insertDeclaration,
  insertDistrict,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertResult,
  insertUser,
  makeOffice,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import { FEED_CONSTANTS, officeItemKey } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { asc, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import type { TestApp } from '../../../testing/app.ts';
import { featuredPersonIds } from '../featured-person.ts';
import { officeCards, topOfficesByOpportunity } from './office-cards.ts';
import { newestStageResults } from './stage-result.ts';
import { loadViewerContext } from './viewer-context.ts';
import type { ViewerContext } from './viewer-context.ts';

// S4 of L-feed-sources on fixture offices in the fixture states ZZ, ZX and ZY. Opportunity is
// worked by hand: with one unstarred issue of relevance `rel`, pivot and term factor 1, scale
// s / 1000 and Ease e, Impact is 70 × rel / 3 × s / 1000 and Opportunity is proportional to
// rel × s × e, an integer the fixtures keep distinct; rank_base is s × e / 100000.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  await db.execute(
    sql`insert into state_rules (state) values ('ZZ'), ('ZX'), ('ZY') on conflict (state) do nothing`,
  );
});

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function contextOf(viewerId: string, now: Date = new Date()): Promise<ViewerContext> {
  return db.transaction(async (tx) => loadViewerContext(tx, viewerId, now));
}

async function cardsFor(
  viewerId: string,
  served: ReadonlySet<string> = new Set(),
): Promise<FeedCandidate[]> {
  const now = new Date();
  return db.transaction(async (tx) =>
    officeCards(tx, await loadViewerContext(tx, viewerId, now), now, served),
  );
}

function cardOf(cards: readonly FeedCandidate[], officeId: string): FeedCandidate {
  const found = cards.find((card) => card.officeId === officeId);
  if (found === undefined) {
    throw new Error('No card for the office.');
  }
  return found;
}

async function firstIssues(count: number): Promise<string[]> {
  const rows = await db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort))
    .limit(count);
  return rows.map((row) => row.id);
}

async function firstOfficeType(): Promise<string> {
  const [row] = await db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .orderBy(asc(officeTypes.id))
    .limit(1);
  if (row === undefined) {
    throw new Error('No office type.');
  }
  return row.id;
}

type Place = { state: string; jurisdictionId: string; districtId: string };

async function placeIn(
  state: string,
  overrides: { level?: string; geometryQuality?: 'exact' | 'county_approx'; lean?: string } = {},
): Promise<Place> {
  const jurisdiction = await insertJurisdiction(db, { state });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    level: overrides.level ?? 'county',
    geometryQuality: overrides.geometryQuality ?? 'exact',
    ...(overrides.lean === undefined ? {} : { lean: overrides.lean }),
  });
  return { state, jurisdictionId: jurisdiction.id, districtId: district.id };
}

/** A viewer whose one district is a state-level district of `state`, so the viewer's state is `state`. */
async function viewerIn(
  state: string,
  issueIds: readonly string[],
): Promise<{ id: string; home: Place }> {
  const viewer = await insertUser(db);
  const home = await placeIn(state, { level: 'state' });
  await setUserDistricts(db, viewer.id, [home.districtId]);
  await setUserIssues(
    db,
    viewer.id,
    issueIds.map((issueId) => ({ issueId })),
  );
  return { id: viewer.id, home };
}

/** s and e as the exact decimal texts of scale and rank_base. */
function decimal(value: number, places: number): string {
  const text = String(value).padStart(places + 1, '0');
  return `${text.slice(0, -places)}.${text.slice(-places)}`;
}

type Ranked = { id: string; state: string; key: number; v: number };

/**
 * `count` scored offices in `place`, offset `start` in one shared sequence: every fifth has no
 * office issue (Opportunity 0); the others relevance 1, 2 or 3. Keys stay distinct across calls
 * that share `used`.
 */
async function rankedOffices(
  place: Place,
  start: number,
  count: number,
  issueId: string,
  officeTypeId: string,
  used: Set<number>,
): Promise<Ranked[]> {
  const rows: NewOfficeRow[] = [];
  const ranked: Ranked[] = [];
  const issueRows: { officeId: string; issueId: string; relevance: 1 | 2 | 3 }[] = [];
  for (let i = start; i < start + count; i += 1) {
    const rel = i % 5 === 0 ? 0 : 1 + (i % 3);
    const e = 5 + ((i * 61) % 95);
    let s = 1 + ((i * 37) % 997);
    while (rel > 0 && used.has(rel * s * e)) {
      s = (s % 997) + 1;
    }
    if (rel > 0) {
      used.add(rel * s * e);
    }
    const row = makeOffice({
      officeTypeId,
      jurisdictionId: place.jurisdictionId,
      districtId: place.districtId,
      state: place.state,
      scale: decimal(s, 3),
      pivot: '1',
      termFactor: '1',
      ease: String(e),
      rankBase: decimal(s * e, 5),
    });
    const id = row.id;
    rows.push(row);
    ranked.push({ id, state: place.state, key: rel * s * e, v: s * e });
    if (rel > 0) {
      issueRows.push({ officeId: id, issueId, relevance: rel === 1 ? 1 : rel === 2 ? 2 : 3 });
    }
  }
  await db.insert(offices).values(rows);
  if (issueRows.length > 0) {
    await db.insert(officeIssues).values(issueRows);
  }
  return ranked;
}

function byOpportunity(a: Ranked, b: Ranked): number {
  return b.key - a.key || compareIds(a.id, b.id);
}

function byRankBase(a: Ranked, b: Ranked): number {
  return b.v - a.v || compareIds(a.id, b.id);
}

function idsWithR(cards: readonly FeedCandidate[], r: number): string[] {
  return cards.filter((card) => card.r === r).map((card) => card.officeId ?? '');
}

describe('officeCards', () => {
  it('district offices, then state, then nation', async () => {
    const viewer = await insertUser(db);
    const home = await placeIn('ZZ', { level: 'state' });
    const approx = await placeIn('ZZ', { geometryQuality: 'county_approx' });
    await setUserDistricts(db, viewer.id, [home.districtId, approx.districtId]);
    const elsewhere = await placeIn('ZZ');
    const nation = await placeIn('ZX');

    const homeOffice = await insertOffice(db, { districtId: home.districtId, rankBase: '0.1' });
    const approxOffice = await insertOffice(db, { districtId: approx.districtId });
    const followed = await insertOffice(db, { districtId: home.districtId });
    const bookmarked = await insertOffice(db, { districtId: home.districtId });
    const declared = await insertOffice(db, { districtId: approx.districtId });
    const stateOffice = await insertOffice(db, {
      districtId: elsewhere.districtId,
      rankBase: '0.5',
    });
    const followedState = await insertOffice(db, {
      districtId: elsewhere.districtId,
      rankBase: '0.4',
    });
    const nationOffice = await insertOffice(db, { districtId: nation.districtId, rankBase: '0.9' });
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: followed.id });
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'office',
      targetId: followedState.id,
    });
    await insertBookmark(db, { userId: viewer.id, officeId: bookmarked.id });
    await insertDeclaration(db, { userId: viewer.id, officeId: declared.id });

    const cards = await cardsFor(viewer.id);
    expect(cards.map((card) => card.officeId)).toEqual(
      expect.arrayContaining([
        homeOffice.id,
        approxOffice.id,
        followed.id,
        bookmarked.id,
        declared.id,
        stateOffice.id,
        followedState.id,
        nationOffice.id,
      ]),
    );
    expect(cards).toHaveLength(8);

    const home1 = cardOf(cards, homeOffice.id);
    expect(home1.r).toBe(R.district);
    expect(home1.reasonRefs).toEqual({ follow: null, district: home.districtId, state: null });

    const approx1 = cardOf(cards, approxOffice.id);
    expect(approx1.r).toBe(R.state);
    expect(approx1.reasonRefs).toEqual({ follow: null, district: approx.districtId, state: 'ZZ' });

    for (const [office, district] of [
      [followed, home.districtId],
      [bookmarked, home.districtId],
      [declared, approx.districtId],
    ] as const) {
      const card = cardOf(cards, office.id);
      expect(card.r).toBe(R.followedOffice);
      expect(card.reasonRefs).toEqual({
        follow: { type: 'office', id: office.id },
        district,
        state: null,
      });
    }

    const state1 = cardOf(cards, stateOffice.id);
    expect(state1.r).toBe(R.state);
    expect(state1.reasonRefs).toEqual({ follow: null, district: null, state: 'ZZ' });

    const followedState1 = cardOf(cards, followedState.id);
    expect(followedState1.r).toBe(R.followedOffice);
    expect(followedState1.reasonRefs).toEqual({
      follow: { type: 'office', id: followedState.id },
      district: null,
      state: null,
    });

    const nation1 = cardOf(cards, nationOffice.id);
    expect(nation1.r).toBe(R.nation);
    expect(nation1.reasonRefs).toEqual({ follow: null, district: null, state: null });

    // (a), then (b) in Opportunity order, then (c).
    const order = cards.map((card) => card.officeId);
    expect(order.indexOf(stateOffice.id)).toBeGreaterThan(order.indexOf(declared.id));
    expect(order.indexOf(nationOffice.id)).toBeGreaterThan(order.indexOf(followedState.id));
    for (const card of cards) {
      expect(card.key).toBe(officeItemKey(card.officeId ?? ''));
      expect(card.source).toBe('office_cards');
      expect(card.officeIds).toEqual([card.officeId]);
      expect(card.cardType).toBe('run_against');
      expect(card.daysSinceChange).not.toBeNull();
      expect(card.daysSinceChange ?? -1).toBeGreaterThanOrEqual(0);
    }
  });

  it('the best 100 by Opportunity', async () => {
    const [issueId = ''] = await firstIssues(1);
    const officeTypeId = await firstOfficeType();
    const viewer = await viewerIn('ZZ', [issueId]);
    const used = new Set<number>();
    const zz = await rankedOffices(await placeIn('ZZ'), 0, 150, issueId, officeTypeId, used);

    const expectedState = [...zz].sort(byOpportunity).slice(0, CAPS.stateOfficesCap);
    let cards = await cardsFor(viewer.id);
    expect(idsWithR(cards, R.state)).toEqual(expectedState.map((row) => row.id));

    // The bound scan gives the same 100 when it reads in many small rounds.
    const ctx = await contextOf(viewer.id);
    const small = await db.transaction(async (tx) =>
      topOfficesByOpportunity(tx, ctx, {
        states: ['ZZ'],
        excludeIds: new Set(),
        limit: CAPS.stateOfficesCap,
        batchPerState: 7,
        capPerState: 10_000,
      }),
    );
    expect(small).toEqual(expectedState.map((row) => row.id));

    // With no issue every Impact is 0: rank_base orders the list.
    const plain = await viewerIn('ZZ', []);
    const plainCards = await cardsFor(plain.id);
    expect(idsWithR(plainCards, R.state)).toEqual(
      [...zz]
        .sort(byRankBase)
        .slice(0, CAPS.stateOfficesCap)
        .map((row) => row.id),
    );

    // The nation: the best 100 of every office outside (a) and (b).
    const zx = await rankedOffices(await placeIn('ZX'), 150, 75, issueId, officeTypeId, used);
    const zy = await rankedOffices(await placeIn('ZY'), 225, 75, issueId, officeTypeId, used);
    cards = await cardsFor(viewer.id);
    expect(idsWithR(cards, R.state)).toEqual(expectedState.map((row) => row.id));
    const inState = new Set(expectedState.map((row) => row.id));
    const expectedNation = [...zz, ...zx, ...zy]
      .filter((row) => !inState.has(row.id))
      .sort(byOpportunity)
      .slice(0, CAPS.nationOfficesCap);
    expect(idsWithR(cards, R.nation)).toEqual(expectedNation.map((row) => row.id));
    expect(expectedNation).toHaveLength(CAPS.nationOfficesCap);
  });

  it('a tie at the bound reads further', async () => {
    const [issueId = ''] = await firstIssues(1);
    const officeTypeId = await firstOfficeType();
    const viewer = await viewerIn('ZZ', [issueId]);
    const zx = await placeIn('ZX');
    const zy = await placeIn('ZY');
    const row = (place: Place, id: string, scored: boolean): NewOfficeRow =>
      makeOffice({
        id,
        officeTypeId,
        jurisdictionId: place.jurisdictionId,
        districtId: place.districtId,
        state: place.state,
        scale: '0.5',
        pivot: '1',
        termFactor: '1',
        ease: scored ? '80' : '0',
        rankBase: scored ? '0.4' : '0',
      });
    const uuid = (prefix: string, n: number): string =>
      `${prefix}0000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
    // One scored office per state, then ten offices of rank_base 0 (Opportunity 0, bound 0): ZX's
    // have the larger ids, ZY's the smaller.
    const zxScored = uuid('e', 1);
    const zyScored = uuid('d', 1);
    const zxZeros = Array.from({ length: 10 }, (_, n) => uuid('f', n));
    const zyZeros = Array.from({ length: 10 }, (_, n) => uuid('1', n));
    await db
      .insert(offices)
      .values([
        row(zx, zxScored, true),
        row(zy, zyScored, true),
        ...zxZeros.map((id) => row(zx, id, false)),
        ...zyZeros.map((id) => row(zy, id, false)),
      ]);
    await db.insert(officeIssues).values([
      { officeId: zxScored, issueId, relevance: 3 },
      { officeId: zyScored, issueId, relevance: 2 },
    ]);
    const ctx = await contextOf(viewer.id);
    const limit = 8;
    const top = await db.transaction(async (tx) =>
      topOfficesByOpportunity(tx, ctx, {
        states: ['ZX', 'ZY'],
        excludeIds: new Set(),
        limit,
        batchPerState: 2,
        capPerState: 1000,
      }),
    );
    // After two rounds ZX's first zeros are read while ZY's sixth zero is not; the strict bound
    // keeps reading, so the smaller ZY ids win the ties.
    expect(top).toEqual([zxScored, zyScored, ...zyZeros.slice(0, limit - 2)]);
  });

  it('a continuation excludes served offices from state and nation', async () => {
    const [issueId = ''] = await firstIssues(1);
    const officeTypeId = await firstOfficeType();
    const viewer = await viewerIn('ZZ', [issueId]);
    const homeOffice = await insertOffice(db, { districtId: viewer.home.districtId });
    const used = new Set<number>();
    const zz = await rankedOffices(await placeIn('ZZ'), 0, 150, issueId, officeTypeId, used);
    const expected = [...zz].sort(byOpportunity);

    const first = await cardsFor(viewer.id);
    expect(idsWithR(first, R.district)).toEqual([homeOffice.id]);
    expect(idsWithR(first, R.state)).toEqual(
      expected.slice(0, CAPS.stateOfficesCap).map((row) => row.id),
    );

    const served = new Set(expected.slice(0, 10).map((row) => row.id));
    const next = await cardsFor(viewer.id, served);
    expect(idsWithR(next, R.district)).toEqual([homeOffice.id]);
    expect(idsWithR(next, R.state)).toEqual(
      expected.slice(10, 10 + CAPS.stateOfficesCap).map((row) => row.id),
    );
    for (const card of next) {
      expect(served.has(card.officeId ?? '')).toBe(false);
    }
    // A served office of (a) stays in (a).
    const again = await cardsFor(viewer.id, new Set([homeOffice.id]));
    expect(idsWithR(again, R.district)).toEqual([homeOffice.id]);
  });

  it('retired and placeholder offices are never cards', async () => {
    const viewer = await viewerIn('ZZ', []);
    const elsewhere = await placeIn('ZZ');
    const nation = await placeIn('ZX');
    const live = await insertOffice(db, { districtId: viewer.home.districtId });
    const hidden: string[] = [];
    for (const place of [viewer.home, elsewhere, nation]) {
      hidden.push(
        (
          await insertOffice(db, {
            districtId: place.districtId,
            rankBase: '0.9',
            retiredAt: new Date('2024-01-01T00:00:00Z'),
          })
        ).id,
        (
          await insertOffice(db, {
            districtId: place.districtId,
            rankBase: '0.9',
            placeholder: true,
          })
        ).id,
      );
    }
    const cards = await cardsFor(viewer.id);
    expect(cards.map((card) => card.officeId)).toEqual([live.id]);
    for (const id of hidden) {
      expect(cards.some((card) => card.officeId === id)).toBe(false);
    }
  });

  it('sleeper rule', async () => {
    const [issueId = ''] = await firstIssues(1);
    const viewer = await viewerIn('ZZ', [issueId]);
    const districtId = viewer.home.districtId;
    const scored = (scale: string): Partial<NewOfficeRow> => ({
      districtId,
      scale,
      pivot: '1',
      termFactor: '1',
      ease: '50',
    });
    const uncontested = await insertOffice(db, scored('0.9'));
    const close = await insertOffice(db, scored('0.8'));
    const atRatio = await insertOffice(db, scored('0.7'));
    const noIssue = await insertOffice(db, scored('0.6'));
    const noVotes = await insertOffice(db, scored('0.5'));
    for (const office of [uncontested, close, atRatio, noVotes]) {
      await setOfficeIssues(db, office.id, [{ issueId, relevance: 3 }]);
    }
    const r1 = await insertResult(db, {
      officeId: uncontested.id,
      kind: 'general',
      contested: false,
      totalVotes: 900,
      winnerVotes: 900,
    });
    const r2 = await insertResult(db, {
      officeId: close.id,
      kind: 'general',
      contested: true,
      totalVotes: 1000,
      marginVotes: 49,
    });
    await insertResult(db, {
      officeId: atRatio.id,
      kind: 'general',
      contested: true,
      totalVotes: 1000,
      marginVotes: 50,
    });
    await insertResult(db, {
      officeId: noIssue.id,
      kind: 'general',
      contested: false,
      totalVotes: 900,
      winnerVotes: 900,
    });
    // One name with no votes, whom nobody declared the winner: nothing can be said of the race.
    await insertResult(db, {
      officeId: noVotes.id,
      kind: 'general',
      contested: false,
      candidates: [{ name: 'Fixture One', party: null, votes: 0, winner: false }],
    });

    const cards = await cardsFor(viewer.id);
    expect(cardOf(cards, uncontested.id)).toMatchObject({
      cardType: 'sleeper_win',
      sleeper: 'uncontested',
      resultId: r1.id,
      personId: null,
    });
    expect(cardOf(cards, close.id)).toMatchObject({
      cardType: 'sleeper_win',
      sleeper: 'close',
      resultId: r2.id,
    });
    expect(cardOf(cards, atRatio.id)).toMatchObject({
      cardType: 'run_against',
      sleeper: null,
      resultId: null,
    });
    expect(cardOf(cards, noIssue.id)).toMatchObject({ cardType: 'run_against', sleeper: null });
    expect(cardOf(cards, noVotes.id)).toMatchObject({ cardType: 'run_against', sleeper: null });

    // 21 sleeper candidates: the 20 with the highest Opportunity are sleepers. The offices above
    // are retired first, so they are not among the new viewer's nation offices.
    await db.execute(sql`update offices set retired_at = now()`);
    const other = await viewerIn('ZY', [issueId]);
    const many = [];
    for (let i = 0; i < CAPS.sleeperCap + 1; i += 1) {
      const office = await insertOffice(db, {
        districtId: other.home.districtId,
        scale: decimal(100 + i * 10, 3),
        pivot: '1',
        termFactor: '1',
        ease: '50',
      });
      await setOfficeIssues(db, office.id, [{ issueId, relevance: 3 }]);
      await insertResult(db, {
        officeId: office.id,
        kind: 'general',
        contested: false,
        totalVotes: 900,
        winnerVotes: 900,
      });
      many.push(office);
    }
    const manyCards = await cardsFor(other.id);
    const lowest = many[0];
    if (lowest === undefined) {
      throw new Error('No office.');
    }
    expect(manyCards.filter((card) => card.cardType === 'sleeper_win')).toHaveLength(
      CAPS.sleeperCap,
    );
    expect(manyCards.filter((card) => card.cardType === 'run_against')).toHaveLength(1);
    expect(cardOf(manyCards, lowest.id).cardType).toBe('run_against');
  });

  it('stage results follow decided_in', async () => {
    const primaryPlace = await placeIn('ZZ', { lean: '20' });
    const primaryOffice = await insertOffice(db, {
      districtId: primaryPlace.districtId,
      decidedIn: 'primary',
      partisan: true,
    });
    const democratic = await insertResult(db, {
      officeId: primaryOffice.id,
      kind: 'primary',
      party: 'democratic',
      electionDate: '2024-03-05',
    });
    await insertResult(db, {
      officeId: primaryOffice.id,
      kind: 'primary',
      party: 'republican',
      electionDate: '2024-06-04',
    });
    await insertResult(db, {
      officeId: primaryOffice.id,
      kind: 'general',
      electionDate: '2024-11-05',
    });

    const generalOffice = await insertOffice(db, { decidedIn: 'general' });
    await insertResult(db, {
      officeId: generalOffice.id,
      kind: 'general',
      electionDate: '2020-11-03',
    });
    const newestGeneral = await insertResult(db, {
      officeId: generalOffice.id,
      kind: 'general',
      electionDate: '2022-11-08',
    });
    await insertResult(db, {
      officeId: generalOffice.id,
      kind: 'primary',
      party: 'democratic',
      electionDate: '2023-05-02',
    });

    // Two general rows on one date: the certified one, whatever the ids.
    const tieOffice = await insertOffice(db);
    const ids = ['00000000-0000-7000-8000-0000000000a1', 'ffffffff-0000-7000-8000-0000000000a2'];
    await insertResult(db, {
      id: ids[0] ?? '',
      officeId: tieOffice.id,
      kind: 'general',
      party: null,
      electionDate: '2022-11-08',
      certified: false,
    });
    const certified = await insertResult(db, {
      id: ids[1] ?? '',
      officeId: tieOffice.id,
      kind: 'general',
      party: 'nonpartisan',
      electionDate: '2022-11-08',
      certified: true,
    });

    // No row of the office's stage: no stage result.
    const noStage = await insertOffice(db, {
      districtId: primaryPlace.districtId,
      decidedIn: 'primary',
    });
    await insertResult(db, { officeId: noStage.id, kind: 'general', electionDate: '2024-11-05' });

    const stages = await db.transaction(async (tx) =>
      newestStageResults(tx, [primaryOffice.id, generalOffice.id, tieOffice.id, noStage.id]),
    );
    expect(stages.get(primaryOffice.id)?.resultId).toBe(democratic.id);
    expect(stages.get(generalOffice.id)?.resultId).toBe(newestGeneral.id);
    expect(stages.get(tieOffice.id)?.resultId).toBe(certified.id);
    expect(stages.has(noStage.id)).toBe(false);
  });

  it('the stage result of two seats of one day is that of the closest contest', async () => {
    const office = await insertOffice(db);
    const day = { officeId: office.id, electionDate: '2025-11-04', certified: true };
    await insertResult(db, { ...day, seat: 'ward-1', contested: false, totalVotes: 700 });
    await insertResult(db, { ...day, seat: 'ward-3', contested: true, marginVotes: 300 });
    const { id } = await insertResult(db, {
      ...day,
      seat: 'ward-2',
      contested: true,
      marginVotes: 20,
      totalVotes: 800,
    });
    const stages = await db.transaction((tx) => newestStageResults(tx, [office.id]));
    expect(stages.get(office.id)).toEqual({
      officeId: office.id,
      resultId: id,
      contested: true,
      marginVotes: 20,
      totalVotes: 800,
    });
  });

  it('run-against cards carry the featured person', async () => {
    const viewer = await viewerIn('ZZ', []);
    const held = await insertOffice(db, { districtId: viewer.home.districtId, seats: 1 });
    const holder = await insertOfficeholder(db, { officeId: held.id, since: '2021-01-01' });
    const empty = await insertOffice(db, { districtId: viewer.home.districtId });
    const cards = await cardsFor(viewer.id);
    const featured = await featuredPersonIds(db, [held.id, empty.id], testApp.deps.clock.now());
    expect(cardOf(cards, held.id).personId).toBe(holder.personId);
    expect(cardOf(cards, held.id).personId).toBe(featured.get(held.id));
    expect(cardOf(cards, empty.id).personId).toBeNull();
    expect(featured.get(empty.id)).toBeNull();
  });

  it('a scan ends one round after it holds enough offices', async () => {
    const [issueId = ''] = await firstIssues(1);
    const officeTypeId = await firstOfficeType();
    const viewer = await viewerIn('ZZ', [issueId]);
    const zz = await rankedOffices(await placeIn('ZZ'), 0, 150, issueId, officeTypeId, new Set());
    const ctx = await contextOf(viewer.id);
    const { top, rounds } = await db.transaction(async (tx) => {
      const statements = vi.spyOn(tx, 'execute');
      const ids = await topOfficesByOpportunity(tx, ctx, {
        states: ['ZZ'],
        excludeIds: new Set(),
        limit: 10,
        batchPerState: 12,
        capPerState: 10_000,
      });
      return { top: ids, rounds: statements.mock.calls.length };
    });
    expect(top).toEqual(
      [...zz]
        .sort(byOpportunity)
        .slice(0, 10)
        .map((row) => row.id),
    );
    expect(rounds).toBe(2);
  });

  it('a capped scan logs its scope only', async () => {
    const [issueId = ''] = await firstIssues(1);
    const officeTypeId = await firstOfficeType();
    const viewer = await viewerIn('ZZ', [issueId]);
    const zz = await rankedOffices(await placeIn('ZZ'), 0, 40, issueId, officeTypeId, new Set());
    const ctx = await contextOf(viewer.id);
    const before = testApp.logs.length;
    const top = await db.transaction(async (tx) =>
      topOfficesByOpportunity(tx, ctx, {
        states: ['ZZ'],
        excludeIds: new Set(),
        limit: 10,
        batchPerState: 2,
        capPerState: 6,
        log: testApp.deps.logger,
        scope: 'state',
      }),
    );
    // The result is built from the six rows read.
    expect(top).toHaveLength(6);
    expect(top.every((id) => zz.some((row) => row.id === id))).toBe(true);
    const lines = testApp.logs
      .slice(before)
      .filter((line) => line.parsed['event'] === 'feed.scan_cap');
    expect(lines).toHaveLength(1);
    const line = lines[0]?.parsed ?? {};
    expect(line['level']).toBe('warn');
    expect(line['scope']).toBe('state');
    for (const row of zz) {
      expect(lines[0]?.raw.includes(row.id)).toBe(false);
    }
    expect(lines[0]?.raw.includes(viewer.id)).toBe(false);
  });
});
