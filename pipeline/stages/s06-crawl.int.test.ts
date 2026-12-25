import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { zzTemplateOutput } from '../__fixtures__/s04/zz-template-output.ts';
import {
  CALENDAR_URL,
  CITY_KEY,
  CITY_SITE,
  COUNTY_KEY,
  COUNTY_SITE,
  CRAWL_NOW,
  ROSTER_URL,
  TREASURER,
  ZZ_CRAWL_ELECTIONS,
  ZZ_JURISDICTIONS,
  ZZ_OFFICES,
  ZZ_OFFICE_REFS,
  ZZ_TRACKS,
  crawlTemplate,
} from '../__fixtures__/s06/zz-crawl.ts';
import { html, htmlPage } from '../crawlers/discover.fixtures.ts';
import { readPageIndex } from '../crawlers/page-index.ts';
import { writeFindings } from '../extract/findings-file.ts';
import { fixtureFindingsFile } from '../extract/queue.fixtures.ts';
import { QueueEntrySchema } from '../extract/queue.ts';
import type { QueueEntry } from '../extract/queue.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from '../extract/stage6-files.ts';
import { promptVersionForEntry } from '../extract/unit-versions.ts';
import type { UnitRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { makeFetcher, removeStateDirs, robotsAnswer, TestClock } from '../lib/fetch/test-fakes.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { TemplateOutputSchema } from '../templates/output.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { makeS06Crawl } from './s06-crawl.ts';
import type { S06CrawlDeps } from './s06-crawl.ts';

beforeEach(async () => {
  await resetStorage();
});

afterAll(async () => {
  await removeStateDirs();
});

const county = (path: string) => new URL(path, COUNTY_SITE).href;
const city = (path: string) => new URL(path, CITY_SITE).href;

const SALARY_TEXT = 'The Sheriff receives an annual salary of 98,500 dollars.';

/** The county's site, the city's site, the calendar page and the roster page. */
function siteAnswers(
  homeLinks?: readonly (readonly [string, string])[],
): Record<string, FakeAnswer> {
  return {
    [COUNTY_SITE]: html(
      htmlPage(
        'Fixture County',
        homeLinks ?? [
          ['/salary', 'Salary schedule'],
          ['/candidate-filing', 'Candidate filing'],
          ['/clerk', 'Clerk to the Board'],
          ['/about', 'About the county'],
        ],
      ),
    ),
    [county('/salary')]: html(htmlPage('Salaries', [], `<p>${SALARY_TEXT}</p>`)),
    [county('/candidate-filing')]: html(
      htmlPage(
        'Candidate filing',
        [],
        '<p>Filing for the general election closes June 30, 2026.</p>',
      ),
    ),
    [county('/clerk')]: html(htmlPage('Clerk', [], '<p>The board meets on the first Monday.</p>')),
    [county('/about')]: html(htmlPage('About', [], '<p>Fixture County was formed long ago.</p>')),
    [CITY_SITE]: html(htmlPage('Fixture City', [['/council-compensation', 'Council pay']])),
    [city('/council-compensation')]: html(
      htmlPage('Council compensation', [], '<p>Council members receive 500 dollars a month.</p>'),
    ),
    [CALENDAR_URL]: html(
      htmlPage('Election calendar', [], '<p>The general election is on November 3, 2026.</p>'),
    ),
    [ROSTER_URL]: html(htmlPage('Officers', [], '<p>State Treasurer: Fixture Treasurer.</p>')),
  };
}

/** Writes rows as a complete output of `stage` for ZZ, through the runner. */
async function writeStageOutput(
  ctx: RunContext,
  stage: StageId,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
): Promise<void> {
  const module: StageModule = {
    id: stage,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
  expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
}

async function seed(bucket: DataBucket, jurisdictions = ZZ_JURISDICTIONS): Promise<void> {
  const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: CRAWL_NOW, runId: testRunId() });
  const template = TemplateOutputSchema.parse(crawlTemplate(await zzTemplateOutput()));
  await writeStageOutput(ctx, 's01-base', { jurisdictions });
  await writeStageOutput(ctx, 's03-templates', { template: [template] });
  await writeStageOutput(ctx, 's04-expand', {
    offices: ZZ_OFFICES,
    elections: ZZ_CRAWL_ELECTIONS,
    office_refs: ZZ_OFFICE_REFS,
  });
  await writeStageOutput(ctx, 's05-deadlines', { filing_tracks: ZZ_TRACKS });
}

const OPEN_DEPS: S06CrawlDeps = { budgetMs: 1_000_000, clock: { now: () => 0 }, dryRun: false };

async function crawl(
  bucket: DataBucket,
  fetcher: Fetcher,
  opts: { now?: Date; deps?: S06CrawlDeps; log?: ReturnType<typeof captureLogger>['log'] } = {},
): Promise<{ ctx: RunContext; detail: string }> {
  const ctx = fixtureContext({
    bucket,
    fetcher,
    now: opts.now ?? CRAWL_NOW,
    runId: testRunId(),
    ...(opts.log === undefined ? {} : { log: opts.log }),
  });
  const result = await runStage(makeS06Crawl(opts.deps ?? OPEN_DEPS), ctx, ['ZZ'], {
    dryRun: opts.deps?.dryRun ?? false,
  });
  expect(result.exitCode).toBe(0);
  const meta = await readStageMeta(bucket, 's06-crawl', 'ZZ');
  return { ctx, detail: meta?.checks.find((c) => c.name === 'crawl')?.detail ?? '' };
}

async function keys(bucket: DataBucket, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) {
    out.push(info.key);
  }
  return out.sort();
}

async function incoming(bucket: DataBucket): Promise<QueueEntry[]> {
  const [key] = await keys(bucket, bucketKeys.aiQueueIncomingPrefix('ZZ'));
  const found = key === undefined ? null : await bucket.getStream(key);
  const out: QueueEntry[] = [];
  if (found !== null) {
    for await (const entry of readNdjsonGz(found.body, QueueEntrySchema)) {
      out.push(entry);
    }
  }
  return out;
}

async function units(bucket: DataBucket): Promise<UnitRow[]> {
  const out: UnitRow[] = [];
  for await (const row of readStageRows(
    bucket,
    's06-crawl',
    'ZZ',
    S06_CRAWL_FILES.units,
    UnitRowSchema,
  )) {
    out.push(row);
  }
  return out;
}

function detailValue(detail: string, name: string): number {
  const match = new RegExp(`(?:^| )${name}=(\\d+)`).exec(detail);
  return match === null ? Number.NaN : Number(match[1]);
}

describe('stage 6 crawl', () => {
  it('writes the page index, the units and one incoming file, never the queue', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    const fetcher = fakeFetcher(bucket, siteAnswers());
    const { detail } = await crawl(bucket, fetcher);
    const all = await keys(bucket);
    expect(all).toContain('pipeline-state/pages/ZZ.ndjson.gz');
    expect(all).toContain('stage-out/s06-crawl/ZZ/units.ndjson.gz');
    expect(await keys(bucket, bucketKeys.aiQueueIncomingPrefix('ZZ'))).toHaveLength(1);
    expect(all).not.toContain(bucketKeys.aiQueue());
    expect(detailValue(detail, 'jurisdictions')).toBe(4);
    expect(detailValue(detail, 'crawled')).toBe(2);
    expect(detailValue(detail, 'no_offices')).toBe(1);
    expect(detailValue(detail, 'calendar')).toBe(1);
    expect(detailValue(detail, 'roster')).toBe(1);
    // The village has no office, so its site is never requested.
    expect(fetcher.requests.some((req) => req.url.includes('fixturevillage'))).toBe(false);
    const index = await readPageIndex(bucket, 'ZZ');
    expect(index.get(county('/salary'))).toMatchObject({ selected: true, reason: 'keyword:2' });
    expect(index.get(county('/candidate-filing'))).toMatchObject({
      selected: true,
      reason: 'notice:6',
    });
    expect(index.get(county('/about'))).toMatchObject({ selected: false, reason: 'not_selected' });
    expect(index.get(CALENDAR_URL)).toMatchObject({
      selected: true,
      reason: 'calendar_page',
      jurisdiction_key: 'state:ZZ',
    });
    const unitRows = await units(bucket);
    const entries = await incoming(bucket);
    expect(new Set(entries.map((e) => e.text_sha256))).toEqual(
      new Set(unitRows.map((u) => u.unit_sha256)),
    );
    // The notice page also carries the county's contests.
    const notice = entries.find((e) => e.url === county('/candidate-filing'));
    expect(notice?.refs.map((r) => r.kind)).toEqual(['office', 'office', 'contest', 'contest']);
    expect(notice?.refs.at(-2)?.key).toBe(
      `contest|2026-11-03|general|independent|jur:${COUNTY_KEY}`,
    );
  });

  it('calendar pages carry contest refs and date fields only; roster pages carry the statewide offices', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    await crawl(bucket, fakeFetcher(bucket, siteAnswers()));
    const entries = await incoming(bucket);
    const calendar = entries.find((e) => e.url === CALENDAR_URL);
    expect(calendar?.refs).toEqual([
      {
        ref: 'c1',
        kind: 'contest',
        key: 'contest|2026-11-03|general|independent|state',
        label: '2026-11-03 general, independent filers',
      },
      {
        ref: 'c2',
        kind: 'contest',
        key: 'contest|2026-11-03|general|write_in|state',
        label: '2026-11-03 general, write_in filers',
      },
    ]);
    expect(calendar?.fields).toEqual([
      'election_date',
      'filing_opens',
      'filing_closes',
      'filing_closes_time',
    ]);
    expect(calendar?.jurisdiction_keys).toEqual(['state:ZZ']);
    const roster = entries.find((e) => e.url === ROSTER_URL);
    expect(roster?.refs).toEqual([
      {
        ref: 'o1',
        kind: 'office',
        key: TREASURER,
        label: 'State Treasurer, Fixture State, 1 seat',
      },
    ]);
    expect(roster?.fields).toHaveLength(23);
    expect(roster?.fields).toContain('vacant_seats');
    expect(roster?.fields).toContain('holder_seat');
    expect(roster?.fields).toContain('holder_term_end');
  });

  it('jurisdictions are crawled by urgency, then population', async () => {
    const { bucket } = await getTestBucket('data');
    // The city is the larger, but the county's filing window closes first.
    await seed(
      bucket,
      ZZ_JURISDICTIONS.map((j) => (j.source_key === CITY_KEY ? { ...j, population: 900_000 } : j)),
    );
    const fetcher = fakeFetcher(bucket, siteAnswers());
    await crawl(bucket, fetcher, { deps: { ...OPEN_DEPS, hostsInFlight: 1 } });
    expect(fetcher.requests[0]?.url).toBe(COUNTY_SITE);
    const firstCity = fetcher.requests.findIndex((req) => req.url.startsWith(CITY_SITE));
    const lastCounty = fetcher.requests
      .map((req) => req.url.startsWith(COUNTY_SITE))
      .lastIndexOf(true);
    expect(firstCity).toBeGreaterThan(lastCounty);
  });

  it('the budget stops the run and keeps unprocessed rows', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    await crawl(bucket, fakeFetcher(bucket, siteAnswers()));
    const before = await readPageIndex(bucket, 'ZZ');
    const cityRow = before.get(city('/council-compensation'));
    expect(cityRow?.selected).toBe(true);
    // The county's last page uses up the budget before the city walk begins.
    const fetcher = fakeFetcher(bucket, siteAnswers());
    const clock = {
      now: () => (fetcher.requests.some((r) => r.url === county('/about')) ? 10_000 : 0),
    };
    const { detail } = await crawl(bucket, fetcher, {
      now: new Date('2026-06-02T06:11:00.000Z'),
      deps: { budgetMs: 5_000, hostsInFlight: 1, clock, dryRun: false },
    });
    expect(detailValue(detail, 'over_budget')).toBe(1);
    expect(detailValue(detail, 'crawled')).toBe(1);
    expect(fetcher.requests.some((req) => req.url.startsWith(CITY_SITE))).toBe(false);
    const after = await readPageIndex(bucket, 'ZZ');
    expect(after.get(city('/council-compensation'))).toEqual(cityRow);
    expect(after.get(CITY_SITE)).toEqual(before.get(CITY_SITE));
    // The city's page is still selected, so its unit is rebuilt from the stored text.
    expect((await units(bucket)).some((u) => u.url === city('/council-compensation'))).toBe(true);
  });

  it('a second run with unchanged pages queues nothing new and refreshes checked_at', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    await crawl(bucket, fakeFetcher(bucket, siteAnswers()));
    // Each text's findings are recorded under the prompt version it is asked with now, as the
    // collect step records them, so no text is due for another pass (D-1017).
    for (const entry of await incoming(bucket)) {
      const file = fixtureFindingsFile(entry);
      const version = entry.pass === 'A' ? await promptVersionForEntry(bucket, entry) : null;
      await writeFindings(bucket, version === null ? file : { ...file, prompt_version: version });
    }
    const later = new Date('2026-06-08T06:11:00.000Z');
    const { detail } = await crawl(bucket, fakeFetcher(bucket, siteAnswers()), { now: later });
    expect(await incoming(bucket)).toEqual([]);
    expect(await keys(bucket, bucketKeys.aiQueueIncomingPrefix('ZZ'))).toHaveLength(1);
    expect(detailValue(detail, 'entries')).toBe(0);
    expect(detailValue(detail, 'rechecked')).toBe(detailValue(detail, 'units'));
    const row = (await readPageIndex(bucket, 'ZZ')).get(county('/salary'));
    expect(row?.checked_at).toBe(later.toISOString());
    expect(row?.selected).toBe(true);
  });

  it('a page that drops out of the top six is kept as not_selected', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    await crawl(bucket, fakeFetcher(bucket, siteAnswers()));
    const answers = siteAnswers([
      ['/candidate-filing', 'Candidate filing'],
      ['/clerk', 'Clerk to the Board'],
    ]);
    await crawl(bucket, fakeFetcher(bucket, answers), {
      now: new Date('2026-06-08T06:11:00.000Z'),
    });
    const row = (await readPageIndex(bucket, 'ZZ')).get(county('/salary'));
    expect(row).toMatchObject({
      selected: false,
      reason: 'not_selected',
      jurisdiction_key: COUNTY_KEY,
    });
    expect((await units(bucket)).some((u) => u.url === county('/salary'))).toBe(false);
  });

  it('over the real fetcher, requests go out at any hour, robots.txt first (D-882)', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    const answers = siteAnswers();
    // Wednesday 2026-11-18 15:00 UTC is 10:00 in America/New_York, a weekday business hour.
    const clock = new TestClock('2026-11-18T15:00:00.000Z');
    const { fetcher, transport } = await makeFetcher({
      clock,
      bucket,
      zoneForState: () => null,
      handler: (req, url) => {
        if (url.pathname === '/robots.txt') {
          return robotsAnswer(url);
        }
        const answer = answers[req.url];
        if (answer === undefined || 'kind' in answer) {
          return { status: 404, body: 'not found' };
        }
        return { status: 200, headers: { 'content-type': answer.contentType }, body: answer.body };
      },
    });
    const { detail } = await crawl(bucket, fetcher, {
      now: new Date(clock.now()),
      deps: { ...OPEN_DEPS, hostsInFlight: 1 },
    });
    // On that day only the city has a filing window ahead (2027-06-15), so its site comes first.
    expect(transport.requests[0]?.host).toBe('www.fixturecity.test');
    expect(transport.requests[1]?.url).toBe(CITY_SITE);
    expect(transport.requests[0]?.path).toBe('/robots.txt');
    expect(detailValue(detail, 'pages_fetched')).toBeGreaterThan(0);
    expect(detailValue(detail, 'selected')).toBeGreaterThan(0);
  });

  it('a dry run reads the inputs and fetches and writes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    await seed(bucket);
    const before = await keys(bucket);
    const fetcher = fakeFetcher(bucket, siteAnswers());
    const { log, lines } = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher, now: CRAWL_NOW, runId: testRunId(), log });
    const result = await runStage(makeS06Crawl({ ...OPEN_DEPS, dryRun: true }), ctx, ['ZZ'], {
      dryRun: true,
    });
    expect(result.exitCode).toBe(0);
    expect(fetcher.requests).toEqual([]);
    expect(await keys(bucket)).toEqual(before);
    const dry = lines.map((l) => l.parsed).filter((p) => p.event === 'crawl.dry_run');
    expect(dry).toHaveLength(1);
    expect(dry[0]).toMatchObject({
      state: 'ZZ',
      jurisdictions: 4,
      crawlable: 2,
      noOffices: 1,
      calendarPages: 1,
      rosterPages: 1,
    });
  });
});
