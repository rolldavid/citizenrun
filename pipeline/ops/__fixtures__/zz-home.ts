// Fixture home files for the snapshot tests: a freshness report, a crawl index file, a fetch queue,
// a full pointer with its coverage report and an owner-saves index. Every value is made up.
import { BundlePointerSchema, OwnerSavesIndexSchema } from '@citizenrun/shared';
import { fixtureStats, FIXTURE_VERSION } from '../../bundle/__fixtures__/coverage-report/zz-stats.fixtures.ts';
import { CoverageStatsSchema } from '../../bundle/coverage.ts';
import { CrawlPageSchema } from '../../crawl/change.ts';
import type { CrawlPage } from '../../crawl/change.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { FetchQueueSchema } from '../../lib/fetch/hosts.ts';
import { FreshnessReportSchema } from '../../lib/freshness.ts';
import type { FreshnessReport } from '../../lib/freshness.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { ownerSave } from './zz-inputs.ts';

export const DOWN_HOST = 'down.example.gov';
export const QUEUED_HOST = 'queued.example.gov';
/** A watched page's path the snapshot must never carry. */
export const WATCHED_PATH = '/candidates/list-2026.html';

export function freshnessReport(day: string, ids: readonly string[]): FreshnessReport {
  return FreshnessReportSchema.parse({
    version: 1,
    generated_at: `${day}T09:30:00.000Z`,
    sources: ids.map((id, i) => ({
      id,
      kind: 'adapter',
      cadence: 'daily',
      schedule:
        i % 2 === 0
          ? { workflow: 'pipeline-filings.yml', job: 'filings', cron: '29 * * * *' }
          : { by_hand: 'Seeded by hand.' },
      last_fetch: i === 0 ? null : `${day}T01:00:00.000Z`,
      status: (['never_fetched', 'stale', 'fresh', 'unscheduled'] as const)[i % 4],
    })),
    families: [],
    summary: { stale: 0, never_fetched: 0, unscheduled: 0, schedule_below_target: 0, past_target: 0 },
  });
}

function page(host: string, n: number, failures: number): CrawlPage {
  return CrawlPageSchema.parse({
    url: `https://${host}${WATCHED_PATH}?page=${String(n)}`,
    host,
    site_key: host,
    state: 'TN',
    category: 'election_authority',
    page_kind: 'candidate_list_page',
    etag: null,
    last_modified: null,
    change_sha256: null,
    text_sha256: null,
    checked_at: null,
    last_changed_at: null,
    consecutive_failures: failures,
    last_status: null,
  });
}

/** Writes a freshness report per day, one crawl index file and one fetch queue. */
export async function writeCrawlAndFreshness(bucket: DataBucket): Promise<void> {
  await bucket.putJson(
    bucketKeys.freshnessReport('2026-12-05'),
    freshnessReport('2026-12-05', ['old-a', 'old-b']),
    FreshnessReportSchema,
  );
  await bucket.putJson(
    bucketKeys.freshnessReport('2026-12-06'),
    freshnessReport('2026-12-06', ['new-a', 'new-b', 'new-c', 'new-d']),
    FreshnessReportSchema,
  );
  await bucket.putBytes(
    'pipeline-state/crawl/index/TN-0.ndjson.gz',
    encodeNdjsonGz([page(DOWN_HOST, 1, 7), page(DOWN_HOST, 2, 9), page('up.example.gov', 1, 0)]),
    'application/gzip',
  );
  await bucket.putJson(
    bucketKeys.fetchQueue(QUEUED_HOST),
    [
      {
        url: `https://${QUEUED_HOST}${WATCHED_PATH}`,
        class: 'crawl',
        state: 'TN',
        purpose: 'fixture',
        queued_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    FetchQueueSchema,
  );
}

/** Writes the full pointer, its coverage report for TN and an owner-saves index. */
export async function writeCoverageAndSaves(bucket: DataBucket): Promise<void> {
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: FIXTURE_VERSION,
      manifest: `bundles/${FIXTURE_VERSION}/manifest.json`,
      published_at: '2026-12-07T09:30:00.000Z',
    },
    BundlePointerSchema,
  );
  await bucket.putJson(bucketKeys.coverage(FIXTURE_VERSION), fixtureStats(['TN']), CoverageStatsSchema);
  await bucket.putJson(
    bucketKeys.ownerSavesIndex(),
    {
      version: 1,
      generated_at: '2026-12-07T10:43:00.000Z',
      previous_generated_at: null,
      new_since_previous: 1,
      saves: [ownerSave({ save_id: `f-${'4'.repeat(24)}`, item_id: null })],
      unmatched_local: [],
    },
    OwnerSavesIndexSchema,
  );
}
