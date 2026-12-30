// The notice adapters of the fragmented states (8.8 PIPE-crawl-candidates; D-325, D-693): one
// `<st>-notices` adapter per state turns the two-pass `candidate_name` findings stage 6 made on the
// county and municipal election offices' own notices, candidate lists and sample ballots into
// allow-listed filing rows. The body is built from the bucket, never fetched: the state's newest
// complete `candidates` file of `s06-extract`, joined with the last full snapshot's body, so a
// candidate found once stays in every snapshot until the election has passed and a page that
// disappears is never read as a withdrawal (D-328). A name is the only personal value a line holds;
// a line whose name matches a personal-data pattern is never turned into a row (D-084).
import { IsoDateSchema, SafeUrlSchema, SlugSchema, looksPersonal, text } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { z } from 'zod';
import {
  CandidateFindingRowSchema,
  NoticeRowSchema,
  UnitRowSchema,
} from '../../../extract/stage6-files.ts';
import type { CandidateFindingRow, NoticeRow } from '../../../extract/stage6-files.ts';
import { loadSources } from '../../../lib/data-files.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { loadStageRows } from '../../../stages/shared/stage-io.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { bodySha256, putRawSnapshot, readRawBody } from '../../raw-snapshot.ts';
import { readSourceSnapshot } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { electionFor, electionHint, noticeToday, resolveOffice } from './contest-map.ts';
import { noticeStatus, statusRank } from './status-map.ts';
import type { NoticeStatus } from './status-map.ts';

/** The class (c) states of D-325 and D-693, in byte order. */
export const CLASS_C_STATES = [
  'AZ',
  'CA',
  'CT',
  'FL',
  'GA',
  'IL',
  'MI',
  'MO',
  'MS',
  'NJ',
  'OH',
  'PA',
  'WI',
] as const;
export type ClassCState = (typeof CLASS_C_STATES)[number];

/** A notice names its candidates first name first, in reading order. */
export const NOTICE_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The stage and files the body is built from (PIPE-crawl-extract outputs). */
const EXTRACT_STAGE = 's06-extract';
const CANDIDATES_FILE = 'candidates';
const NOTICES_FILE = 'notices';

/** One line of a notice adapter's body: a candidate a page named for an office. */
export const NoticeBodyLineSchema = z.strictObject({
  office_slug: SlugSchema,
  name: text(120),
  page_url: SafeUrlSchema,
  page_kind: UnitRowSchema.shape.page_kind,
  page_title: text(300).nullable(),
  // The grounded `election_date` the same page states, when one exists.
  election_hint: IsoDateSchema.nullable(),
});
export type NoticeBodyLine = z.infer<typeof NoticeBodyLineSchema>;

/** The id of a state's notice adapter. */
export function noticeAdapterId(state: string): string {
  return `${state.toLowerCase()}-notices`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function lineOrder(a: NoticeBodyLine, b: NoticeBodyLine): number {
  return (
    byteOrder(a.office_slug, b.office_slug) ||
    byteOrder(a.name, b.name) ||
    byteOrder(a.page_url, b.page_url)
  );
}

/** The candidate's key within a body: its office and its name as written. */
function candidateKey(line: { readonly office_slug: string; readonly name: string }): string {
  return JSON.stringify([line.office_slug, line.name]);
}

/** One JSON object per line, keys in the schema's order, `\n` after each. */
export function encodeNoticeBody(lines: readonly NoticeBodyLine[]): Uint8Array {
  return Buffer.from(
    lines
      .map((line) =>
        JSON.stringify({
          office_slug: line.office_slug,
          name: line.name,
          page_url: line.page_url,
          page_kind: line.page_kind,
          page_title: line.page_title,
          election_hint: line.election_hint,
        }),
      )
      .map((line) => `${line}\n`)
      .join(''),
    'utf8',
  );
}

/** Each line of a body read against the schema; `null` for a line that is not one. */
function decodeLines(raw: Uint8Array): (NoticeBodyLine | null)[] {
  return Buffer.from(raw)
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        return null;
      }
      const parsed = NoticeBodyLineSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    });
}

/** The lines of a body this adapter wrote; throws FilingFormatError when any line is not one. */
export function decodeNoticeBody(raw: Uint8Array): NoticeBodyLine[] {
  const lines = decodeLines(raw);
  if (lines.some((line) => line === null)) {
    throw new FilingFormatError('not a notice body');
  }
  return lines.filter((line): line is NoticeBodyLine => line !== null);
}

/**
 * Decodes intact notice lines from a previously stored body, counting malformed lines instead of
 * discarding every other intact county notice. Throws FilingFormatError only when the entire body
 * is invalid (zero intact lines out of a non-empty body).
 */
export function decodePreviousNoticeBody(raw: Uint8Array): {
  readonly lines: NoticeBodyLine[];
  readonly skippedLines: number;
} {
  const decoded = decodeLines(raw);
  const valid = decoded.filter((line): line is NoticeBodyLine => line !== null);
  const skippedLines = decoded.length - valid.length;
  if (decoded.length > 0 && valid.length === 0) {
    throw new FilingFormatError('not a notice body');
  }
  return { lines: valid, skippedLines };
}

/**
 * Pure: the body (8.8 `fetch`), the union of (a) one line per current candidate row and (b) every
 * line of the previous body whose election is on or after today and whose (office, name) is not
 * in (a); sorted by office slug, then name, then page URL. `pageDates` holds each page's grounded
 * `election_date` values.
 */
export function buildNoticeBody(input: {
  readonly current: readonly CandidateFindingRow[];
  readonly pageDates: ReadonlyMap<string, readonly string[]>;
  readonly previous: readonly NoticeBodyLine[];
  readonly parse: ParseContext;
}): NoticeBodyLine[] {
  const today = noticeToday(input.parse);
  const lines = new Map<string, NoticeBodyLine>();
  for (const row of input.current) {
    const line: NoticeBodyLine = {
      office_slug: row.office_slug,
      name: row.name,
      page_url: row.page_url,
      page_kind: row.page_kind,
      page_title: row.page_title,
      election_hint: electionHint(
        row.office_slug,
        input.pageDates.get(row.page_url) ?? [],
        input.parse,
        today,
      ),
    };
    const id = JSON.stringify([line.office_slug, line.name, line.page_url]);
    if (!lines.has(id)) {
      lines.set(id, line);
    }
  }
  const found = new Set([...lines.values()].map(candidateKey));
  const kept = input.previous.filter(
    (line) =>
      !found.has(candidateKey(line)) &&
      electionFor(line.office_slug, line.election_hint, input.parse, today) !== null,
  );
  return [...lines.values(), ...kept].sort(lineOrder);
}

/** Each page's grounded `election_date` values from the state's notices file (contest findings). */
export function pageElectionDates(notices: readonly NoticeRow[]): Map<string, string[]> {
  const dates = new Map<string, string[]>();
  for (const row of notices) {
    if (
      row.ref_kind !== 'contest' ||
      row.field !== 'election_date' ||
      !IsoDateSchema.safeParse(row.value).success
    ) {
      continue;
    }
    const list = dates.get(row.url) ?? [];
    list.push(row.value);
    dates.set(row.url, list);
  }
  return dates;
}

type Candidate = { readonly row: ParsedFiling; readonly key: string; readonly rank: number };

/**
 * Pure (8.8 `parse`): one AllowedFilingRow per line. A line whose office the ParseContext does not
 * hold, or whose name is empty or looks personal, is an error; a line whose office has no election
 * on or after today, and a second line of one candidate (another page naming the same person for
 * the same election), is withheld and counted. Of a candidate's lines the one with the later
 * stage is kept, then the first in body order.
 */
export function parseNoticeBody(source: string, raw: Uint8Array, parse: ParseContext): ParseResult {
  const decoded = decodeLines(raw);
  if (decoded.length > 0 && decoded.every((line) => line === null)) {
    throw new FilingFormatError('not a notice body');
  }
  const today = noticeToday(parse);
  const offices = new Map(parse.offices.map((office) => [office.slug, office]));
  const jurisdictions = new Map(parse.jurisdictions.map((unit) => [unit.key, unit.name]));
  // Insertion order is kept when a later line replaces an earlier one.
  const chosen = new Map<string, Candidate>();
  let errors = 0;
  let withheld = 0;
  for (const line of decoded) {
    if (line === null) {
      errors += 1;
      continue;
    }
    const slug = resolveOffice(line, parse);
    const office = slug === null ? undefined : offices.get(slug);
    const name = line.name.trim();
    if (slug === null || office === undefined || name === '' || looksPersonal(name)) {
      errors += 1;
      continue;
    }
    const election = electionFor(slug, line.election_hint, parse, today);
    if (election === null) {
      withheld += 1;
      continue;
    }
    let key: string;
    try {
      key = filingKey({
        state: parse.state,
        source,
        electionDate: election.date,
        officeText: office.title,
        rawName: name,
      });
    } catch {
      errors += 1;
      continue;
    }
    const status: NoticeStatus = noticeStatus(line.page_title, line.page_url);
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, NOTICE_NAME_FORMAT),
      office_text: office.title,
      district_text: null,
      jurisdiction_text: jurisdictions.get(office.jurisdictionKey) ?? null,
      // Party on candidates is never read from a notice's layout (D-944).
      party: null,
      filed_on: null,
      status,
      election_date: election.date,
      source_url: line.page_url,
    };
    const candidate: Candidate = {
      row: { row, electionKind: election.kind, officeHint: slug, facts: [] },
      key,
      rank: statusRank(status),
    };
    const earlier = chosen.get(key);
    if (earlier === undefined) {
      chosen.set(key, candidate);
      continue;
    }
    withheld += 1;
    if (candidate.rank > earlier.rank) {
      chosen.set(key, candidate);
    }
  }
  return {
    rows: [...chosen.values()].map((candidate) => candidate.row),
    errors,
    partyLabels: [],
    // The statuses come from the three page rules, not from a label the page prints (8.3).
    statusLabels: [],
    withheld,
  };
}

/** The rows of one of the state's `s06-extract` files, none when the state has no complete output listing it. */
async function extractRows<T>(
  run: RunContext,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  return (await loadStageRows(run, EXTRACT_STAGE, state, name, schema)) ?? [];
}

let listUrls: Promise<ReadonlyMap<string, string>> | null = null;

/** The election authority page of a notice source's data/sources.yaml entry. */
async function sourceListUrl(id: string): Promise<string> {
  listUrls ??= loadSources().then(
    (entries) => new Map(entries.map((entry) => [entry.id, entry.url])),
  );
  const url = (await listUrls).get(id);
  if (url === undefined) {
    throw new Error('the notice source has no data/sources.yaml entry');
  }
  return url;
}

export type NoticeAdapterDeps = {
  /** The snapshot's `url`; the source's data/sources.yaml `url` when not given. */
  readonly listUrl?: (id: string) => Promise<string>;
};

/** A notice adapter of any state code: the registered ones are `crawlNoticesAdapter`'s. */
export function noticeAdapterOf(state: string, deps: NoticeAdapterDeps = {}): FilingAdapter {
  const id = noticeAdapterId(state);
  const listUrl = deps.listUrl ?? sourceListUrl;
  return {
    id,
    state,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: true,
    async fetch(ctx: AdapterContext): Promise<RawSnapshot | null> {
      const { bucket } = ctx.run;
      const current = await extractRows(ctx.run, state, CANDIDATES_FILE, CandidateFindingRowSchema);
      const notices = await extractRows(ctx.run, state, NOTICES_FILE, NoticeRowSchema);
      const last = await readSourceSnapshot(bucket, state, id);
      let previous: NoticeBodyLine[] = [];
      if (last !== null) {
        let raw: Uint8Array;
        try {
          raw = await readRawBody(bucket, last.raw_key);
        } catch {
          // Without the last body the candidates found earlier would be lost: no snapshot.
          throw new FilingFetchError('fetch_failed', 'the last notice body is not stored');
        }
        try {
          const decoded = decodePreviousNoticeBody(raw);
          previous = decoded.lines;
          if (decoded.skippedLines > 0) {
            ctx.run.log.warn('filings.notice_previous_lines_skipped', {
              source: id,
              state,
              skippedLines: decoded.skippedLines,
              retainedLines: decoded.lines.length,
            });
          }
        } catch {
          throw new FilingFetchError('fetch_failed', 'the last notice body does not read');
        }
      }
      const body = encodeNoticeBody(
        buildNoticeBody({
          current,
          pageDates: pageElectionDates(notices),
          previous,
          parse: ctx.parse,
        }),
      );
      if (last !== null && bodySha256(body) === last.raw_sha256) {
        return null;
      }
      return putRawSnapshot(bucket, {
        state,
        source: id,
        now: ctx.run.now,
        // An NDJSON body: one JSON object per line, stored as text.
        ext: 'txt',
        body,
        url: await listUrl(id),
        status: 200,
      });
    },
    parse(raw: Uint8Array, parse: ParseContext): ParseResult {
      return parseNoticeBody(id, raw, parse);
    },
  };
}

/** The `<st>-notices` adapter of a class (c) state (8.8). */
export function crawlNoticesAdapter(state: ClassCState): FilingAdapter {
  return noticeAdapterOf(state);
}

/** The eleven notice adapters, sorted by id. */
export const CRAWL_NOTICE_ADAPTERS: readonly FilingAdapter[] = CLASS_C_STATES.map((state) =>
  crawlNoticesAdapter(state),
);
