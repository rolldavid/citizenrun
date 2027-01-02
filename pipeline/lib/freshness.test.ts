import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { crawlIndexKey } from '../crawl/daily.ts';
import { writeAttempts } from '../filings/state-files.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { DataBucket } from './bucket.ts';
import { bucketKeys } from './bucket.ts';
import type { Schedule, SourceEntry } from './data-files.ts';
import {
  ALL_READBACK_TABLES,
  EXTENDED_READBACK_TABLES,
  FreshnessReportSchema,
  TOP_STALE_FAMILIES_LIMIT,
  collectFetchEvidence,
  evaluateScopeFreshness,
  formatTopStaleFamilyLines,
  freshnessRow,
  isSourceWindowOpen,
  notePolls,
  openWindowStates,
  resolveSourceTimestamps,
  runFreshness,
  scheduleBelowTarget,
  sourceStatus,
  staleFieldCounts,
  topStaleFamilies,
} from './freshness.ts';
import type { FamilyRow, FetchEvidence } from './freshness.ts';
import { encodeNdjsonGz } from './ndjson.ts';
import { StageMetaSchema } from './runner.ts';
import type { StageId } from './runner.ts';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const ago = (hours: number): string => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const daysAgo = (days: number): string => ago(days * 24);

const DAILY_JOB: Schedule = { workflow: 'pipeline-base.yml', job: 'known', cron: '41 5 * * *' };
const HOURLY_JOB: Schedule = {
  workflow: 'pipeline-filings.yml',
  job: 'filings',
  cron: '29 * * * *',
};
const INTRADAY_JOB: Schedule = {
  workflow: 'pipeline-records-daily.yml',
  job: 'congress',
  cron: '23 1,7,13,19 * * *',
};
const YEARLY_JOB: Schedule = { workflow: 'pipeline-base.yml', job: 'base', cron: '23 6 20 10 *' };

type Entry = Pick<SourceEntry, 'cadence' | 'schedule' | 'publication'>;

/** Writes one complete stage output: each file's rows, then `_meta.json` with its datasets. */
async function writeOutput(
  bucket: DataBucket,
  stage: StageId,
  state: string,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
  extra: {
    datasets?: Record<
      string,
      { edition: string; downloaded_on: string; source_url: string; confirmed_on?: string }
    >;
  } = {},
): Promise<void> {
  const entries = [];
  for (const [name, rows] of Object.entries(files)) {
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(
      bucketKeys.stageOut(stage, state, `${name}.ndjson.gz`),
      bytes,
      'application/gzip',
    );
    entries.push({
      name,
      rows: rows.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  await bucket.putJson(
    bucketKeys.stageMeta(stage, state),
    {
      stage,
      state,
      run_id: 'fixture-run',
      started_at: '2027-03-10T05:00:00.000Z',
      finished_at: '2027-03-10T05:30:00.000Z',
      git_sha: null,
      files: entries,
      checks: [],
      datasets: extra.datasets ?? {},
    },
    StageMetaSchema,
  );
}

function meta(sourceUrl: string, checkedAt: string) {
  return {
    source_url: sourceUrl,
    quote: 'Fixture quote.',
    confidence: 'medium',
    checked_at: checkedAt,
  };
}

describe('sourceStatus', () => {
  it('daily source within 30 hours is fresh', () => {
    const entry: Entry = { cadence: 'daily', schedule: DAILY_JOB };
    expect(sourceStatus(entry, ago(29), NOW, false)).toBe('fresh');
    expect(sourceStatus(entry, ago(31), NOW, false)).toBe('stale');
    // A date at 00:00 UTC yesterday is within 30 hours until 06:00 UTC today.
    expect(
      sourceStatus(entry, '2027-03-09T00:00:00.000Z', new Date('2027-03-10T05:59:00.000Z'), false),
    ).toBe('fresh');
    expect(
      sourceStatus(entry, '2027-03-09T00:00:00.000Z', new Date('2027-03-10T06:01:00.000Z'), false),
    ).toBe('stale');
  });

  it('hourly in an open window', () => {
    const entry: Entry = { cadence: 'hourly_in_filing_window', schedule: HOURLY_JOB };
    expect(sourceStatus(entry, ago(3), NOW, true)).toBe('stale');
    expect(sourceStatus(entry, ago(1.5), NOW, true)).toBe('fresh');
    expect(sourceStatus(entry, ago(3), NOW, false)).toBe('fresh');
  });

  it('rejects implausible future timestamps (never returns fresh) and unifies open-window vs closed-window evaluation for a 3-hour-old observation', () => {
    const entry: Entry = { cadence: 'hourly_in_filing_window', schedule: HOURLY_JOB };
    const threeHoursAgo = new Date(NOW.getTime() - 3 * 3_600_000).toISOString();
    expect(sourceStatus(entry, threeHoursAgo, NOW, true)).toBe('stale');
    expect(sourceStatus(entry, threeHoursAgo, NOW, false)).toBe('fresh');

    const futureOneMinute = new Date(NOW.getTime() + 60_000).toISOString();
    const futureOneDay = new Date(NOW.getTime() + 24 * 3_600_000).toISOString();
    expect(sourceStatus(entry, futureOneMinute, NOW, false)).toBe('future_timestamp');
    expect(sourceStatus(entry, futureOneDay, NOW, true)).toBe('future_timestamp');
    expect(
      sourceStatus({ cadence: 'daily', schedule: DAILY_JOB }, futureOneMinute, NOW, false),
    ).toBe('future_timestamp');
    expect(sourceStatus({ cadence: 'daily', schedule: DAILY_JOB }, 'not-a-date', NOW, false)).toBe(
      'stale',
    );

    // Future checked_at on field families also fails freshness rather than counting current.
    const futureField = freshnessRow('officeholders', 'ZZ', {
      field_meta: {
        since: { checked_at: futureOneDay, source_url: 'https://example.invalid/roster' },
      },
    });
    expect(staleFieldCounts([futureField], NOW, { windowOpenStates: new Set() })).toEqual([
      {
        state: 'ZZ',
        family: 'holders',
        fields: 1,
        past_target: 1,
        oldest_checked_at: futureOneDay,
      },
    ]);
  });

  it('uses the unified jurisdiction-aware filing window clock (respecting season windows, lead, and grace)', async () => {
    // On 2027-01-11 (inside KY post-close grace & follow-up in season-2027.yaml), KY is open in
    // the shared clock even when stage 5 outputs are empty.
    const bucket = createMemoryBucket();
    const jan11 = new Date('2027-01-11T15:00:00.000Z');
    const openStates = await openWindowStates(filingsRunContext({ bucket, now: jan11 }), jan11);
    expect(openStates.has('KY')).toBe(true);

    // County-scoped source checks its county jurisdiction rather than another county's open window.
    const clock = {
      open: { states: new Set<string>(), jurisdictions: new Set<string>(['county:48141']) },
      openStates: new Set<string>(['TX']),
    };
    expect(
      isSourceWindowOpen({ id: 'tx-el-paso', state: 'TX', county_geoid: '48141' }, [], clock),
    ).toBe(true);
    expect(
      isSourceWindowOpen({ id: 'tx-travis', state: 'TX', county_geoid: '48453' }, [], clock),
    ).toBe(false);
  });

  it('intraday: fetched 6 hours ago is fresh, 8 hours ago stale', () => {
    const entry: Entry = { cadence: 'intraday', schedule: INTRADAY_JOB };
    expect(sourceStatus(entry, ago(6), NOW, false)).toBe('fresh');
    expect(sourceStatus(entry, ago(8), NOW, false)).toBe('stale');
  });

  it('intraday needs a poll at least every 7 hours of the day', () => {
    expect(scheduleBelowTarget({ cadence: 'intraday', schedule: INTRADAY_JOB })).toBe(false);
    // Once a day, or a gap of 8 hours round midnight, is below the target.
    expect(scheduleBelowTarget({ cadence: 'intraday', schedule: DAILY_JOB })).toBe(true);
    expect(
      scheduleBelowTarget({
        cadence: 'intraday',
        schedule: { ...INTRADAY_JOB, cron: '23 2,10,18 * * *' },
      }),
    ).toBe(true);
    // Four six-hour slots (01:23, 07:23, 13:23, 19:23) meet it, and so does a daily cadence.
    expect(scheduleBelowTarget({ cadence: 'daily', schedule: INTRADAY_JOB })).toBe(false);
  });

  it('a records poll is the last fetch of its source', async () => {
    const bucket = createMemoryBucket();
    const polled = filingsRunContext({ bucket, now: new Date(ago(2)) });
    await notePolls(polled, ['house-clerk-votes']);
    const ctx = filingsRunContext({ bucket, now: NOW });
    const result = await runFreshness(ctx, {
      check: true,
      sources: ['house-clerk-votes'],
      states: 'all',
      out: null,
    });
    expect(result.report.sources).toEqual([
      expect.objectContaining({ id: 'house-clerk-votes', last_fetch: ago(2), status: 'fresh' }),
    ]);
  });

  it('on publication', () => {
    const entry: Entry = {
      cadence: 'on_publication',
      schedule: YEARLY_JOB,
      publication: { name: 'Fixture release', every_days: 400 },
    };
    expect(sourceStatus(entry, daysAgo(420), NOW, false)).toBe('fresh');
    expect(sourceStatus(entry, daysAgo(431), NOW, false)).toBe('stale');
  });

  it('a weekly schedule below a daily cadence', () => {
    const weekly: Entry = { cadence: 'daily', schedule: { ...DAILY_JOB, cron: '41 5 * * 1' } };
    expect(sourceStatus(weekly, ago(1), NOW, false)).toBe('schedule_below_target');
    // A daily cron whose job reaches each state once a week is below a daily cadence too.
    const crawl: Entry = {
      cadence: 'daily',
      schedule: { workflow: 'pipeline-crawl.yml', job: 'crawl', cron: '11 6 * * *' },
    };
    expect(scheduleBelowTarget(crawl)).toBe(true);
    // A daily cron is below an hourly cadence and meets a weekly one.
    expect(scheduleBelowTarget({ cadence: 'hourly_in_filing_window', schedule: DAILY_JOB })).toBe(
      true,
    );
    expect(scheduleBelowTarget({ cadence: 'weekly', schedule: DAILY_JOB })).toBe(false);
    expect(scheduleBelowTarget({ cadence: 'yearly', schedule: YEARLY_JOB })).toBe(false);
    expect(scheduleBelowTarget({ cadence: 'monthly', schedule: YEARLY_JOB })).toBe(true);
    // The money job reads its finance states every day (D-945): a daily source on it meets target.
    const money: Entry = {
      cadence: 'daily',
      schedule: { workflow: 'pipeline-results.yml', job: 'money', cron: '37 * * * *' },
    };
    expect(scheduleBelowTarget(money)).toBe(false);
  });

  it('never fetched', () => {
    expect(sourceStatus({ cadence: 'daily', schedule: DAILY_JOB }, null, NOW, false)).toBe(
      'never_fetched',
    );
  });

  it('unscheduled never fails', async () => {
    expect(
      sourceStatus({ cadence: 'daily', schedule: { none: 'Nothing yet.' } }, null, NOW, false),
    ).toBe('unscheduled');
    expect(
      sourceStatus({ cadence: 'yearly', schedule: { by_hand: 'Seeded.' } }, ago(1), NOW, false),
    ).toBe('unscheduled');
    const ctx = filingsRunContext({ bucket: createMemoryBucket(), now: NOW });
    // voteview-rollcalls is read by a pipeline whose workflow is not yet in place (schedule.none).
    const result = await runFreshness(ctx, {
      check: true,
      sources: ['voteview-rollcalls'],
      states: 'all',
      out: null,
    });
    expect(result.report.sources).toEqual([
      expect.objectContaining({ id: 'voteview-rollcalls', status: 'unscheduled' }),
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual(['unscheduled: voteview-rollcalls (daily)']);
  });
});

describe('field families', () => {
  it('field families', () => {
    const rows = [
      freshnessRow('officeholders', 'ZZ', {
        field_meta: { since: { checked_at: ago(25), source_url: 'https://example.test/terms' } },
      }),
      freshnessRow('results', 'ZZ', {
        checked_at: daysAgo(3 * 365),
        certified: true,
        election_date: '2024-11-05',
        source_url: 'https://example.test/results',
      }),
      freshnessRow('results', 'ZZ', {
        checked_at: daysAgo(2),
        certified: false,
        election_date: '2027-02-18',
        source_url: 'https://example.test/results',
      }),
      freshnessRow('offices', 'ZZ', {
        field_meta: {
          pay_annual_cents: { checked_at: ago(2), source_url: 'https://example.test/pay' },
        },
      }),
    ];
    expect(staleFieldCounts(rows, NOW, { windowOpenStates: new Set() })).toEqual([
      { state: 'ZZ', family: 'holders', fields: 1, past_target: 1, oldest_checked_at: ago(25) },
      {
        state: 'ZZ',
        family: 'official_pages',
        fields: 1,
        past_target: 0,
        oldest_checked_at: ago(2),
      },
      {
        state: 'ZZ',
        family: 'results',
        fields: 2,
        past_target: 1,
        oldest_checked_at: daysAgo(3 * 365),
      },
    ]);
  });

  it('a filing track counts its row-level proof as the closing date', () => {
    const row = freshnessRow('filing_tracks', 'ZZ', {
      checked_at: ago(30),
      source_url: 'https://example.test/calendar',
      field_meta: { fee_cents: { checked_at: ago(1), source_url: 'https://example.test/fees' } },
    });
    expect(Object.keys(row.fieldMeta).sort()).toEqual(['closes_on', 'fee_cents']);
    expect(staleFieldCounts([row], NOW, { windowOpenStates: new Set() })).toEqual([
      {
        state: 'ZZ',
        family: 'official_pages',
        fields: 2,
        past_target: 1,
        oldest_checked_at: ago(30),
      },
    ]);
  });

  it('source filter', async () => {
    const bucket = createMemoryBucket();
    await writeOutput(bucket, 's02-known', 'ZZ', {
      offices: [
        {
          source_key: 'zz-office',
          field_meta: { seats: meta('https://www.example.test/statute', ago(30)) },
        },
      ],
      officeholders: [
        {
          source_key: 'zz-office|fixture-person',
          field_meta: {
            since: meta(
              'https://unitedstates.github.io/congress-legislators/legislators-current.yaml',
              ago(30),
            ),
          },
        },
      ],
      people: [
        {
          source_key: 'fixture-person',
          origin: { datasets: ['congress-legislators'] },
          party: 'democratic',
        },
      ],
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    const named = await runFreshness(ctx, {
      check: true,
      sources: ['congress-legislators'],
      states: 'all',
      out: null,
    });
    expect(named.report.families).toEqual([
      { state: 'ZZ', family: 'holders', fields: 1, past_target: 1, oldest_checked_at: ago(30) },
    ]);
    expect(named.exitCode).toBe(1);
    expect(named.lines).toContain('past target: ZZ holders 1 of 1 fields (oldest ' + ago(30) + ')');
    const all = await runFreshness(ctx, { check: false, sources: null, states: ['ZZ'], out: null });
    expect(all.report.families.map((row) => [row.family, row.fields])).toEqual([
      ['holders', 1],
      ['official_pages', 1],
    ]);
    expect(all.exitCode).toBe(0);
    // A state not asked for is not read.
    const none = await runFreshness(ctx, {
      check: false,
      sources: null,
      states: ['NC'],
      out: null,
    });
    expect(none.report.families).toEqual([]);
    expect(FreshnessReportSchema.parse(none.report)).toEqual(none.report);
  });

  it('a revalidation counts as the last fetch of a dataset', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const people = {
      edition: 'f'.repeat(40),
      downloaded_on: '2027-03-01',
      source_url: 'https://api.github.com/repos/openstates/people/tarball/main',
    };
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['openstates-people'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    // Downloaded nine days ago and never confirmed since: stale for a daily cadence.
    await writeOutput(bucket, 's02-known', 'ZZ', {}, { datasets: { 'openstates-people': people } });
    expect(await statusOf()).toEqual([['openstates-people', '2027-03-01T00:00:00.000Z', 'stale']]);
    // Confirmed unchanged today (HTTP 304 on the same commit): the later of the two dates counts.
    await writeOutput(
      bucket,
      's02-known',
      'ZZ',
      {},
      { datasets: { 'openstates-people': { ...people, confirmed_on: '2027-03-10' } } },
    );
    expect(await statusOf()).toEqual([['openstates-people', '2027-03-10T00:00:00.000Z', 'fresh']]);
    // A confirmation older than the download never moves the last fetch back.
    await writeOutput(
      bucket,
      's02-known',
      'ZZ',
      {},
      {
        datasets: {
          'openstates-people': {
            ...people,
            downloaded_on: '2027-03-10',
            confirmed_on: '2027-03-01',
          },
        },
      },
    );
    expect(await statusOf()).toEqual([['openstates-people', '2027-03-10T00:00:00.000Z', 'fresh']]);
  });

  it('a not-modified answer to a conditional request counts as the last fetch of a list', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['nc-sbe'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    // The last stored copy is four days old: stale for a list outside its filing window.
    await bucket.putBytes(
      `raw/filings/NC/${daysAgo(4).slice(0, 10)}/nc-sbe/080000Z.zip`,
      new Uint8Array([1]),
      'application/zip',
    );
    expect((await statusOf())[0]?.[2]).toBe('stale');
    // Asked again an hour ago and answered 304: the attempt is the last fetch.
    await writeAttempts(bucket, {
      'nc-sbe': { state: 'NC', attempted_at: ago(1), outcome: 'not_modified' },
    });
    expect(await statusOf()).toEqual([['nc-sbe', ago(1), 'fresh']]);
    // A failed attempt is no fetch.
    await writeAttempts(bucket, {
      'nc-sbe': { state: 'NC', attempted_at: ago(1), outcome: 'none' },
    });
    expect((await statusOf())[0]?.[2]).toBe('stale');
  });

  it("the local bodies stage's datasets count as the last fetch of legistar", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['legistar'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    expect(await statusOf()).toEqual([['legistar', null, 'never_fetched']]);
    await writeOutput(
      bucket,
      's09-local',
      'ZZ',
      {},
      {
        datasets: {
          legistar: {
            edition: '2027-03-10',
            downloaded_on: '2027-03-10',
            source_url: 'https://webapi.legistar.com/',
          },
        },
      },
    );
    expect(await statusOf()).toEqual([['legistar', '2027-03-10T00:00:00.000Z', 'fresh']]);
  });

  it('a local bodies run that read Wikidata counts as the last fetch of wikimedia-commons', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['wikimedia-commons'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    // A run whose Wikidata step did not run checked no photo.
    await writeOutput(bucket, 's09-local', 'ZZ', {});
    expect(await statusOf()).toEqual([['wikimedia-commons', null, 'never_fetched']]);
    await writeOutput(
      bucket,
      's09-local',
      'ZZ',
      {},
      {
        datasets: {
          wikidata: {
            edition: '2027-03-10',
            downloaded_on: '2027-03-10',
            source_url: 'https://query.wikidata.org/sparql',
          },
        },
      },
    );
    expect(await statusOf()).toEqual([['wikimedia-commons', '2027-03-10T05:30:00.000Z', 'fresh']]);
  });

  it("the registration stage's datasets count as the last fetch of their source", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    await writeOutput(
      bucket,
      's07-registration',
      'ZZ',
      {},
      {
        datasets: {
          'eavs-2024': {
            edition: 'e'.repeat(40),
            downloaded_on: '2027-03-01',
            source_url: 'https://example.test/fixture-eavs.zip',
          },
        },
      },
    );
    const result = await runFreshness(ctx, {
      check: false,
      sources: ['eavs-2024'],
      states: 'all',
      out: null,
    });
    expect(result.report.sources.map((row) => [row.id, row.last_fetch])).toEqual([
      ['eavs-2024', '2027-03-01T00:00:00.000Z'],
    ]);
  });

  it("the records documents stage's datasets count as the last fetch of their source", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: false,
        sources: ['house-fd'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch]);
    };
    expect(await statusOf()).toEqual([['house-fd', null]]);
    await writeOutput(
      bucket,
      's13-records-documents',
      'US',
      {},
      {
        datasets: {
          'house-fd': {
            edition: 'f'.repeat(64),
            downloaded_on: '2027-03-09',
            source_url: 'https://example.test/fixture-fd.zip',
          },
        },
      },
    );
    expect(await statusOf()).toEqual([['house-fd', '2027-03-09T00:00:00.000Z']]);
  });

  it("the daily crawl's page index is the last fetch of crawl-daily", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['crawl-daily'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    expect(await statusOf()).toEqual([['crawl-daily', null, 'never_fetched']]);
    const page = (url: string, checkedAt: string | null) => ({
      url,
      host: 'www.example.gov',
      site_key: 'fixture-site',
      state: 'NC',
      category: 'unit',
      page_kind: 'site',
      etag: null,
      last_modified: null,
      change_sha256: null,
      text_sha256: null,
      checked_at: checkedAt,
      last_changed_at: null,
      consecutive_failures: 0,
      last_status: checkedAt === null ? null : 200,
    });
    // The newest checked_at of any shard counts; a page never checked adds nothing.
    await bucket.putBytes(
      crawlIndexKey('NC-0'),
      encodeNdjsonGz([
        page('https://www.example.gov/', daysAgo(3)),
        page('https://www.example.gov/a', null),
      ]),
      'application/gzip',
    );
    expect(await statusOf()).toEqual([['crawl-daily', daysAgo(3), 'stale']]);
    await bucket.putBytes(
      crawlIndexKey('NC-1'),
      encodeNdjsonGz([page('https://www.example.gov/b', ago(2))]),
      'application/gzip',
    );
    expect(await statusOf()).toEqual([['crawl-daily', ago(2), 'fresh']]);
  });

  it("the pay stage's register editions and statute page checks are fetches", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['fl-edr-county-salaries', 'fl-statutes'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    expect(await statusOf()).toEqual([
      ['fl-edr-county-salaries', null, 'never_fetched'],
      ['fl-statutes', null, 'never_fetched'],
    ]);
    await writeOutput(
      bucket,
      's03-pay',
      'FL',
      {
        statute_pages: [
          {
            url: 'https://www.flsenate.gov/Laws/Statutes/2025/145.031',
            etag: null,
            last_modified: null,
            text_sha256: null,
            checked_at: ago(3),
          },
        ],
      },
      {
        datasets: {
          'fl-edr-county-salaries': {
            edition: '2026',
            downloaded_on: '2027-03-09',
            source_url: 'https://example.test/fixture-county-salaries.pdf',
          },
        },
      },
    );
    expect(await statusOf()).toEqual([
      ['fl-edr-county-salaries', '2027-03-09T00:00:00.000Z', 'fresh'],
      ['fl-statutes', ago(3), 'fresh'],
    ]);
  });

  it("the pay and local bodies stages' _meta.json datasets are fetch evidence", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const PAYROLL = 'socrata-pay-datacambridgemagov-ixg8-tyau';
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: [PAYROLL, 'legistar', 'wikimedia-commons'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    expect(await statusOf()).toEqual([
      ['legistar', null, 'never_fetched'],
      ['wikimedia-commons', null, 'never_fetched'],
      [PAYROLL, null, 'never_fetched'],
    ]);
    // Each dataset is named by one stage's _meta.json only, so only that stage's meta proves it.
    await writeOutput(
      bucket,
      's03-pay',
      'MA',
      {},
      {
        datasets: {
          [PAYROLL]: {
            edition: '2027',
            downloaded_on: '2027-03-09',
            source_url: 'https://example.test/fixture-payroll.json',
          },
        },
      },
    );
    await writeOutput(
      bucket,
      's09-local',
      'MA',
      {},
      {
        datasets: {
          legistar: {
            edition: '2027-03-08',
            downloaded_on: '2027-03-08',
            source_url: 'https://example.test/fixture-legistar',
          },
          wikidata: {
            edition: '2027-03-10',
            downloaded_on: '2027-03-10',
            source_url: 'https://example.test/fixture-sparql',
          },
        },
      },
    );
    const evidence = await collectFetchEvidence(ctx);
    expect(evidence.datasets.get(PAYROLL)).toBe('2027-03-09T00:00:00.000Z');
    expect(evidence.datasets.get('legistar')).toBe('2027-03-08T00:00:00.000Z');
    expect(evidence.localPhotos).toBe('2027-03-10T05:30:00.000Z');
    expect(await statusOf()).toEqual([
      ['legistar', '2027-03-08T00:00:00.000Z', 'stale'],
      ['wikimedia-commons', '2027-03-10T05:30:00.000Z', 'fresh'],
      [PAYROLL, '2027-03-09T00:00:00.000Z', 'fresh'],
    ]);
  });

  it("the finance reports stage's page checks and the campaign links run are fetches", async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const statusOf = async () => {
      const result = await runFreshness(ctx, {
        check: true,
        sources: ['fec-reporting-dates', 'campaign-links'],
        states: 'all',
        out: null,
      });
      return result.report.sources.map((row) => [row.id, row.last_fetch, row.status]);
    };
    expect(await statusOf()).toEqual([
      ['fec-reporting-dates', null, 'never_fetched'],
      ['campaign-links', null, 'never_fetched'],
    ]);
    const page = (url: string, checkedAt: string) => ({
      url,
      etag: null,
      last_modified: null,
      sha256: null,
      changed: null,
      checked_at: checkedAt,
    });
    await writeOutput(bucket, 's05-finance-reports', 'NC', {
      pages: [
        page(
          'https://www.fec.gov/help-candidates-and-committees/dates-and-deadlines/2026-reporting-dates/2026-quarterly-filers/',
          daysAgo(3),
        ),
      ],
    });
    await writeOutput(bucket, 's05-finance-reports', 'VA', {
      pages: [
        page(
          'https://www.fec.gov/help-candidates-and-committees/dates-and-deadlines/2026-reporting-dates/pre-and-post-general-reports-2026/',
          ago(4),
        ),
      ],
    });
    // A run's _meta.json finished_at (2027-03-10T05:30Z) is the campaign links' last fetch.
    await writeOutput(bucket, 's08-campaign-links', 'NC', { campaign_links: [] });
    expect(await statusOf()).toEqual([
      ['fec-reporting-dates', ago(4), 'fresh'],
      ['campaign-links', '2027-03-10T05:30:00.000Z', 'fresh'],
    ]);
  });

  it('a source not in the register is refused', async () => {
    const ctx = filingsRunContext({ bucket: createMemoryBucket(), now: NOW });
    await expect(
      runFreshness(ctx, { check: false, sources: ['not-a-source'], states: 'all', out: null }),
    ).rejects.toThrow(/not a read source/);
  });

  it('a source recorded with no adapter is checked for its record only', async () => {
    const ctx = filingsRunContext({ bucket: createMemoryBucket(), now: NOW });
    const result = await runFreshness(ctx, {
      check: true,
      sources: ['co-tracer'],
      states: 'all',
      out: null,
    });
    expect(result.report.sources).toEqual([]);
    expect(result.lines).toEqual(['recorded only: co-tracer (adapter none, no_list)']);
    expect(result.exitCode).toBe(0);
  });
});

describe('top stale state and family summary', () => {
  it('returns the 20 largest stale state and family rows ordered deterministically and formats them', () => {
    const rows: FamilyRow[] = [];
    const states = [
      'AL',
      'AK',
      'AZ',
      'AR',
      'CA',
      'CO',
      'CT',
      'DE',
      'FL',
      'GA',
      'HI',
      'ID',
      'IL',
      'IN',
      'IA',
      'KS',
      'KY',
      'LA',
      'ME',
      'MD',
      'MA',
      'MI',
      'MN',
      'MS',
      'MO',
    ];
    states.forEach((state, i) => {
      rows.push({
        state,
        family: 'official_pages',
        fields: 1000 + i,
        past_target: i * 10,
        oldest_checked_at: i === 0 ? null : ago(30 + i),
      });
    });
    // Tie on past_target with larger fields count should rank first.
    rows.push({
      state: 'TX',
      family: 'holders',
      fields: 5000,
      past_target: 240,
      oldest_checked_at: ago(48),
    });

    const top = topStaleFamilies(rows);
    expect(top).toHaveLength(TOP_STALE_FAMILIES_LIMIT);
    // AL had past_target === 0 so it is excluded.
    expect(top.some((r) => r.state === 'AL')).toBe(false);
    // TX (240 past, 5000 fields) beats MO (240 past, 1024 fields).
    expect(top[0]).toMatchObject({ state: 'TX', family: 'holders', past_target: 240 });
    expect(top[1]).toMatchObject({ state: 'MO', family: 'official_pages', past_target: 240 });
    expect(top[19]?.past_target).toBe(60);

    const formatted = formatTopStaleFamilyLines(rows, 2);
    expect(formatted).toEqual([
      `top stale #1: TX holders 240/5000 past target (oldest ${ago(48)})`,
      `top stale #2: MO official_pages 240/1024 past target (oldest ${ago(54)})`,
    ]);
    expect(topStaleFamilies(rows, 0)).toEqual([]);
  });

  it('logs freshness.top_stale_families during runFreshness for daily ops visibility', async () => {
    const bucket = createMemoryBucket();
    await writeOutput(bucket, 's02-known', 'ZZ', {
      offices: [
        {
          source_key: 'zz-office',
          field_meta: {
            seats: meta('https://www.example.test/statute', ago(30)),
            term_years: meta('https://www.example.test/statute', ago(30)),
          },
        },
      ],
      officeholders: [
        {
          source_key: 'zz-office|fixture-person',
          field_meta: {
            since: meta('https://www.example.test/roster', ago(30)),
          },
        },
      ],
    });
    const { log, lines } = captureLogger();
    const ctx = filingsRunContext({ bucket, now: NOW, log });
    await runFreshness(ctx, { check: false, sources: null, states: ['ZZ'], out: null });

    const summaryEvent = lines.find((line) => line.parsed.event === 'freshness.top_stale_families');
    expect(summaryEvent).toBeDefined();
    expect(summaryEvent?.parsed).toMatchObject({
      limit: 20,
      count: 2,
      totalPastTarget: 3,
      rows: [
        { state: 'ZZ', family: 'official_pages', past_target: 2, fields: 2 },
        { state: 'ZZ', family: 'holders', past_target: 1, fields: 1 },
      ],
    });
  });

  it('keeps host and people reachability diagnostics separate so one fresh page or people run cannot refresh a whole board or photo source', () => {
    const emptyMaps: FetchEvidence = {
      datasets: new Map(),
      snapshots: new Map(),
      hosts: new Map([['town.example.invalid', ago(1)]]),
      people: ago(1),
      localPhotos: null,
      crawl: ago(1),
      campaignLinks: null,
    };

    // Photo source with fresh people-stage heartbeat but empty per-ID maps -> diagnostic reachable, NEVER fresh!
    const photoVerdict = evaluateScopeFreshness({
      entry: {
        id: 'synthetic-photo-source',
        kind: 'photo_source',
        url: 'https://photos.example.invalid/portraits',
        cadence: 'monthly',
        schedule: DAILY_JOB,
      },
      evidence: emptyMaps,
      now: NOW,
      windowOpen: false,
    });
    expect(photoVerdict.diagnosticReachable).toBe(true);
    expect(photoVerdict.timestamps.reachability.peopleStageLastSeen).toBe(ago(1));
    expect(photoVerdict.timestamps.exactDocumentAt).toBeNull();
    expect(photoVerdict.timestamps.completeScopeAt).toBeNull();
    expect(photoVerdict.status).toBe('never_fetched');

    // Crawl host with 1 fresh page on the host but 2 stale/missing board pages -> incomplete_scope, never fresh!
    const boardVerdict = evaluateScopeFreshness({
      entry: {
        id: 'town-board-site',
        kind: 'crawl_host',
        url: 'https://town.example.invalid/board',
        cadence: 'daily',
        schedule: DAILY_JOB,
      },
      evidence: emptyMaps,
      now: NOW,
      windowOpen: false,
      scope: {
        requiredItems: ['seat-1', 'seat-2', 'seat-3'],
        observedItems: new Map([
          ['seat-1', ago(1)],
          ['seat-2', null],
          ['seat-3', ago(40)],
        ]),
        sourceEffectiveDate: '2027-03-01',
        comparableFieldEvidenceAt: ago(40),
        publishedAt: ago(2),
        servedAt: ago(2),
      },
    });
    expect(boardVerdict.diagnosticReachable).toBe(true);
    expect(boardVerdict.timestamps.reachability.hostLastSeen).toBe(ago(1));
    expect(boardVerdict.timestamps.completeScopeAt).toBeNull();
    expect(boardVerdict.timestamps.sourceEffectiveDate).toBe('2027-03-01');
    expect(boardVerdict.timestamps.comparableFieldEvidenceAt).toBe(ago(40));
    expect(boardVerdict.timestamps.publishedAt).toBe(ago(2));
    expect(boardVerdict.timestamps.servedAt).toBe(ago(2));
    expect(boardVerdict.status).toBe('incomplete_scope');

    // Once all 3 required board items are observed, completeScopeAt is the OLDEST of the 3 (not the newest).
    const completeStale = resolveSourceTimestamps(
      {
        id: 'town-board-site',
        kind: 'crawl_host',
        url: 'https://town.example.invalid/board',
      },
      emptyMaps,
      {
        requiredItems: ['seat-1', 'seat-2', 'seat-3'],
        observedItems: new Map([
          ['seat-1', ago(1)],
          ['seat-2', ago(5)],
          ['seat-3', ago(40)],
        ]),
      },
    );
    expect(completeStale.completeScopeAt).toBe(ago(40));

    // Future timestamps are rejected instead of falsely returning fresh.
    const futureInstant = new Date(NOW.getTime() + 2 * 3_600_000).toISOString();
    expect(sourceStatus({ cadence: 'daily', schedule: DAILY_JOB }, futureInstant, NOW, false)).toBe(
      'future_timestamp',
    );

    // Split effective crons satisfy intraday target without false positives.
    expect(
      scheduleBelowTarget({ cadence: 'intraday', schedule: INTRADAY_JOB }, [
        '23 1 * * *',
        '23 7,13,19 * * *',
      ]),
    ).toBe(false);
  });

  it('extends field-level readback coverage beyond the 8 core tables to candidates, filings, money, disclosures, votes, and meetings', () => {
    expect(EXTENDED_READBACK_TABLES).toEqual([
      'candidates',
      'filings',
      'money',
      'disclosures',
      'votes',
      'meetings',
    ]);
    expect(ALL_READBACK_TABLES).toHaveLength(14);

    const rows = [
      freshnessRow('candidates', 'ZZ', {
        field_meta: { ballot_status: meta('https://sos.example.invalid/cands', ago(2)) },
      }),
      freshnessRow('filings', 'ZZ', {
        field_meta: { filed_on: meta('https://sos.example.invalid/filings', ago(2)) },
      }),
      freshnessRow('money', 'ZZ', {
        field_meta: { cash_on_hand_cents: meta('https://cf.example.invalid/money', ago(30)) },
      }),
      freshnessRow('disclosures', 'ZZ', {
        field_meta: { filed_on: meta('https://ethics.example.invalid/disclosures', ago(30)) },
      }),
      freshnessRow('votes', 'ZZ', {
        field_meta: {
          roll_call_id: meta('https://leg.example.invalid/votes', ago(30)),
          congress_roll_call: meta('https://clerk.example.invalid/votes', ago(30)),
          local_roll_call: meta('https://city.example.invalid/votes', ago(30)),
        },
      }),
      freshnessRow('meetings', 'ZZ', {
        field_meta: { agenda_url: meta('https://city.example.invalid/meetings', ago(30)) },
      }),
    ];
    const counts = staleFieldCounts(rows, NOW, {
      windowOpenStates: new Set(['ZZ']),
      inSessionStates: new Set(['ZZ']),
    });
    const byFamily = new Map(counts.map((c) => [c.family, c]));
    expect(byFamily.get('registrations')).toMatchObject({ fields: 2, past_target: 2 });
    expect(byFamily.get('money')).toMatchObject({ fields: 1, past_target: 1 });
    expect(byFamily.get('official_pages')).toMatchObject({ fields: 2, past_target: 2 });
    expect(byFamily.get('votes_state')).toMatchObject({ fields: 1, past_target: 1 });
    expect(byFamily.get('votes_congress')).toMatchObject({ fields: 1, past_target: 1 });
    expect(byFamily.get('votes_local')).toMatchObject({ fields: 1, past_target: 1 });
  });
});
