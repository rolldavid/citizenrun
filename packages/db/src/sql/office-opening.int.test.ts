import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb } from '../testing/index.ts';
import { insertOffice, setOfficeIssues } from '../testing/factories/index.ts';
import { COMPLETE_BUCKET, issueBucket, refreshOfficeOpeningOrder } from './office-opening.ts';

// The stored opening order (L-opening-order): first the offices with a pay and a near deadline, then
// those with one of the two, then the others, each group by Opportunity and all of them mixed.

const TODAY = '2027-03-05';
const YESTERDAY = '2027-03-04';
const LAST_DAY = '2028-03-04'; // 365 days ahead
const TOO_FAR = '2028-03-05';
const NEAR = '2027-06-01';
const PAGE = 24;
/** Types of one level, none of which needs a licence. */
const TYPES = ['mayor', 'city-council', 'school-board', 'city-officer', 'township-board', 'community-college-board', 'township-officer'] as const; // prettier-ignore
const COUNTY_TYPES = ['sheriff', 'county-clerk', 'county-treasurer', 'county-assessor', 'county-commission'] as const; // prettier-ignore
const ALL_TYPES = [...TYPES, ...COUNTY_TYPES];

type Values = NonNullable<Parameters<typeof insertOffice>[1]>;

let db: Db;
let states: string[];

beforeEach(async () => {
  db = getTestDb();
  const rows = await db.execute<{ state: string }>(
    sql`select state::text as state from state_rules order by state limit 48`,
    'objects',
  );
  states = rows.map((row) => row.state);
});

/** An office at the `n`th place of a run of states and types that any 24 places in a row can hold. */
async function office(n: number, rank: number, values: Values = {}): Promise<string> {
  const row = await insertOffice(db, {
    state: states[n % states.length] ?? '',
    officeTypeId: ALL_TYPES[n % ALL_TYPES.length] ?? '',
    title: 'Fixture Seat',
    rankBase: rank.toFixed(3),
    ...values,
  });
  return row.id;
}

/** `count` offices from the `n`th on of which neither the pay nor a deadline is known, strongest first. */
async function plain(n: number, count: number, rank = 0.9): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push(await office(n + index, rank - index * 0.002));
  }
  return ids;
}

async function order(level: string | null = null): Promise<string[]> {
  await refreshOfficeOpeningOrder(db, TODAY);
  const rows = await db.execute<{ id: string }>(
    level === null
      ? sql`select office_id as id from office_opening_order order by place`
      : sql`select office_id as id from office_level_order where level = ${level} order by place`,
    'objects',
  );
  return rows.map((row) => row.id);
}

describe('refreshOfficeOpeningOrder', () => {
  it('puts a pay and a near deadline first, then one of the two, then the rest, each by Opportunity', async () => {
    const both: Values[] = [
      { payAnnualCents: 1, nextFilingDeadline: TODAY },
      { payAnnualCents: 5_000_000, nextFilingDeadline: LAST_DAY },
      { payAnnualCents: 2_400_000, nextFilingDeadline: NEAR },
    ];
    const one: Values[] = [
      { payAnnualCents: 5_000_000 },
      { nextFilingDeadline: NEAR },
      // No pay at all is none to show, and neither is the most or the least that a law allows.
      { payAnnualCents: 0, nextFilingDeadline: NEAR },
      { payMaxAnnualCents: 9_000_000, nextFilingDeadline: NEAR },
      { payMinAnnualCents: 9_000_000, nextFilingDeadline: NEAR },
      { payAnnualCents: 5_000_000, nextFilingDeadline: TOO_FAR },
      { payAnnualCents: 5_000_000, nextFilingDeadline: YESTERDAY },
    ];
    const rest: Values[] = [
      {},
      { payAnnualCents: 0 },
      { payMaxAnnualCents: 9_000_000 },
      { nextFilingDeadline: TOO_FAR },
      { nextFilingDeadline: YESTERDAY },
    ];
    // The weakest group by Opportunity comes first, and in a group no two have the same points.
    const wanted: string[] = [];
    for (const [group, top] of [
      [both, 0.3],
      [one, 0.5],
      [rest, 0.9],
    ] as const) {
      // prettier-ignore
      for (let index = 0; index < 14; index += 1) {
        wanted.push(await office(wanted.length, top - index * 0.01, group[index % group.length]));
      }
    }
    expect(await order()).toEqual(wanted);
  });

  it('finds the first group behind any number of stronger offices of its type and state', async () => {
    const same = { state: states[0] ?? '', officeTypeId: 'mayor' };
    for (let index = 0; index < 45; index += 1) {
      await office(0, 0.95, same);
    }
    await plain(1, 30);
    const weak = await office(0, 0.1, { ...same, payAnnualCents: 100, nextFilingDeadline: NEAR });
    expect((await order())[0]).toBe(weak);
    expect((await order('local'))[0]).toBe(weak);
  });

  it('keeps the mix of a page over the groups', async () => {
    // Six of one state with both facts: two in any page, whatever the strength of the others.
    const act = { payAnnualCents: 100, nextFilingDeadline: NEAR };
    const alike: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      alike.push(
        await office(0, 0.3 - index * 0.01, { ...act, officeTypeId: ALL_TYPES[index] ?? '' }),
      );
    }
    const others = await plain(1, 47);
    const read = await order();
    expect(read.slice(0, 3)).toEqual([alike[0], alike[1], others[0]]);
    for (let from = 0; from + PAGE <= read.length; from += 1) {
      const page = read.slice(from, from + PAGE);
      expect(page.filter((id) => alike.includes(id)).length).toBeLessThanOrEqual(2);
    }
    expect(read.slice(PAGE, PAGE + 2)).toEqual([alike[2], alike[3]]);
  });

  it('gives no office that asks for a licence one of the first twelve places, whatever it shows', async () => {
    const judge = await office(0, 0.95, {
      officeTypeId: 'trial-judge',
      payAnnualCents: 100,
      nextFilingDeadline: NEAR,
    });
    await plain(1, 40);
    expect((await order()).indexOf(judge)).toBe(12);
  });

  it('orders equals of a group by their id, and writes nothing the second time', async () => {
    const act = { payAnnualCents: 100, nextFilingDeadline: NEAR };
    const equals: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      equals.push(await office(index, 0.4, act));
    }
    await plain(5, 30);
    expect((await order()).slice(0, 5)).toEqual([...equals].sort());
    expect(await refreshOfficeOpeningOrder(db, TODAY)).toBe(0);
  });

  it('opens one level alone in the same groups', async () => {
    const act = { payAnnualCents: 100, nextFilingDeadline: NEAR };
    const local = async (n: number, rank: number, values: Values = {}) =>
      office(n, rank, { officeTypeId: TYPES[n % TYPES.length] ?? '', ...values });
    const wanted: string[] = [];
    for (const [values, top] of [
      [act, 0.3],
      [{ payAnnualCents: 100 }, 0.5],
      [{}, 0.9],
    ] as const) {
      // prettier-ignore
      for (let index = 0; index < 7; index += 1) {
        wanted.push(await local(wanted.length, top - index * 0.01, values));
      }
    }
    // A page of seven kinds holds each three times, and then a fourth time.
    for (let index = 0; index < 4; index += 1) {
      wanted.push(await local(wanted.length, 0.2 - index * 0.01));
    }
    await office(0, 0.95, { officeTypeId: 'sheriff', ...act });
    expect(await order('local')).toEqual(wanted);
  });
});

async function bucket(name: string): Promise<string[]> {
  await refreshOfficeOpeningOrder(db, TODAY);
  const rows = await db.execute<{ id: string }>(
    sql`select office_id as id from office_bucket_order where bucket = ${name} order by place`,
    'objects',
  );
  return rows.map((row) => row.id);
}

describe('the buckets Explore begins with', () => {
  const act = { payAnnualCents: 100, nextFilingDeadline: NEAR };

  it('hold the offices of each issue: the groups of the opening order, then Opportunity on that issue', async () => {
    const [weak, strong, shown, both] = [
      await office(0, 0.6),
      await office(1, 0.5),
      await office(2, 0.1, act),
      await office(3, 0.4),
    ];
    await setOfficeIssues(db, weak, [{ issueId: 'schools', relevance: 1 }]);
    await setOfficeIssues(db, strong, [{ issueId: 'schools', relevance: 3 }]);
    await setOfficeIssues(db, shown, [{ issueId: 'schools', relevance: 1 }]);
    await setOfficeIssues(db, both, [
      { issueId: 'schools', relevance: 2 },
      { issueId: 'transit', relevance: 3 },
    ]);
    await office(4, 0.9);
    // Too few for an opening order, and yet a bucket.
    expect(await order()).toEqual([]);
    expect(await bucket(issueBucket('schools'))).toEqual([shown, strong, both, weak]);
    expect(await bucket(issueBucket('transit'))).toEqual([both]);
    expect(await bucket(issueBucket('climate'))).toEqual([]);
  });

  it('hold the complete records before the partial ones, and no other', async () => {
    const partial = await office(0, 0.9, { completeness: 'partial', ...act });
    await office(1, 0.8, { completeness: 'minimal' });
    await office(2, 0.7);
    const complete = await office(3, 0.2, { completeness: 'complete' });
    const first = await office(4, 0.1, { completeness: 'complete', ...act });
    expect(await bucket(COMPLETE_BUCKET)).toEqual([first, complete, partial]);
  });

  it('are mixed, and have no judge among their first twelve while another office is left', async () => {
    for (let index = 0; index < 5; index += 1) {
      const alike = await office(0, 0.9 - index * 0.01, { officeTypeId: ALL_TYPES[index] ?? '' });
      await setOfficeIssues(db, alike, [{ issueId: 'schools', relevance: 3 }]);
    }
    const judge = await office(40, 0.95, { officeTypeId: 'trial-judge' });
    await setOfficeIssues(db, judge, [{ issueId: 'schools', relevance: 3 }]);
    for (const id of await plain(1, 14, 0.4)) {
      await setOfficeIssues(db, id, [{ issueId: 'schools', relevance: 3 }]);
    }
    const ids = await bucket(issueBucket('schools'));
    expect(ids).toHaveLength(20);
    expect(ids.indexOf(judge)).toBe(12);
    const rows = await db.execute<{ id: string; state: string }>(
      sql`select id, state::text as state from offices`,
      'objects',
    );
    const stateOf = new Map(rows.map((row) => [row.id, row.state]));
    const first = ids.slice(0, 12).map((id) => stateOf.get(id));
    expect(first.filter((state) => state === states[0])).toHaveLength(2);
  });

  it('are left as they are when nothing changed, and lose what is no longer in them', async () => {
    const kept = await office(0, 0.9, { completeness: 'complete' });
    const gone = await office(1, 0.8, { completeness: 'complete' });
    expect(await bucket(COMPLETE_BUCKET)).toEqual([kept, gone]);
    expect(await refreshOfficeOpeningOrder(db, TODAY)).toBe(0);
    await db.execute(sql`update offices set retired_at = now() where id = ${gone}::uuid`);
    expect(await bucket(COMPLETE_BUCKET)).toEqual([kept]);
  });
});
