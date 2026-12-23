import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { runMoneyBundle } from '../money/bundle.ts';
import type { MoneyBundleOutcome } from '../money/bundle.ts';
import {
  exportRows,
  fundingFiles,
  ndjsonGz,
  passRows,
  publishLastBundle,
  writeBundleInputs,
  writeExports,
  writeStageOutput,
} from '../money/bundle-testing.ts';
import { builtFiling, rawContext } from '../money/raw-testing.ts';
import { DisputeFilingsStateSchema } from '../money/types.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { DisputeChecksSchema, runDisputeLoop } from './resolutions.ts';

const VERSION = '20261204T120000Z-money';
const R1 = 'fec:2026:C99999201:C99999101:direct';
const R1_2024 = 'fec:2024:C99999201:C99999101:direct';
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const dirs: string[] = [];

beforeEach(async () => {
  await resetStorage();
});

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** C99999101's filing 1000001 as posted: $6,000.00 in two contributions to the campaign. */
const FILING_1000001 = builtFiling({
  committee: 'C99999101',
  from: '20260701',
  through: '20260930',
  line23: '6000.00',
  rows: [
    { amount: '4000.00', date: '20260801', recipient: 'C99999201' },
    { amount: '2000.00', date: '20260815', recipient: 'C99999201' },
  ],
});

async function run(
  bucket: DataBucket,
  opts: { files?: FundingFiles; exportsDir?: string | null } = {},
): Promise<{ outcome: MoneyBundleOutcome; requests: () => string[] }> {
  const { ctx, requests } = await rawContext(bucket, new Map([[1000001, FILING_1000001]]), {
    other: (url) =>
      url.hostname === 'fixture-organisation.example'
        ? { status: 200, headers: { 'content-type': 'text/html' }, body: '<p>Fixture news</p>' }
        : null,
  });
  const outcome = await runMoneyBundle(ctx, {
    exportsDir: opts.exportsDir ?? null,
    artifactDir: null,
    files: opts.files ?? fundingFiles(),
  });
  return { outcome, requests };
}

async function rows(
  bucket: DataBucket,
  name: string,
  version = VERSION,
): Promise<Record<string, unknown>[]> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, `${name}.ndjson.gz`));
  if (bytes === null) throw new Error(`no ${name}`);
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const posted = (requests: () => string[]) =>
  requests().filter((url) => url.includes('/dcdev/posted/'));

describe('the dispute loop inside money-bundle', () => {
  it('checks each open report on a money target and writes one resolution per report', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeStageOutput(bucket, 's07-money-bulk', {
      fec_ccl_2026: [
        {
          cycle: 2026,
          candidateId: 'H6ZZ01001',
          candidateElectionYear: 2026,
          fecElectionYear: 2026,
          committeeId: 'C99999201',
          committeeType: 'H',
          designation: 'P',
          linkageId: '1',
        },
      ],
      fec_cn_2026: [
        {
          cycle: 2026,
          candidateId: 'H6ZZ01001',
          name: 'FIXTURE, CANDIDATE',
          electionYear: 2026,
          officeState: 'ZZ',
          office: 'H',
          district: '01',
          incumbentChallenger: 'I',
          status: 'C',
          principalCommitteeId: 'C99999201',
        },
      ],
    });
    await writeExports(bucket, { reports: [1, 2, 4, 5, 6, 7] });
    const { outcome, requests } = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    const resolutions = await rows(bucket, 'record_report_resolutions');
    expect(resolutions.map((r) => [r.report_id, r.source_check, r.result])).toEqual([
      [uid(1), 'source_differs', 'not_supported'],
      [uid(2), 'host_not_allowed', 'not_supported'],
      [uid(4), 'not_supported', 'not_supported'],
      [uid(5), 'source_differs', 'not_supported'],
      [uid(6), 'unreachable', 'not_supported'],
    ]);
    expect(resolutions[0]?.official_value).toEqual({ amount_net_cents: 600_000, count: 2 });
    expect(requests().some((url) => url.includes('cgi-bin'))).toBe(false);
    expect(await bucket.getBytes('raw/fec-filings/C99999101/1000001.fec')).toBeNull();
  });

  it('a member_vote report is counted and gets no resolution', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { reports: [7] });
    const { outcome } = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(await rows(bucket, 'record_report_resolutions')).toEqual([]);
    const counts = JSON.parse(
      Buffer.from(
        (await bucket.getBytes(`reports/funding/${VERSION}/disputes.json`)) ?? [],
      ).toString('utf8'),
    ) as Record<string, number>;
    expect(counts.record_targets_ignored).toBe(1);
    expect(JSON.stringify(counts)).not.toContain(uid(7));
  });

  it('runDisputeLoop without the topic input still counts topic reports and writes no row for them', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    const topicReport = (n: number, targetType: string, targetKey: string) => ({
      report_id: uid(n),
      target_type: targetType,
      target_key: targetKey,
      measure_key: null,
      reason: targetType === 'topic_line' ? 'missing' : 'wrong_placement',
      source_url: 'https://www.fec.gov/data/committee/C99999301/',
      created_at: '2026-12-02T09:00:00.000Z',
    });
    await bucket.putBytes(
      'record-reports/2026-12-02/export-topics.ndjson.gz',
      ndjsonGz([
        topicReport(31, 'entity_topic_link', 'fec:C99999301|defund-israel'),
        topicReport(32, 'topic_line', 'bioguide:Z900001|defund-israel'),
      ]),
      'application/gzip',
    );
    const { ctx, requests } = await rawContext(bucket, new Map([[1000001, FILING_1000001]]));
    const loop = await runDisputeLoop(ctx, passRows(), null, fundingFiles(), null);
    expect(loop.reportResolutions).toEqual([]);
    expect(requests().filter((url) => !url.endsWith('/robots.txt'))).toEqual([]);
    expect(loop.counts.record_targets_ignored).toBe(2);
  });

  it('a check is made once and its resolution is carried in the next bundle without a second fetch', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { reports: [1] });
    const first = await run(bucket);
    expect(posted(first.requests)).toEqual(['https://docquery.fec.gov/dcdev/posted/1000001.fec']);
    const checks = await bucket.getJson(
      bucketKeys.fundingStateKey('dispute-checks.json'),
      DisputeChecksSchema,
    );
    expect(Object.keys(checks ?? {})).toEqual([uid(1)]);
    await bucket.delete([bucketKeys.fundingStateKey('last-bundle.json')]);
    const second = await run(bucket);
    expect(second.outcome.published).toBe('20261204T120001Z-money');
    expect(posted(second.requests)).toEqual([]);
    const carried = await rows(bucket, 'record_report_resolutions', '20261204T120001Z-money');
    expect(carried.map((r) => [r.report_id, r.source_check])).toEqual([[uid(1), 'source_differs']]);
  });

  it('a newer filing the build had not read is queued for the next money-raw', async () => {
    const { bucket } = await getTestBucket('data');
    // The build read only 1000001 for C99999101 in 2026; the report cites a later filing.
    await writeBundleInputs(bucket);
    const reports = exportRows('record-reports').filter((r) => r.report_id === uid(1));
    await bucket.putBytes(
      'record-reports/2026-12-02/export-1.ndjson.gz',
      ndjsonGz(
        reports.map((r) => ({
          ...r,
          source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999101/1000077/',
        })),
      ),
      'application/gzip',
    );
    const { ctx } = await rawContext(bucket, new Map([[1000077, FILING_1000001]]));
    await runMoneyBundle(ctx, { exportsDir: null, artifactDir: null, files: fundingFiles() });
    const state = await bucket.getJson(
      bucketKeys.fundingStateKey('dispute-filings.json'),
      DisputeFilingsStateSchema,
    );
    expect(state?.entries).toEqual([
      {
        committeeId: 'C99999101',
        cycle: 2026,
        fileNumber: 1000077,
        addedAt: '2026-12-04T12:00:00.000Z',
      },
    ]);
  });

  it('reads the exports of --exports-dir as well, and its overrides file wins', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [103] });
    const dir = await mkdtemp(join(tmpdir(), 'money-exports-'));
    dirs.push(dir);
    await mkdir(join(dir, 'record-overrides'), { recursive: true });
    await writeFile(
      join(dir, 'record-overrides', 'current.ndjson.gz'),
      ndjsonGz(exportRows('record-overrides').filter((r) => r.override_id === uid(105))),
    );
    await mkdir(join(dir, 'record-reports', '2026-12-03'), { recursive: true });
    await writeFile(
      join(dir, 'record-reports', '2026-12-03', 'export-2.ndjson.gz'),
      ndjsonGz(exportRows('record-reports').filter((r) => r.report_id === uid(2))),
    );
    const { outcome } = await run(bucket, { exportsDir: dir });
    expect(outcome.published).toBe(VERSION);
    expect((await rows(bucket, 'override_resolutions')).map((r) => r.override_id)).toEqual([
      uid(105),
    ]);
    expect((await rows(bucket, 'record_report_resolutions')).map((r) => r.report_id)).toEqual([
      uid(2),
    ]);
  });
});

describe('overrides applied to the bundle', () => {
  it('an override present only in the bucket export is applied and resolved bucket', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [105] });
    const { outcome } = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    const receipts = await rows(bucket, 'money_receipts');
    expect(receipts.some((r) => r.source_key === R1_2024)).toBe(false);
    expect(await rows(bucket, 'override_resolutions')).toEqual([
      {
        source_key: uid(105),
        override_id: uid(105),
        target_type: 'money_row',
        target_key: R1_2024,
        source: 'bucket',
      },
    ]);
    // The comparisons were recomputed without the row.
    const comparisons = await rows(bucket, 'money_comparisons');
    expect(comparisons.some((c) => String(c.source_key).startsWith('fec:C99999101|2024|'))).toBe(
      false,
    );
  });

  it('a money_row set held only in the bucket leaves the row as built and is resolved bucket', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [101] });
    await run(bucket);
    const row = (await rows(bucket, 'money_receipts')).find((r) => r.source_key === R1);
    expect(row).toMatchObject({ amount_net_cents: 500_000, gross_cents: 500_000 });
    expect((await rows(bucket, 'override_resolutions'))[0]).toMatchObject({ source: 'bucket' });
  });

  it("the same money_row correction committed to row-corrections.yaml is resolved repository and its fields replace the row's", async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [101] });
    const files = fundingFiles({
      rowCorrections: [
        {
          row: R1,
          action: 'set',
          fields: {
            gross_cents: 650_000,
            voids_cents: 50_000,
            refunds_cents: 0,
            refund_source: null,
            count: 2,
            count_kind: 'contributions',
          },
          source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999101/1000001/',
          report_id: uid(1),
          override_id: uid(101),
          decided_on: '2026-12-02',
        },
      ],
    });
    const { outcome } = await run(bucket, { files });
    expect(outcome.published).toBe(VERSION);
    const row = (await rows(bucket, 'money_receipts')).find((r) => r.source_key === R1);
    expect(row).toMatchObject({
      gross_cents: 650_000,
      voids_cents: 50_000,
      refunds_cents: 0,
      amount_net_cents: 600_000,
      count: 2,
    });
    expect((await rows(bucket, 'override_resolutions'))[0]).toMatchObject({ source: 'repository' });
  });

  it('a finance_link override resolves repository through a links.yaml no_link entry and leaves out the rows that resolved only through it', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [102] });
    const files = fundingFiles({
      links: [
        {
          person: 'bioguide:Z000001',
          scope: 'federal',
          decision: 'no_link',
          cycle: 2024,
          fec_candidate_id: null,
          fec_committee_id: 'C99999201',
          state_filer_id: null,
          link_kind: 'campaign',
          decided_on: '2026-12-02',
        },
      ],
    });
    const { outcome } = await run(bucket, { files });
    expect(outcome.published).toBe(VERSION);
    expect((await rows(bucket, 'override_resolutions'))[0]).toMatchObject({ source: 'repository' });
    const receipts = await rows(bucket, 'money_receipts');
    expect(receipts.filter((r) => r.cycle === 2024)).toEqual([]);
    const cycle = (await rows(bucket, 'money_person_cycles')).find((p) => p.cycle === 2024);
    expect(cycle).toMatchObject({ coverage: 'no_committee_link', linked_committees: [] });
  });

  it('a funding_none override resolves repository through row-corrections.yaml or links.yaml', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [103] });
    const byCorrection = fundingFiles({
      rowCorrections: [
        {
          row: R1,
          action: 'withdraw',
          fields: null,
          source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999101/1000001/',
          report_id: null,
          override_id: null,
          decided_on: '2026-12-02',
        },
      ],
    });
    await run(bucket, { files: byCorrection });
    expect((await rows(bucket, 'override_resolutions'))[0]).toMatchObject({
      target_type: 'funding_none',
      source: 'repository',
    });
    expect((await rows(bucket, 'money_receipts')).some((r) => r.source_key === R1)).toBe(false);
  });

  it('a funding_none override that no file of the repository carries resolves bucket', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await writeExports(bucket, { overrides: [103] });
    await run(bucket);
    expect((await rows(bucket, 'override_resolutions'))[0]).toMatchObject({ source: 'bucket' });
  });

  it('an entity_link withdraw with a report id leaves the link out and logs a dispute_upheld label change', async () => {
    const { bucket } = await getTestBucket('data');
    await writeBundleInputs(bucket);
    await publishLastBundle(bucket);
    await writeExports(bucket, { overrides: [104] });
    const { outcome } = await run(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(await rows(bucket, 'entity_links')).toEqual([]);
    const change = (await rows(bucket, 'label_changes')).find(
      (c) => c.subject_type === 'entity_link',
    );
    expect(change).toMatchObject({
      subject_key: 'fec:C99999101|own_words|org:fixture-organisation|',
      old_value: { link_type: 'own_words', to_key: 'org:fixture-organisation', shown: true },
      new_value: null,
      reason: 'dispute_upheld',
      report_id: uid(5),
    });
  });
});
