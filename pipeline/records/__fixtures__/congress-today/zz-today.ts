// The same-day Congress read's test set: a last good `s13-records-congress` output built from
// synthetic fixture rows, the legislators ids excerpt in the home, and a fake fetcher that answers
// the Clerk, the Senate's list and votes and GovInfo's single bill files from the saved public
// records (each test may rewrite a saved file's text before it is answered; the files stay as they
// are). The fixture rows are synthetic and name fixture members only by bioguide-shaped keys.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { ZodType } from 'zod';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { readStageMeta, readStageRows, runStage } from '../../../lib/runner.ts';
import type { RunContext, StageMeta, StageModule } from '../../../lib/runner.ts';
import { CONGRESS_DATASET, LEGISLATORS_FILE } from '../../../sources/congress.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { STAGE_ID } from '../../congress.ts';
import { writeRecordsRows } from '../../io.ts';
import {
  RECORDS_INGEST_FILES,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
} from '../../rows.ts';
import type { RecordsMeasureRow, RecordsRollCallRow } from '../../rows.ts';

const SOURCES = join(import.meta.dirname, '..', '..', '..', 'sources', '__fixtures__');
const HERE = import.meta.dirname;

export const LEGISLATORS_EDITION = '2026-12-08';
export const BILL_LAST_MODIFIED = 'Mon, 07 Dec 2026 10:00:00 GMT';
export const BILL_ETAG = '"fixture-billstatus"';

/** A saved public record under `sources/__fixtures__/`, checked against its sidecar. */
export async function sourceText(...path: string[]): Promise<string> {
  return Buffer.from((await readSavedSample(join(SOURCES, ...path))).bytes).toString('utf8');
}

/** The saved Senate list of the 119th Congress's second session (votes 275 to 281). */
export async function voteMenuText(): Promise<string> {
  return Buffer.from((await readSavedSample(join(HERE, 'vote_menu_119_2.xml'))).bytes).toString(
    'utf8',
  );
}

/** A saved Clerk file given another roll number, for a run that reads several rolls. */
export function clerkAs(xml: string, rollNumber: number): string {
  const element = /<rollcall-num>\d+<\/rollcall-num>/;
  if (!element.test(xml)) throw new Error('no rollcall-num element');
  return xml.replace(element, `<rollcall-num>${String(rollNumber)}</rollcall-num>`);
}

/** The bioguide ids the Clerk's file records as `Not Voting`. */
export function notVotingIds(xml: string): string[] {
  const out: string[] = [];
  const pattern = /name-id="([A-Z]\d{6})"[^>]*>[^<]*<\/legislator>\s*<vote>Not Voting<\/vote>/g;
  for (const match of xml.matchAll(pattern)) {
    if (match[1] !== undefined) out.push(match[1]);
  }
  return out;
}

/** A synthetic roll-call row of the last good output, already through the records method. */
export function priorRollCall(key: string, measureKey: string | null = null): RecordsRollCallRow {
  const [chamber = '', congress = '', session = '', number = ''] = key.split(':');
  const house = chamber === 'house';
  return {
    source_key: key,
    body_key: house ? 'us-house' : 'us-senate',
    session: `${congress}-${session}`,
    roll_number: number,
    vote_date: '2026-11-19',
    motion_text: 'On Passage',
    question: 'On Passage',
    procedure: [],
    measure_key: measureKey,
    measure_type: measureKey === null ? null : 'bill',
    measure_title: null,
    yes_count: 2,
    no_count: 1,
    present_count: 0,
    not_voting_count: 0,
    party_tallies: null,
    tally_only: false,
    result: 'Passed',
    passed: true,
    source_url: house
      ? `https://clerk.house.gov/evs/2026/roll${number.padStart(3, '0')}.xml`
      : `https://www.senate.gov/legislative/LIS/roll_call_votes/vote${congress}${session}/vote_${congress}_${session}_${number.padStart(5, '0')}.htm`,
    cross_check: house ? 'clerk' : 'voteview_only',
    checked_at: '2026-11-20T08:00:00.000Z',
    kind: 'passage',
    yes_relation: 'for_measure',
    fast_track_statute: null,
    rule_id: null,
    contest: 'contested',
    version_key: null,
    not_counted_reason: null,
  };
}

/** A synthetic measure row of the last good output. */
export function priorMeasure(key: string, title: string): RecordsMeasureRow {
  const [, congress = '', , number = ''] = key.split(':');
  return {
    source_key: key,
    scope: 'US',
    body_key: 'us-house',
    session: congress,
    identifier: `H.R. ${number}`,
    measure_type: 'bill',
    title,
    source_url: `https://www.congress.gov/bill/${congress}th-congress/house-bill/${number}`,
    policy_area: null,
    subjects: [],
    summary_source: null,
    summary_sha256: null,
    checked_at: '2026-11-20T08:00:00.000Z',
  };
}

/** Three fixture member votes per roll call, under fixture bioguide-shaped keys. */
export function priorVotes(keys: readonly string[]) {
  return keys.flatMap((key) =>
    (['Z000001', 'Z000002', 'Z000003'] as const).map((id, i) => ({
      source_key: `${key}|bioguide:${id}`,
      roll_call_key: key,
      person_key: `bioguide:${id}`,
      option: i === 2 ? ('no' as const) : ('yes' as const),
    })),
  );
}

/**
 * Commits a last good output holding `rollCalls` (with three member votes each) and `measures`,
 * as an earlier run would have written it, and puts the legislators ids excerpt in the home.
 */
export async function seedPrior(
  ctx: RunContext,
  rollCalls: readonly RecordsRollCallRow[],
  measures: readonly RecordsMeasureRow[] = [],
): Promise<void> {
  const bytes = Buffer.from(await sourceText('congress', 'legislators-senate-ids.csv'));
  await ctx.bucket.putBytes(
    bucketKeys.dataset(CONGRESS_DATASET, LEGISLATORS_EDITION, LEGISLATORS_FILE),
    bytes,
    'text/csv',
  );
  const seed: StageModule = {
    id: STAGE_ID,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve(['US']),
    async run(_ctx, _state, opts) {
      const f = RECORDS_INGEST_FILES;
      const files = [
        {
          name: f.rollCalls,
          ...(await writeRecordsRows(opts.out, f.rollCalls, RecordsRollCallRowSchema, rollCalls)),
        },
        {
          name: f.memberVotes,
          ...(await writeRecordsRows(
            opts.out,
            f.memberVotes,
            RecordsMemberVoteRowSchema,
            priorVotes(rollCalls.map((row) => row.source_key)),
          )),
        },
        {
          name: f.measures,
          ...(await writeRecordsRows(opts.out, f.measures, RecordsMeasureRowSchema, measures)),
        },
      ];
      return { files, checks: [], datasets: {} };
    },
  };
  const { exitCode } = await runStage(seed, ctx, ['US'], { dryRun: false });
  if (exitCode !== 0) throw new Error('the fixture output was not written');
}

export type Answer =
  | { readonly body: string; readonly contentType: string }
  | Exclude<FetchResult, { kind: 'ok' }>;

export type TodayFetcher = Fetcher & { readonly requests: FetchRequest[] };

const NOT_FOUND: Exclude<FetchResult, { kind: 'ok' }> = {
  kind: 'error',
  status: 404,
  reason: 'http_status',
};

function okResult(req: FetchRequest, bytes: Buffer, contentType: string, key: string): FetchResult {
  return {
    kind: 'ok',
    finalUrl: req.url,
    status: 200,
    contentType,
    etag: BILL_ETAG,
    lastModified: BILL_LAST_MODIFIED,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
    cacheKey: key,
  };
}

/**
 * Answers `fetch` and `download` from `answer(url)` (a 404 when it gives nothing), storing a body
 * where the real fetcher does: under its raw-cache key for `fetch`, under the given key for
 * `download`. A conditional download whose validators equal the fixture's is a 304.
 */
export function todayFetcher(
  bucket: DataBucket,
  answer: (url: string) => Answer | undefined,
): TodayFetcher {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const got = answer(req.url) ?? NOT_FOUND;
      if ('kind' in got) return got;
      const bytes = Buffer.from(got.body);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'xml');
      await bucket.putBytes(cacheKey, bytes, got.contentType);
      return okResult(req, bytes, got.contentType, cacheKey);
    },
    async download(req, key) {
      requests.push(req);
      const got = answer(req.url) ?? NOT_FOUND;
      if ('kind' in got) return got;
      if (req.conditional?.etag === BILL_ETAG) {
        return { kind: 'not_modified', finalUrl: req.url };
      }
      const bytes = Buffer.from(got.body);
      await bucket.putBytes(key, bytes, got.contentType);
      return okResult(req, bytes, got.contentType, key);
    },
    stream() {
      return Promise.reject(new Error('the fixture fetcher streams nothing'));
    },
  };
}

/** Every row of one file of the output. */
export async function outputRows<T>(
  bucket: DataBucket,
  file: string,
  schema: ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, STAGE_ID, 'US', file, schema)) out.push(row);
  return out;
}

/** The output's `_meta.json`. */
export function outputMeta(bucket: DataBucket): Promise<StageMeta | null> {
  return readStageMeta(bucket, STAGE_ID, 'US');
}
