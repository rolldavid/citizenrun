import { TransactionRollbackError, asc, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import { offices } from '../schema/civic.ts';
import { officeTypes } from '../schema/reference.ts';
import {
  getTestDb,
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
  insertUser,
  makeOffice,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '../testing/index.ts';
import {
  SET_PATH_MAX,
  countSetCandidates,
  officeListRankedPage,
  officeListSetPage,
  officeSummaryRows,
  textHits,
} from './civic.ts';
import type {
  OfficeListAfter,
  OfficeListFilters,
  OfficeListRow,
  OfficeListSet,
  OfficeListSort,
  OfficeListViewer,
} from './civic.ts';
import { refreshOfficeSearch } from './office-search.ts';

// L-office-list's statements on factory rows of the fixture states; Pago Pago's date is fixed.
const TODAY = '2027-03-05';
const BATCH = 1_000;

const NO_FILTERS: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  q: null,
};

const NO_SET: OfficeListSet = {
  mineUserId: null,
  districtId: null,
  includeContained: true,
  jurisdictionId: null,
  state: null,
};

function plus(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  return new Date(at.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

function setPage(
  db: Db,
  input: {
    set: Partial<OfficeListSet>;
    keepPlaceholders?: boolean;
    filters?: Partial<OfficeListFilters>;
    sort?: OfficeListSort;
    after?: OfficeListAfter;
    limit?: number;
    withTotal?: boolean;
    viewer?: OfficeListViewer;
  },
): Promise<OfficeListRow[]> {
  const set = { ...NO_SET, ...input.set };
  return officeListSetPage(db, {
    ...(input.viewer === undefined ? {} : { viewer: input.viewer }),
    set,
    keepPlaceholders:
      input.keepPlaceholders ?? (set.districtId !== null || set.jurisdictionId !== null),
    filters: { ...NO_FILTERS, ...input.filters },
    sort: input.sort ?? 'opportunity',
    todayPagoPago: TODAY,
    after: input.after ?? null,
    limit: input.limit ?? 50,
    withTotal: input.withTotal ?? false,
  });
}

function idsOf(rows: readonly OfficeListRow[]): string[] {
  return rows.map((row) => row.id);
}

function afterOf(row: OfficeListRow | undefined): OfficeListAfter {
  if (row === undefined) {
    throw new Error('No row to continue after.');
  }
  return { k: row.k, id: row.id, p: row.p };
}

/** Every page of the set path, `limit` at a time. */
async function allSetPages(
  db: Db,
  input: {
    set: Partial<OfficeListSet>;
    sort: OfficeListSort;
    limit: number;
    viewer?: OfficeListViewer;
  },
): Promise<string[][]> {
  const pages: string[][] = [];
  let after: OfficeListAfter = null;
  for (;;) {
    const rows = await setPage(db, { ...input, after });
    const page = rows.slice(0, input.limit);
    pages.push(idsOf(page));
    if (rows.length <= input.limit) {
      return pages;
    }
    after = afterOf(page.at(-1));
  }
}

async function firstOfficeType(db: Db): Promise<string> {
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

async function addStates(db: Db, states: readonly string[]): Promise<void> {
  for (const state of states) {
    await db.execute(sql`insert into state_rules (state) values (${state}) on conflict do nothing`);
  }
}

/** Ids sorted by a nullable number descending, nulls last, ties by id. */
function byDescNullsLast(rows: ReadonlyArray<{ id: string; value: number | null }>): string[] {
  return [...rows]
    .sort((a, b) => {
      if (a.value !== b.value) {
        if (a.value === null) return 1;
        if (b.value === null) return -1;
        return b.value - a.value;
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .map((row) => row.id);
}

/** Enough offices that the size of each index and the rows it gives decide a plan, not a tie. */
const PLAN_OFFICES = 2_000;

/**
 * Fills the transaction with offices of the states ZX and ZZ that every filter of the plan cases
 * keeps some of, each with a few issues, and reads their statistics. On empty tables the indexes of
 * office_issues cost the same, and statistics left by an earlier test then pick one of them.
 */
async function fillForPlans(tx: Tx): Promise<{ issueId: string; officeTypeId: string }> {
  await tx.execute(sql`insert into state_rules (state) values ('ZX') on conflict do nothing`);
  const office = await insertOffice(tx);
  await tx.execute(
    sql`insert into offices (id, source_key, slug, jurisdiction_id, district_id, office_type_id, state,
                             title, scale, pivot, term_factor, ease, rank_base, overall_base,
                             pay_annual_cents, pay_sort_cents, pay_sort_basis, hours_per_week,
                             fits_day_job, next_filing_deadline)
        select md5('plan-office-' || n)::uuid, 'fixture:offices:plan-' || n, 'fixture-plan-' || n,
               o.jurisdiction_id, o.district_id, o.office_type_id,
               case when n % 2 = 0 then 'ZX' else 'ZZ' end, o.title, (n % 4 + 1) * 0.25, 1, 0.8,
               n % 90 + 5, (n % 1000) / 1000.0, (n % 1000) / 1000.0, (n % 50) * 100000,
               (n % 50) * 100000, 'annual', n % 40 + 1, case when n % 3 = 0 then 'yes' else 'no' end,
               ${TODAY}::date + n % 300
        from offices o, generate_series(1, ${PLAN_OFFICES}::int) n
        where o.id = ${office.id}::uuid`,
  );
  // Two or three issues an office, every issue on some.
  await tx.execute(
    sql`insert into office_issues (office_id, issue_id, relevance)
        select o.id, i.id, 1 + i.n % 3
        from offices o
        join (select id, row_number() over (order by sort) as n from issues) i
          on hashtext(o.id::text || i.id) % 8 = 0`,
  );
  await tx.execute(sql`analyze offices`);
  await tx.execute(sql`analyze office_issues`);
  const [issue] = await tx.execute<{ id: string }>(
    sql`select id from issues order by sort limit 1`,
    'objects',
  );
  if (issue === undefined) {
    throw new Error('No issue.');
  }
  return { issueId: issue.id, officeTypeId: office.officeTypeId };
}

describe('L-office-list statements', () => {
  it('the set predicate intersects its parts', async () => {
    const db = getTestDb();
    const county = await insertJurisdiction(db);
    const other = await insertJurisdiction(db);
    const mine = await insertDistrict(db, { jurisdictionId: county.id });
    const mineElsewhere = await insertDistrict(db, { jurisdictionId: other.id });
    const notMine = await insertDistrict(db, { jurisdictionId: county.id });
    const both = await insertOffice(db, { districtId: mine.id });
    await insertOffice(db, { districtId: mineElsewhere.id });
    await insertOffice(db, { districtId: notMine.id });
    const user = await insertUser(db);
    await setUserDistricts(db, user.id, [mine.id, mineElsewhere.id]);
    const rows = await setPage(db, { set: { mineUserId: user.id, jurisdictionId: county.id } });
    expect(idsOf(rows)).toEqual([both.id]);
    expect(
      (await setPage(db, { set: { mineUserId: user.id }, keepPlaceholders: false })).length,
    ).toBe(2);
  });

  it('include contained adds fallback districts', async () => {
    const db = getTestDb();
    const county = await insertDistrict(db);
    const fallback = await insertDistrictFallback(db, { viaDistrictId: county.id });
    const countyOffice = await insertOffice(db, { districtId: county.id });
    const specialOffice = await insertOffice(db, { districtId: fallback.districtId });
    const contained = await setPage(db, { set: { districtId: county.id, includeContained: true } });
    expect(idsOf(contained).sort()).toEqual([countyOffice.id, specialOffice.id].sort());
    const own = await setPage(db, { set: { districtId: county.id, includeContained: false } });
    expect(idsOf(own)).toEqual([countyOffice.id]);
  });

  it('placeholders only with a district or jurisdiction', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const seat = await insertOffice(db, { districtId: district.id });
    const placeholder = await insertOffice(db, { districtId: district.id, placeholder: true });
    await insertOffice(db, {
      districtId: district.id,
      retiredAt: new Date('2027-01-01T00:00:00Z'),
    });
    const user = await insertUser(db);
    await setUserDistricts(db, user.id, [district.id]);
    expect(
      idsOf(await setPage(db, { set: { mineUserId: user.id }, keepPlaceholders: false })),
    ).toEqual([seat.id]);
    // Kept with the district, and last whatever the sort.
    for (const sort of ['opportunity', 'pay', 'deadline'] as const) {
      expect(idsOf(await setPage(db, { set: { districtId: district.id }, sort }))).toEqual([
        seat.id,
        placeholder.id,
      ]);
    }
    expect(
      await countSetCandidates(db, {
        set: { ...NO_SET, districtId: district.id },
        keepPlaceholders: true,
      }),
    ).toBe(2);
    expect(
      await countSetCandidates(db, {
        set: { ...NO_SET, mineUserId: user.id },
        keepPlaceholders: false,
      }),
    ).toBe(1);
  });

  it('candidates are counted up to 5,001', async () => {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db);
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const officeTypeId = await firstOfficeType(db);
    const total = SET_PATH_MAX + 200;
    for (let start = 0; start < total; start += BATCH) {
      const rows = Array.from({ length: Math.min(BATCH, total - start) }, () =>
        makeOffice({
          officeTypeId,
          jurisdictionId: jurisdiction.id,
          districtId: district.id,
          state: 'ZZ',
        }),
      );
      await db.insert(offices).values(rows);
    }
    const set = { ...NO_SET, jurisdictionId: jurisdiction.id };
    expect(await countSetCandidates(db, { set, keepPlaceholders: true })).toBe(SET_PATH_MAX + 1);
  });

  it('each filter excludes nulls', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const paid = await insertOffice(db, {
      districtId: district.id,
      payAnnualCents: 600_000,
      hoursPerWeek: '5',
    });
    await insertOffice(db, {
      districtId: district.id,
      payAnnualCents: 100_000,
      hoursPerWeek: '30',
    });
    await insertOffice(db, { districtId: district.id, payAnnualCents: null, hoursPerWeek: null });
    const set = { districtId: district.id };
    expect(idsOf(await setPage(db, { set, filters: { minPayCents: 500_000 } }))).toEqual([paid.id]);
    expect(idsOf(await setPage(db, { set, filters: { maxHours: 10 } }))).toEqual([paid.id]);
    // Zero is still a bound: an unknown pay never matches it.
    expect((await setPage(db, { set, filters: { minPayCents: 0 } })).length).toBe(2);
  });

  it('fitsDayJob keeps yes and likely', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const yes = await insertOffice(db, { districtId: district.id, fitsDayJob: 'yes' });
    const likely = await insertOffice(db, { districtId: district.id, fitsDayJob: 'likely' });
    await insertOffice(db, { districtId: district.id, fitsDayJob: 'no' });
    await insertOffice(db, { districtId: district.id, fitsDayJob: null });
    const set = { districtId: district.id };
    expect(idsOf(await setPage(db, { set, filters: { fitsDayJob: true } })).sort()).toEqual(
      [yes.id, likely.id].sort(),
    );
    expect((await setPage(db, { set, filters: { fitsDayJob: false } })).length).toBe(4);
  });

  it('q matches the search vector and the title', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const vector = await insertOffice(db, {
      districtId: district.id,
      title: 'Fixture County Treasurer',
    });
    await refreshOfficeSearch(db, [vector.id]);
    const trigram = await insertOffice(db, { districtId: district.id, title: 'Fixture Treasurr' });
    const other = await insertOffice(db, { districtId: district.id, title: 'Fixture Coroner' });
    await refreshOfficeSearch(db, [other.id]);
    const rows = await setPage(db, {
      set: { districtId: district.id },
      filters: { q: 'treasurer' },
    });
    expect(idsOf(rows).sort()).toEqual([vector.id, trigram.id].sort());
  });

  it('q never leaves a word out, nor takes a word or a mark as an instruction', async () => {
    const db = getTestDb();
    const where = await insertJurisdiction(db);
    const holding = await insertOffice(db, {
      jurisdictionId: where.id,
      // Long enough that a few of its words are not near it as a title.
      title: 'Fixture Harbor Commissioner of the Lower Western Improvement Districts',
    });
    const other = await insertOffice(db, { jurisdictionId: where.id, title: 'Quartz Coroner' });
    await refreshOfficeSearch(db, [holding.id, other.id]);
    const filters = (q: string) => ({ ...NO_FILTERS, q });
    const listed = async (q: string): Promise<string[][]> => {
      const ranked = await officeListRankedPage(db, {
        states: [holding.state],
        filters: filters(q),
        sort: 'pay',
        todayPagoPago: TODAY,
        after: null,
        limit: 10,
      });
      const hits = await db.execute<{ id: string }>(
        textHits(q, [holding.state], filters(q), TODAY),
        'objects',
      );
      const set = await setPage(db, { set: { state: holding.state }, filters: { q } });
      return [idsOf(ranked), hits.map((row) => row.id), idsOf(set)];
    };
    for (const q of ['-xyzzy', '- xyzzy', 'xyzzy lighthouse or quartz']) {
      expect(await listed(q), q).toEqual([[], [], []]);
    }
    for (const q of ['commissioner -harbor', '"commissioner harbor"', 'harbor - commissioner']) {
      expect(await listed(q), q).toEqual([[holding.id], [holding.id], [holding.id]]);
    }
  });

  it('an office that a filter leaves out never takes a place among the counted matches', async () => {
    const db = getTestDb();
    const county = await insertJurisdiction(db, { kind: 'county' });
    const made = [];
    // Of the offices that hold the word, only the last inserted pays enough and is a county's.
    for (const pay of [null, 10_000, 20_000, 9_000_000]) {
      const office = await insertOffice(db, {
        jurisdictionId: county.id,
        title: 'Fixture Common Word Holder',
        payAnnualCents: pay,
      });
      made.push({ id: office.id, state: office.state });
    }
    await refreshOfficeSearch(
      db,
      made.map((office) => office.id),
    );
    const states = [...new Set(made.map((office) => office.state))];
    const hits = await db.execute<{ id: string }>(
      textHits(
        'holder',
        states,
        { ...NO_FILTERS, jurisdictionKinds: ['county'], minPayCents: 5_000_000 },
        TODAY,
        sql`true`,
        1,
      ),
      'objects',
    );
    expect(hits.map((hit) => hit.id)).toEqual([made.at(-1)?.id]);
  });

  it('the descending keyset puts nulls last and breaks ties by id', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const pays = [500, null, 300, 500];
    const made = [];
    for (const pay of pays) {
      const office = await insertOffice(db, {
        districtId: district.id,
        payAnnualCents: pay,
        paySortCents: pay,
        paySortBasis: pay === null ? null : 'annual',
      });
      made.push({ id: office.id, value: pay });
    }
    const expected = byDescNullsLast(made);
    const pages = await allSetPages(db, {
      set: { districtId: district.id, includeContained: false },
      sort: 'pay',
      limit: 2,
    });
    expect(pages).toEqual([expected.slice(0, 2), expected.slice(2, 4)]);
    // The null row comes last.
    const last = made.find((row) => row.value === null);
    expect(expected.at(-1)).toBe(last?.id);
  });

  it('the ascending deadline key treats a stale deadline as unknown on the set path', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const soon = await insertOffice(db, {
      districtId: district.id,
      nextFilingDeadline: plus(TODAY, 3),
    });
    const later = await insertOffice(db, {
      districtId: district.id,
      nextFilingDeadline: plus(TODAY, 30),
    });
    const stale = await insertOffice(db, {
      districtId: district.id,
      nextFilingDeadline: plus(TODAY, -1),
    });
    const unknown = await insertOffice(db, { districtId: district.id, nextFilingDeadline: null });
    const rows = await setPage(db, { set: { districtId: district.id }, sort: 'deadline' });
    const tail = [stale.id, unknown.id].sort();
    expect(idsOf(rows)).toEqual([soon.id, later.id, ...tail]);
    expect(rows.map((row) => row.k)).toEqual([plus(TODAY, 3), plus(TODAY, 30), null, null]);
    // Paging one at a time returns the same order.
    const pages = await allSetPages(db, {
      set: { districtId: district.id },
      sort: 'deadline',
      limit: 1,
    });
    expect(pages.flat()).toEqual([soon.id, later.id, ...tail]);
  });

  it('the ranked path reads one state or many', async () => {
    const db = getTestDb();
    const states = ['ZX', 'ZY', 'ZZ'] as const;
    await addStates(db, ['ZX', 'ZY']);
    const made: Array<{ id: string; value: number | null; state: string }> = [];
    const values = [700, null, 200, 700, 50, null, 900];
    let index = 0;
    for (const state of states) {
      const jurisdiction = await insertJurisdiction(db, { state });
      for (let n = 0; n < 4; n += 1) {
        const value = values[index % values.length] ?? null;
        index += 1;
        const office = await insertOffice(db, {
          jurisdictionId: jurisdiction.id,
          payAnnualCents: value,
          paySortCents: value,
          paySortBasis: value === null ? null : 'annual',
        });
        made.push({ id: office.id, value, state });
      }
      await insertOffice(db, { jurisdictionId: jurisdiction.id, placeholder: true });
    }
    const page = async (inStates: readonly string[], after: OfficeListAfter, limit: number) =>
      officeListRankedPage(db, {
        states: inStates,
        filters: NO_FILTERS,
        sort: 'pay',
        todayPagoPago: TODAY,
        after,
        limit,
      });
    const walk = async (inStates: readonly string[]): Promise<string[]> => {
      const seen: string[] = [];
      let after: OfficeListAfter = null;
      for (;;) {
        const rows = await page(inStates, after, 5);
        expect(rows.every((row) => row.total === null)).toBe(true);
        const kept = rows.slice(0, 5);
        seen.push(...idsOf(kept));
        if (rows.length <= 5) {
          return seen;
        }
        after = afterOf(kept.at(-1));
      }
    };
    expect(await walk(['ZY'])).toEqual(byDescNullsLast(made.filter((row) => row.state === 'ZY')));
    expect(await walk([...states])).toEqual(byDescNullsLast(made));
  });

  it('a filtered ranked page is the set path of the same offices, for every sort', async () => {
    const db = getTestDb();
    await addStates(db, ['ZX']);
    const [issue, otherIssue] = (
      await db.execute<{ id: string }>(sql`select id from issues order by sort limit 2`, 'objects')
    ).map((row) => row.id);
    const types = (
      await db.execute<{ id: string; level: string }>(
        sql`select distinct on (level) id, level from office_types order by level, id limit 2`,
        'objects',
      )
    ).map((row) => ({ id: row.id, level: row.level }));
    if (issue === undefined || otherIssue === undefined || types.length < 2) {
      throw new Error('No issues or office types.');
    }
    for (let n = 0; n < 60; n += 1) {
      if (n % 20 === 0) {
        await insertJurisdiction(db, { state: 'ZX' });
      }
      const jurisdiction = await insertJurisdiction(db, {
        state: 'ZX',
        kind: n % 3 === 0 ? 'county' : 'city',
      });
      // Ties and nulls in every column a sort or a filter reads.
      const pay = n % 5 === 0 ? null : (n % 4) * 1_000_000;
      const ease = n % 7 === 0 ? null : 20 * (n % 4) + 10;
      const scale = n % 11 === 0 ? null : 0.25 * ((n % 4) + 1);
      const office = await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        officeTypeId: types[n % 2]?.id ?? '',
        scale: scale === null ? null : String(scale),
        pivot: '1',
        termFactor: '0.8',
        ease: ease === null ? null : String(ease),
        rankBase: scale === null || ease === null ? null : String((scale * 0.8 * ease) / 100),
        overallBase: scale === null || ease === null ? null : String((scale * 0.4 * ease) / 100),
        payAnnualCents: pay,
        paySortCents: pay,
        paySortBasis: pay === null ? null : 'annual',
        termPayCents: pay === null ? null : pay * 2,
        effectiveHourlyCents: n % 6 === 0 ? null : 100 * (n % 3),
        nextFilingDeadline: n % 4 === 0 ? null : plus(TODAY, (n % 9) * 10),
        fitsDayJob: n % 3 === 0 ? 'yes' : n % 3 === 1 ? 'no' : null,
        hoursPerWeek: n % 5 === 1 ? null : String(5 * (n % 5)),
        retiredAt: n === 17 ? new Date('2027-01-01T00:00:00Z') : null,
        placeholder: n === 23,
        title: n % 5 === 4 ? 'Dock Clerk' : n % 2 === 0 ? 'Harbor Master' : 'Harbour Mastery',
      });
      await refreshOfficeSearch(db, [office.id]);
      if (n % 4 !== 3) {
        await setOfficeIssues(db, office.id, [
          {
            issueId: n % 2 === 0 ? issue : otherIssue,
            relevance: ([1, 2, 3] as const)[n % 3] ?? 1,
          },
        ]);
      }
    }
    const filters: Record<string, Partial<OfficeListFilters>> = {
      issue: { issueIds: [issue] },
      issues: { issueIds: [issue, otherIssue] },
      level: { levels: [types[0]?.level ?? ''] },
      type: { officeTypeIds: [types[1]?.id ?? ''] },
      kind: { jurisdictionKinds: ['county'] },
      pay: { minPayCents: 2_000_000 },
      dayJob: { fitsDayJob: true },
      hours: { maxHours: 10 },
      deadline: { deadlineWithinDays: 30 },
      impact: { minImpact: 30 },
      impactZero: { minImpact: 0 },
      ease: { minEase: 50 },
      several: {
        issueIds: [issue],
        minPayCents: 1_000_000,
        minImpact: 10,
        levels: types.map((t) => t.level),
      },
      none: { issueIds: ['no-such-issue'] },
      words: { q: 'harbor' },
      nearTitle: { q: 'harbr mastr' },
      fewWords: { q: 'dock' },
      noWords: { q: 'lighthouse' },
      wordsAndIssue: { q: 'harbor', issueIds: [issue] },
      wordsAndImpact: { q: 'harbor', minImpact: 30 },
      wordsAndSeveral: { q: 'master', levels: types.map((t) => t.level), minPayCents: 1_000_000 },
    };
    const sorts: OfficeListSort[] = [
      'opportunity',
      'overall',
      'impact',
      'ease',
      'pay',
      'pay_term',
      'pay_hourly',
      'deadline',
    ];
    const pick = (rows: readonly OfficeListRow[]) =>
      rows.map(({ id, k, p, nextFilingDeadline, timezone }) => ({
        id,
        k,
        p,
        nextFilingDeadline,
        timezone,
      }));
    for (const [name, given] of Object.entries(filters)) {
      for (const sort of sorts) {
        const all = await setPage(db, { set: { state: 'ZX' }, filters: given, sort, limit: 100 });
        // The ranked deadline sort reads only the deadlines still open.
        const wanted = pick(all).filter((row) => sort !== 'deadline' || row.k !== null);
        const seen: OfficeListRow[] = [];
        let after: OfficeListAfter = null;
        for (;;) {
          const rows = await officeListRankedPage(db, {
            states: ['ZX', 'US'],
            filters: { ...NO_FILTERS, ...given },
            sort,
            todayPagoPago: TODAY,
            after,
            limit: 7,
          });
          seen.push(...rows.slice(0, 7));
          if (rows.length <= 7) {
            break;
          }
          after = afterOf(rows[6]);
        }
        expect(pick(seen), `${name} ${sort}`).toEqual(wanted);
      }
    }
  });

  it('a filtered ranked page reads one index of offices and one of their issues', async () => {
    const db = getTestDb();
    const sorts: OfficeListSort[] = [
      'opportunity',
      'overall',
      'impact',
      'ease',
      'pay',
      'pay_term',
      'pay_hourly',
      'deadline',
    ];
    const plans = new Map<OfficeListSort, string>();
    const read = db.transaction(async (tx) => {
      const { issueId, officeTypeId } = await fillForPlans(tx);
      // The other indexes of offices are dropped until the rollback: an index that lacks a column
      // the page reads gives no index-only scan.
      await tx.execute(sql`do $$ declare i record; begin
        alter table offices drop constraint offices_pkey cascade;
        for i in select c.conname from pg_constraint c
                 where c.conrelid = 'offices'::regclass and c.contype = 'u' loop
          execute format('alter table offices drop constraint %I cascade', i.conname);
        end loop;
        for i in select x.indexname from pg_indexes x
                 where x.tablename = 'offices' and x.indexname <> 'offices_list' loop
          execute format('drop index %I', i.indexname);
        end loop;
      end $$`);
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`set local enable_bitmapscan = off`);
      for (const sort of sorts) {
        let plan = '';
        const explaining = {
          execute: async (statement: SQL) => {
            const rows = await tx.execute<{ 'QUERY PLAN': string }>(
              sql`explain (costs off) ${statement}`,
              'objects',
            );
            plan = rows.map((row) => row['QUERY PLAN']).join('\n');
            return [];
          },
        } as unknown as Db;
        await officeListRankedPage(explaining, {
          states: ['ZX', 'ZZ'],
          filters: {
            ...NO_FILTERS,
            issueIds: [issueId],
            officeTypeIds: [officeTypeId],
            minPayCents: 1,
            fitsDayJob: true,
            maxHours: 20,
            deadlineWithinDays: 100,
            minEase: 1,
            minImpact: 1,
            excludeDistrictIds: ['00000000-0000-0000-0000-000000000001'],
          },
          sort,
          todayPagoPago: TODAY,
          after: null,
          limit: 24,
        });
        plans.set(sort, plan);
      }
      tx.rollback();
    });
    await expect(read).rejects.toThrow(TransactionRollbackError);
    expect(plans.size).toBe(sorts.length);
    for (const [sort, plan] of plans) {
      expect(plan, sort).toContain('Index Only Scan using offices_list on offices');
      // The offices of an issue lie together in this index, which holds their ids.
      expect(plan, sort).toContain('Index Only Scan using office_issues_issue on office_issues');
      // No other read of either table opens its rows.
      expect(plan, sort).not.toMatch(/(?<!Only) Scan (using \w+ )?on (offices|office_issues)\b/);
    }
  });

  it('an issue filter walks the index of a score sort and one of the issues', async () => {
    const db = getTestDb();
    const indexes: Array<[OfficeListSort, string]> = [
      ['opportunity', 'offices_state_rank'],
      ['overall', 'offices_state_overall'],
      ['impact', 'offices_state_spt'],
    ];
    for (const [sort, index] of indexes) {
      const plans: string[] = [];
      const read = db.transaction(async (tx) => {
        const { issueId } = await fillForPlans(tx);
        await tx.execute(sql`set local enable_seqscan = off`);
        await tx.execute(sql`set local enable_bitmapscan = off`);
        const explaining = {
          execute: async (statement: SQL) => {
            const rows = await tx.execute<{ 'QUERY PLAN': string }>(
              sql`explain (costs off) ${statement}`,
              'objects',
            );
            plans.push(rows.map((row) => row['QUERY PLAN']).join('\n'));
            return [];
          },
        } as unknown as Db;
        for (const after of [
          null,
          { k: 12.5, id: '00000000-0000-0000-0000-000000000001', p: false },
        ]) {
          await officeListRankedPage(explaining, {
            states: ['ZX', 'ZZ'],
            filters: { ...NO_FILTERS, issueIds: [issueId] },
            sort,
            todayPagoPago: TODAY,
            after,
            limit: 24,
          });
        }
        tx.rollback();
      });
      await expect(read).rejects.toThrow(TransactionRollbackError);
      // Each page is the walk, then the whole list, as the walk found nothing.
      expect(plans).toHaveLength(4);
      for (const plan of [plans[0], plans[2]]) {
        expect(plan, sort).toContain(`Index Only Scan using ${index} on offices`);
        // One office of one issue is one entry of this index.
        expect(plan, sort).toContain('Index Only Scan using office_issues_list on office_issues');
        expect(plan, sort).toMatch(/Index Cond: \(\(issue_id = .* AND \(office_id = \w+\.id\)\)/);
        expect(plan, sort).toContain('Merge Append');
      }
      expect(plans[2], sort).toMatch(/Index Cond: .*12\.5/);
    }
  });

  it('an NC filter returns the national offices, on the set and the ranked path', async () => {
    const db = getTestDb();
    const nation = await insertJurisdiction(db, { kind: 'nation', state: 'US', timezone: null });
    const nationDistrict = await insertDistrict(db, {
      jurisdictionId: nation.id,
      level: 'federal',
    });
    const national: string[] = [];
    for (const officeTypeId of ['us-president', 'us-vice-president']) {
      const office = await insertOffice(db, {
        jurisdictionId: nation.id,
        districtId: nationDistrict.id,
        officeTypeId,
        state: 'US',
        payAnnualCents: 40_000_000,
      });
      national.push(office.id);
    }
    const nc = await insertJurisdiction(db, { state: 'NC' });
    const ncOffice = await insertOffice(db, { jurisdictionId: nc.id, payAnnualCents: 100 });
    const wa = await insertJurisdiction(db, { state: 'WA' });
    const waOffice = await insertOffice(db, { jurisdictionId: wa.id, payAnnualCents: 100 });

    const set = idsOf(await setPage(db, { set: { state: 'NC' }, sort: 'pay' }));
    expect(set.sort()).toEqual([...national, ncOffice.id].sort());
    expect(set).not.toContain(waOffice.id);

    // US has no state_rules row; the ranked path reads the states it is given.
    const ranked = await officeListRankedPage(db, {
      states: ['NC', 'US'],
      filters: NO_FILTERS,
      sort: 'pay',
      todayPagoPago: TODAY,
      after: null,
      limit: 10,
    });
    expect(idsOf(ranked).sort()).toEqual([...national, ncOffice.id].sort());
    // Ease is null for the national offices: an ease sort puts them last.
    const byEase = await officeListRankedPage(db, {
      states: ['NC', 'US'],
      filters: NO_FILTERS,
      sort: 'ease',
      todayPagoPago: TODAY,
      after: null,
      limit: 10,
    });
    await db.execute(sql`update offices set ease = 40 where id = ${ncOffice.id}::uuid`);
    const byEaseScored = await officeListRankedPage(db, {
      states: ['NC', 'US'],
      filters: NO_FILTERS,
      sort: 'ease',
      todayPagoPago: TODAY,
      after: null,
      limit: 10,
    });
    expect(idsOf(byEase)).toHaveLength(3);
    expect(idsOf(byEaseScored)[0]).toBe(ncOffice.id);
  });

  it('total counts every match before the limit', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    for (let n = 0; n < 5; n += 1) {
      await insertOffice(db, { districtId: district.id, payAnnualCents: n * 100_000 });
    }
    await insertOffice(db, { districtId: district.id, placeholder: true });
    const rows = await setPage(db, { set: { districtId: district.id }, limit: 2, withTotal: true });
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.total)).toEqual([6, 6, 6]);
    const filtered = await setPage(db, {
      set: { districtId: district.id },
      filters: { minPayCents: 200_000 },
      limit: 1,
      withTotal: true,
    });
    expect(filtered[0]?.total).toBe(3);
    const without = await setPage(db, { set: { districtId: district.id }, limit: 2 });
    expect(without.map((row) => row.total)).toEqual([null, null, null]);
  });

  it('each new sort orders desc nulls last with ties by id', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const pays = [700_000, null, 300_000, 700_000, 0];
    const terms = [null, 1_200_000, 2_800_000, 1_200_000, 0];
    const hourlies = [1_442, 2_404, null, 2_404, 0];
    const bases = ['0.2', '0.35', null, '0.2', '0.05'];
    const made: Array<{
      id: string;
      pay: number | null;
      payTerm: number | null;
      payHourly: number | null;
      overall: number | null;
    }> = [];
    for (let n = 0; n < pays.length; n += 1) {
      const pay = pays[n] ?? null;
      const base = bases[n] ?? null;
      const office = await insertOffice(db, {
        districtId: district.id,
        paySortCents: pay,
        paySortBasis: pay === null ? null : 'annual',
        termPayCents: terms[n] ?? null,
        effectiveHourlyCents: hourlies[n] ?? null,
        overallBase: base,
      });
      made.push({
        id: office.id,
        pay,
        payTerm: terms[n] ?? null,
        payHourly: hourlies[n] ?? null,
        overall: base === null ? null : Number(base),
      });
    }
    const cases = [
      ['pay', 'pay'],
      ['pay_term', 'payTerm'],
      ['pay_hourly', 'payHourly'],
      // A viewer with no issue is ordered by overall_base (PB-12).
      ['overall', 'overall'],
    ] as const;
    for (const [sort, key] of cases) {
      const expected = byDescNullsLast(made.map((row) => ({ id: row.id, value: row[key] })));
      const set = await setPage(db, { set: { districtId: district.id }, sort });
      expect(idsOf(set), `${sort} set`).toEqual(expected);
      const ranked = await officeListRankedPage(db, {
        states: ['ZZ'],
        filters: NO_FILTERS,
        sort,
        todayPagoPago: TODAY,
        after: null,
        limit: 10,
      });
      expect(idsOf(ranked), `${sort} ranked`).toEqual(expected);
    }
  });

  it('paging every sort returns each office once', async () => {
    const db = getTestDb();
    const states = ['ZX', 'ZY', 'ZZ'] as const;
    await addStates(db, ['ZX', 'ZY']);
    const viewer = await insertUser(db);
    const [issue] = await setUserIssues(db, viewer.id);
    if (issue === undefined) {
      throw new Error('No issue.');
    }
    const districtIds: string[] = [];
    const made: string[] = [];
    let n = 0;
    for (const state of states) {
      const jurisdiction = await insertJurisdiction(db, { state });
      const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
      districtIds.push(district.id);
      for (let k = 0; k < 7; k += 1) {
        n += 1;
        // Ties and nulls in every column, scored with S = P = T = 1.
        const ease = n % 5 === 0 ? null : 10 * (n % 4) + 10;
        const confidence = n % 2 === 0 ? 1 : 0.85;
        const office = await insertOffice(db, {
          jurisdictionId: jurisdiction.id,
          districtId: district.id,
          ease: ease === null ? null : String(ease),
          scale: ease === null ? null : '1',
          pivot: ease === null ? null : '1',
          termFactor: ease === null ? null : '1',
          rankBase: ease === null ? null : String(ease / 100),
          payFactor: '0.8',
          confidenceFactor: String(confidence),
          overallBase: ease === null ? null : String((ease / 100) * 0.8 * confidence),
          paySortCents: n % 6 === 0 ? null : 100_000 * (n % 3),
          paySortBasis: n % 6 === 0 ? null : 'annual',
          termPayCents: n % 4 === 0 ? null : 200_000 * (n % 3),
          effectiveHourlyCents: n % 7 === 0 ? null : 500 * (n % 2),
          nextFilingDeadline: n % 3 === 0 ? null : plus(TODAY, n % 5),
        });
        if (n % 2 === 1) {
          await setOfficeIssues(db, office.id, [{ issueId: issue.issueId, relevance: 2 }]);
        }
        made.push(office.id);
      }
    }
    await setUserDistricts(db, viewer.id, districtIds);
    const sorts: readonly OfficeListSort[] = [
      'opportunity',
      'overall',
      'impact',
      'ease',
      'pay',
      'pay_term',
      'pay_hourly',
      'deadline',
    ];
    const personal: OfficeListViewer = { personal: true, viewerId: viewer.id };
    for (const sort of sorts) {
      for (const viewerOf of [undefined, personal]) {
        const label = `${sort} ${viewerOf === undefined ? 'single-issue' : 'personal'}`;
        const pages = await allSetPages(db, {
          set: { mineUserId: viewer.id },
          sort,
          limit: 4,
          ...(viewerOf === undefined ? {} : { viewer: viewerOf }),
        });
        const seen = pages.flat();
        expect(seen.length, label).toBe(made.length);
        expect(new Set(seen), label).toEqual(new Set(made));
      }
      if (sort === 'opportunity' || sort === 'overall' || sort === 'impact') {
        // A personal list of these sorts on the ranked path is the bound scan's (civic-ranked.ts).
        await expect(
          officeListRankedPage(db, {
            states: [...states],
            filters: NO_FILTERS,
            sort,
            viewer: personal,
            todayPagoPago: TODAY,
            after: null,
            limit: 4,
          }),
        ).rejects.toThrow('bound scan');
      }
      const seen: string[] = [];
      let after: OfficeListAfter = null;
      for (let round = 0; round < 50; round += 1) {
        const rows = await officeListRankedPage(db, {
          states: [...states],
          filters: NO_FILTERS,
          sort,
          todayPagoPago: TODAY,
          after,
          limit: 4,
        });
        const kept = rows.slice(0, 4);
        seen.push(...idsOf(kept));
        if (rows.length <= 4) {
          break;
        }
        after = afterOf(kept.at(-1));
      }
      expect(new Set(seen).size, `${sort} ranked`).toBe(seen.length);
      if (sort !== 'deadline') {
        // The ranked deadline sort reads only deadlines still open.
        expect(new Set(seen), `${sort} ranked`).toEqual(new Set(made));
      }
    }
  });

  it('pay sorts by the up-to figure when pay is not known and marks it', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const salary = await insertOffice(db, {
      districtId: district.id,
      payKind: 'salary',
      payAnnualCents: 1_000_000,
      paySortCents: 1_000_000,
      paySortBasis: 'annual',
    });
    // Pay is not known; a statute lets the body pay up to 2,400,000 cents a year.
    const upTo = await insertOffice(db, {
      districtId: district.id,
      payAnnualCents: null,
      payMaxAnnualCents: 2_400_000,
      paySortCents: 2_400_000,
      paySortBasis: 'up_to',
    });
    const unpaid = await insertOffice(db, {
      districtId: district.id,
      payKind: 'none',
      payAnnualCents: 0,
      paySortCents: 0,
      paySortBasis: 'annual',
    });
    const unknown = await insertOffice(db, { districtId: district.id });
    const rows = await setPage(db, { set: { districtId: district.id }, sort: 'pay' });
    expect(idsOf(rows)).toEqual([upTo.id, salary.id, unpaid.id, unknown.id]);
    expect(rows.map((row) => row.k)).toEqual([2_400_000, 1_000_000, 0, null]);
    const summaries = await officeSummaryRows(db, {
      officeIds: [upTo.id, salary.id, unknown.id],
      viewerId: null,
      singleIssueId: null,
      todayPagoPago: TODAY,
      now: new Date(`${TODAY}T20:00:00.000Z`),
    });
    const byId = new Map(summaries.map((row) => [row.id, row]));
    expect(byId.get(upTo.id)).toMatchObject({
      payAnnualCents: null,
      paySortCents: 2_400_000,
      paySortBasis: 'up_to',
    });
    expect(byId.get(salary.id)).toMatchObject({ paySortCents: 1_000_000, paySortBasis: 'annual' });
    expect(byId.get(unknown.id)).toMatchObject({ paySortCents: null, paySortBasis: null });
    // minPay reads pay_annual_cents: an "up to" figure is never a match.
    const filtered = await setPage(db, {
      set: { districtId: district.id },
      sort: 'pay',
      filters: { minPayCents: 500_000 },
    });
    expect(idsOf(filtered)).toEqual([salary.id]);
  });

  it('a pay minimum neither sorts nor passes a pay filter', async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const salary = await insertOffice(db, {
      districtId: district.id,
      payKind: 'salary',
      payAnnualCents: 1_000_000,
      paySortCents: 1_000_000,
      paySortBasis: 'annual',
    });
    // The law lets the body pay no less than 9,000,000 cents a year; the pay is not known (D-1111).
    const atLeast = await insertOffice(db, {
      districtId: district.id,
      payMinCents: 9_000_000,
      payMinPeriod: 'year',
      payMinAnnualCents: 9_000_000,
    });
    const rows = await setPage(db, { set: { districtId: district.id }, sort: 'pay' });
    expect(rows.map((row) => [row.id, row.k])).toEqual([
      [salary.id, 1_000_000],
      [atLeast.id, null],
    ]);
    const filtered = await setPage(db, {
      set: { districtId: district.id },
      sort: 'pay',
      filters: { minPayCents: 500_000 },
    });
    expect(idsOf(filtered)).toEqual([salary.id]);
  });
});
