import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { filingsRunContext } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { bucketKeys } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import { FreshnessReportSchema, readSources, runFreshness } from './freshness.ts';
import { encodeNdjsonGz } from './ndjson.ts';
import { StageMetaSchema } from './runner.ts';
import type { StageId } from './runner.ts';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const TODAY = '2027-03-10';
const HASH = 'a'.repeat(64);

/** A complete stage output with the datasets and finish time its `_meta.json` records. */
async function writeOutput(
  bucket: DataBucket,
  stage: StageId,
  state: string,
  opts: {
    files?: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
    datasets?: Record<string, string>;
    finishedAt?: string;
  },
): Promise<void> {
  const entries = [];
  for (const [name, rows] of Object.entries(opts.files ?? {})) {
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
  const finishedAt = opts.finishedAt ?? '2027-03-10T05:30:00.000Z';
  await bucket.putJson(
    bucketKeys.stageMeta(stage, state),
    {
      stage,
      state,
      run_id: 'fixture-run',
      started_at: '2027-03-10T05:00:00.000Z',
      finished_at: finishedAt,
      git_sha: null,
      files: entries,
      checks: [],
      datasets: Object.fromEntries(
        Object.entries(opts.datasets ?? {}).map(([id, downloadedOn]) => [
          id,
          {
            edition: 'fixture',
            downloaded_on: downloadedOn,
            source_url: 'https://example.test/fixture?edition=1',
          },
        ]),
      ),
    },
    StageMetaSchema,
  );
}

/** The home of a fixture run: stage metas, a snapshot key, quotes rows and a page index. */
async function seedHome(bucket: DataBucket): Promise<void> {
  await writeOutput(bucket, 's01-base', 'ZZ', {
    datasets: { 'census-gus': TODAY },
  });
  await writeOutput(bucket, 's02-known', 'ZZ', {
    datasets: { 'congress-legislators': TODAY, wikidata: '2027-03-07' },
    files: {
      officeholders: [
        {
          source_key: 'zz-office|fixture-person',
          field_meta: {
            since: {
              source_url:
                'https://unitedstates.github.io/congress-legislators/legislators-current.yaml',
              quote: 'Fixture quote.',
              confidence: 'medium',
              checked_at: '2027-03-10T05:41:00.000Z',
            },
          },
        },
      ],
    },
  });
  await writeOutput(bucket, 's09-people', 'US', { finishedAt: '2027-03-10T06:10:00.000Z' });
  await writeOutput(bucket, 's03-templates', 'ZZ', {
    files: {
      quotes: [
        {
          path: 'offices.0.term_years',
          source_url: 'https://www.ncleg.gov/Laws/GeneralStatuteSections/Chapter163?page=2',
          citation: 'Fixture citation',
          grounded: true,
          reason: 'grounded',
          checked_at: '2027-03-10T09:10:00.000Z',
        },
      ],
    },
  });
  await bucket.putBytes(
    bucketKeys.rawFilings('NC', TODAY, 'nc-sbe', '052900', 'csv'),
    Buffer.from('fixture'),
    'text/csv',
  );
  await bucket.putBytes(
    bucketKeys.pages('WA'),
    encodeNdjsonGz([
      {
        url: 'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.031',
        host: 'app.leg.wa.gov',
        jurisdiction_key: 'state:WA',
        kind: 'html',
        status: 200,
        etag: null,
        last_modified: null,
        raw_sha256: HASH,
        text_sha256: HASH,
        fetched_at: '2027-03-10T06:20:00.000Z',
        checked_at: '2027-03-10T06:20:00.000Z',
        selected: true,
        reason: 'keyword',
      },
    ]),
    'application/gzip',
  );
}

const FRESH = [
  'census-gus',
  'congress-legislators',
  'congress-portraits',
  'nc-leg',
  'nc-sbe',
  'wa-leg',
] as const;

beforeEach(async () => {
  await resetStorage();
});

describe('pnpm pipeline freshness', () => {
  it('the report lists every source with its status', async () => {
    const { bucket } = await getTestBucket('data');
    await seedHome(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    const result = await runFreshness(ctx, {
      check: false,
      sources: null,
      states: 'all',
      out: null,
    });
    expect(result.exitCode).toBe(0);
    const register = await readSources();
    expect(result.report.sources.map((row) => row.id)).toEqual(register.map((entry) => entry.id));
    const status = new Map(result.report.sources.map((row) => [row.id, row]));
    for (const id of FRESH) {
      expect(status.get(id)?.status, id).toBe('fresh');
    }
    expect(status.get('census-gus')?.last_fetch).toBe('2027-03-10T00:00:00.000Z');
    expect(status.get('nc-sbe')?.last_fetch).toBe('2027-03-10T05:29:00.000Z');
    expect(status.get('nc-leg')?.last_fetch).toBe('2027-03-10T09:10:00.000Z');
    expect(status.get('wa-leg')?.last_fetch).toBe('2027-03-10T06:20:00.000Z');
    expect(status.get('congress-portraits')?.last_fetch).toBe('2027-03-10T06:10:00.000Z');
    expect(status.get('wikidata')?.status).toBe('stale');
    expect(status.get('acs5')?.status).toBe('never_fetched');
    expect(status.get('voteview-rollcalls')?.status).toBe('unscheduled');
    // No source is scheduled below its cadence; the daily crawl's sources (PIPE-extract-on-change)
    // and the hourly filings run's have no fetch in this home.
    expect(result.report.summary.schedule_below_target).toBe(0);
    for (const id of ['il-sbe', 'unit-websites', 'ky-sos', 'nj-sos-general-us-senate']) {
      expect(status.get(id)?.status, id).toBe('never_fetched');
    }
    expect(status.get('fec-weball')?.status).toBe('never_fetched');
    expect(result.report.families).toEqual([
      {
        state: 'ZZ',
        family: 'holders',
        fields: 1,
        past_target: 0,
        oldest_checked_at: '2027-03-10T05:41:00.000Z',
      },
    ]);

    // The report is written to the home, parses, and holds no row content or query string.
    const stored = await bucket.getJson(bucketKeys.freshnessReport(TODAY), FreshnessReportSchema);
    expect(stored).toEqual(result.report);
    const json = JSON.stringify(stored);
    expect(json).not.toMatch(/https?:\/\/[^"\s]*\?/);
    expect(json).not.toContain('fixture-person');
    expect(json).not.toContain('Fixture quote');
  });

  it('--check exits 1 on a stale named source and 0 when all are fresh', async () => {
    const { bucket } = await getTestBucket('data');
    await seedHome(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    const fresh = await runFreshness(ctx, {
      check: true,
      sources: [...FRESH],
      states: 'all',
      out: null,
    });
    expect(fresh.report.sources.map((row) => row.status)).toEqual(FRESH.map(() => 'fresh'));
    expect(fresh.lines).toEqual([]);
    expect(fresh.exitCode).toBe(0);

    const stale = await runFreshness(ctx, {
      check: true,
      sources: [...FRESH, 'wikidata'],
      states: 'all',
      out: null,
    });
    expect(stale.exitCode).toBe(1);
    expect(stale.lines).toEqual(['stale: wikidata (daily, last fetch 2027-03-07T00:00:00.000Z)']);
  });
});
