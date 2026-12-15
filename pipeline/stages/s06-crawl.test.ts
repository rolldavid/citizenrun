import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CITY_KEY,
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
import { dueStates, makeS06Crawl, sortedStateCodes } from './s06-crawl.ts';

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
): Promise<BodyCrawl> {
  const stage = makeS06Crawl({
    budgetMs: 1_000_000,
    clock: { now: () => 0 },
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

  it('a dry run counts the registered pages and fetches nothing', async () => {
    const h = harness({}, CRAWL_NOW);
    await seedBodies(h.bucket);
    const { detail } = await crawlBodies(h, [CITY_COUNCIL], true);
    expect(detail).toContain('body_pages=2');
    expect(h.urls()).toEqual([]);
  });
});
