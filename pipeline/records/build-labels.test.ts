import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { RecordsBodiesFileSchema } from '../lib/data-files-records.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { BUILD_READ_CONCURRENCY, BuildReads, bodyLabelWork } from './build-labels.ts';
import { LabelFindingsFileSchema } from './label-collect.ts';
import type { RecordsMeasureRow, RecordsRollCallRow } from './rows.ts';
import type { SelectionRow, VersionRow } from './types.ts';

const [HOUSE_ENTRY] = RecordsBodiesFileSchema.parse([
  {
    key: 'us-house',
    name: 'Fixture House',
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'voteview',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'directed',
    window_from: '2025-01-03',
    minutes_url: null,
    official_hosts: ['clerk.house.gov', 'www.congress.gov'],
    sort: 1,
  },
]);
if (HOUSE_ENTRY === undefined) throw new Error('expected fixture body entry');

const FAMILY = 'medicare-for-all.fixture-plan';
const NOW = new Date('2026-12-24T12:00:00.000Z');

function shaOf(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

function delayedBucket(
  base: DataBucket,
  delayMs: number,
): {
  bucket: DataBucket;
  peakInFlight: () => number;
} {
  let inFlight = 0;
  let peak = 0;
  const track = async <T>(op: () => Promise<T>): Promise<T> => {
    inFlight += 1;
    if (inFlight > peak) peak = inFlight;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      return await op();
    } finally {
      inFlight -= 1;
    }
  };
  const bucket: DataBucket = {
    name: base.name,
    dryRun: base.dryRun,
    head: (key) => track(() => base.head(key)),
    getBytes: (key) => track(() => base.getBytes(key)),
    getStream: (key) => base.getStream(key),
    getJson: (key, schema) => track(() => base.getJson(key, schema)),
    readIndexFile: (key, schema) => track(() => base.readIndexFile(key, schema)),
    putBytes: (key, bytes, contentType) => base.putBytes(key, bytes, contentType),
    putStream: (key, stream, contentType) => base.putStream(key, stream, contentType),
    putJson: (key, value, schema) => base.putJson(key, value, schema),
    copyFrom: (fromKey, toKey) => base.copyFrom(fromKey, toKey),
    delete: (keys) => base.delete(keys),
    list: (prefix) => base.list(prefix),
    dryRunCounts: () => base.dryRunCounts(),
  };
  return { bucket, peakInFlight: () => peak };
}

describe('bodyLabelWork bounded concurrency', () => {
  it('reads bill text and findings concurrently up to 16 in flight with identical deterministic output', async () => {
    const base = createMemoryBucket();
    const measuresByKey = new Map<string, RecordsMeasureRow>();
    const versionsByKey = new Map<string, VersionRow>();
    const rollCalls: RecordsRollCallRow[] = [];
    const selection: SelectionRow[] = [];

    const count = 24;
    for (let i = 1; i <= count; i += 1) {
      const num = String(1000 + i);
      const measureKey = `congress:119:hr:${num}`;
      const versionKey = `${measureKey}@ih`;
      const sha = shaOf(versionKey);

      measuresByKey.set(measureKey, {
        source_key: measureKey,
        scope: 'US',
        body_key: 'us-house',
        session: '119',
        identifier: `H.R. ${num}`,
        measure_type: 'bill',
        title: `Fixture Bill ${num}`,
        policy_area: null,
        subjects: [],
        summary_source: null,
        summary_sha256: null,
        source_url: `https://www.congress.gov/bill/119th-congress/house-bill/${num}`,
        checked_at: NOW.toISOString(),
      });

      versionsByKey.set(versionKey, {
        source_key: versionKey,
        measure_key: measureKey,
        version_code: 'ih',
        version_date: '2026-03-01',
        dated_versions: [],
        raw_sha256: null,
        text_basis: 'whole',
        text_sha256: sha,
        text_chars: null,
        full_text_sha256: null,
        full_text_chars: null,
        division_text_sha256: [],
        units_from_summary: false,
        code_half: null,
        source_url: null,
      });

      rollCalls.push({
        source_key: `house:119:1:${num}`,
        body_key: 'us-house',
        measure_key: measureKey,
        measure_type: 'bill',
        measure_title: `Fixture Bill ${num}`,
        version_key: versionKey,
        vote_date: `2026-03-${String(1 + (i % 20)).padStart(2, '0')}`,
        session: '1',
        roll_number: num,
        motion_text: 'On Passage',
        question: 'On Passage',
        procedure: [],
        kind: 'passage',
        yes_relation: 'for_measure',
        fast_track_statute: null,
        rule_id: null,
        contest: 'contested',
        yes_count: 220,
        no_count: 210,
        present_count: 0,
        not_voting_count: 5,
        party_tallies: [],
        tally_only: false,
        result: 'Passed',
        passed: true,
        cross_check: 'clerk',
        not_counted_reason: null,
        source_url: `https://clerk.house.gov/Votes/${num}`,
        checked_at: NOW.toISOString(),
      });

      selection.push({
        body_key: 'us-house',
        measure_key: measureKey,
        selected: true,
        basis: 'non_unanimous_deciding',
        lopsided_only: false,
        screen: null,
        reason: 'vote',
      });

      await base.putBytes(
        bucketKeys.textCache(sha),
        gzipSync(Buffer.from(`Fixture bill text for ${num}.`, 'utf8')),
        'application/gzip',
      );

      if (i % 2 === 0) {
        await base.putJson(
          bucketKeys.labelFindings(sha, 'LA'),
          {
            text_sha256: sha,
            pass: 'LA',
            version_key: versionKey,
            body: 'us-house',
            basis: 'whole',
            batch_id: 'fixture-batch',
            custom_id: `LA:${sha}`,
            model: 'fixture-model',
            prompt_version: '2026.1',
            rubric_versions: { [FAMILY]: '2026.1' },
            status: 'ok',
            attempt: 1,
            collected_at: NOW.toISOString(),
            labels: [
              {
                issue: 'medicare-for-all',
                family: FAMILY,
                country: null,
                yes_means: 'advances',
                quote: `Fixture bill text for ${num}.`,
                method: 'two_pass',
              },
            ],
            unrelated: { value: false, quote: null },
            binding: true,
            lines: [],
            items: [],
            dropped: {},
            usage: {
              input_tokens: 100,
              output_tokens: 20,
              cache_read_tokens: 0,
              cache_write_tokens: 0,
            },
          },
          LabelFindingsFileSchema,
        );
      } else if (i % 3 === 0) {
        await base.putJson(
          bucketKeys.labelFindings(sha, 'LA'),
          {
            text_sha256: sha,
            pass: 'LA',
            version_key: versionKey,
            body: 'us-house',
            basis: 'whole',
            batch_id: 'fixture-batch',
            custom_id: `LA:${sha}`,
            model: 'fixture-model',
            prompt_version: '2026.1',
            rubric_versions: { [FAMILY]: '2026.1' },
            status: 'no_label',
            attempt: 1,
            collected_at: NOW.toISOString(),
            labels: [],
            unrelated: null,
            binding: null,
            lines: [],
            items: [],
            dropped: {},
            usage: {
              input_tokens: 100,
              output_tokens: 10,
              cache_read_tokens: 0,
              cache_write_tokens: 0,
            },
          },
          LabelFindingsFileSchema,
        );
      }
    }

    const common = {
      entry: HOUSE_ENTRY,
      rollCalls,
      selection,
      measuresByKey,
      versionsByKey,
      screenKeywords: null,
      familyVersions: new Map([[FAMILY, '2026.1']]),
      familyCountries: new Map([[FAMILY, null]]),
      labelBlockChars: 100_000,
      screenBlockChars: 100_000,
      now: NOW,
    };

    const serialTracked = delayedBucket(base, 2);
    const serial = await bodyLabelWork({
      ...common,
      reads: new BuildReads(serialTracked.bucket),
      concurrency: 1,
    });
    expect(serialTracked.peakInFlight()).toBe(1);

    const parallelTracked = delayedBucket(base, 5);
    const parallel = await bodyLabelWork({
      ...common,
      reads: new BuildReads(parallelTracked.bucket),
    });

    expect(BUILD_READ_CONCURRENCY).toBe(16);
    expect(parallelTracked.peakInFlight()).toBe(BUILD_READ_CONCURRENCY);
    expect(parallel).toEqual(serial);
    expect(parallel.counts.measures_to_label).toBe(count);
    expect(parallel.labels.length).toBeGreaterThan(0);
    expect(parallel.recallPool.length).toBeGreaterThan(0);
  });
});
