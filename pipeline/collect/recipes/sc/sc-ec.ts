// South Carolina's Candidate Tracking (`sc-ec`, PIPE-collect, D-1005 item 1): the State Election
// Commission's search lists, per election, every candidate who filed. The page asks a visitor to
// choose an election type, year and name; its own script reads the years and the elections from two
// public JSON endpoints, and its Search control posts the search form to a third, which answers the
// results table. Every option left at its default lists every candidate of the election. All three
// are public and need no login, and the host answers the plain HTTP client, so the recipe calls them
// through the fetcher (R3: http with a recipe). The table is a candidate list: it goes only to its
// raw/filings key, never through `Fetcher.fetch` (7.1 rule 8), and nothing from it is logged.
import { load } from 'cheerio';
import { z } from 'zod';
import { bucketKeys } from '../../../lib/bucket.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import type { FetchRequest, FetchResult } from '../../../lib/fetch/types.ts';
import { hasVoterFileColumn } from '../../../lib/fetch/untrusted.ts';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import type { CollectContext, CollectOutcome, CollectRecipe, CollectedFile } from '../../types.ts';

export const SC_EC_SOURCE_ID = 'sc-ec';
export const SC_EC_HOST = 'vrems.scvotes.sc.gov';
const BASE = `https://${SC_EC_HOST}`;
/** The election type of statewide primaries and general elections (the page's own option value). */
export const SC_EC_ELECTION_TYPE = 'General';
export const SC_EC_YEARS_URL = `${BASE}/Candidate/GetYearsByElectionType?electionType=${SC_EC_ELECTION_TYPE}`;
export const SC_EC_SEARCH_URL = `${BASE}/Candidate/CandidateSearch/`;
/** The JSON lists are small; a candidate table of a statewide primary is well under this. */
const JSON_MAX_BYTES = 1_000_000;
const TABLE_MAX_BYTES = 20_000_000;
const TABLE = '#gridCandidateSearch';

/** The elections of one type and year, as the page's script asks for them. */
export function scElectionsUrl(year: number): string {
  return `${BASE}/Candidate/GetElections?electionType=${SC_EC_ELECTION_TYPE}&year=${String(year)}`;
}

const YearsSchema = z.array(
  z.object({ electionYear: z.union([z.int().min(1900).max(2999), z.string().regex(/^\d{4}$/)]) }),
);

const ElectionsSchema = z.array(
  z.object({
    electionId: z.union([z.string().regex(/^[1-9]\d{0,9}$/), z.int().min(1).max(9_999_999_999)]),
    displayName: z.string(),
  }),
);

/**
 * The search form as the page posts it with every option at its default: office "All" (-1), no
 * county, status, party and filing location "All", and no name typed.
 */
export function scSearchBody(electionId: string): Uint8Array {
  const fields = new URLSearchParams({
    ElectionId: electionId,
    SelectedOffice: '-1',
    SelectedCandidateStatus: 'All',
    CandidateFirstName: '',
    CandidateLastName: '',
    SelectedPoliticalParty: 'All',
    SelectedFilingLocation: 'All',
  });
  return new Uint8Array(Buffer.from(fields.toString(), 'utf8'));
}

/** The newest year the page offers, or null when it offers none. */
export function newestYear(json: unknown): number | null {
  const parsed = YearsSchema.safeParse(json);
  if (!parsed.success || parsed.data.length === 0) {
    return null;
  }
  return Math.max(...parsed.data.map((row) => Number(row.electionYear)));
}

/** The election ids of one year, in ascending order; null when the answer is not the list. */
export function electionIds(json: unknown): readonly string[] | null {
  const parsed = ElectionsSchema.safeParse(json);
  if (!parsed.success) {
    return null;
  }
  const ids = new Set(parsed.data.map((row) => String(row.electionId)));
  return [...ids].sort((a, b) => Number(a) - Number(b));
}

/** The results table's header cells and its body row count; null when the answer has no table. */
export function readResultsTable(
  html: string,
): { readonly header: readonly string[]; readonly rows: number } | null {
  const $ = load(html);
  const table = $(TABLE).first();
  if (table.length === 0) {
    return null;
  }
  const header = table
    .find('thead th')
    .toArray()
    .map((cell) => $(cell).text().trim());
  return { header, rows: table.find('tbody tr').length };
}

type Failure = Exclude<CollectOutcome, { result: 'saved' | 'unchanged' }>;

/** What a fetch result other than `ok` means for the recipe. */
function failureOf(result: Exclude<FetchResult, { kind: 'ok' }>, url: string): Failure {
  switch (result.kind) {
    case 'challenge':
      return { result: 'challenge', host: new URL(url).hostname, marker: result.marker ?? null };
    case 'disallowed':
      return { result: 'disallowed', reason: result.reason };
    case 'not_modified':
      return { result: 'error', reason: 'not_modified' };
    case 'error':
      return { result: 'error', reason: result.reason };
  }
}

async function readJson(
  ctx: CollectContext,
  url: string,
): Promise<{ readonly json: unknown } | Failure> {
  const answer = await readInMemory(
    ctx.fetcher,
    { url, class: 'adapter', method: 'GET', state: 'SC' },
    JSON_MAX_BYTES,
  );
  if (answer.kind !== 'read') {
    return failureOf(answer, url);
  }
  try {
    return { json: JSON.parse(Buffer.from(answer.bytes).toString('utf8')) as unknown };
  } catch {
    return { result: 'error', reason: 'format' };
  }
}

function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

/** Posts the search for one election and stores the table at its raw/filings key. */
async function saveElection(
  ctx: CollectContext,
  electionId: string,
): Promise<{ readonly file: CollectedFile; readonly rows: number } | Failure> {
  const { run } = ctx;
  const hhmmss = hhmmssOf(run.now);
  const key = bucketKeys.rawFilings('SC', run.today, SC_EC_SOURCE_ID, hhmmss, 'html', electionId);
  const req: FetchRequest = {
    url: SC_EC_SEARCH_URL,
    class: 'adapter',
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: scSearchBody(electionId),
    maxBytes: TABLE_MAX_BYTES,
    state: 'SC',
    purpose: `snapshot:${SC_EC_SOURCE_ID}`,
  };
  const stored = await ctx.fetcher.download(req, key);
  if (stored.kind !== 'ok') {
    return failureOf(stored, SC_EC_SEARCH_URL);
  }
  const body = await run.bucket.getBytes(key);
  const table = body === null ? null : readResultsTable(Buffer.from(body).toString('utf8'));
  if (table === null || hasVoterFileColumn(table.header)) {
    // A page without the table is not a list; a voter-file column is never kept (R5).
    await run.bucket.delete([key]);
    return table === null
      ? { result: 'error', reason: 'no_table' }
      : { result: 'disallowed', reason: 'voter_file' };
  }
  const fetchedAt = run.now.toISOString();
  await run.bucket.putJson(
    bucketKeys.rawFilingsSidecar('SC', run.today, SC_EC_SOURCE_ID, hhmmss, electionId),
    {
      url: SC_EC_SEARCH_URL,
      fetched_at: fetchedAt,
      status: stored.status,
      etag: stored.etag,
      last_modified: stored.lastModified,
      sha256: stored.sha256,
      bytes: stored.bytes,
    },
    SnapshotSidecarSchema,
  );
  const file: CollectedFile = {
    key,
    sha256: stored.sha256,
    bytes: stored.bytes,
    contentType: stored.contentType ?? 'text/html',
    url: SC_EC_SEARCH_URL,
    finalUrl: stored.finalUrl,
    fetchedAt,
    via: 'http',
    capture: null,
  };
  ctx.manifest.add({
    source_id: SC_EC_SOURCE_ID,
    url: SC_EC_SEARCH_URL,
    final_url: stored.finalUrl,
    fetched_at: fetchedAt,
    via: 'http',
    user_agent: ctx.fetcher.userAgent,
    status: stored.status,
    sha256: stored.sha256,
    bytes: stored.bytes,
    content_type: file.contentType,
    key,
    capture: null,
    run_id: run.runId,
  });
  return { file, rows: table.rows };
}

/**
 * Lists the newest year's statewide primaries and general elections and saves each election's
 * candidate table as one part (the election id) of the day's copy. A challenge or a refusal stops
 * the recipe at once (the host is stopped for the run); an election that fails otherwise is skipped,
 * and the recipe ends `error` only when no election was saved.
 */
export async function collectScCandidates(ctx: CollectContext): Promise<CollectOutcome> {
  const years = await readJson(ctx, SC_EC_YEARS_URL);
  if (!('json' in years)) {
    return years;
  }
  const year = newestYear(years.json);
  if (year === null) {
    return { result: 'error', reason: 'no_year' };
  }
  const listed = await readJson(ctx, scElectionsUrl(year));
  if (!('json' in listed)) {
    return listed;
  }
  const ids = electionIds(listed.json);
  if (ids === null) {
    return { result: 'error', reason: 'format' };
  }
  const files: CollectedFile[] = [];
  let rows = 0;
  let failed: Failure | null = null;
  for (const id of ids) {
    const saved = await saveElection(ctx, id);
    if ('file' in saved) {
      files.push(saved.file);
      rows += saved.rows;
      continue;
    }
    if (saved.result === 'challenge' || saved.result === 'disallowed') {
      return saved;
    }
    failed ??= saved;
  }
  ctx.run.log.info('collect.sc_ec', {
    host: SC_EC_HOST,
    elections: ids.length,
    saved: files.length,
    rows,
  });
  if (files.length === 0) {
    return failed ?? { result: 'error', reason: 'no_election' };
  }
  return { result: 'saved', files, rows };
}

export const scEcRecipe: CollectRecipe = {
  id: 'sc-ec-candidate-tracking',
  sourceId: SC_EC_SOURCE_ID,
  state: 'SC',
  kind: 'postback',
  hosts: [SC_EC_HOST],
  sink: 'raw_filings',
  run: collectScCandidates,
};
