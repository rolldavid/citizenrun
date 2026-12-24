import type { Db, OfficeListFilters, RankedSort } from '@citizenrun/db';
import { captureLogs, getTestDb } from '@citizenrun/db/testing';
import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { boundScanPage } from './bound-scan.ts';
import type { ScanRow } from './bound-scan.ts';
import { bruteForceOrder, insertRankedFixture, RANKED_SEED } from './testing/ranked-fixture.ts';
import type { BruteFilters, RankedFixture } from './testing/ranked-fixture.ts';

// The bound scan of L-office-list step 3 against a brute-force sort of the ranked fixture
// (seededRandom(20270102)), called directly with a captured logger.

const TODAY = '2027-03-05';
const NO_FILTERS: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  minImpact: null,
  minEase: null,
  q: null,
};
const CASES = [
  ['opportunity', 'state'],
  ['impact', 'state'],
  ['overall', 'state'],
  ['opportunity', 'nation'],
  ['impact', 'nation'],
  ['overall', 'nation'],
] as const;

const logs = captureLogs();
let db: Db;
let log: Logger;
let fixture: RankedFixture;

beforeEach(async () => {
  db = getTestDb();
  logs.clear();
  log = createLogger({ service: 'api', level: 'debug', sink: logs.sink });
  fixture = await insertRankedFixture(db);
});

async function statesOf(scope: 'state' | 'nation'): Promise<string[]> {
  if (scope === 'state') {
    return ['ZY'];
  }
  const rows = await db.execute<{ state: string }>(
    sql`select state::text as state from state_rules order by state`,
    'objects',
  );
  return rows.map((row) => row.state);
}

function page(
  sort: RankedSort,
  scope: 'state' | 'nation',
  states: readonly string[],
  input: {
    filters?: OfficeListFilters;
    cursor?: { k: number | null; id: string } | null;
    limit?: number;
    opts?: { firstBatch?: number; cap?: number };
  } = {},
): Promise<ScanRow[]> {
  return boundScanPage(
    db,
    {
      sort,
      scope,
      states,
      viewerId: fixture.viewer.id,
      filters: input.filters ?? NO_FILTERS,
      cursor: input.cursor ?? null,
      limit: input.limit ?? 20,
      todayPagoPago: TODAY,
      log,
    },
    input.opts ?? { firstBatch: 8 },
  );
}

/** Every page through the cursors the pages give, concatenated. */
async function allPages(
  sort: RankedSort,
  scope: 'state' | 'nation',
  states: readonly string[],
  filters: OfficeListFilters,
  limit: number,
): Promise<ScanRow[]> {
  const out: ScanRow[] = [];
  let cursor: { k: number | null; id: string } | null = null;
  for (let n = 0; n < 500; n += 1) {
    const rows = await page(sort, scope, states, { filters, cursor, limit });
    const shown = rows.slice(0, limit);
    out.push(...shown);
    const last = shown.at(-1);
    if (rows.length <= limit || last === undefined) {
      return out;
    }
    cursor = { k: last.key, id: last.id };
  }
  throw new Error('The pages never ended.');
}

function brute(
  sort: RankedSort,
  states: readonly string[],
  filters?: Partial<BruteFilters>,
): Promise<ScanRow[]> {
  return bruteForceOrder(db, {
    sort,
    viewerId: fixture.viewer.id,
    states,
    ...(filters === undefined ? {} : { filters }),
  });
}

describe(`boundScanPage (seed ${String(RANKED_SEED)})`, () => {
  for (const [sort, scope] of CASES) {
    it(`the bound scan returns the brute-force page for ${sort} in ${scope === 'state' ? 'a state' : 'the nation'}`, async () => {
      const states = await statesOf(scope);
      const expected = (await brute(sort, states)).slice(0, 21);
      const rows = await page(sort, scope, states);
      expect(rows).toEqual(expected);
      // The fixture's placeholders and retired offices top every state and are never read.
      const hidden = new Set(fixture.offices.filter((o) => o.hidden).map((o) => o.id));
      expect(rows.some((row) => hidden.has(row.id))).toBe(false);
    });
  }

  it('paging through a ranked list returns each office once and in order', async () => {
    for (const [sort, scope] of CASES) {
      const states = await statesOf(scope);
      const all = await allPages(sort, scope, states, NO_FILTERS, 7);
      const expected = await brute(sort, states);
      expect(
        all.map((row) => row.id),
        `${sort} ${scope}`,
      ).toEqual(expected.map((row) => row.id));
      expect(new Set(all.map((row) => row.id)).size).toBe(all.length);
      // The pages reach the offices with no value, last and in id order.
      expect(all.at(-1)?.key, `${sort} ${scope}`).toBeNull();
    }
  });

  it('filters inside the bound scan equal brute force', async () => {
    const level = fixture.offices[0]?.level ?? 'local';
    const issue = fixture.viewerIssues[1]?.issueId ?? '';
    const cases: Array<Partial<BruteFilters>> = [
      { issueIds: [issue] },
      { minImpact: 40 },
      { minEase: 50 },
      { levels: [level] },
      { fitsDayJob: true },
      { issueIds: [issue], minImpact: 40, minEase: 50, fitsDayJob: true },
    ];
    for (const filters of cases) {
      for (const [sort, scope] of [
        ['opportunity', 'state'],
        ['impact', 'nation'],
        ['overall', 'state'],
      ] as const) {
        const states = await statesOf(scope);
        const full = { ...NO_FILTERS, ...filters };
        const label = `${sort} ${scope} ${JSON.stringify(filters)}`;
        const expected = await brute(sort, states, filters);
        expect(expected.length, label).toBeGreaterThan(0);
        expect(await page(sort, scope, states, { filters: full }), label).toEqual(
          expected.slice(0, 21),
        );
        const all = await allPages(sort, scope, states, full, 7);
        expect(
          all.map((row) => row.id),
          label,
        ).toEqual(expected.map((row) => row.id));
      }
    }
  });

  it('an issue the viewer does not follow equals brute force, whatever is scored first', async () => {
    const mine = new Set(fixture.viewerIssues.map((row) => row.issueId));
    const other = fixture.issueIds.find((id) => !mine.has(id)) ?? '';
    // Half the offices of the issue hold none of the viewer's, so their Impact is 0 and ids decide.
    await db.execute(sql`delete from office_issues
                         where issue_id = any(${sql.param([...mine])}::text[])
                           and hashtext(office_id::text) % 2 = 0`);
    const states = await statesOf('nation');
    for (const sort of ['opportunity', 'overall', 'impact'] as const) {
      for (const filters of [{ issueIds: [other] }, { issueIds: [other], minImpact: 0 }]) {
        const expected = await brute(sort, states, filters);
        expect(expected.filter((row) => row.key === 0).length).toBeGreaterThan(14);
        for (const firstBatch of [20, 40, 1_000]) {
          const label = `${sort} ${JSON.stringify(filters)} ${String(firstBatch)}`;
          const seen: ScanRow[] = [];
          let cursor: { k: number | null; id: string } | null = null;
          for (;;) {
            const rows = await page(sort, 'nation', states, {
              filters: { ...NO_FILTERS, ...filters },
              cursor,
              limit: 14,
              opts: { firstBatch },
            });
            seen.push(...rows.slice(0, 14));
            const last = rows[13];
            if (rows.length <= 14 || last === undefined) {
              break;
            }
            cursor = { k: last.key, id: last.id };
          }
          expect(seen, label).toEqual(expected);
        }
      }
    }
  });

  it('typed words equal brute force, whatever is scored first', async () => {
    const issue = fixture.viewerIssues[1]?.issueId ?? '';
    // Every third office holds the word, and one in seven has a title near it.
    const matched = new Set(
      (
        await db.execute<{ id: string }>(
          sql`with n as (select id, row_number() over (order by id) as n from offices)
              update offices o
              set title = case when n.n % 3 = 0 then 'Harbor Master' else 'Harbr Mastr' end,
                  search = to_tsvector('english', case when n.n % 3 = 0 then 'Harbor Master' else '' end)
              from n where n.id = o.id and (n.n % 3 = 0 or n.n % 7 = 0)
              returning o.id`,
          'objects',
        )
      ).map((row) => row.id),
    );
    const states = await statesOf('nation');
    for (const sort of ['opportunity', 'overall', 'impact'] as const) {
      for (const filters of [{}, { issueIds: [issue] }, { minImpact: 20 }]) {
        const expected = (await brute(sort, states, filters)).filter((row) => matched.has(row.id));
        expect(expected.length).toBeGreaterThan(29);
        for (const firstBatch of [40, 2_500]) {
          const seen: ScanRow[] = [];
          let cursor: { k: number | null; id: string } | null = null;
          for (;;) {
            const rows = await page(sort, 'nation', states, {
              filters: { ...NO_FILTERS, ...filters, q: 'harbor master' },
              cursor,
              limit: 29,
              opts: { firstBatch },
            });
            seen.push(...rows.slice(0, 29));
            const last = rows[28];
            if (rows.length <= 29 || last === undefined) {
              break;
            }
            cursor = { k: last.key, id: last.id };
          }
          expect(seen, `${sort} ${JSON.stringify(filters)} ${String(firstBatch)}`).toEqual(
            expected,
          );
        }
      }
    }
  });

  it('the overall fixture holds paid, unpaid, up-to, unknown and quoted offices', () => {
    const shown = fixture.offices.filter((office) => !office.hidden);
    expect(shown.some((o) => o.paySortBasis === 'annual' && (o.paySortCents ?? 0) > 0)).toBe(true);
    expect(shown.some((o) => o.paySortBasis === 'annual' && o.paySortCents === 0)).toBe(true);
    expect(shown.some((o) => o.paySortBasis === 'up_to')).toBe(true);
    expect(shown.some((o) => o.paySortCents === null)).toBe(true);
    for (const basis of ['quoted', 'record_activity', 'default'] as const) {
      expect(shown.some((o) => o.relevanceBasis === basis)).toBe(true);
    }
  });

  it('overall never passes 100 times its stored bound', async () => {
    const states = await statesOf('nation');
    const byId = new Map(fixture.offices.map((office) => [office.id, office]));
    const rows = await brute('overall', states);
    let scored = 0;
    for (const row of rows) {
      const bound = byId.get(row.id)?.overallBase ?? null;
      if (row.key === null) {
        continue;
      }
      expect(bound).not.toBeNull();
      expect(row.key).toBeLessThanOrEqual(100 * (bound ?? 0));
      scored += 1;
    }
    expect(scored).toBeGreaterThan(100);
  });

  it('a cap ends the scan with a warning', async () => {
    const states = await statesOf('state');
    const rows = await page('opportunity', 'state', states, {
      opts: { firstBatch: 2, cap: 4 },
    });
    // Four rows read before the bound held: the page holds what was found, in page order.
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(4);
    const keys = rows.map((row) => row.key ?? -1);
    expect(keys).toEqual([...keys].sort((a, b) => b - a));
    const capped = logs.lines.filter((line) => line.parsed['event'] === 'explore.scan_cap');
    expect(capped).toHaveLength(1);
    const [line] = capped;
    expect(line?.parsed['level']).toBe('warn');
    const { time, level, service, event, ...fields } = line?.parsed ?? {};
    expect({ level, service, event, time: typeof time }).toEqual({
      level: 'warn',
      service: 'api',
      event: 'explore.scan_cap',
      time: 'string',
    });
    expect(fields).toEqual({ sort: 'opportunity', scope: 'state' });
  });
});
