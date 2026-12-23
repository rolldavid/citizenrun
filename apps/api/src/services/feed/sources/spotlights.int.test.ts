import { issues } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import { FEED_CONSTANTS, spotlightItemKey } from '@citizenrun/shared';
import type { FeedCandidate } from '@citizenrun/shared';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { issueSpotlights } from './spotlights.ts';
import { loadViewerContext } from './viewer-context.ts';

// S7 of L-feed-sources on fixture offices in the fixture states ZZ (the viewer's) and ZX. With
// pivot and term factor 1, an office's Opportunity grows with scale × Ease when the relevance of
// the viewer's one issue is the same, which is how the tier-0 order is set by hand.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;
const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_CHANGE_DAYS = 3;

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

async function firstIssues(count: number): Promise<string[]> {
  const rows = await db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort))
    .limit(count);
  return rows.map((row) => row.id);
}

type Place = { jurisdictionId: string; districtId: string };

async function placeIn(state: string, level = 'county'): Promise<Place> {
  const jurisdiction = await insertJurisdiction(db, { state });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level });
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

type OfficeSpec = {
  issueId: string;
  relevance: 1 | 2 | 3;
  scale?: string;
  ease?: string;
  rankBase?: string | null;
  changedAt?: Date;
};

async function officeIn(place: Place, spec: OfficeSpec): Promise<string> {
  const office = await insertOffice(db, {
    jurisdictionId: place.jurisdictionId,
    districtId: place.districtId,
    scale: spec.scale ?? '0.5',
    pivot: '1',
    termFactor: '1',
    ease: spec.ease ?? '40',
    rankBase: spec.rankBase === undefined ? '0.2' : spec.rankBase,
    // Older than any change a case sets, unless the case gives one.
    changedAt: spec.changedAt ?? new Date(Date.now() - OLD_CHANGE_DAYS * DAY_MS),
  });
  await setOfficeIssues(db, office.id, [{ issueId: spec.issueId, relevance: spec.relevance }]);
  return office.id;
}

/** A viewer whose districts are a state-level district of ZZ (so the state is ZZ) and `extra`. */
async function viewerOf(
  picks: readonly { issueId: string; starred?: boolean }[],
  extra: readonly Place[] = [],
): Promise<{ viewerId: string; home: Place }> {
  const home = await placeIn('ZZ', 'state');
  const viewer = await insertUser(db);
  await setUserDistricts(db, viewer.id, [home.districtId, ...extra.map((p) => p.districtId)]);
  await setUserIssues(db, viewer.id, picks);
  return { viewerId: viewer.id, home };
}

async function spotlightsFor(viewerId: string, now: Date): Promise<FeedCandidate[]> {
  return db.transaction(async (tx) =>
    issueSpotlights(tx, await loadViewerContext(tx, viewerId, now), now),
  );
}

describe('issueSpotlights', () => {
  it('one per issue, starred first, at most five members', async () => {
    const now = new Date();
    // B has the smaller sort; A is starred, so A comes first.
    const [issueB = '', issueA = ''] = await firstIssues(2);
    const { viewerId, home } = await viewerOf([
      { issueId: issueA, starred: true },
      { issueId: issueB },
    ]);
    const stateElsewhere = await placeIn('ZZ');
    const nation = await placeIn('ZX');

    // A, tier 0: relevance first, then Opportunity (scale × Ease).
    const d1 = await officeIn(home, { issueId: issueA, relevance: 3, scale: '0.2', ease: '30' });
    const d2 = await officeIn(home, {
      issueId: issueA,
      relevance: 3,
      scale: '0.8',
      ease: '90',
      changedAt: new Date(now.getTime() - DAY_MS),
    });
    const d3 = await officeIn(home, { issueId: issueA, relevance: 2, scale: '0.9', ease: '95' });
    // A, tier 1: relevance, then rank_base.
    const s1 = await officeIn(stateElsewhere, { issueId: issueA, relevance: 3, rankBase: '0.5' });
    const s2 = await officeIn(stateElsewhere, { issueId: issueA, relevance: 3, rankBase: '0.9' });
    // A, tier 2: cut by the five-member cap.
    await officeIn(nation, { issueId: issueA, relevance: 3, rankBase: '0.99' });
    // B, tier 2 only: relevance, then rank_base desc nulls last.
    const n1 = await officeIn(nation, { issueId: issueB, relevance: 3, rankBase: '0.1' });
    const n2 = await officeIn(nation, { issueId: issueB, relevance: 2, rankBase: '0.9' });
    const n3 = await officeIn(nation, { issueId: issueB, relevance: 3, rankBase: '0.5' });
    const n4 = await officeIn(nation, { issueId: issueB, relevance: 3, rankBase: null });

    const cards = await spotlightsFor(viewerId, now);
    expect(cards.map((card) => card.key)).toEqual([
      spotlightItemKey(issueA),
      spotlightItemKey(issueB),
    ]);
    const [a, b] = cards;
    expect(a).toMatchObject({
      cardType: 'issue_spotlight',
      source: 'spotlights',
      officeIds: [d2, d1, d3, s2, s1],
      itemIssue: issueA,
      issueIds: [issueA],
      officeTypeId: null,
      officeLevel: null,
      impact: null,
      ease: null,
      opportunity: null,
      daysToDeadline: null,
      officeId: null,
    });
    expect(a?.officeIds).toHaveLength(FEED_CONSTANTS.carouselMaxOffices);
    // d2 is the member changed last, one day before now.
    expect(a?.daysSinceChange).toBeCloseTo(1, 9);
    expect(b?.officeIds).toEqual([n3, n1, n4, n2]);
  });

  it('a tier is read only for the issues the tiers before it left short', async () => {
    const now = new Date();
    const [full = '', short = ''] = await firstIssues(2);
    const { viewerId, home } = await viewerOf([{ issueId: full }, { issueId: short }]);
    const stateElsewhere = await placeIn('ZZ');
    const nation = await placeIn('ZX');
    const homeMembers: string[] = [];
    for (let i = 0; i < FEED_CONSTANTS.carouselMaxOffices; i += 1) {
      homeMembers.push(await officeIn(home, { issueId: full, relevance: 1 }));
    }
    // Better offices of the full issue in later tiers change nothing.
    await officeIn(stateElsewhere, { issueId: full, relevance: 3, rankBase: '0.9' });
    await officeIn(nation, { issueId: full, relevance: 3, rankBase: '0.9' });
    const inState = await officeIn(stateElsewhere, { issueId: short, relevance: 1 });
    const inNation = [
      await officeIn(nation, { issueId: short, relevance: 3, rankBase: '0.9' }),
      await officeIn(nation, { issueId: short, relevance: 3, rankBase: '0.8' }),
    ];
    const tiersRead = (statements: readonly string[]): number =>
      statements.filter((statement) => statement.includes('row_number() over')).length;

    const both = await captureStatements(() => spotlightsFor(viewerId, now));
    expect(both.result.map((card) => [card.itemIssue, card.officeIds])).toEqual([
      [full, homeMembers.sort()],
      [short, [inState, ...inNation]],
    ]);
    expect(tiersRead(both.statements)).toBe(3);

    const { viewerId: filled } = await viewerOf([{ issueId: full }], [home]);
    const one = await captureStatements(() => spotlightsFor(filled, now));
    expect(one.result[0]?.officeIds).toEqual(homeMembers.sort());
    expect(tiersRead(one.statements)).toBe(1);
  });

  it('three or more members only', async () => {
    const now = new Date();
    const [issueA = '', issueB = ''] = await firstIssues(2);
    const { viewerId } = await viewerOf([{ issueId: issueA }, { issueId: issueB }]);
    const nation = await placeIn('ZX');
    for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices - 1; i += 1) {
      await officeIn(nation, { issueId: issueA, relevance: 3 });
    }
    for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
      await officeIn(nation, { issueId: issueB, relevance: 3 });
    }
    const cards = await spotlightsFor(viewerId, now);
    expect(cards.map((card) => card.key)).toEqual([spotlightItemKey(issueB)]);
    expect(cards[0]?.officeIds).toHaveLength(FEED_CONSTANTS.carouselMinOffices);
  });

  it('scope and R', async () => {
    const now = new Date();
    const [inDistrict = '', inState = '', inNation = ''] = await firstIssues(3);
    const county = await placeIn('ZZ');
    const { viewerId, home } = await viewerOf(
      [{ issueId: inDistrict }, { issueId: inState }, { issueId: inNation }],
      [county],
    );
    const stateElsewhere = await placeIn('ZZ');
    const nation = await placeIn('ZX');

    // The county member has the higher relevance, so it is the first tier-0 member.
    const countyMember = await officeIn(county, { issueId: inDistrict, relevance: 3 });
    const homeMember = await officeIn(home, { issueId: inDistrict, relevance: 1 });
    const nationMember = await officeIn(nation, { issueId: inDistrict, relevance: 3 });
    for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
      await officeIn(stateElsewhere, { issueId: inState, relevance: 2 });
      await officeIn(nation, { issueId: inNation, relevance: 2 });
    }

    const cards = await spotlightsFor(viewerId, now);
    const byKey = new Map(cards.map((card) => [card.key, card]));
    expect(byKey.get(spotlightItemKey(inDistrict))).toMatchObject({
      scope: 'districts',
      r: R.district,
      officeIds: [countyMember, homeMember, nationMember],
      reasonRefs: { follow: null, district: county.districtId, state: null },
    });
    expect(byKey.get(spotlightItemKey(inState))).toMatchObject({
      scope: 'state',
      r: R.state,
      reasonRefs: { follow: null, district: null, state: 'ZZ' },
    });
    expect(byKey.get(spotlightItemKey(inNation))).toMatchObject({
      scope: 'nation',
      r: R.nation,
      reasonRefs: { follow: null, district: null, state: null },
    });
  });

  it('cap 10', async () => {
    const now = new Date();
    const picked = await firstIssues(CAPS.spotlightCap);
    expect(picked).toHaveLength(CAPS.spotlightCap);
    const { viewerId } = await viewerOf(picked.map((issueId) => ({ issueId })));
    const nation = await placeIn('ZX');
    for (const issueId of picked) {
      for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
        await officeIn(nation, { issueId, relevance: 1 });
      }
    }
    const cards = await spotlightsFor(viewerId, now);
    expect(cards).toHaveLength(CAPS.spotlightCap);
    expect(cards.map((card) => card.key)).toEqual(picked.map((id) => spotlightItemKey(id)));
  });
});
