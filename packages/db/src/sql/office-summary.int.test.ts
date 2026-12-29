import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { offices } from '../schema/civic.ts';
import { districtRegistrations, districts } from '../schema/geo.ts';
import { issues, officeTypes } from '../schema/reference.ts';
import {
  getTestDb,
  insertBookmark,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '../testing/index.ts';
import { officeSummaryRows } from './civic.ts';
import type { OfficeSummaryRow } from './civic.ts';

// Every row is a factory row of the fixture state ZZ; Pago Pago's date is fixed.
const TODAY = '2027-03-05';
const RETIRED = new Date('2027-01-01T00:00:00.000Z');

/** The calendar date `days` after `date`. */
function plus(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  return new Date(at.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

async function rowsFor(
  db: Db,
  officeIds: readonly string[],
  viewerId: string | null = null,
): Promise<Map<string, OfficeSummaryRow>> {
  const rows = await officeSummaryRows(db, {
    officeIds,
    viewerId,
    singleIssueId: null,
    todayPagoPago: TODAY,
    now: new Date(`${TODAY}T20:00:00.000Z`),
  });
  return new Map(rows.map((row) => [row.id, row]));
}

async function rowFor(
  db: Db,
  officeId: string,
  viewerId: string | null = null,
): Promise<OfficeSummaryRow> {
  const row = (await rowsFor(db, [officeId], viewerId)).get(officeId);
  if (row === undefined) {
    throw new Error('The office summary query returned no row for the office.');
  }
  return row;
}

async function issueIds(db: Db): Promise<string[]> {
  const rows = await db.select({ id: issues.id }).from(issues).orderBy(asc(issues.sort));
  return rows.map((row) => row.id);
}

function at(list: readonly string[], index: number): string {
  const value = list[index];
  if (value === undefined) {
    throw new Error('The fixture list is too short.');
  }
  return value;
}

describe('officeSummaryRows', () => {
  it('one row per office with the joins', async () => {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db, {
      kind: 'city',
      name: 'Fixture City',
      website: 'https://example.test/fixture-city',
      timezone: 'America/Chicago',
    });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
    const first = await insertOffice(db, { districtId: district.id });
    const second = await insertOffice(db, { districtId: district.id, title: 'Fixture Board' });
    const rows = await rowsFor(db, [first.id, second.id]);
    expect(rows.size).toBe(2);
    const [type] = await db
      .select({ level: officeTypes.level, electorate: officeTypes.electorate })
      .from(officeTypes)
      .where(eq(officeTypes.id, first.officeTypeId));
    const [stored] = await db
      .select({ outlineSvg: districts.outlineSvg, outlineBbox: districts.outlineBbox })
      .from(districts)
      .where(eq(districts.id, district.id));
    for (const office of [first, second]) {
      const row = rows.get(office.id);
      expect(row).toMatchObject({
        id: office.id,
        slug: office.slug,
        title: office.title,
        officeTypeId: office.officeTypeId,
        level: type?.level,
        electorate: type?.electorate,
        state: 'ZZ',
        placeholder: false,
        seats: 1,
        retiredAt: null,
        jurisdictionId: jurisdiction.id,
        jurisdictionName: 'Fixture City',
        jurisdictionKind: 'city',
        jurisdictionState: 'ZZ',
        jurisdictionWebsite: 'https://example.test/fixture-city',
        jurisdictionTimezone: 'America/Chicago',
        districtId: district.id,
        districtTileId: district.tileId,
        districtName: district.name,
        districtLevel: 'local',
        districtGeometryQuality: 'exact',
        districtOutlineSvg: stored?.outlineSvg,
        districtOutlineBbox: stored?.outlineBbox,
      });
      expect(row?.districtOutlineSvg).not.toBeNull();
      expect(row?.districtOutlineBbox).toHaveLength(4);
      // Geometry is never selected.
      expect(Object.keys(row ?? {}).filter((key) => /geom$|labelPoint/i.test(key))).toEqual([]);
    }
  });

  it('a retired office is returned with its retirement time', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { retiredAt: RETIRED });
    expect((await rowFor(db, office.id)).retiredAt).toBe('2027-01-01T00:00:00.000Z');
  });

  it('viewer flags come from follows and bookmarks', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const other = await insertOffice(db);
    const viewer = await insertUser(db);
    const stranger = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
    await insertBookmark(db, { userId: viewer.id, officeId: office.id });
    expect(await rowFor(db, office.id, viewer.id)).toMatchObject({
      following: true,
      bookmarked: true,
    });
    expect(await rowFor(db, other.id, viewer.id)).toMatchObject({
      following: false,
      bookmarked: false,
    });
    expect(await rowFor(db, office.id, stranger.id)).toMatchObject({
      following: false,
      bookmarked: false,
    });
    expect(await rowFor(db, office.id, null)).toMatchObject({
      following: false,
      bookmarked: false,
      hasIssues: false,
    });
  });

  it("an office with no zone of its own takes its state's, and the nation none", async () => {
    const db = getTestDb();
    const zoneOf = async (state: string, timezone: string | null): Promise<string | null> => {
      const place = await insertJurisdiction(db, { state, timezone });
      const office = await insertOffice(db, { jurisdictionId: place.id });
      return (await rowFor(db, office.id)).jurisdictionTimezone;
    };
    expect(await zoneOf('HI', null)).toBe('Pacific/Honolulu');
    expect(await zoneOf('TX', 'America/Denver')).toBe('America/Denver');
    expect(await zoneOf('US', null)).toBeNull();
  });

  it("chips put the viewer's issues first, then relevance, then issue order", async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const office = await insertOffice(db);
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 3), relevance: 3 },
      { issueId: at(ids, 2), relevance: 2 },
      { issueId: at(ids, 1), relevance: 2 },
      { issueId: at(ids, 0), relevance: 1 },
    ]);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [{ issueId: at(ids, 0) }]);
    const row = await rowFor(db, office.id, viewer.id);
    expect(row.hasIssues).toBe(true);
    expect(row.issues).toEqual([
      { issueId: at(ids, 0), relevance: 1 },
      { issueId: at(ids, 3), relevance: 3 },
      { issueId: at(ids, 1), relevance: 2 },
    ]);
    expect((await rowFor(db, office.id, null)).issues).toEqual([
      { issueId: at(ids, 3), relevance: 3 },
      { issueId: at(ids, 1), relevance: 2 },
      { issueId: at(ids, 2), relevance: 2 },
    ]);
    const bare = await insertOffice(db);
    expect((await rowFor(db, bare.id, viewer.id)).issues).toEqual([]);
  });

  it('the headline issue weighs starred issues', async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const x = at(ids, 4);
    const y = at(ids, 5);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [
      { issueId: x, starred: true },
      { issueId: y, starred: false },
    ]);
    // 0.9 * 2 = 1.8 against 0.7 * 3 = 2.1.
    const first = await insertOffice(db);
    await setOfficeIssues(db, first.id, [
      { issueId: x, relevance: 2 },
      { issueId: y, relevance: 3 },
    ]);
    // 0.9 * 3 = 2.7 against 0.7 * 3 = 2.1.
    const second = await insertOffice(db);
    await setOfficeIssues(db, second.id, [
      { issueId: x, relevance: 3 },
      { issueId: y, relevance: 3 },
    ]);
    const rows = await rowsFor(db, [first.id, second.id], viewer.id);
    expect(rows.get(first.id)?.headlineIssueId).toBe(y);
    expect(rows.get(second.id)?.headlineIssueId).toBe(x);
    expect((await rowFor(db, first.id, null)).headlineIssueId).toBeNull();
  });

  it('the strongest issue breaks ties by issue order', async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const office = await insertOffice(db);
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 6), relevance: 3 },
      { issueId: at(ids, 2), relevance: 3 },
      { issueId: at(ids, 0), relevance: 1 },
    ]);
    expect((await rowFor(db, office.id)).strongestIssueId).toBe(at(ids, 2));
    const bare = await insertOffice(db);
    expect((await rowFor(db, bare.id)).strongestIssueId).toBeNull();
  });

  it('a single office features its holder; a body features the holder up next', async () => {
    const db = getTestDb();
    const single = await insertOffice(db);
    const holder = await insertPerson(db);
    await insertOfficeholder(db, { officeId: single.id, personId: holder.id, since: '2023-01-02' });

    const body = await insertOffice(db, { seats: 1, bodySize: 7, seatsUpNext: 3 });
    const sitting = await insertPerson(db);
    const upNext = await insertPerson(db);
    const laterUpNext = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: body.id,
      personId: sitting.id,
      since: '2015-01-05',
      seatUpNext: false,
    });
    await insertOfficeholder(db, {
      officeId: body.id,
      personId: upNext.id,
      since: '2019-01-07',
      seatUpNext: true,
    });
    await insertOfficeholder(db, {
      officeId: body.id,
      personId: laterUpNext.id,
      since: '2021-01-04',
      seatUpNext: true,
    });

    const quietBody = await insertOffice(db, { seats: 1, bodySize: 5 });
    await insertOfficeholder(db, { officeId: quietBody.id, seatUpNext: false });
    await insertOfficeholder(db, { officeId: quietBody.id, seatUpNext: null });

    const pastOnly = await insertOffice(db);
    await insertOfficeholder(db, {
      officeId: pastOnly.id,
      since: '2015-01-05',
      until: '2019-01-07',
    });

    const rows = await rowsFor(db, [single.id, body.id, quietBody.id, pastOnly.id]);
    expect(rows.get(single.id)).toMatchObject({
      featuredPersonId: holder.id,
      featuredHolderSince: '2023-01-02',
    });
    expect(rows.get(body.id)).toMatchObject({
      featuredPersonId: upNext.id,
      featuredHolderSince: '2019-01-07',
    });
    expect(rows.get(quietBody.id)).toMatchObject({
      featuredPersonId: null,
      featuredHolderSince: null,
    });
    expect(rows.get(pastOnly.id)).toMatchObject({
      featuredPersonId: null,
      featuredHolderSince: null,
    });
  });

  it("the featured holder's term end", async () => {
    const db = getTestDb();
    const proof = {
      source_url: 'https://example.test/fixture-roster',
      quote: 'Fixture roster quote.',
      confidence: 'high',
      checked_at: '2027-03-04T12:00:00.000Z',
    };
    const single = await insertOffice(db);
    const holder = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: single.id,
      personId: holder.id,
      since: '2023-01-02',
      termEnd: '2027-01-04',
      fieldMeta: { since: proof, term_end: proof },
    });

    // A body features the holder up next, whose term end is the one sent.
    const body = await insertOffice(db, { seats: 1, bodySize: 5, seatsUpNext: 2 });
    await insertOfficeholder(db, {
      officeId: body.id,
      since: '2019-01-07',
      termEnd: '2031-01-06',
      seatUpNext: false,
    });
    const upNext = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: body.id,
      personId: upNext.id,
      since: '2021-01-04',
      termEnd: '2029-01-08',
      seatUpNext: true,
    });

    const unknown = await insertOffice(db);
    await insertOfficeholder(db, { officeId: unknown.id, since: '2023-01-02' });
    const vacant = await insertOffice(db);

    const rows = await rowsFor(db, [single.id, body.id, unknown.id, vacant.id]);
    expect(rows.get(single.id)).toMatchObject({
      featuredPersonId: holder.id,
      featuredHolderSince: '2023-01-02',
      featuredHolderTermEnd: '2027-01-04',
      featuredHolderFieldMeta: { since: proof, term_end: proof },
    });
    expect(rows.get(body.id)).toMatchObject({
      featuredPersonId: upNext.id,
      featuredHolderTermEnd: '2029-01-08',
      featuredHolderFieldMeta: {},
    });
    expect(rows.get(unknown.id)).toMatchObject({
      featuredHolderSince: '2023-01-02',
      featuredHolderTermEnd: null,
      featuredHolderFieldMeta: {},
    });
    expect(rows.get(vacant.id)).toMatchObject({
      featuredPersonId: null,
      featuredHolderTermEnd: null,
      featuredHolderFieldMeta: null,
    });
  });

  it('a retention election is never a candidate for the next election', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    await insertElection(db, {
      officeId: office.id,
      electionDate: plus(TODAY, 30),
      kind: 'retention',
      filingDeadline: null,
    });
    const general = await insertElection(db, {
      officeId: office.id,
      electionDate: plus(TODAY, 200),
      filingDeadline: plus(TODAY, 90),
    });
    const row = await rowFor(db, office.id);
    expect(row.electionCandidates.map((candidate) => candidate.id)).toEqual([general.id]);
  });

  it('the stored next election is the only candidate', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    await insertElection(db, {
      officeId: office.id,
      electionDate: plus(TODAY, 60),
      kind: 'primary',
      filingDeadline: plus(TODAY, 1),
    });
    const stored = await insertElection(db, {
      officeId: office.id,
      electionDate: plus(TODAY, 200),
      filingDeadline: plus(TODAY, 90),
    });
    await db.update(offices).set({ nextElectionId: stored.id }).where(eq(offices.id, office.id));
    const row = await rowFor(db, office.id);
    expect(row.nextElectionId).toBe(stored.id);
    expect(row.electionCandidates.map((candidate) => candidate.id)).toEqual([stored.id]);
  });

  it('candidates cover the two uncertain days and the first certain one', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const election = (days: number, kind: 'general' | 'primary' | 'special' = 'general') =>
      insertElection(db, {
        officeId: office.id,
        kind,
        electionDate: plus(TODAY, 60 + days),
        filingDeadline: plus(TODAY, days),
      });
    const today = await election(0);
    const tomorrow = await election(1);
    const certain = await election(2);
    await election(30);
    await insertElection(db, {
      officeId: office.id,
      kind: 'special',
      electionDate: plus(TODAY, 61),
      filingDeadline: TODAY,
      retiredAt: RETIRED,
    });
    await insertElection(db, {
      officeId: office.id,
      kind: 'primary',
      electionDate: plus(TODAY, 20),
      filingDeadline: plus(TODAY, -1),
    });
    // A runoff with no deadline inside the uncertain days, and one that would sort first among the
    // later elections: neither is a candidate.
    await insertElection(db, {
      officeId: office.id,
      kind: 'primary_runoff',
      electionDate: plus(TODAY, 1),
      filingDeadline: null,
    });
    await insertElection(db, {
      officeId: office.id,
      kind: 'general_runoff',
      electionDate: plus(TODAY, 2),
      filingDeadline: null,
    });
    const row = await rowFor(db, office.id);
    expect(row.electionCandidates.map((candidate) => candidate.id).sort()).toEqual(
      [today.id, tomorrow.id, certain.id].sort(),
    );
    const first = row.electionCandidates.find((candidate) => candidate.id === today.id);
    expect(first).toEqual({
      id: today.id,
      election_date: plus(TODAY, 60),
      kind: 'general',
      party: null,
      filing_opens: null,
      filing_deadline: TODAY,
      filing_deadline_time: null,
      deadline_conflict: null,
      window_tracks: null,
      proof: null,
      headline_opens_on: null,
      headline_opening_not_set: null,
      headline_fee_cents: null,
      headline_signatures: null,
      headline_where_to_file: null,
    });
    const bare = await insertOffice(db);
    expect((await rowFor(db, bare.id)).electionCandidates).toEqual([]);
  });

  it('the headline track proof prefers the stored closes_on entry', async () => {
    const db = getTestDb();
    const checkedAt = new Date('2027-02-01T08:00:00.123Z');
    const storedEntry = {
      source_url: 'https://example.test/fixture-closes-on',
      quote: 'Fixture closing quote.',
      confidence: 'medium',
      checked_at: '2027-02-02T09:00:00.000Z',
    };
    const proofOf = async (
      tracks: readonly Parameters<typeof insertFilingTrack>[1][],
    ): Promise<unknown> => {
      const office = await insertOffice(db);
      const election = await insertElection(db, {
        officeId: office.id,
        electionDate: plus(TODAY, 90),
      });
      for (const track of tracks) {
        await insertFilingTrack(db, { opensOn: TODAY, ...track, electionId: election.id });
      }
      const [candidate] = (await rowFor(db, office.id)).electionCandidates;
      expect(candidate?.filing_deadline).toBe(plus(TODAY, 10));
      return candidate?.proof;
    };

    expect(
      await proofOf([
        { closesOn: plus(TODAY, 10), checkedAt, fieldMeta: { closes_on: storedEntry } },
      ]),
    ).toEqual(storedEntry);
    expect(
      await proofOf([
        {
          closesOn: plus(TODAY, 10),
          checkedAt,
          sourceUrl: 'https://example.test/fixture-track',
          quote: 'Fixture track quote.',
          confidence: 'high',
          ruleCitation: 'Fixture Code 1-2-3',
        },
      ]),
    ).toEqual({
      source_url: 'https://example.test/fixture-track',
      quote: 'Fixture track quote.',
      confidence: 'high',
      checked_at: '2027-02-01T08:00:00.123Z',
      rule_citation: 'Fixture Code 1-2-3',
    });
    // Two tracks closing the same day: the one with the stated hour (D-330).
    expect(
      await proofOf([
        {
          track: 'nonpartisan',
          closesOn: plus(TODAY, 10),
          closesTime: null,
          checkedAt,
          sourceUrl: 'https://example.test/fixture-no-hour',
        },
        {
          track: 'independent',
          closesOn: plus(TODAY, 10),
          closesTime: '17:00',
          checkedAt,
          sourceUrl: 'https://example.test/fixture-hour',
        },
      ]),
    ).toMatchObject({ source_url: 'https://example.test/fixture-hour' });
    // A null citation is left out, never sent as null.
    const uncited = await proofOf([{ closesOn: plus(TODAY, 10), checkedAt, ruleCitation: null }]);
    expect(uncited).toEqual({
      source_url: 'https://example.test/fixture-source',
      quote: 'Fixture quote.',
      confidence: 'medium',
      checked_at: '2027-02-01T08:00:00.123Z',
    });
    expect(Object.hasOwn(uncited as object, 'rule_citation')).toBe(false);
  });

  it('the headline time is sent as HH:MM', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: plus(TODAY, 90),
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      opensOn: TODAY,
      closesOn: plus(TODAY, 10),
      closesTime: '12:00',
    });
    const [candidate] = (await rowFor(db, office.id)).electionCandidates;
    expect(candidate).toMatchObject({
      filing_opens: TODAY,
      filing_deadline: plus(TODAY, 10),
      filing_deadline_time: '12:00',
    });
  });

  it('the last election date ignores retired elections', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    await insertElection(db, { officeId: office.id, electionDate: '2027-11-02' });
    await insertElection(db, { officeId: office.id, electionDate: '2025-11-04' });
    await insertElection(db, {
      officeId: office.id,
      electionDate: '2028-11-07',
      retiredAt: RETIRED,
    });
    expect((await rowFor(db, office.id)).lastElectionDate).toBe('2027-11-02');
    const bare = await insertOffice(db);
    expect((await rowFor(db, bare.id)).lastElectionDate).toBeNull();
  });

  it('numbers arrive as numbers', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, {
      payAnnualCents: 5294100,
      payAmountCents: 441175,
      hoursPerWeek: '20.5',
      filingFeeCents: 5000,
      ease: '62',
      effort: { hours: 120, dollars: 250000, assumptions: [] },
    });
    const row = await rowFor(db, office.id);
    expect(row.payAnnualCents).toBe(5294100);
    expect(row.payAmountCents).toBe(441175);
    expect(row.hoursPerWeek).toBe(20.5);
    expect(row.filingFeeCents).toBe(5000);
    expect(row.ease).toBe(62);
    expect(row.costToRunCents).toBe(250000);
    expect(typeof row.districtTileId).toBe('number');
    expect(Number.isSafeInteger(row.districtTileId)).toBe(true);
    for (const corner of row.districtOutlineBbox ?? []) {
      expect(typeof corner).toBe('number');
    }
    const bare = await rowFor(db, (await insertOffice(db)).id);
    expect(bare).toMatchObject({
      payAnnualCents: null,
      hoursPerWeek: null,
      filingFeeCents: null,
      costToRunCents: null,
      ease: null,
    });
  });

  it('a pay maximum is returned', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, {
      payMaxCents: 10000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: 240000,
    });
    const row = await rowFor(db, office.id);
    expect(row).toMatchObject({
      payMaxCents: 10000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: 240000,
      // A maximum is never pay (D-942).
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
    });
    expect(typeof row.payMaxCents).toBe('number');
    expect(typeof row.payMaxAnnualCents).toBe('number');
    // A per-meeting maximum with no yearly cap keeps the cap null.
    const uncapped = await insertOffice(db, { payMaxCents: 5000, payMaxPeriod: 'day' });
    expect(await rowFor(db, uncapped.id)).toMatchObject({
      payMaxCents: 5000,
      payMaxPeriod: 'day',
      payMaxAnnualCents: null,
    });
  });

  it('a pay minimum and whether the seats are known are returned', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, {
      seatsKnown: false,
      payMinCents: 250000,
      payMinPeriod: 'month',
      payMinAnnualCents: 3000000,
    });
    const row = await rowFor(db, office.id);
    expect(row).toMatchObject({
      seats: 1,
      seatsKnown: false,
      payMinCents: 250000,
      payMinPeriod: 'month',
      payMinAnnualCents: 3000000,
      // A minimum is never pay (D-1111).
      payAnnualCents: null,
      payMaxCents: null,
      paySortCents: null,
    });
    expect(typeof row.payMinCents).toBe('number');
    expect(typeof row.payMinAnnualCents).toBe('number');
    expect(await rowFor(db, (await insertOffice(db)).id)).toMatchObject({
      seatsKnown: true,
      payMinCents: null,
      payMinPeriod: null,
      payMinAnnualCents: null,
    });
  });

  it('how a party seat is filled is returned', async () => {
    const db = getTestDb();
    const seat = await insertOffice(db, { partySelection: 'caucus' });
    expect((await rowFor(db, seat.id)).partySelection).toBe('caucus');
    expect((await rowFor(db, (await insertOffice(db)).id)).partySelection).toBeNull();
  });

  it('a placeholder says its number of seats is not known, unless an admin stated one', async () => {
    const db = getTestDb();
    const placeholder = await insertOffice(db, { placeholder: true });
    expect(await rowFor(db, placeholder.id)).toMatchObject({ seats: 1, seatsKnown: false });
    const stated = await insertOffice(db, {
      placeholder: true,
      seats: 5,
      overrides: { seats: { value: 5 } },
    });
    expect(await rowFor(db, stated.id)).toMatchObject({ seats: 5, seatsKnown: true });
    // A later edition brings the facts of the office: its number counts from then on.
    await db.update(offices).set({ placeholder: false }).where(eq(offices.id, placeholder.id));
    expect(await rowFor(db, placeholder.id)).toMatchObject({ seats: 1, seatsKnown: true });
  });

  it('no maximum gives nulls', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { payAnnualCents: 1200000, payPeriod: 'year' });
    expect(await rowFor(db, office.id)).toMatchObject({
      payAnnualCents: 1200000,
      payMaxCents: null,
      payMaxPeriod: null,
      payMaxAnnualCents: null,
    });
  });

  it('no result gives no last result', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    // Another office's general is never read for this one.
    await insertResult(db, { electionDate: '2024-11-05', certified: true, totalVotes: 900 });
    expect(await rowFor(db, office.id)).toMatchObject({
      lastResultId: null,
      lastResultElectionDate: null,
      lastResultTotalVotes: null,
      lastResultWinnerVotes: null,
      lastResultMarginVotes: null,
      lastResultContested: null,
      lastResultCertified: null,
      lastResultSourceUrl: null,
      lastResultCheckedAt: null,
    });
  });

  it('the newest general wins', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    await insertResult(db, { officeId: office.id, electionDate: '2022-11-08', certified: true });
    const newest = await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      certified: true,
      totalVotes: 10000,
      winnerVotes: 5615,
      marginVotes: 1230,
      contested: true,
      sourceUrl: 'https://example.test/fixture-results',
      checkedAt: new Date('2027-01-15T10:00:00.000Z'),
    });
    // A primary, a runoff and a special are never the last result, however new.
    await insertResult(db, { officeId: office.id, electionDate: '2026-06-02', kind: 'primary' });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2026-12-01',
      kind: 'general_runoff',
    });
    await insertResult(db, { officeId: office.id, electionDate: '2026-03-03', kind: 'special' });
    expect(await rowFor(db, office.id)).toMatchObject({
      lastResultId: newest.id,
      lastResultElectionDate: '2024-11-05',
      lastResultTotalVotes: 10000,
      lastResultWinnerVotes: 5615,
      lastResultMarginVotes: 1230,
      lastResultContested: true,
      lastResultCertified: true,
      lastResultSourceUrl: 'https://example.test/fixture-results',
      lastResultCheckedAt: '2027-01-15T10:00:00.000Z',
    });
  });

  it('certified first on a date', async () => {
    const db = getTestDb();
    // Two generals of one office on one date need different parties (results_contest_key), so:
    // a 2024 general uncertified and a 2022 certified give the 2024 one (newest first, then certified).
    const office = await insertOffice(db);
    const newer = await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      certified: false,
    });
    await insertResult(db, { officeId: office.id, electionDate: '2022-11-08', certified: true });
    const row = await rowFor(db, office.id);
    expect(row.lastResultId).toBe(newer.id);
    expect(row.lastResultCertified).toBe(false);
    // On one date, the certified row comes first.
    const split = await insertOffice(db);
    await insertResult(db, {
      officeId: split.id,
      electionDate: '2024-11-05',
      party: null,
      certified: false,
    });
    const certified = await insertResult(db, {
      officeId: split.id,
      electionDate: '2024-11-05',
      party: 'fixture',
      certified: true,
    });
    expect((await rowFor(db, split.id)).lastResultId).toBe(certified.id);
  });

  it('two seats of one day: the closest contest speaks, with its own votes, and never a sum', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, {
      districtId: (await insertDistrict(db, { population18: 5000 })).id,
      seats: 5,
    });
    const day = { officeId: office.id, electionDate: '2025-11-04', certified: true };
    await insertResult(db, { ...day, seat: 'ward-1', totalVotes: 700, contested: false });
    await insertResult(db, {
      ...day,
      seat: 'ward-3',
      totalVotes: 900,
      winnerVotes: 600,
      marginVotes: 300,
      contested: true,
    });
    const closest = await insertResult(db, {
      ...day,
      seat: 'ward-2',
      totalVotes: 800,
      winnerVotes: 410,
      marginVotes: 20,
      contested: true,
    });
    expect(await rowFor(db, office.id)).toMatchObject({
      lastResultId: closest.id,
      lastResultTotalVotes: 800,
      lastResultWinnerVotes: 410,
      lastResultMarginVotes: 20,
      lastResultContested: true,
      // The voters of one ward are not on file.
      lastResultTurnoutBasis: null,
      lastResultTurnoutDenominator: null,
    });
    // A seat that the whole office votes on has the office's voters.
    await db.execute(sql`update results set seat = 'seat-2' where id = ${closest.id}::uuid`);
    expect(await rowFor(db, office.id)).toMatchObject({
      lastResultTurnoutBasis: 'adults',
      lastResultTurnoutDenominator: 5000,
    });
  });

  it('unopposed', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      totalVotes: 31250,
      winnerVotes: 31250,
      marginVotes: null,
      contested: false,
      certified: true,
    });
    expect(await rowFor(db, office.id)).toMatchObject({
      lastResultTotalVotes: 31250,
      lastResultWinnerVotes: 31250,
      lastResultMarginVotes: null,
      lastResultContested: false,
      lastResultCertified: true,
      lastResultSourceUrl: null,
      lastResultCheckedAt: null,
    });
  });

  it('not gated on an election', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    // Only a past election, so no next election is picked.
    await insertElection(db, { officeId: office.id, electionDate: '2024-11-05' });
    const result = await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      certified: true,
      totalVotes: 4100,
      marginVotes: 300,
    });
    const row = await rowFor(db, office.id);
    expect(row.nextElectionId).toBeNull();
    expect(row.electionCandidates).toEqual([]);
    expect(row).toMatchObject({
      lastResultId: result.id,
      lastResultTotalVotes: 4100,
      lastResultMarginVotes: 300,
    });
  });

  it('an empty id list sends no statement', async () => {
    const db = getTestDb();
    let sent = 0;
    const counting = new Proxy(db, {
      get(target, property, receiver): unknown {
        if (property === 'execute') {
          return (...args: Parameters<Db['execute']>) => {
            sent += 1;
            return target.execute(...args);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(
      await officeSummaryRows(counting, {
        officeIds: [],
        viewerId: null,
        singleIssueId: null,
        todayPagoPago: TODAY,
        now: new Date(`${TODAY}T20:00:00.000Z`),
      }),
    ).toEqual([]);
    expect(sent).toBe(0);
    const office = await insertOffice(db);
    await officeSummaryRows(counting, {
      officeIds: [office.id],
      viewerId: null,
      singleIssueId: null,
      todayPagoPago: TODAY,
      now: new Date(`${TODAY}T20:00:00.000Z`),
    });
    expect(sent).toBe(1);
  });
});

// Step 8b's turnout: the newest registration count of the 92 days before the election, else adults.
const ELECTION = '2024-11-05';
const ADULTS_PROOF = {
  source_url: 'https://example.test/fixture-population',
  quote: 'Fixture population quote.',
  confidence: 'high',
  checked_at: '2025-01-10T08:00:00.000Z',
  population_year: 2023,
} as const;

async function officeWithResult(
  db: Db,
  district: { population18?: number | null; fieldMeta?: Record<string, unknown> } = {},
): Promise<{ officeId: string; districtId: string }> {
  const row = await insertDistrict(db, { population18: null, ...district });
  const office = await insertOffice(db, { districtId: row.id });
  await insertResult(db, {
    officeId: office.id,
    electionDate: ELECTION,
    certified: true,
    totalVotes: 12400,
  });
  return { officeId: office.id, districtId: row.id };
}

async function insertRegistration(
  db: Db,
  districtId: string,
  values: {
    asOf: string;
    registered: number;
    basis?: 'state_statistics' | 'eavs';
    retiredAt?: Date | null;
  },
): Promise<void> {
  const basis = values.basis ?? 'state_statistics';
  await db.insert(districtRegistrations).values({
    id: randomUUID(),
    sourceKey: `fixture-district-${districtId}|${values.asOf}|${basis}`,
    districtId,
    asOf: values.asOf,
    registered: values.registered,
    basis,
    sourceUrl: `https://example.test/fixture-registration-${basis}`,
    checkedAt: new Date('2025-01-10T08:00:00.000Z'),
    retiredAt: values.retiredAt ?? null,
  });
}

const NO_TURNOUT = {
  lastResultTurnoutBasis: null,
  lastResultTurnoutDenominator: null,
  lastResultTurnoutAsOf: null,
  lastResultTurnoutPopulationYear: null,
  lastResultTurnoutSourceUrl: null,
  lastResultTurnoutConflict: null,
};

const ADULTS = {
  lastResultTurnoutBasis: 'adults',
  lastResultTurnoutDenominator: 50000,
  lastResultTurnoutAsOf: null,
  lastResultTurnoutPopulationYear: 2023,
  lastResultTurnoutSourceUrl: 'https://example.test/fixture-population',
  lastResultTurnoutConflict: null,
};

describe('officeSummaryRows turnout', () => {
  it('a registration row 30 days before the election is used before adults', async () => {
    const db = getTestDb();
    const { officeId, districtId } = await officeWithResult(db, {
      population18: 50000,
      fieldMeta: { population_18: ADULTS_PROOF },
    });
    await insertRegistration(db, districtId, { asOf: plus(ELECTION, -30), registered: 31000 });
    expect(await rowFor(db, officeId)).toMatchObject({
      lastResultTurnoutBasis: 'registered',
      lastResultTurnoutDenominator: 31000,
      lastResultTurnoutAsOf: '2024-10-06',
      lastResultTurnoutPopulationYear: null,
      lastResultTurnoutSourceUrl: 'https://example.test/fixture-registration-state_statistics',
      lastResultTurnoutConflict: null,
    });
  });

  it('a row 100 days before is not used and adults are', async () => {
    const db = getTestDb();
    const { officeId, districtId } = await officeWithResult(db, {
      population18: 50000,
      fieldMeta: { population_18: ADULTS_PROOF },
    });
    await insertRegistration(db, districtId, { asOf: plus(ELECTION, -100), registered: 31000 });
    expect(await rowFor(db, officeId)).toMatchObject(ADULTS);
  });

  it('the window is 92 days before the election, counted inclusively', async () => {
    const db = getTestDb();
    const edge = await officeWithResult(db);
    await insertRegistration(db, edge.districtId, { asOf: plus(ELECTION, -92), registered: 30500 });
    expect(await rowFor(db, edge.officeId)).toMatchObject({
      lastResultTurnoutBasis: 'registered',
      lastResultTurnoutDenominator: 30500,
      lastResultTurnoutAsOf: '2024-08-05',
    });
    const outside = await officeWithResult(db);
    await insertRegistration(db, outside.districtId, {
      asOf: plus(ELECTION, -93),
      registered: 30500,
    });
    expect(await rowFor(db, outside.officeId)).toMatchObject(NO_TURNOUT);
  });

  it('a row after the election is not used', async () => {
    const db = getTestDb();
    const { officeId, districtId } = await officeWithResult(db, {
      population18: 50000,
      fieldMeta: { population_18: ADULTS_PROOF },
    });
    await insertRegistration(db, districtId, { asOf: plus(ELECTION, 1), registered: 31000 });
    expect(await rowFor(db, officeId)).toMatchObject(ADULTS);
    // The election day itself is inside the window.
    const onTheDay = await officeWithResult(db);
    await insertRegistration(db, onTheDay.districtId, { asOf: ELECTION, registered: 29000 });
    expect(await rowFor(db, onTheDay.officeId)).toMatchObject({
      lastResultTurnoutDenominator: 29000,
      lastResultTurnoutAsOf: ELECTION,
    });
  });

  it('the newest count wins, and a state count before an EAVS count of the same date', async () => {
    const db = getTestDb();
    const newest = await officeWithResult(db);
    await insertRegistration(db, newest.districtId, {
      asOf: plus(ELECTION, -60),
      registered: 30000,
    });
    await insertRegistration(db, newest.districtId, {
      asOf: plus(ELECTION, -20),
      registered: 31000,
    });
    expect(await rowFor(db, newest.officeId)).toMatchObject({
      lastResultTurnoutDenominator: 31000,
      lastResultTurnoutAsOf: plus(ELECTION, -20),
    });
    const sameDay = await officeWithResult(db);
    await insertRegistration(db, sameDay.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 31000,
      basis: 'eavs',
    });
    await insertRegistration(db, sameDay.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 31100,
      basis: 'state_statistics',
    });
    expect(await rowFor(db, sameDay.officeId)).toMatchObject({
      lastResultTurnoutDenominator: 31100,
      lastResultTurnoutSourceUrl: 'https://example.test/fixture-registration-state_statistics',
      // 100 of 31,100 is under 2%.
      lastResultTurnoutConflict: null,
    });
  });

  it('two rows of different bases 3 days apart and 3% different give a conflict', async () => {
    const db = getTestDb();
    const { officeId, districtId } = await officeWithResult(db);
    await insertRegistration(db, districtId, {
      asOf: plus(ELECTION, -10),
      registered: 30000,
      basis: 'state_statistics',
    });
    await insertRegistration(db, districtId, {
      asOf: plus(ELECTION, -13),
      registered: 30900,
      basis: 'eavs',
    });
    expect(await rowFor(db, officeId)).toMatchObject({
      lastResultTurnoutBasis: 'registered',
      lastResultTurnoutDenominator: 30000,
      lastResultTurnoutAsOf: plus(ELECTION, -10),
      lastResultTurnoutConflict: {
        registered: 30900,
        basis: 'eavs',
        asOf: plus(ELECTION, -13),
        sourceUrl: 'https://example.test/fixture-registration-eavs',
      },
    });
  });

  it('no conflict at exactly 2%, more than 7 days apart, or of the same basis', async () => {
    const db = getTestDb();
    const twoPercent = await officeWithResult(db);
    await insertRegistration(db, twoPercent.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 30000,
    });
    await insertRegistration(db, twoPercent.districtId, {
      asOf: plus(ELECTION, -13),
      registered: 30600,
      basis: 'eavs',
    });
    expect((await rowFor(db, twoPercent.officeId)).lastResultTurnoutConflict).toBeNull();

    const apart = await officeWithResult(db);
    await insertRegistration(db, apart.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 30000,
    });
    await insertRegistration(db, apart.districtId, {
      asOf: plus(ELECTION, -18),
      registered: 33000,
      basis: 'eavs',
    });
    expect((await rowFor(db, apart.officeId)).lastResultTurnoutConflict).toBeNull();

    const sameBasis = await officeWithResult(db);
    await insertRegistration(db, sameBasis.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 30000,
    });
    await insertRegistration(db, sameBasis.districtId, {
      asOf: plus(ELECTION, -12),
      registered: 33000,
    });
    expect((await rowFor(db, sameBasis.officeId)).lastResultTurnoutConflict).toBeNull();
  });

  it('with no row and population_18 null the denominator is null', async () => {
    const db = getTestDb();
    const { officeId } = await officeWithResult(db, {
      population18: null,
      fieldMeta: { population_18: ADULTS_PROOF },
    });
    expect(await rowFor(db, officeId)).toMatchObject(NO_TURNOUT);
    // A population of 0 is no denominator either.
    const empty = await officeWithResult(db, { population18: 0 });
    expect(await rowFor(db, empty.officeId)).toMatchObject(NO_TURNOUT);
    // Adults without a stored proof keep the count and leave its year and source null.
    const unproven = await officeWithResult(db, { population18: 50000 });
    expect(await rowFor(db, unproven.officeId)).toMatchObject({
      ...ADULTS,
      lastResultTurnoutPopulationYear: null,
      lastResultTurnoutSourceUrl: null,
    });
  });

  it("a retired row, another district's row and an office with no result give no registered count", async () => {
    const db = getTestDb();
    const retired = await officeWithResult(db);
    await insertRegistration(db, retired.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 31000,
      retiredAt: RETIRED,
    });
    const other = await officeWithResult(db);
    await insertRegistration(db, other.districtId, {
      asOf: plus(ELECTION, -10),
      registered: 31000,
    });
    expect(await rowFor(db, retired.officeId)).toMatchObject(NO_TURNOUT);
    // An office without a result has no turnout, whatever its district holds.
    const noResult = await insertOffice(db, { districtId: other.districtId });
    expect(await rowFor(db, noResult.id)).toMatchObject({ lastResultId: null, ...NO_TURNOUT });
    expect(await rowFor(db, other.officeId)).toMatchObject({ lastResultTurnoutDenominator: 31000 });
  });
});

describe('officeSummaryRows win line (step 8c)', () => {
  it('headline track fee and signatures', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: plus(TODAY, 90),
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      opensOn: TODAY,
      closesOn: plus(TODAY, 10),
      feeCents: 5000,
      signatures: 50,
      whereToFile: 'Fixture County Clerk',
    });
    const [candidate] = (await rowFor(db, office.id)).electionCandidates;
    expect(candidate).toMatchObject({
      id: election.id,
      headline_opens_on: TODAY,
      headline_opening_not_set: false,
      headline_fee_cents: 5000,
      headline_signatures: 50,
      headline_where_to_file: 'Fixture County Clerk',
    });
    // An election with no deadline has no headline track, so neither value is known.
    const bare = await insertOffice(db);
    await insertElection(db, { officeId: bare.id, electionDate: plus(TODAY, 90) });
    const [none] = (await rowFor(db, bare.id)).electionCandidates;
    expect(none).toMatchObject({
      headline_opens_on: null,
      headline_opening_not_set: null,
      headline_fee_cents: null,
      headline_signatures: null,
      headline_where_to_file: null,
    });
  });

  it('newest retention result', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const checkedAt = new Date('2025-01-10T08:00:00.000Z');
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2018-11-06',
      kind: 'retention',
      yesVotes: 50000,
      noVotes: 40000,
      retained: true,
      certified: true,
    });
    const newest = await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      kind: 'retention',
      yesVotes: 61200,
      noVotes: 28800,
      totalVotes: 90000,
      retained: true,
      certified: true,
      sourceUrl: 'https://example.test/fixture-retention',
      checkedAt,
    });
    // A general result is never read as the retention result.
    await insertResult(db, { officeId: office.id, electionDate: '2026-11-03', kind: 'general' });
    expect(await rowFor(db, office.id)).toMatchObject({
      retentionResultId: newest.id,
      retentionElectionDate: '2024-11-05',
      retentionYesVotes: 61200,
      retentionNoVotes: 28800,
      retentionTotalVotes: 90000,
      retentionCertified: true,
      retentionRetained: true,
      retentionSourceUrl: 'https://example.test/fixture-retention',
      retentionCheckedAt: '2025-01-10T08:00:00.000Z',
    });
    // The stored outcome as stored (D-1049): a loss above 50% yes, and none stated.
    for (const retained of [false, null]) {
      const judged = await insertOffice(db);
      await insertResult(db, {
        officeId: judged.id,
        electionDate: '2024-11-05',
        kind: 'retention',
        yesVotes: 56000,
        noVotes: 44000,
        retained,
        certified: true,
      });
      expect((await rowFor(db, judged.id)).retentionRetained).toBe(retained);
    }
    const none = await insertOffice(db);
    await insertResult(db, { officeId: none.id, electionDate: '2024-11-05', kind: 'general' });
    expect(await rowFor(db, none.id)).toMatchObject({
      retentionResultId: null,
      retentionElectionDate: null,
      retentionYesVotes: null,
      retentionNoVotes: null,
      retentionTotalVotes: null,
      retentionCertified: null,
      retentionRetained: null,
      retentionSourceUrl: null,
      retentionCheckedAt: null,
      retentionTurnoutBasis: null,
      retentionTurnoutDenominator: null,
    });
  });

  it('registered voters with the district', async () => {
    const db = getTestDb();
    const { officeId, districtId } = await officeWithResult(db, {
      population18: 50000,
      fieldMeta: { population_18: ADULTS_PROOF },
    });
    await insertRegistration(db, districtId, { asOf: plus(ELECTION, -30), registered: 31000 });
    expect(await rowFor(db, officeId)).toMatchObject({
      lastResultTurnoutBasis: 'registered',
      lastResultTurnoutDenominator: 31000,
      lastResultTurnoutSourceUrl: 'https://example.test/fixture-registration-state_statistics',
      lastResultTurnoutCheckedAt: '2025-01-10T08:00:00.000Z',
    });
    // With no registration row, the district's adults and the as-of of their proof.
    const adults = await officeWithResult(db, {
      population18: 50000,
      fieldMeta: { population_18: ADULTS_PROOF },
    });
    expect(await rowFor(db, adults.officeId)).toMatchObject({
      ...ADULTS,
      lastResultTurnoutCheckedAt: ADULTS_PROOF.checked_at,
    });
  });

  it('a retention result has its own turnout denominator', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db, { population18: null });
    const office = await insertOffice(db, { districtId: district.id });
    await insertResult(db, {
      officeId: office.id,
      electionDate: ELECTION,
      kind: 'retention',
      yesVotes: 61200,
      noVotes: 28800,
      retained: true,
    });
    await insertRegistration(db, district.id, { asOf: plus(ELECTION, -20), registered: 118000 });
    expect(await rowFor(db, office.id)).toMatchObject({
      lastResultId: null,
      lastResultTurnoutDenominator: null,
      retentionTurnoutBasis: 'registered',
      retentionTurnoutDenominator: 118000,
      retentionTurnoutSourceUrl: 'https://example.test/fixture-registration-state_statistics',
      retentionTurnoutConflict: null,
      retentionTurnoutCheckedAt: '2025-01-10T08:00:00.000Z',
    });
    // A second count that differs is kept, so that no exact share of the first is stated.
    await insertRegistration(db, district.id, {
      asOf: plus(ELECTION, -22),
      registered: 130000,
      basis: 'eavs',
    });
    expect(await rowFor(db, office.id)).toMatchObject({
      retentionTurnoutDenominator: 118000,
      retentionTurnoutConflict: { registered: 130000, basis: 'eavs' },
    });
  });

  it('result conflict marker', async () => {
    const db = getTestDb();
    // results stores no conflict marker of its own, so no newest general carries one.
    const { officeId } = await officeWithResult(db);
    expect((await rowFor(db, officeId)).lastResultConflict).toBe(false);
    const bare = await insertOffice(db);
    expect((await rowFor(db, bare.id)).lastResultConflict).toBe(false);
  });

  it("the featured holder's cash on hand", async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const person = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: person.id,
      cashOnHandCents: 1_250_000,
      cashAsOf: '2026-12-31',
    });
    expect(await rowFor(db, office.id)).toMatchObject({
      featuredPersonId: person.id,
      featuredHolderCashOnHandCents: 1_250_000,
      featuredHolderCashAsOf: '2026-12-31',
    });
  });
});

describe('officeSummaryRows viewer issues', () => {
  it("the viewer's issue ids, starred first, then issue order", async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const ids = await issueIds(db);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [
      { issueId: at(ids, 0), starred: false },
      { issueId: at(ids, 3), starred: false },
      { issueId: at(ids, 2), starred: true },
    ]);
    expect((await rowFor(db, office.id, viewer.id)).viewerIssueIds).toEqual([
      at(ids, 2),
      at(ids, 0),
      at(ids, 3),
    ]);
    expect((await rowFor(db, office.id, null)).viewerIssueIds).toEqual([]);
    const none = await insertUser(db);
    expect((await rowFor(db, office.id, none.id)).viewerIssueIds).toEqual([]);
  });
});
