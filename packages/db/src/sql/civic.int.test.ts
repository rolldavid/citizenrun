import { and, asc, count, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { elections, offices } from '../schema/civic.ts';
import { districts, jurisdictions } from '../schema/geo.ts';
import { people } from '../schema/people.ts';
import { issues } from '../schema/reference.ts';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '../testing/index.ts';
import {
  activeDistricts,
  activeElections,
  activeJurisdictions,
  activeOffices,
  activePeople,
  officeSummaryRows,
} from './civic.ts';
import type { OfficeSummaryRow } from './civic.ts';

const RETIRED = new Date('2026-01-01T00:00:00.000Z');

describe('the active helpers', () => {
  it('active helpers leave retired rows out', async () => {
    const db = getTestDb();
    const pairs = {
      jurisdictions: [
        (await insertJurisdiction(db)).id,
        (await insertJurisdiction(db, { retiredAt: RETIRED })).id,
      ],
      districts: [
        (await insertDistrict(db)).id,
        (await insertDistrict(db, { retiredAt: RETIRED })).id,
      ],
      offices: [(await insertOffice(db)).id, (await insertOffice(db, { retiredAt: RETIRED })).id],
      elections: [
        (await insertElection(db)).id,
        (await insertElection(db, { retiredAt: RETIRED })).id,
      ],
      people: [(await insertPerson(db)).id, (await insertPerson(db, { retiredAt: RETIRED })).id],
    };
    const live = async (query: Promise<{ id: string }[]>): Promise<string[]> =>
      (await query).map((row) => row.id);
    expect(
      await live(
        db
          .select({ id: jurisdictions.id })
          .from(jurisdictions)
          .where(
            and(inArray(jurisdictions.id, pairs.jurisdictions), activeJurisdictions(jurisdictions)),
          ),
      ),
    ).toEqual([pairs.jurisdictions[0]]);
    expect(
      await live(
        db
          .select({ id: districts.id })
          .from(districts)
          .where(and(inArray(districts.id, pairs.districts), activeDistricts(districts))),
      ),
    ).toEqual([pairs.districts[0]]);
    expect(
      await live(
        db
          .select({ id: offices.id })
          .from(offices)
          .where(and(inArray(offices.id, pairs.offices), activeOffices(offices))),
      ),
    ).toEqual([pairs.offices[0]]);
    expect(
      await live(
        db
          .select({ id: elections.id })
          .from(elections)
          .where(and(inArray(elections.id, pairs.elections), activeElections(elections))),
      ),
    ).toEqual([pairs.elections[0]]);
    expect(
      await live(
        db
          .select({ id: people.id })
          .from(people)
          .where(and(inArray(people.id, pairs.people), activePeople(people))),
      ),
    ).toEqual([pairs.people[0]]);
  });

  it('activePeople leaves merged and roster-only people out', async () => {
    const db = getTestDb();
    const kept = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: kept.id });
    const rosterOnly = await insertPerson(db, { rosterOnly: true });
    const [found] = await db
      .select({ n: count() })
      .from(people)
      .where(and(inArray(people.id, [kept.id, merged.id, rosterOnly.id]), activePeople(people)));
    expect(found?.n).toBe(1);
    const [only] = await db
      .select({ id: people.id })
      .from(people)
      .where(and(inArray(people.id, [kept.id, merged.id, rosterOnly.id]), activePeople(people)));
    expect(only?.id).toBe(kept.id);
  });

  it('helpers respect an alias', async () => {
    const db = getTestDb();
    const live = await insertOffice(db);
    const retired = await insertOffice(db, { retiredAt: RETIRED });
    const o = alias(offices, 'o');
    const query = db
      .select({ id: o.id })
      .from(o)
      .where(and(inArray(o.id, [live.id, retired.id]), activeOffices(o)));
    expect(query.toSQL().sql).toContain('"o"."retired_at" is null');
    expect((await query).map((row) => row.id)).toEqual([live.id]);
  });
});

// L-office-summary's Impact keys, on factory rows of ZZ.
const TODAY = '2027-03-05';
const SCORED = { scale: '0.8', pivot: '1', termFactor: '1', ease: '50' } as const;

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

async function summaryRow(
  db: Db,
  officeId: string,
  viewerId: string | null,
  singleIssueId: string | null = null,
): Promise<OfficeSummaryRow> {
  const [row] = await officeSummaryRows(db, {
    officeIds: [officeId],
    viewerId,
    singleIssueId,
    todayPagoPago: TODAY,
  });
  if (row === undefined) {
    throw new Error('The office summary query returned no row.');
  }
  return row;
}

describe('officeSummaryRows scores', () => {
  it("the summary's Impact is personal when the viewer has issues and single-issue otherwise", async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const office = await insertOffice(db, SCORED);
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 0), relevance: 3 },
      { issueId: at(ids, 1), relevance: 2 },
    ]);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [
      { issueId: at(ids, 0), starred: true },
      { issueId: at(ids, 1), starred: false },
    ]);
    const personal = await summaryRow(db, office.id, viewer.id);
    expect(personal.impactMode).toBe('personal');
    expect(personal.impactIssueId).toBeNull();
    // 100 × (1 − 0.1 × (1 − 0.7 × 2 ÷ 3)) × 0.8
    expect(personal.impactExact).toBeCloseTo(75.733333333, 8);
    expect(personal.opportunityExact).toBeCloseTo(37.866666667, 8);
    expect(personal.headlineIssueId).toBe(at(ids, 0));

    const none = await insertUser(db);
    for (const viewerId of [none.id, null]) {
      const single = await summaryRow(db, office.id, viewerId);
      expect(single.impactMode).toBe('single_issue');
      expect(single.impactIssueId).toBe(at(ids, 0));
      expect(single.singleIssueHeadlineId).toBe(at(ids, 0));
      // 100 × 0.9 × 3 ÷ 3 × 0.8
      expect(single.impactExact).toBeCloseTo(72, 9);
      expect(single.opportunityExact).toBeCloseTo(36, 9);
    }
    const chosen = await summaryRow(db, office.id, null, at(ids, 1));
    expect(chosen.impactIssueId).toBe(at(ids, 1));
    expect(chosen.singleIssueHeadlineId).toBe(at(ids, 1));
    expect(chosen.impactExact).toBeCloseTo(48, 9);
    // An issue the office has no row for: Impact 0, no headline issue.
    const absent = await summaryRow(db, office.id, null, at(ids, 9));
    expect(absent.impactIssueId).toBe(at(ids, 9));
    expect(absent.singleIssueHeadlineId).toBeNull();
    expect(absent.impactExact).toBe(0);
  });

  it('the strongest issue breaks ties by issue order', async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const office = await insertOffice(db, SCORED);
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 6), relevance: 3 },
      { issueId: at(ids, 2), relevance: 3 },
      { issueId: at(ids, 0), relevance: 1 },
    ]);
    const row = await summaryRow(db, office.id, null);
    expect(row.impactIssueId).toBe(at(ids, 2));
    expect(row.singleIssueHeadlineId).toBe(at(ids, 2));
    const bare = await insertOffice(db, SCORED);
    const none = await summaryRow(db, bare.id, null);
    expect(none.impactIssueId).toBeNull();
    expect(none.singleIssueHeadlineId).toBeNull();
    // A scored office with no office_issues row has Impact 0 (PB-06).
    expect(none.impactExact).toBe(0);
  });

  it('the larger a × R wins over a starred issue', async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [
      { issueId: at(ids, 3), starred: true },
      { issueId: at(ids, 8), starred: false },
    ]);
    const office = await insertOffice(db, SCORED);
    // 0.9 × 2 = 1.8 against 0.7 × 3 = 2.1.
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 3), relevance: 2 },
      { issueId: at(ids, 8), relevance: 3 },
    ]);
    expect((await summaryRow(db, office.id, viewer.id)).headlineIssueId).toBe(at(ids, 8));
  });

  it('a tie of a × R goes to the lower issue order', async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [
      { issueId: at(ids, 11), starred: false },
      { issueId: at(ids, 5), starred: false },
    ]);
    const office = await insertOffice(db, SCORED);
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 11), relevance: 2 },
      { issueId: at(ids, 5), relevance: 2 },
    ]);
    expect((await summaryRow(db, office.id, viewer.id)).headlineIssueId).toBe(at(ids, 5));
  });

  it('costToRunCents equals the stored dollars', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, {
      effort: { hours: 1151, dollars: 692760, assumptions: [] },
    });
    expect((await summaryRow(db, office.id, null)).costToRunCents).toBe(692760);
    const unscored = await insertOffice(db);
    expect((await summaryRow(db, unscored.id, null)).costToRunCents).toBeNull();
  });

  it('Impact and Opportunity are sent rounded', async () => {
    const db = getTestDb();
    const ids = await issueIds(db);
    const office = await insertOffice(db, SCORED);
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 0), relevance: 3 },
      { issueId: at(ids, 1), relevance: 2 },
    ]);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [
      { issueId: at(ids, 0), starred: true },
      { issueId: at(ids, 1), starred: false },
    ]);
    const row = await summaryRow(db, office.id, viewer.id);
    expect(row.impact).toBe(76);
    expect(row.opportunity).toBe(38);
    // 100 × 0.9 × 1 ÷ 3 × 0.5 = 15; its Opportunity 7.5 rounds away from zero to 8.
    const half = await insertOffice(db, { scale: '0.5', pivot: '1', termFactor: '1', ease: '50' });
    await setOfficeIssues(db, half.id, [{ issueId: at(ids, 2), relevance: 1 }]);
    const single = await summaryRow(db, half.id, null);
    expect(single.impactExact).toBeCloseTo(15, 9);
    expect(single.impact).toBe(15);
    expect(single.opportunityExact).toBeCloseTo(7.5, 9);
    expect(single.opportunity).toBe(8);
    const unscored = await insertOffice(db, { ease: '50' });
    const empty = await summaryRow(db, unscored.id, viewer.id);
    expect(empty.impact).toBeNull();
    expect(empty.opportunity).toBeNull();
    expect(empty.impactExact).toBeNull();
  });
});
