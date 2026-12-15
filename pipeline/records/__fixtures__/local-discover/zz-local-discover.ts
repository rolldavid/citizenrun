// Helpers for the discovery, intake and capture tests: a scripted fetcher that answers `fetch` and
// `stream` alike and records every request, a run context over it, listing rows of the Census
// listing's shape, the saved Legistar replies of the source readers' fixtures and the made-up
// replies of the fixture client `fixture-acts` (acted items, no vote rows).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import type { RunContext } from '../../../lib/runner.ts';
import type { ParsedListingRow } from '../../../sources/census-gus.ts';
import { s09Context } from '../../../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../../../__fixtures__/s09/zz-s09.ts';

export type { Answer } from '../../../__fixtures__/s09/zz-s09.ts';

export const DISCOVER_FIXTURES = import.meta.dirname;
const LEGISTAR_FIXTURES = join(import.meta.dirname, '..', '..', '..', 'sources', '__fixtures__', 'legistar');

export const JSON_TYPE = 'application/json; charset=utf-8';

/** The run's instant: the made-up Seattle meeting of 2025-12-02 falls in the last 365 days. */
export const DISCOVER_NOW = '2025-12-20T12:00:00.000Z';

export type Recorded = { readonly mode: 'fetch' | 'download' | 'stream'; readonly url: string };

export type StreamingFetcher = Fetcher & { readonly requests: Recorded[] };

/** The body bytes of a scripted answer, or null for an answer that is not `ok`. */
function bodyOf(answer: Answer): Uint8Array | null {
  if (!('body' in answer)) return null;
  return typeof answer.body === 'string' ? new TextEncoder().encode(answer.body) : answer.body;
}

/**
 * Answers from `script` (an unscripted URL is a 404). `fetch` puts an `ok` body where the real
 * fetcher caches it, in `cache` (the run's bucket unless another is given); `stream` hands the
 * body to the consumer and writes nothing, as the real fetcher does.
 */
export function streamingFetcher(
  cache: DataBucket,
  script: (url: URL, req: FetchRequest) => Answer | undefined,
): StreamingFetcher {
  const requests: Recorded[] = [];
  const scripted = (req: FetchRequest): Answer =>
    script(new URL(req.url), req) ?? { kind: 'error', status: 404, reason: 'http_status' };
  const answer = async (req: FetchRequest, key: string | null): Promise<FetchResult> => {
    const found = scripted(req);
    const bytes = bodyOf(found);
    if (bytes === null || !('body' in found)) return found as Exclude<Answer, { body: unknown }>;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const target = key ?? `cache/raw/${sha256}.json`;
    await cache.putBytes(target, bytes, found.contentType);
    return {
      kind: 'ok',
      finalUrl: req.url,
      status: found.status ?? 200,
      contentType: found.contentType,
      etag: null,
      lastModified: null,
      sha256,
      bytes: bytes.byteLength,
      cacheKey: target,
    };
  };
  return {
    requests,
    fetch(req) {
      requests.push({ mode: 'fetch', url: req.url });
      return answer(req, null);
    },
    download(req, key) {
      requests.push({ mode: 'download', url: req.url });
      return answer(req, key);
    },
    async stream(req, consume): Promise<StreamResult> {
      requests.push({ mode: 'stream', url: req.url });
      const found = scripted(req);
      const bytes = bodyOf(found);
      if (bytes === null || !('body' in found)) return found as Exclude<Answer, { body: unknown }>;
      const status = found.status ?? 200;
      const outcome = await consume(Readable.from([Buffer.from(bytes)]), {
        status,
        contentType: found.contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

/** A run context at `now` over `bucket` and `fetcher`. */
export function discoverContext(
  bucket: DataBucket,
  fetcher: Fetcher,
  now: string = DISCOVER_NOW,
): RunContext {
  return s09Context(bucket, fetcher, { now, runId: 'zz-local-discover-run' });
}

export function json(body: unknown, status?: number): Answer {
  return status === undefined
    ? { body: JSON.stringify(body), contentType: JSON_TYPE }
    : { body: JSON.stringify(body), contentType: JSON_TYPE, status };
}

/** A body given as text, unchanged. */
export function text(body: string): Answer {
  return { body, contentType: JSON_TYPE };
}

/** A saved (or made-up `zz-`) reply of the Legistar reader's fixtures, as text. */
export function legistarText(name: string): Promise<string> {
  return readFile(join(LEGISTAR_FIXTURES, name), 'utf8');
}

/** A made-up reply of this folder, as text. */
export function discoverText(name: string): Promise<string> {
  return readFile(join(DISCOVER_FIXTURES, name), 'utf8');
}

/** One case of the made-up `zz-errors.json` as the fetcher reports it: the status and its body head. */
export async function legistarErrorAnswer(name: string): Promise<Answer> {
  const errors = JSON.parse(await legistarText('zz-errors.json')) as Record<
    string,
    { status: number; body: string }
  >; // the made-up file maps a case to its status and body
  const entry = errors[name];
  if (entry === undefined) throw new Error(`no error case ${name}`);
  return { kind: 'error', status: entry.status, reason: 'http_status', bodyHead: entry.body };
}

/** The Legistar client a request names (`/v1/<client>/...`). */
export function clientOf(url: URL): string {
  return url.pathname.split('/')[2] ?? '';
}

/** A script over replies keyed by request path; any other path gives `fallback`. */
export function byPath(
  replies: ReadonlyMap<string, string>,
  fallback?: Answer,
): (url: URL) => Answer | undefined {
  return (url) => {
    const reply = replies.get(url.pathname);
    return reply === undefined ? fallback : text(reply);
  };
}

/** The made-up Seattle replies (one council meeting with four acted items), by request path. */
export async function seattlePaths(): Promise<Map<string, string>> {
  return new Map([
    ['/v1/seattle/Bodies', await legistarText('zz-seattle-bodies.json')],
    ['/v1/seattle/Events', await legistarText('zz-seattle-events.json')],
    ['/v1/seattle/Events/6501/EventItems', await legistarText('zz-seattle-eventitems.json')],
    ['/v1/seattle/EventItems/81002/Votes', '[]'],
    ['/v1/seattle/EventItems/81003/Votes', await legistarText('zz-seattle-votes-split.json')],
    ['/v1/seattle/EventItems/81004/Votes', await legistarText('zz-seattle-votes-unanimous.json')],
    ['/v1/seattle/EventItems/81005/Votes', '[]'],
    ['/v1/seattle/Bodies/138/OfficeRecords', await legistarText('zz-seattle-officerecords.json')],
  ]);
}

/** The made-up `fixture-acts` replies: council meetings whose items are acted with no vote row. */
export async function fixtureActsPaths(): Promise<Map<string, string>> {
  return new Map([
    ['/v1/fixture-acts/Bodies', await discoverText('zz-fixture-acts-bodies.json')],
    ['/v1/fixture-acts/Events', await discoverText('zz-fixture-acts-events.json')],
    ['/v1/fixture-acts/Events/4102/EventItems', await discoverText('zz-fixture-acts-eventitems.json')],
    ['/v1/fixture-acts/Events/4101/EventItems', '[]'],
    ['/v1/fixture-acts/EventItems/51001/Votes', '[]'],
    ['/v1/fixture-acts/EventItems/51002/Votes', '[]'],
  ]);
}

/** A General Purpose listing row; a made-up government unless the fields say otherwise. */
export function listingRow(over: Partial<ParsedListingRow>): ParsedListingRow {
  return {
    tab: 'General Purpose',
    pid6: '900001',
    unit_name: 'FIXTUREVILLE CITY',
    unit_type: '2 - MUNICIPAL',
    title: null,
    city: null,
    state: 'ZZ',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: 100_000,
    population_source_year: 2024,
    fips_state: '99',
    fips_county: '001',
    fips_place: null,
    county_area_name: null,
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
    ...over,
  };
}
