// The Missouri Secretary of State adapter: the "Certified Candidate Filing" application's front page
// links the current election's "Cumulative List of Candidates", one HTML page that holds the whole
// list: an `<h3>` heading per office, then one table per party whose caption names the party, each
// with the columns Name, Mailing Address, Random Number and Date Filed. Candidates for statewide,
// congressional, legislative and circuit judge offices file with the Secretary of State; county
// candidates file with the county election authority and April candidates with each political
// subdivision, so the adapter is `fragmented` and covers no local office (D-325).
//
// The page carries each candidate's mailing address (D-084): it is downloaded straight into
// raw/filings/ and never through the fetch cache, and `parse` reads each row's cells by the indexes
// of its allow-listed columns only, so the address column is never read into a variable.
//
// The page names its election (`2026 Primary Election`); the date is the state's contest of that
// kind and year in the parse context, the party's primary for a primary.
import { load } from 'cheerio';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { chooseListLink } from '../../../lib/reachability.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingSidecarSchema, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  ContestElection,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { moDistrictText, resolveOffice } from './contest-map.ts';
import { MO_SOS_PRESENCE_STATUS, moParty } from './status-map.ts';

export const MO_SOS_SOURCE_ID = 'mo-sos';
export const MO_STATE = 'MO';

/** The application's front page, which links the current election's list; the snapshot entry's `page`. */
export const MO_FRONT_PAGE = 'https://s1.sos.mo.gov/candidatesonweb/';

/** The list link of the front page, as the snapshot entry's `link_pattern` writes it. */
export const MO_LIST_LINK = String.raw`/candidatesonweb/DisplayCandidatesPlacement\.aspx\?ElectionCode=\d+$`;

/** A candidate table's header, in order. */
export const MO_SOS_COLUMNS: readonly string[] = [
  'Name',
  'Mailing Address',
  'Random Number',
  'Date Filed',
];
/** The list's columns that carry contact data. */
export const MO_SOS_CONTACT_COLUMNS: readonly string[] = ['Mailing Address'];

/** The Name cell is written first name first (`First M. Last Jr.`). */
export const MO_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The list's own heading and the caption of its summary table, which holds counts, not candidates. */
const LIST_HEADING = 'Certified Candidate List';
const SUMMARY_CAPTION = 'Summary';

/** The page's election heading: `<year> Primary Election` or `<year> General Election`. */
const ELECTION_HEADING = /^(?<year>\d{4}) (?<kind>Primary|General) Election$/u;

/** A Date Filed cell: `M/D/YYYY`. */
const FILED_DATE = /^(?<month>\d{1,2})\/(?<day>\d{1,2})\/(?<year>\d{4})$/u;

/** Every row is a filing for an office in Missouri. */
const JURISDICTION = 'Missouri';

/** The indexes of the allow-listed cells of a candidate row; index 1, the mailing address, is never read. */
const COLUMN = { name: 0, filed: 3 } as const;

/** The fields of one row `parse` keeps. */
type Read = {
  readonly name: string;
  readonly officeText: string;
  readonly partyLabel: string;
  readonly filedOn: string | null;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** `M/D/YYYY` as an ISO date; null for a value that is not a calendar date. */
export function moFiledDate(text: string): string | null {
  const match = FILED_DATE.exec(text);
  if (match?.groups === undefined) {
    return null;
  }
  const year = Number(match.groups['year']);
  const month = Number(match.groups['month']);
  const day = Number(match.groups['day']);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** The date most of `elections` share (the earliest of a tie); null with none. */
function commonDate(elections: readonly ContestElection[]): string | null {
  const counts = new Map<string, number>();
  for (const election of elections) {
    counts.set(election.date, (counts.get(election.date) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [date, count] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (best === null || count > (counts.get(best) ?? 0)) {
      best = date;
    }
  }
  return best;
}

/**
 * The election of a row in the list's year: the placed office's election of the list's kind (the
 * row's party's primary for a primary list, the general with no party for a general list), else
 * the date most of the state's elections of that kind and party have that year. Null when the
 * context has no such election that year.
 */
export function moElection(
  input: { year: number; kind: ElectionKind; party: string | null; officeSlug: string | null },
  parse: ParseContext,
): string | null {
  const party = input.kind === 'primary' ? input.party : null;
  const same = parse.elections.filter(
    (election) =>
      election.date.startsWith(`${String(input.year)}-`) &&
      election.kind === input.kind &&
      election.party === party,
  );
  const own =
    input.officeSlug === null
      ? undefined
      : same.find((election) => election.officeSlug === input.officeSlug);
  return own?.date ?? commonDate(same);
}

/** The list's election (year and kind) and its rows' kept fields; throws FilingFormatError for any other page. */
function readList(html: string): {
  year: number;
  kind: ElectionKind;
  sourceUrl: string;
  reads: Read[];
  errors: number;
} {
  const $ = load(html);
  const main = $('#main');
  if (main.length !== 1 || clean(main.children('h1').first().text()) !== LIST_HEADING) {
    throw new FilingFormatError('the body is not the cumulative candidate list');
  }
  const heading = ELECTION_HEADING.exec(clean(main.children('h2').first().text()));
  if (heading?.groups === undefined) {
    throw new FilingFormatError('the list names no primary or general election');
  }
  const year = Number(heading.groups['year']);
  const kind: ElectionKind = heading.groups['kind'] === 'Primary' ? 'primary' : 'general';
  // The page's own address (its form posts back to it), when it is the list's; else the front page.
  const action = $('form#form1').attr('action');
  let sourceUrl = MO_FRONT_PAGE;
  if (action !== undefined) {
    try {
      const resolved = new URL(action, MO_FRONT_PAGE);
      if (new RegExp(MO_LIST_LINK, 'u').test(resolved.href) && resolved.protocol === 'https:') {
        sourceUrl = resolved.href;
      }
    } catch {
      // A malformed action leaves the front page as the rows' address.
    }
  }

  let office: string | null = null;
  let tables = 0;
  let errors = 0;
  const reads: Read[] = [];
  for (const element of main.children().toArray()) {
    if (element.tagName === 'h3') {
      office = clean($(element).text());
      continue;
    }
    if (element.tagName !== 'table') {
      continue;
    }
    const caption = clean($(element).children('caption').text());
    if (caption === SUMMARY_CAPTION) {
      continue;
    }
    if (office === null || office === '' || caption === '') {
      throw new FilingFormatError('a candidate table has no office heading or party caption');
    }
    const rows = $(element).find('tr').toArray();
    const header = $(rows[0])
      .children('th')
      .toArray()
      .map((cell) => clean($(cell).text()));
    if (
      header.length !== MO_SOS_COLUMNS.length ||
      header.some((value, index) => value !== MO_SOS_COLUMNS[index])
    ) {
      throw new FilingFormatError('a header is not the layout of the cumulative candidate list');
    }
    tables += 1;
    for (const row of rows.slice(1)) {
      const cells = $(row).children('td');
      if (cells.length !== MO_SOS_COLUMNS.length) {
        errors += 1;
        continue;
      }
      const name = clean(cells.eq(COLUMN.name).text());
      const filedText = clean(cells.eq(COLUMN.filed).text());
      const filedOn = filedText === '' ? null : moFiledDate(filedText);
      if (name === '' || (filedText !== '' && filedOn === null)) {
        errors += 1;
        continue;
      }
      reads.push({ name, officeText: office, partyLabel: caption, filedOn });
    }
  }
  if (tables === 0) {
    throw new FilingFormatError('the list has no candidate table');
  }
  return { year, kind, sourceUrl, reads, errors };
}

/**
 * The office text of each read: as the heading writes it, or, for a candidate listed in the
 * primaries of two or more parties for one office, followed by ` (<the caption>)`, so the rows of
 * such a pair get distinct filing keys; the contest map strips the suffix.
 */
function officeTexts(reads: readonly Read[], kind: ElectionKind): string[] {
  const parties = new Map<string, Set<string>>();
  for (const read of reads) {
    const key = `${read.officeText}\u0000${read.name}`;
    const set = parties.get(key) ?? new Set<string>();
    set.add(read.partyLabel);
    parties.set(key, set);
  }
  return reads.map((read) =>
    kind === 'primary' && (parties.get(`${read.officeText}\u0000${read.name}`)?.size ?? 0) > 1
      ? `${read.officeText} (${read.partyLabel})`
      : read.officeText,
  );
}

/** Pure: the bytes of the cumulative list page to allow-listed rows. */
function parseMoList(raw: Uint8Array, parse: ParseContext): ParseResult {
  const html = decodeHtml(raw, null);
  const list = readList(html);
  let errors = list.errors;
  const texts = officeTexts(list.reads, list.kind);
  const rows: ParsedFiling[] = [];
  const seen = new Map<string, string>();
  list.reads.forEach((read, index) => {
    const officeText = texts[index] ?? read.officeText;
    const party = moParty(read.partyLabel);
    const base: Omit<AllowedFilingRow, 'election_date'> = {
      name: read.name,
      ...nameParts(read.name, MO_SOS_NAME_FORMAT),
      office_text: officeText,
      district_text: moDistrictText(read.officeText),
      jurisdiction_text: JURISDICTION,
      party,
      filed_on: read.filedOn,
      status: MO_SOS_PRESENCE_STATUS,
      source_url: list.sourceUrl,
    };
    // The office is placed before its election is known (a date no election has, so a tie of
    // several offices stays unplaced here); the election is then the placed office's own.
    const placed = resolveOffice({ ...base, election_date: `${String(list.year)}-01-01` }, parse);
    const date = moElection({ year: list.year, kind: list.kind, party, officeSlug: placed }, parse);
    if (date === null) {
      errors += 1;
      return;
    }
    const row: AllowedFilingRow = { ...base, election_date: date };
    const key = filingKey({
      state: MO_STATE,
      source: MO_SOS_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const text = JSON.stringify(row);
    const before = seen.get(key);
    if (before !== undefined) {
      // The same filing listed twice is one filing; two rows that disagree under one key are an error.
      if (before !== text) {
        errors += 1;
      }
      return;
    }
    seen.set(key, text);
    rows.push({
      row,
      electionKind: list.kind,
      officeHint: resolveOffice(row, parse),
      facts: [],
    });
  });
  return {
    rows,
    errors,
    partyLabels: [...new Set(list.reads.map((read) => read.partyLabel))].sort(byteOrder),
    statusLabels: [],
  };
}

/** The FilingFetchError of a refused or failed request. */
function fetchError(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/** The https address of the list the front page links (the greatest when several match), or null. */
export function listLink(html: string, pageUrl: string): string | null {
  const link = chooseListLink(html, pageUrl, MO_LIST_LINK);
  // https only (crawl policy rule 9): an http link is never taken, nor upgraded here.
  return link !== null && link.startsWith('https://') ? link : null;
}

/**
 * The adapter's fetch: the front page through the fetch layer, then the list it links downloaded
 * into raw/filings/. The list sends no validators, so a body equal by SHA-256 to the last snapshot
 * of the same address is not modified (null): the body is removed and an `unchanged` sidecar
 * records the fetch, as the archiver does (D-945).
 */
export async function fetchMoList(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const page = await fetcher.fetch({ url: MO_FRONT_PAGE, class: 'adapter', state: MO_STATE });
  if (page.kind !== 'ok') {
    throw fetchError(page);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the front page is not in the cache');
  }
  const url = listLink(decodeHtml(html, page.contentType), page.finalUrl);
  if (url === null) {
    throw new FilingFetchError('fetch_failed', 'the front page links no candidate list');
  }
  const now = ctx.run.now.toISOString();
  const day = now.slice(0, 10);
  const hhmmss = now.slice(11, 19).replaceAll(':', '');
  const bodyKey = bucketKeys.rawFilings(MO_STATE, day, MO_SOS_SOURCE_ID, hhmmss, 'html');
  const result = await fetcher.download(
    { url, class: 'adapter', state: MO_STATE, purpose: `snapshot:${MO_SOS_SOURCE_ID}` },
    bodyKey,
  );
  if (result.kind !== 'ok') {
    throw fetchError(result);
  }
  const previous = ctx.previous !== null && ctx.previous.url === url ? ctx.previous : null;
  if (previous !== null && previous.sha256 === result.sha256) {
    await ctx.run.bucket.delete([bodyKey]);
    await ctx.run.bucket.putJson(
      bucketKeys.rawFilingsSidecar(MO_STATE, day, MO_SOS_SOURCE_ID, hhmmss),
      {
        url,
        fetched_at: now,
        status: result.status,
        etag: result.etag,
        last_modified: result.lastModified,
        sha256: result.sha256,
        bytes: result.bytes,
        unchanged: true as const,
      },
      FilingSidecarSchema,
    );
    return null;
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url,
    fetchedAt: now,
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

/** The adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createMoSos(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MO_SOS_SOURCE_ID,
    state: MO_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchMoList(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMoList,
  };
}

/** The Missouri adapter; its fetch uses the run's fetcher. */
export const moSos: FilingAdapter = createMoSos({ fetcher: null });
