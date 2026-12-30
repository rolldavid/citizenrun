import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import type { FetchResult } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { mapStatus, UnmappedStatusError } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParsedFiling,
  ParseResult,
  RawSnapshot,
} from '../../types.ts';
import { contestOf, resolveOffice } from './contest-map.ts';
import { WY_SOS_STATUS, wyParty } from './status-map.ts';

export const WY_LIST_PAGE = 'https://sos.wyo.gov/Elections/Default.aspx';
type List = 'General' | 'Primary';
const SOURCES = { General: 'wy-sos', Primary: 'wy-sos-primary-election' } as const;

export const WY_SOS_COLUMNS = [
  'Election',
  'Office Sought',
  'Party Affiliation',
  'Candidate Last Name',
  'Candidate First Name',
  'Candidate Middle Name',
  'Candidate Suffix',
  'Mailing Address',
  'Mailing City State & Zip',
  'Campaign Telephone',
  'Email Address',
  'Web Address',
  'Date Filed',
  'Date Withdrawn',
  'Ballot Name',
] as const;

function listUrl(list: List, year: string): string {
  return (
    'https://sos.wyo.gov/Elections/Docs/' +
    year +
    '/' +
    year +
    '_WY_' +
    list +
    '_Election_Candidates.csv'
  );
}

function latestLink(html: string, list: List): string | null {
  const $ = load(html);
  let latest: string | null = null;
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href') ?? '';
    if (!URL.canParse(href, WY_LIST_PAGE)) continue;
    const url = new URL(href, WY_LIST_PAGE);
    const year = /^\/Elections\/Docs\/(\d{4})\//u.exec(url.pathname)?.[1];
    if (year && url.href === listUrl(list, year) && (latest === null || url.href > latest))
      latest = url.href;
  }
  return latest;
}

function refusal(
  run: AdapterContext['run'],
  url: string,
  result: Exclude<FetchResult, { kind: 'ok' }>,
): FilingFetchError {
  if (result.kind === 'not_modified') {
    return new FilingFetchError('fetch_failed');
  }
  return recordHostFailure(run, url, result);
}

// Keep the two archived source ids independent, including their validators and withdrawal diffs.
async function fetchList(
  list: List,
  { run, previous }: AdapterContext,
): Promise<RawSnapshot | null> {
  assertHostAvailable(run, WY_LIST_PAGE);
  const page = await run.fetcher.fetch({ url: WY_LIST_PAGE, class: 'adapter', state: 'WY' });
  if (page.kind !== 'ok') throw refusal(run, WY_LIST_PAGE, page);
  const html = await run.bucket.getBytes(page.cacheKey);
  const url = html === null ? null : latestLink(new TextDecoder().decode(html), list);
  if (url === null) throw new FilingFetchError('fetch_failed');
  const id = SOURCES[list];
  const bodyKey = rawSnapshotKey('WY', id, run.now, 'csv');
  const same = previous?.url === url;
  assertHostAvailable(run, url);
  const result = await run.fetcher.download(
    {
      url,
      class: 'adapter',
      state: 'WY',
      purpose: 'snapshot:' + id,
      ...(same
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified' && same) return null;
  if (result.kind !== 'ok') throw refusal(run, url, result);
  return recordRawSnapshot(run.bucket, {
    bodyKey,
    url,
    fetchedAt: run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    bytes: result.bytes,
    sha256: result.sha256,
  });
}

/** True when position `at`, after any spaces, ends a field: a comma, a line break or the end. */
function endsField(text: string, at: number): boolean {
  let i = at;
  while (text[i] === ' ' || text[i] === '\t') i++;
  const next = text[i];
  return next === undefined || next === ',' || next === '\r' || next === '\n';
}

/**
 * The list quotes every cell but writes a nickname's quotes inside a quoted cell unescaped
 * (`"Name "Nick""`). Inside a quoted cell, a quote that neither ends the cell nor starts an
 * escaped pair is doubled, so the CSV reader keeps it as text.
 */
export function escapeStrayQuotes(text: string): string {
  let out = '';
  let quoted = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if (!quoted) {
      if (c === '"' && fieldStart) quoted = true;
      fieldStart =
        c === ',' || c === '\r' || c === '\n' || (fieldStart && (c === ' ' || c === '\t'));
      out += c;
    } else if (c !== '"') {
      out += c;
    } else if (endsField(text, i + 1)) {
      quoted = false;
      out += c;
    } else if (text[i + 1] === '"' && !endsField(text, i + 2)) {
      out += '""';
      i++;
    } else {
      out += '""';
    }
  }
  return out;
}

const CalendarDateSchema = z.iso.date();

function dateOf(text: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(text);
  if (!match) return null;
  const date = CalendarDateSchema.safeParse([match[3], match[1], match[2]].join('-'));
  return date.success ? date.data : null;
}

// Use the statewide calendar for the roster's year, including a retention or vacancy
// on that ballot even when the individual office has no scheduled contest.
function electionDate(
  ctx: ParseContext,
  list: List,
  year: string,
  party: string | null,
): string | null {
  const kind = list === 'Primary' ? 'primary' : 'general';
  const offices = new Set(
    ctx.offices
      .filter((o) => !o.placeholder && o.jurisdictionKey === 'state:WY')
      .map((o) => o.slug),
  );
  const dates = new Set(
    ctx.elections
      .filter(
        (e) =>
          offices.has(e.officeSlug) &&
          e.kind === kind &&
          e.date.startsWith(year + '-') &&
          e.party === (kind === 'primary' ? party : null),
      )
      .map((e) => e.date),
  );
  return dates.size === 1 ? ([...dates][0] ?? null) : null;
}

function parseList(raw: Uint8Array, ctx: ParseContext, list: List): ParseResult {
  let records: string[][];
  try {
    records = parseCsv(escapeStrayQuotes(new TextDecoder('utf-8', { fatal: true }).decode(raw)), {
      skip_empty_lines: true,
      trim: true,
    });
  } catch {
    // CSV diagnostics can include contact cells.
    throw new FilingFormatError('invalid Wyoming candidate CSV');
  }
  const [header, ...data] = records;
  if (
    header?.length !== WY_SOS_COLUMNS.length ||
    !header.every((v, i) => v === WY_SOS_COLUMNS[i])
  ) {
    throw new FilingFormatError('unexpected Wyoming candidate columns');
  }
  const rows: ParsedFiling[] = [];
  const parties = new Set<string>();
  const statuses = new Set<string>();
  const seen = new Set<string>();
  const dates = new Map<string, string | null>();
  let errors = 0;
  for (const cells of data) {
    const field = (i: number) => (cells[i] ?? '').trim();
    const election = /^(\d{4}) (PRIMARY|GENERAL) ELECTION$/u.exec(field(0));
    const year = election?.[1];
    if (!year || election[2] !== list.toUpperCase())
      throw new FilingFormatError('unexpected Wyoming election');
    const office = field(1).replace(/\s+/gu, ' ');
    const label = field(2);
    const party = wyParty(label);
    const name = joinNameColumns({
      last: field(3),
      first: field(4),
      middle: field(5),
      suffix: field(6),
    });
    const filed = dateOf(field(12));
    const withdrawn = field(13);
    if (withdrawn !== '' && dateOf(withdrawn) === null)
      throw new UnmappedStatusError('unrecognised withdrawal date');
    const statusLabel = withdrawn === '' ? 'filed' : 'withdrawn';
    const contest = contestOf(office);
    const dateKey = year + '|' + (list === 'Primary' ? (party ?? '') : '');
    if (!dates.has(dateKey)) dates.set(dateKey, electionDate(ctx, list, year, party));
    const date = dates.get(dateKey);
    if (
      !date ||
      name === null ||
      (field(12) !== '' && filed === null) ||
      (list === 'Primary' && (party === null || contest?.retention))
    ) {
      errors++;
      continue;
    }
    const parsed = AllowedFilingRowSchema.safeParse({
      name,
      ...nameParts(name, 'last_first'),
      office_text: office,
      district_text: contest?.label ?? null,
      jurisdiction_text: 'Wyoming',
      party,
      filed_on: filed,
      status: mapStatus(WY_SOS_STATUS, statusLabel),
      election_date: date,
      source_url: listUrl(list, year),
    });
    if (!parsed.success) {
      errors++;
      continue;
    }
    const row = parsed.data;
    const key = filingKey({
      state: 'WY',
      source: SOURCES[list],
      electionDate: date,
      officeText: office,
      rawName: name,
    });
    if (seen.has(key)) {
      errors++;
      continue;
    }
    seen.add(key);
    if (label !== '') parties.add(label);
    statuses.add(statusLabel);
    rows.push({
      row,
      electionKind: contest?.retention ? 'retention' : list === 'Primary' ? 'primary' : 'general',
      officeHint: resolveOffice(row, ctx, list === 'Primary' ? 'primary' : 'general'),
      facts: [],
    });
  }
  return { rows, errors, partyLabels: [...parties].sort(), statusLabels: [...statuses].sort() };
}

function adapter(list: List): FilingAdapter {
  return {
    id: SOURCES[list],
    state: 'WY',
    class: 'fragmented',
    conditional: true,
    coversLocalOffices: false,
    fetch: (ctx) => fetchList(list, ctx),
    parse: (raw, ctx) => parseList(raw, ctx, list),
  };
}

export const wySos = adapter('General');
export const wySosPrimaryElection = adapter('Primary');
