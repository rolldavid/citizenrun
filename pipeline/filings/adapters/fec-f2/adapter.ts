// The FEC Forms 2 adapter `fec-f2` (PIPE-adapter-fec): the Statements of Candidacy of the e-filing
// RSS feed's last seven days, each read from its posted `.fec` file by the raw-filing reader's path
// (posted.ts: the posted file, with its e-filing zip fallback; 12b 1.7 rule 2). A Form 2 whose candidate the
// newest candidate master does not list yet gives the same row the candidate master would, status
// `committee_registered`; one it lists gives no row and is counted as agreeing or conflicting with
// it (R2: a conflict is counted, never resolved). A Form 2 can be amended: rows are keyed by
// candidate id and election year, the highest file number kept, never by file number.
//
// The snapshot body is every posted Form 2 the fetch read, one JSON line each, `{ url, label, body }`
// sorted by URL, `label` `new` or `in_master` as the fetch found it and `body` the file's bytes in
// base64, so `parse` is pure. It holds mailing addresses and lives only under `raw/filings/`.
import { z } from 'zod';
import { repoRoot } from '../../../lib/paths.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { postedFilingUrl } from '../../../money/posted.ts';
import { loadFecMapping } from '../../../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../../../sources/fec-raw/mapping.ts';
import { joinNameColumns } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { newestBulkCopy, storedBody } from '../fec/bulk-fetch.ts';
import {
  FEC_SOURCE_ID,
  candidateIndex,
  readCandidateMaster,
  sameFacts,
} from '../fec/candidate-master.ts';
import type { CandidateFacts } from '../fec/candidate-master.ts';
import { parseCycle } from '../fec/cycle.ts';
import { LOADED_STATES, byteOrder, fecCandidateRow, sameCandidacy } from '../fec/row.ts';
import { f2Facts, f2Office } from './contest-map.ts';
import { readF2Line } from './f2-line.ts';
import { readPostedForm2 } from './posted.ts';
import { F2_FEED_URL, readF2Feed } from './rss.ts';
import type { F2FeedItem } from './rss.ts';

export const FEC_F2_SOURCE_ID = 'fec-f2';

/** A part's label: the candidate master did not list the candidate (`new`) or did (`in_master`). */
export type F2Label = 'new' | 'in_master';

/** One posted Form 2 of the snapshot body. */
export type F2Part = { readonly url: string; readonly label: F2Label; readonly body: Uint8Array };

const PartLineSchema = z.strictObject({
  url: z.string().regex(/^https:\/\/docquery\.fec\.gov\/dcdev\/posted\/[1-9]\d{0,9}\.fec$/u),
  label: z.enum(['new', 'in_master']),
  body: z.string().max(10_000_000),
});

const FILE_NUMBER = /\/([1-9]\d{0,9})\.fec$/u;

/** Pure and deterministic: the snapshot body of a set of parts, one JSON line each, sorted by URL. */
export function combineF2Parts(parts: readonly F2Part[]): Uint8Array {
  const lines = [...parts]
    .sort((a, b) => byteOrder(a.url, b.url))
    .map(
      (part) =>
        `${JSON.stringify({ url: part.url, label: part.label, body: Buffer.from(part.body).toString('base64') })}\n`,
    );
  return Buffer.from(lines.join(''), 'utf8');
}

/** The parts of a snapshot body; a line that is not a part fails the body. */
export function splitF2Parts(raw: Uint8Array): F2Part[] {
  const text = Buffer.from(raw).toString('utf8');
  const parts: F2Part[] = [];
  for (const line of text.split('\n')) {
    if (line === '') {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new FilingFormatError('a line of the body is not a posted Form 2');
    }
    const parsed = PartLineSchema.safeParse(value);
    if (!parsed.success) {
      throw new FilingFormatError('a line of the body is not a posted Form 2');
    }
    parts.push({
      url: parsed.data.url,
      label: parsed.data.label,
      body: new Uint8Array(Buffer.from(parsed.data.body, 'base64')),
    });
  }
  return parts;
}

function fileNumberOf(url: string): number {
  return Number(FILE_NUMBER.exec(url)?.[1] ?? '0');
}

let mappingCache: FecMapping | null = null;

/** The fecfile mapping, read once from the repository: a repository file, so `parse` stays deterministic. */
function defaultMapping(): FecMapping {
  mappingCache ??= loadFecMapping(repoRoot());
  return mappingCache;
}

/**
 * Pure: the rows of the Forms 2 labelled `new`, House and Senate of the 50 states and DC whose
 * election year is the cycle year. Of several Forms 2 of one candidate and election year (an
 * original and its amendments), the highest file number is read. A part whose F2 line cannot be
 * read, or that names no candidate, counts in `errors`. Every other Form 2 that gives no row (its
 * candidate in the master, a superseded version, another office, state or cycle) counts in
 * `withheld`.
 */
export function parseF2(raw: Uint8Array, parse: ParseContext, mapping: FecMapping): ParseResult {
  const cycle = parseCycle(parse);
  const all = splitF2Parts(raw);
  const parts = all
    .filter((part) => part.label === 'new')
    .sort((a, b) => fileNumberOf(b.url) - fileNumberOf(a.url));
  const seen = new Set<string>();
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  let errors = 0;
  let withheld = all.length - parts.length;
  for (const part of parts) {
    const record = readF2Line(part.body, mapping);
    if ('error' in record) {
      errors++;
      continue;
    }
    const amendmentKey = `${record.candidateId}|${String(record.electionYear)}`;
    if (seen.has(amendmentKey)) {
      withheld++;
      continue;
    }
    seen.add(amendmentKey);
    const office = f2Office(record);
    if (office === null || !LOADED_STATES.has(office.state) || record.electionYear !== cycle) {
      withheld++;
      continue;
    }
    if (record.partyCode !== '') {
      partyLabels.add(record.partyCode);
    }
    const name = joinNameColumns({
      last: record.lastName,
      first: record.firstName,
      middle: record.middleName,
      suffix: record.suffix,
    });
    const built = fecCandidateRow(
      {
        candId: record.candidateId,
        kind: office.kind,
        state: office.state,
        district: office.district,
        name: name ?? '',
        partyCode: record.partyCode,
        filedOn: record.dateSigned,
      },
      FEC_F2_SOURCE_ID,
      cycle,
      parse,
    );
    if (built.kind === 'error') {
      errors++;
      continue;
    }
    const existing = filings.get(built.key);
    if (existing === undefined) {
      filings.set(built.key, built.filing);
    } else if (!sameCandidacy(existing.row, built.filing.row)) {
      errors++;
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
    withheld,
  };
}

/** The counts of a run's Forms 2 against the candidate master (R2), for the run report. */
export type F2Check = {
  readonly forms: number;
  readonly newCandidates: number;
  readonly inMaster: number;
  readonly agreeing: number;
  readonly conflicts: number;
  readonly masterAvailable: boolean;
};

/**
 * Pure: the label of each part and the agreement counts. A Form 2 whose candidate `master` lists is
 * `in_master` and agrees when office, state, district (House) and party are the same.
 */
export function labelParts(
  read: readonly {
    readonly url: string;
    readonly candidateId: string;
    readonly body: Uint8Array;
  }[],
  master: ReadonlyMap<string, CandidateFacts> | null,
  mapping: FecMapping,
): { parts: F2Part[]; check: F2Check } {
  const parts: F2Part[] = [];
  let inMaster = 0;
  let agreeing = 0;
  let conflicts = 0;
  for (const item of read) {
    const listed = master?.get(item.candidateId);
    if (listed === undefined) {
      parts.push({ url: item.url, label: 'new', body: item.body });
      continue;
    }
    parts.push({ url: item.url, label: 'in_master', body: item.body });
    inMaster += 1;
    const record = readF2Line(item.body, mapping);
    const facts = 'error' in record ? null : f2Facts(record);
    if (facts !== null && sameFacts(facts, listed)) {
      agreeing += 1;
    } else {
      conflicts += 1;
    }
  }
  return {
    parts,
    check: {
      forms: read.length,
      newCandidates: read.length - inMaster,
      inMaster,
      agreeing,
      conflicts,
      masterAvailable: master !== null,
    },
  };
}

/** Every candidate the newest stored candidate master lists, or null when there is none readable. */
async function masterIndex(run: RunContext): Promise<Map<string, CandidateFacts> | null> {
  const copy = await newestBulkCopy(run.bucket, FEC_SOURCE_ID);
  const body = copy === null ? null : await storedBody(run.bucket, copy.bodyKey);
  if (body === null) {
    return null;
  }
  try {
    return candidateIndex(readCandidateMaster(body), null);
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return null;
    }
    throw error;
  }
}

/** The bytes of each posted Form 2 the previous snapshot already holds, by URL. */
async function previousBodies(ctx: AdapterContext): Promise<Map<string, Uint8Array>> {
  const key = ctx.previous?.rawKey ?? null;
  const body = key === null ? null : await storedBody(ctx.run.bucket, key);
  if (body === null) {
    return new Map();
  }
  try {
    return new Map(splitF2Parts(body).map((part) => [part.url, part.body]));
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return new Map();
    }
    throw error;
  }
}

const runChecks = new WeakMap<RunContext, F2Check>();

/** The Forms 2 counts of the run's `fec-f2` fetch, or null when it has not run. */
export function f2RunCheck(run: RunContext): F2Check | null {
  return runChecks.get(run) ?? null;
}

/**
 * The adapter's fetch: the feed, then each Form 2's posted file (reused from the previous snapshot
 * when it holds it), labelled against the newest candidate master. A posted file that cannot be read
 * fails the fetch, so the day's snapshot is `none` and nothing is inferred from a missing Form 2
 * (D-328).
 */
async function fetchF2(ctx: AdapterContext, mapping: () => FecMapping): Promise<RawSnapshot> {
  const run = ctx.run;
  const items: F2FeedItem[] = await readF2Feed(run);
  const reuse = await previousBodies(ctx);
  const read: { url: string; candidateId: string; body: Uint8Array }[] = [];
  let missing = 0;
  for (const item of items) {
    const url = postedFilingUrl(item.fileNumber);
    const kept = reuse.get(url);
    if (kept !== undefined) {
      read.push({ url, candidateId: item.candidateId, body: kept });
      continue;
    }
    const result = await readPostedForm2(run, item);
    if (result.kind !== 'ok') {
      missing += 1;
      continue;
    }
    read.push({ url, candidateId: item.candidateId, body: result.bytes });
  }
  if (missing > 0) {
    run.log.warn('fec_f2.missing', { missing, forms: items.length });
    throw new FilingFetchError('fetch_failed', 'a posted Form 2 could not be read');
  }
  const { parts, check } = labelParts(read, await masterIndex(run), mapping());
  runChecks.set(run, check);
  run.log.info('fec_f2.read', { ...check });
  return putRawSnapshot(run.bucket, {
    state: 'US',
    source: FEC_F2_SOURCE_ID,
    now: run.now,
    ext: 'txt',
    body: combineF2Parts(parts),
    url: F2_FEED_URL,
    status: 200,
    ...(parts.length === 0 || parts.length > 500
      ? {}
      : { parts: parts.map((part) => part.url).sort(byteOrder) }),
  });
}

/** The adapter with its own mapping, or the repository's fecfile mapping when null. */
export function createFecF2(deps: { mapping: FecMapping | null }): FilingAdapter {
  const mapping = (): FecMapping => deps.mapping ?? defaultMapping();
  return {
    id: FEC_F2_SOURCE_ID,
    state: 'US',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchF2(ctx, mapping),
    parse: (raw, parse) => parseF2(raw, parse, mapping()),
  };
}

/** The Forms 2 adapter, daily (D-945). */
export const fecF2Adapter: FilingAdapter = createFecF2({ mapping: null });
