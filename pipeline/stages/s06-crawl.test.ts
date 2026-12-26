import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CITY_KEY,
  COUNTY_SITE,
  COUNTY_KEY,
  CITY_SITE,
  CRAWL_NOW,
  ZZ_CRAWL_ELECTIONS,
  ZZ_JURISDICTIONS,
  ZZ_OFFICES,
  ZZ_OFFICE_REFS,
  ZZ_TRACKS,
} from '../__fixtures__/s06/zz-crawl.ts';
import { COUNCIL_1 } from '../__fixtures__/s05/zz-elections.ts';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { harness, html, htmlPage } from '../crawlers/discover.fixtures.ts';
import type { Harness } from '../crawlers/discover.fixtures.ts';
import { readPageIndex } from '../crawlers/page-index.ts';
import { QueueEntrySchema } from '../extract/queue.ts';
import type { QueueEntry } from '../extract/queue.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from '../extract/stage6-files.ts';
import type { PageIndexRow, UnitRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { writeStageOutput } from '../testing/filings.ts';
import {
  CRAWL_HOSTS_IN_FLIGHT,
  crawlNeedsRetry,
  dueStates,
  makeS06Crawl,
  orderCrawlSites,
  sortedStateCodes,
} from './s06-crawl.ts';

const ALL = PIPELINE_STATES.map((row) => row.code);

describe('the crawl rotation', () => {
  it('due states rotate by weekday and add every state with an open window', () => {
    const sorted = sortedStateCodes();
    expect(sorted).toHaveLength(51);
    expect(sorted[0]).toBe('AK');
    // 2026-11-18 is a Wednesday: weekday 2 with Monday 0.
    const wednesday = new Date('2026-11-18T06:11:00.000Z');
    const due = dueStates(ALL, new Set(), wednesday);
    expect(due).toEqual([2, 9, 16, 23, 30, 37, 44].map((i) => sorted[i]));
    const withWindow = dueStates(ALL, new Set(['WA', 'AK']), wednesday);
    expect(withWindow).toEqual([...new Set([...due, 'WA', 'AK'])].sort());
    // A selection narrows the result.
    expect(dueStates(['WA', sorted[2] ?? ''], new Set(), wednesday)).toEqual([sorted[2]]);
    // A Monday is weekday 0; a Sunday is 6.
    expect(dueStates(ALL, new Set(), new Date('2026-11-16T23:59:59.000Z'))[0]).toBe(sorted[0]);
    expect(dueStates(ALL, new Set(), new Date('2026-11-22T00:00:00.000Z'))[0]).toBe(sorted[6]);
  });

  it('every state is due once in seven days', () => {
    const seen: string[] = [];
    for (let day = 0; day < 7; day += 1) {
      seen.push(...dueStates(ALL, new Set(), new Date(Date.UTC(2026, 10, 16 + day, 6, 11))));
    }
    expect(seen).toHaveLength(51);
    expect(new Set(seen)).toEqual(new Set(ALL));
  });

  it('marks states cut off by time limit or stale for 7+ days for next-day retry', () => {
    const wednesday = new Date('2026-11-18T06:11:00.000Z');
    const baseMeta = {
      stage: 's06-crawl' as const,
      state: 'CA',
      run_id: 'run-1',
      started_at: '2026-11-17T06:11:00.000Z',
      finished_at: '2026-11-17T11:41:00.000Z',
      git_sha: null,
      files: [],
      checks: [{ name: 'crawl', passed: true, detail: 'over_budget=0 over_budget_bodies=0' }],
      datasets: {},
    };
    expect(crawlNeedsRetry(null, wednesday)).toBe(false);
    expect(crawlNeedsRetry(baseMeta, wednesday)).toBe(false);
    // Cut-off sites -> due the very next day.
    expect(
      crawlNeedsRetry(
        {
          ...baseMeta,
          checks: [
            {
              name: 'crawl',
              passed: true,
              detail: 'crawled=50 over_budget=12 over_budget_bodies=0',
            },
          ],
        },
        wednesday,
      ),
    ).toBe(true);
    // Cut-off bodies -> due the very next day.
    expect(
      crawlNeedsRetry(
        {
          ...baseMeta,
          checks: [{ name: 'crawl', passed: true, detail: 'over_budget=0 over_budget_bodies=4' }],
        },
        wednesday,
      ),
    ).toBe(true);
    // Last finished crawl 7+ days ago (e.g. weekly runner died) -> due immediately.
    expect(
      crawlNeedsRetry({ ...baseMeta, finished_at: '2026-11-10T06:11:00.000Z' }, wednesday),
    ).toBe(true);
    // dueStates includes retry states alongside weekday and open-window states.
    const withRetry = dueStates(ALL, new Set(), wednesday, new Set(['CA']));
    expect(withRetry).toContain('CA');
  });

  it('orders sites by urgency first, then never-checked / oldest checked_at first, then population', () => {
    const base = ZZ_JURISDICTIONS[2];
    if (!base) throw new Error('missing fixture jurisdiction');
    const makeSite = (key: string, pop: number) => ({
      ...base,
      source_key: key,
      population: pop,
      website: `https://${key}.example.gov/`,
    });
    const urgent = makeSite('census:1', 10_000);
    const recentBig = makeSite('census:2', 500_000);
    const olderSmall = makeSite('census:3', 5_000);
    const neverChecked = makeSite('census:4', 1_000);
    const urgency = new Map<string, number | null>([
      [urgent.source_key, 10],
      [recentBig.source_key, 30],
      [olderSmall.source_key, 30],
      [neverChecked.source_key, 30],
    ]);
    const index = new Map<string, PageIndexRow>([
      [
        'https://census:2.example.gov/',
        {
          url: 'https://census:2.example.gov/',
          host: 'census:2.example.gov',
          jurisdiction_key: recentBig.source_key,
          kind: 'html',
          status: 200,
          etag: null,
          last_modified: null,
          fetched_at: '2026-12-24T06:11:00.000Z',
          checked_at: '2026-12-24T06:11:00.000Z',
          raw_sha256: null,
          text_sha256: null,
          selected: false,
          reason: 'not_selected',
        },
      ],
      [
        'https://census:3.example.gov/',
        {
          url: 'https://census:3.example.gov/',
          host: 'census:3.example.gov',
          jurisdiction_key: olderSmall.source_key,
          kind: 'html',
          status: 200,
          etag: null,
          last_modified: null,
          fetched_at: '2026-12-10T06:11:00.000Z',
          checked_at: '2026-12-10T06:11:00.000Z',
          raw_sha256: null,
          text_sha256: null,
          selected: false,
          reason: 'not_selected',
        },
      ],
    ]);
    const ordered = orderCrawlSites([recentBig, olderSmall, neverChecked, urgent], urgency, index);
    expect(ordered.map((j) => j.source_key)).toEqual([
      urgent.source_key,
      neverChecked.source_key,
      olderSmall.source_key,
      recentBig.source_key,
    ]);
  });
});

const BODY_SITE = 'https://www.fixturecity.example.gov/';
const MEMBERS_URL = `${BODY_SITE}council/members`;
const MEETINGS_URL = `${BODY_SITE}council/meetings`;
const RETIRED_URL = `${BODY_SITE}council/old-page`;

/** A body page whose member table code reads. */
const MEMBERS_HTML = htmlPage(
  'City Council',
  [],
  '<table><tr><th>Name</th><th>Title</th></tr><tr><td>Avery Quill</td><td>Council Member, District 1</td></tr></table>',
);
/** A meetings page that states no schedule code can read: stage 6 extracts it. */
const MEETINGS_HTML = htmlPage(
  'Meetings',
  [],
  '<p>See the posted agendas for the details of each council meeting.</p>',
);

const CITY_COUNCIL: GoverningBodyRow = {
  unit_key: CITY_KEY,
  office_type_ids: ['city-council'],
  name: 'City Council',
  site: BODY_SITE,
  platform: 'other',
  pages: [
    { url: MEMBERS_URL, page_kind: 'roster', role: 'members' },
    { url: MEETINGS_URL, page_kind: 'site', role: 'meetings' },
  ],
  found_via: 'unit_website',
  read_on: '2026-05-01',
  terms: { url: null, read_on: '2026-05-01', decision: 'no_terms_found' },
};

/** The fixture state with no unit website, so that only the registered body pages are fetched. */
async function seedBodies(bucket: DataBucket, offices: readonly BOffice[] = ZZ_OFFICES) {
  await writeStageOutput(bucket, 's01-base', 'ZZ', {
    jurisdictions: ZZ_JURISDICTIONS.map((j) => ({ ...j, website: null })),
  });
  await writeStageOutput(bucket, 's04-expand', 'ZZ', {
    offices,
    elections: ZZ_CRAWL_ELECTIONS,
    office_refs: ZZ_OFFICE_REFS,
  });
  await writeStageOutput(bucket, 's05-deadlines', 'ZZ', { filing_tracks: ZZ_TRACKS });
}

type BodyCrawl = {
  rows: ReadonlyMap<string, PageIndexRow>;
  units: UnitRow[];
  queued: QueueEntry[];
  detail: string;
};

async function crawlBodies(
  h: Harness,
  bodies: readonly GoverningBodyRow[],
  dryRun = false,
  now = () => 0,
  registeredOnly = false,
  hostsInFlight?: number,
): Promise<BodyCrawl> {
  const stage = makeS06Crawl({
    budgetMs: 1_000_000,
    registeredOnly,
    ...(hostsInFlight === undefined ? {} : { hostsInFlight }),
    clock: { now },
    dryRun,
    bodies: () => Promise.resolve(bodies),
  });
  const result = await runStage(stage, h.ctx, ['ZZ'], { dryRun: false });
  expect(result.exitCode).toBe(0);
  const meta = await readStageMeta(h.bucket, 's06-crawl', 'ZZ');
  const units: UnitRow[] = [];
  const queued: QueueEntry[] = [];
  if (!dryRun) {
    for await (const row of readStageRows(
      h.bucket,
      's06-crawl',
      'ZZ',
      S06_CRAWL_FILES.units,
      UnitRowSchema,
    )) {
      units.push(row);
    }
    for await (const info of h.bucket.list(bucketKeys.aiQueueIncomingPrefix('ZZ'))) {
      const found = await h.bucket.getStream(info.key);
      if (found === null) continue;
      for await (const entry of readNdjsonGz(found.body, QueueEntrySchema)) {
        queued.push(entry);
      }
    }
  }
  return {
    rows: await readPageIndex(h.bucket, 'ZZ'),
    units,
    queued,
    detail: meta?.checks.find((c) => c.name === 'crawl')?.detail ?? '',
  };
}

it('a registered catch-up reads the body without rewalking the site or dropping its selected pages', async () => {
  const salary = new URL('/salary', COUNTY_SITE).href;
  const h = harness(
    {
      [COUNTY_SITE]: html(htmlPage('County', [['/salary', 'Salary schedule']])),
      [salary]: html(htmlPage('Salary', [], '<p>The annual compensation is 85,000 dollars.</p>')),
      [CITY_SITE]: html(htmlPage('City', [])),
      [MEMBERS_URL]: html(MEMBERS_HTML),
      [MEETINGS_URL]: html(MEETINGS_HTML),
    },
    CRAWL_NOW,
  );
  await seedBodies(h.bucket);
  await writeStageOutput(h.bucket, 's01-base', 'ZZ', { jurisdictions: ZZ_JURISDICTIONS });
  const prior = await crawlBodies(h, []);
  expect(prior.rows.get(salary)?.selected).toBe(true);
  const previousCount = h.urls().length;
  const after = await crawlBodies(h, [CITY_COUNCIL], false, () => 0, true);
  expect(h.urls().slice(previousCount)).toEqual([MEMBERS_URL, MEETINGS_URL]);
  expect(after.rows.get(salary)).toEqual(prior.rows.get(salary));
  expect(after.units).toEqual(expect.arrayContaining(prior.units));
});

describe('registered follow-up rotation', () => {
  const pay = BODY_SITE + 'council/pay';
  const countyMembers = COUNTY_SITE + 'members';
  const countyPay = COUNTY_SITE + 'pay';
  const city: GoverningBodyRow = {
    ...CITY_COUNCIL,
    pages: [
      { url: MEETINGS_URL, page_kind: 'site', role: 'meetings' },
      { url: pay, page_kind: 'site', role: 'compensation' },
      { url: MEMBERS_URL, page_kind: 'roster', role: 'members' },
    ],
  };
  const county: GoverningBodyRow = {
    ...CITY_COUNCIL,
    site: COUNTY_SITE,
    unit_key: COUNTY_KEY,
    office_type_ids: ['county-commission'],
    pages: [
      { url: countyPay, page_kind: 'site', role: 'compensation' },
      { url: countyMembers, page_kind: 'roster', role: 'members' },
      { url: MEETINGS_URL, page_kind: 'site', role: 'meetings' },
    ],
  };
  const answers = {
    [countyMembers]: { kind: 'disallowed', reason: 'terms_unread' } as const,
    [countyPay]: html(MEETINGS_HTML),
    [MEMBERS_URL]: html(MEMBERS_HTML),
    [pay]: html(MEETINGS_HTML),
    [MEETINGS_URL]: html(MEETINGS_HTML),
  };

  it('visits five distinct pages across five one-request budgets, including a refusal and a shared URL', async () => {
    const h = harness(answers, CRAWL_NOW);
    await seedBodies(h.bucket);
    for (let i = 1; i <= 5; i++) {
      const after = await crawlBodies(
        h,
        [city, county],
        false,
        () => (h.urls().length >= i ? 1_000_000 : 0),
        true,
        1,
      );
      expect(after.detail).toContain('body_unseen=1');
      if (i === 1) expect(after.detail).toContain('over_budget_bodies=2');
      if (i === 5) expect(after.detail).toContain('over_budget_bodies=0');
    }
    expect(h.urls()).toEqual([countyMembers, MEMBERS_URL, countyPay, pay, MEETINGS_URL]);
    const done = await crawlBodies(h, [city, county], false, () => 0, true);
    expect(h.urls()).toHaveLength(5);
    expect(done.detail).toContain('body_recent=4');
    expect(done.detail).toContain('body_cooling=1');
    expect(done.rows.get(countyMembers)?.checked_at).toBeNull();
    expect(done.rows.get(MEMBERS_URL)?.reason).toBe('body_code:members');
    expect(done.units.some((unit) => unit.url === MEETINGS_URL)).toBe(true);
    const retry = await h.bucket.getBytes(bucketKeys.bodyFailures('ZZ'));
    expect(Buffer.from(retry ?? []).toString()).not.toContain('https:');
  });

  it('rotates an unvisited smaller body ahead of a second member page from the largest body', async () => {
    const second = COUNTY_SITE + 'members-2';
    const bigger: GoverningBodyRow = {
      ...county,
      pages: [...county.pages, { url: second, role: 'members', page_kind: 'roster' }],
    };
    const h = harness(
      { ...answers, [countyMembers]: html(MEMBERS_HTML), [second]: html(MEMBERS_HTML) },
      CRAWL_NOW,
    );
    await seedBodies(h.bucket);
    await crawlBodies(
      h,
      [bigger, city],
      false,
      () => (h.urls().length >= 1 ? 1_000_000 : 0),
      true,
      1,
    );
    await crawlBodies(
      h,
      [bigger, city],
      false,
      () => (h.urls().length >= 2 ? 1_000_000 : 0),
      true,
      1,
    );
    expect(h.urls()).toEqual([countyMembers, MEMBERS_URL]);
  });

  it('promotes only offices with matching nonplaceholder references', async () => {
    const h = harness(answers, CRAWL_NOW);
    await seedBodies(
      h.bucket,
      ZZ_OFFICES.map((office) =>
        office.jurisdiction_key === COUNTY_KEY ? { ...office, placeholder: true } : office,
      ),
    );
    await crawlBodies(
      h,
      [county, city],
      false,
      () => (h.urls().length >= 2 ? 1_000_000 : 0),
      true,
      1,
    );
    expect(h.urls()).toEqual([MEMBERS_URL, pay]);
  });

  it('retains successful evidence through a failed full refresh, then retries a week later', async () => {
    const h = harness({ ...answers }, CRAWL_NOW);
    await seedBodies(h.bucket);
    const body = { ...CITY_COUNCIL, pages: CITY_COUNCIL.pages.slice(0, 1) };
    const prior = await crawlBodies(h, [body]);
    const later = (days: number) => {
      const now = new Date(CRAWL_NOW.getTime() + days * 86400000);
      return { ...h, ctx: { ...h.ctx, now, today: now.toISOString().slice(0, 10) } };
    };
    const failed = later(8);
    const blocked = harness(
      { [MEMBERS_URL]: { kind: 'error', status: 403, reason: 'http_status' } },
      failed.ctx.now,
    );
    const denied = await crawlBodies(
      { ...failed, ctx: { ...failed.ctx, fetcher: blocked.fetcher } },
      [body],
    );
    expect(denied.detail).toContain('body_refused=1');
    const held = await crawlBodies(later(9), [body], false, () => 0, true);
    expect(held.detail).toContain('body_cooling=1');
    expect(held.rows.get(MEMBERS_URL)).toEqual(prior.rows.get(MEMBERS_URL));
    expect(h.urls()).toEqual([MEMBERS_URL]);
    const retried = await crawlBodies(later(15), [body], false, () => 0, true);
    expect(h.urls()).toEqual([MEMBERS_URL, MEMBERS_URL]);
    expect(retried.rows.get(MEMBERS_URL)?.checked_at).toBe(later(15).ctx.now.toISOString());
  });
});

it('reserves time for an unseen member list even when general discovery never finishes', async () => {
  const h = harness(
    {
      [COUNTY_SITE]: html(htmlPage('County', [['/salary', 'Salary schedule']])),
      [MEMBERS_URL]: html(MEMBERS_HTML),
      [MEETINGS_URL]: html(MEETINGS_HTML),
    },
    CRAWL_NOW,
  );
  await seedBodies(h.bucket);
  await writeStageOutput(h.bucket, 's01-base', 'ZZ', { jurisdictions: ZZ_JURISDICTIONS });
  const { rows, detail } = await crawlBodies(
    h,
    [{ ...CITY_COUNCIL, pages: [...CITY_COUNCIL.pages].reverse() }],
    false,
    () => [0, 990_000][h.urls().length] ?? 1_000_000,
    false,
    1,
  );
  expect(h.urls()).toEqual([COUNTY_SITE, MEMBERS_URL]);
  expect(rows.get(MEMBERS_URL)?.reason).toBe('body_code:members');
  expect(detail).toContain('over_budget=2');
  expect(detail).toContain('over_budget_bodies=1');
});

it('does not retry a refused reserved page in the ordinary pass', async () => {
  const h = harness(
    {
      [COUNTY_SITE]: html(htmlPage('County', [])),
      [MEMBERS_URL]: { kind: 'error', status: 403, reason: 'http_status' },
      [MEETINGS_URL]: html(MEETINGS_HTML),
    },
    CRAWL_NOW,
  );
  await seedBodies(h.bucket);
  await writeStageOutput(h.bucket, 's01-base', 'ZZ', { jurisdictions: ZZ_JURISDICTIONS });
  const { detail } = await crawlBodies(
    h,
    [CITY_COUNCIL],
    false,
    () => (h.urls().length ? 990_000 : 0),
    false,
    1,
  );
  expect(h.urls()).toEqual([COUNTY_SITE, MEMBERS_URL, MEETINGS_URL]);
  expect(detail).toContain('body_refused=1');
});

it('keeps previous selections for a partially visited site and all later sites', async () => {
  const salary = new URL('/salary', COUNTY_SITE).href;
  const h = harness(
    {
      [COUNTY_SITE]: html(htmlPage('County', [['/salary', 'Salary schedule']])),
      [salary]: html(htmlPage('Salary', [], '<p>The annual compensation is 85,000 dollars.</p>')),
      [CITY_SITE]: html(htmlPage('City', [])),
    },
    CRAWL_NOW,
  );
  await seedBodies(h.bucket);
  await writeStageOutput(h.bucket, 's01-base', 'ZZ', { jurisdictions: ZZ_JURISDICTIONS });
  const before = await crawlBodies(h, []);
  expect(before.rows.get(salary)?.selected).toBe(true);
  const previousCount = h.urls().length;
  const after = await crawlBodies(
    h,
    [],
    false,
    () => (h.urls().length > previousCount ? 1_000_000 : 0),
    false,
    1,
  );
  expect(h.urls().slice(previousCount)).toEqual([COUNTY_SITE]);
  expect(after.detail).toContain('over_budget=2');
  expect(after.detail).toContain('pages_fetched=1');
  expect(after.rows).toEqual(before.rows);
  expect(after.units).toEqual(before.units);
});

describe('the registered pages of governing bodies', () => {
  it('marks a page code reads and keeps a page it cannot read for extraction', async () => {
    const h = harness(
      { [MEMBERS_URL]: html(MEMBERS_HTML), [MEETINGS_URL]: html(MEETINGS_HTML) },
      CRAWL_NOW,
    );
    await seedBodies(h.bucket);
    const { rows, units, queued, detail } = await crawlBodies(h, [CITY_COUNCIL]);
    expect(rows.get(MEMBERS_URL)).toMatchObject({
      jurisdiction_key: CITY_KEY,
      selected: true,
      reason: 'body_code:members',
    });
    expect(rows.get(MEETINGS_URL)).toMatchObject({
      jurisdiction_key: CITY_KEY,
      selected: true,
      reason: 'body:meetings',
    });
    // Only the page code did not read becomes units, with the body's office of its unit as ref.
    expect(units.map((u) => [u.url, u.jurisdiction_key, u.page_kind])).toEqual([
      [MEETINGS_URL, CITY_KEY, 'site'],
    ]);
    expect(queued.map((q) => q.url)).toEqual([MEETINGS_URL]);
    expect(queued[0]?.refs.map((ref) => ref.key)).toEqual([COUNCIL_1]);
    expect(detail).toContain('body_pages=2');
    expect(detail).toContain('body_code=1');
    expect(detail).toContain('body_ai=1');
  });

  it('a members page code cannot read is kept as a roster page', async () => {
    const h = harness({ [MEMBERS_URL]: html(MEETINGS_HTML) }, CRAWL_NOW);
    await seedBodies(h.bucket);
    const body = { ...CITY_COUNCIL, pages: CITY_COUNCIL.pages.slice(0, 1) };
    const { rows, units } = await crawlBodies(h, [body]);
    expect(rows.get(MEMBERS_URL)).toMatchObject({ selected: true, reason: 'body:members' });
    expect(units.map((u) => u.page_kind)).toEqual(['roster']);
  });

  it('sends no page of a body whose unit has no office of its types', async () => {
    const h = harness(
      { [MEMBERS_URL]: html(MEETINGS_HTML), [MEETINGS_URL]: html(MEETINGS_HTML) },
      CRAWL_NOW,
    );
    await seedBodies(
      h.bucket,
      ZZ_OFFICES.filter((o) => o.slug !== COUNCIL_1),
    );
    const { rows, units, detail } = await crawlBodies(h, [CITY_COUNCIL]);
    expect(rows.get(MEETINGS_URL)).toMatchObject({ selected: false, reason: 'not_selected' });
    expect(units).toEqual([]);
    expect(detail).toContain('body_no_offices=2');
  });

  it('keeps the previous body row when a page refuses, and drops a page no longer registered', async () => {
    const first = harness(
      {
        [MEMBERS_URL]: html(MEMBERS_HTML),
        [MEETINGS_URL]: html(MEETINGS_HTML),
        [RETIRED_URL]: html(MEETINGS_HTML),
      },
      CRAWL_NOW,
    );
    await seedBodies(first.bucket);
    const before = await crawlBodies(first, [
      {
        ...CITY_COUNCIL,
        pages: [...CITY_COUNCIL.pages, { url: RETIRED_URL, page_kind: 'site', role: 'home' }],
      },
    ]);
    expect(before.rows.get(RETIRED_URL)).toMatchObject({ selected: true, reason: 'body:home' });
    // The next run over the same bucket: the meetings page now answers 403.
    const second = harness(
      {
        [MEMBERS_URL]: html(MEMBERS_HTML),
        [MEETINGS_URL]: { kind: 'error', status: 403, reason: 'http_status' },
      },
      CRAWL_NOW,
    );
    const ctx = { ...second.ctx, bucket: first.bucket };
    const { rows, detail } = await crawlBodies({ ...second, ctx, bucket: first.bucket }, [
      CITY_COUNCIL,
    ]);
    expect(rows.get(MEETINGS_URL)).toMatchObject({ selected: true, reason: 'body:meetings' });
    expect(rows.get(RETIRED_URL)).toMatchObject({ selected: false, reason: 'not_selected' });
    expect(detail).toContain('body_refused=1');
  });

  it('rebuilds the remaining body pages from evidence if the first page exhausts the budget', async () => {
    const h = harness(
      { [MEMBERS_URL]: html(MEMBERS_HTML), [MEETINGS_URL]: html(MEETINGS_HTML) },
      CRAWL_NOW,
    );
    await seedBodies(h.bucket);
    const before = await crawlBodies(h, [CITY_COUNCIL]);
    const previousCount = h.urls().length;
    const after = await crawlBodies(h, [CITY_COUNCIL], false, () =>
      h.urls().length > previousCount ? 1_000_000 : 0,
    );
    expect(h.urls().slice(previousCount)).toEqual([MEMBERS_URL]);
    expect(after.detail).toContain('over_budget_bodies=1');
    expect(after.rows.get(MEETINGS_URL)).toEqual(before.rows.get(MEETINGS_URL));
    expect(after.units).toEqual(before.units);
  });

  it('a dry run counts the registered pages and fetches nothing', async () => {
    const h = harness({}, CRAWL_NOW);
    await seedBodies(h.bucket);
    const { detail } = await crawlBodies(h, [CITY_COUNCIL], true);
    expect(detail).toContain('body_pages=2');
    expect(h.urls()).toEqual([]);
  });
});

it('renders only after an eligible HTTP shell, preserving real receipt dates through a failure, a weekly retry and a full run', async () => {
  const { SCHOOL_ASSETS } = await import('../lib/fetch/school-page.ts');
  const url = BODY_SITE + 'page/board-members';
  const shell =
    '<script>window.clientWorkStateTemp = "Board Members"</script><script src="https://' +
    SCHOOL_ASSETS[0] +
    '/app.js"></script>';
  const h = harness({ [url]: html(shell) }, CRAWL_NOW);
  await seedBodies(h.bucket);
  await writeStageOutput(h.bucket, 's04-expand', 'ZZ', {
    offices: ZZ_OFFICES.map((o) =>
      o.slug === COUNCIL_1 ? { ...o, office_type_id: 'school-board' } : o,
    ),
    elections: ZZ_CRAWL_ELECTIONS,
    office_refs: ZZ_OFFICE_REFS.map((o) =>
      o.slug === COUNCIL_1 ? { ...o, office_type_id: 'school-board' } : o,
    ),
  });
  const board: GoverningBodyRow = {
    ...CITY_COUNCIL,
    office_type_ids: ['school-board'],
    platform: 'apptegy',
    name: 'School Board',
    pages: [{ url, role: 'members', page_kind: 'roster' }],
    read_on: h.ctx.today,
    terms: { ...CITY_COUNCIL.terms, read_on: h.ctx.today },
  };
  let renderCount = 0;
  const visit = (day: number, registeredOnly = true, duplicate = false) => {
    const now = new Date(CRAWL_NOW.getTime() + day * 86400000);
    const ctx: Harness['ctx'] = {
      ...h.ctx,
      now,
      today: now.toISOString().slice(0, 10),
      env: { ...h.ctx.env, PIPELINE_BROWSER: true },
      fetcher: {
        ...h.ctx.fetcher,
        fetch: async (req) => {
          if (!req.schoolShell) return h.fetcher.fetch(req);
          renderCount++;
          if (day < 7) return { kind: 'error', status: null, reason: 'network' };
          const { fakeFetcher } = await import('../templates/__fixtures__/zz-fake-fetcher.ts');
          const result = await fakeFetcher(h.bucket, {
            [url]: html(shell + '<main><h1>Board Members</h1><p>School Board President</p></main>'),
          }).fetch(req);
          return result.kind === 'ok' ? { ...result, via: 'browser' } : result;
        },
      },
    };
    return crawlBodies(
      { ...h, ctx },
      duplicate ? [board, { ...board, unit_key: COUNTY_KEY }] : [board],
      false,
      () => 0,
      registeredOnly,
    );
  };
  const first = await visit(0);
  expect(first.rows.get(url)?.reason).toBe('window_empty');
  expect(renderCount).toBe(0);
  expect((await visit(1, true, true)).detail).toContain('school_shell_attempted=0');
  const failed = await visit(1);
  expect(failed.rows.get(url)).toEqual(first.rows.get(url));
  expect(failed.detail).toContain('school_shell_attempted=1');
  expect((await visit(2)).detail).toContain('body_cooling=1');
  const passed = await visit(8);
  expect(passed.detail).toContain('school_shell_read=1');
  expect(passed.rows.get(url)?.reason).toContain(':rendered');
  expect((await visit(9, false)).rows.get(url)).toEqual(passed.rows.get(url));
  expect((await visit(10)).detail).toContain('body_recent=1');
  expect(renderCount).toBe(2);
  expect((await visit(16)).detail).toContain('school_shell_read=1');
});

describe('cross-host concurrent fetching', () => {
  it('fetches up to 8 distinct hosts concurrently, serializes same-host requests, and keeps output deterministic', async () => {
    const hostCount = 10;
    const bodies: GoverningBodyRow[] = [];
    const answers: Record<string, ReturnType<typeof html>> = {};
    const jurisdictions = [...ZZ_JURISDICTIONS];
    const offices = [...ZZ_OFFICES];
    const officeRefs = [...ZZ_OFFICE_REFS];

    const baseCity = ZZ_JURISDICTIONS[2];
    const baseOffice = ZZ_OFFICES[2];
    const baseRef = ZZ_OFFICE_REFS[2];
    if (!baseCity || !baseOffice || !baseRef) {
      throw new Error('Missing fixture city entries');
    }

    for (let i = 1; i <= hostCount; i += 1) {
      const code = String(i).padStart(2, '0');
      const unitKey = `census:99${code}00`;
      const host = `https://city${code}.example.gov/`;
      const membersUrl = `${host}council/members`;
      const meetingsUrl = `${host}council/meetings`;
      const slug = `zz-city-${code}-council-1`;
      jurisdictions.push({
        ...baseCity,
        source_key: unitKey,
        state: 'ZZ',
        kind: 'city',
        name: `Fixture City ${code}`,
        census_id: `99${code}00`,
        population: 100_000 - i * 1_000,
        website: host,
      });
      offices.push({
        ...baseOffice,
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        office_type_id: 'city-council',
        title: `City Council ${code}`,
        placeholder: false,
      });
      officeRefs.push({
        ...baseRef,
        slug,
        identity: slug,
        jurisdiction_key: unitKey,
        office_type_id: 'city-council',
      });
      answers[host] = html(
        htmlPage(`City ${code}`, [['/salary', 'Salary schedule']], `<p>City ${code} home.</p>`),
      );
      answers[`${host}salary`] = html(
        htmlPage(
          `Salary ${code}`,
          [],
          `<p>City ${code} council salary is ${String(50_000 + i)} dollars.</p>`,
        ),
      );
      answers[membersUrl] = html(MEMBERS_HTML);
      answers[meetingsUrl] = html(
        htmlPage(`Meetings ${code}`, [], `<p>City ${code} meetings are posted online.</p>`),
      );
      bodies.push({
        ...CITY_COUNCIL,
        unit_key: unitKey,
        name: `City ${code} Council`,
        site: host,
        pages: [
          { url: membersUrl, page_kind: 'roster', role: 'members' },
          { url: meetingsUrl, page_kind: 'site', role: 'meetings' },
        ],
      });
    }

    const runWith = async (hostsInFlight: number, registeredOnly: boolean) => {
      const h = harness(answers, CRAWL_NOW);
      await writeStageOutput(h.bucket, 's01-base', 'ZZ', { jurisdictions });
      await writeStageOutput(h.bucket, 's04-expand', 'ZZ', {
        offices,
        elections: ZZ_CRAWL_ELECTIONS,
        office_refs: officeRefs,
      });
      await writeStageOutput(h.bucket, 's05-deadlines', 'ZZ', { filing_tracks: ZZ_TRACKS });

      let activeTotal = 0;
      let maxActiveTotal = 0;
      const activeByHost = new Map<string, number>();
      const maxActiveByHost = new Map<string, number>();

      const delayedCtx: Harness['ctx'] = {
        ...h.ctx,
        fetcher: {
          ...h.ctx.fetcher,
          fetch: async (req) => {
            const host = new URL(req.url).hostname;
            activeTotal += 1;
            if (activeTotal > maxActiveTotal) maxActiveTotal = activeTotal;
            const hostNow = (activeByHost.get(host) ?? 0) + 1;
            activeByHost.set(host, hostNow);
            if (hostNow > (maxActiveByHost.get(host) ?? 0)) maxActiveByHost.set(host, hostNow);
            // Reverse delay by host index so later hosts finish first and test ordered commits.
            const match = /city(\d+)/.exec(host);
            const delayMs = match ? (hostCount + 1 - Number(match[1])) * 3 : 2;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            try {
              return await h.fetcher.fetch(req);
            } finally {
              activeTotal -= 1;
              activeByHost.set(host, (activeByHost.get(host) ?? 1) - 1);
            }
          },
        },
      };

      const crawl = await crawlBodies(
        { ...h, ctx: delayedCtx },
        bodies,
        false,
        () => 0,
        registeredOnly,
        hostsInFlight,
      );
      return { crawl, maxActiveTotal, maxActiveByHost };
    };

    // Full crawl: both site discovery and body pages run concurrently across distinct hosts.
    const serialFull = await runWith(1, false);
    const concurrentFull = await runWith(CRAWL_HOSTS_IN_FLIGHT, false);
    expect(concurrentFull.maxActiveTotal).toBeGreaterThan(1);
    expect(concurrentFull.maxActiveTotal).toBeLessThanOrEqual(CRAWL_HOSTS_IN_FLIGHT);
    expect(concurrentFull.maxActiveTotal).toBe(CRAWL_HOSTS_IN_FLIGHT);
    for (const [host, peak] of concurrentFull.maxActiveByHost) {
      expect(peak, host).toBe(1);
    }
    expect(concurrentFull.crawl.detail).toBe(serialFull.crawl.detail);
    expect(concurrentFull.crawl.units).toEqual(serialFull.crawl.units);
    expect(concurrentFull.crawl.queued).toEqual(serialFull.crawl.queued);
    expect([...concurrentFull.crawl.rows.entries()].sort(([a], [b]) => a.localeCompare(b))).toEqual(
      [...serialFull.crawl.rows.entries()].sort(([a], [b]) => a.localeCompare(b)),
    );

    // Registered-only crawl: body pages across distinct hosts run concurrently and stay serialized per host.
    const serialReg = await runWith(1, true);
    const concurrentReg = await runWith(CRAWL_HOSTS_IN_FLIGHT, true);
    expect(concurrentReg.maxActiveTotal).toBe(CRAWL_HOSTS_IN_FLIGHT);
    for (const [host, peak] of concurrentReg.maxActiveByHost) {
      expect(peak, host).toBe(1);
    }
    expect(concurrentReg.crawl.detail).toBe(serialReg.crawl.detail);
    expect(concurrentReg.crawl.units).toEqual(serialReg.crawl.units);
    expect(concurrentReg.crawl.queued).toEqual(serialReg.crawl.queued);
    expect([...concurrentReg.crawl.rows.entries()].sort(([a], [b]) => a.localeCompare(b))).toEqual(
      [...serialReg.crawl.rows.entries()].sort(([a], [b]) => a.localeCompare(b)),
    );
  });
});
