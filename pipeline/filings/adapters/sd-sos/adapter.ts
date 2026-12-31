// South Dakota Secretary of State candidate list adapter (`sd-sos`): reads the public candidate
// rows from `https://vip.sdsos.gov/who-filed` (and its TotalVote public portal API
// `https://sd-prd-publicportalapi.totalvote.com` / Export to CSV snapshot).
//
// Supported snapshot formats (all strictly contact-free — zero PII):
// 1. Official CSV export (`Name,Contest,Political Party Preference,District,Election Date,Ballot Order`)
// 2. Public JSON candidate payloads from the TotalVote portal API
// 3. Public HTML candidate table snapshots rendered by `vip.sdsos.gov/who-filed`
//
// Any extra personal-contact columns or fields (addresses, phones, emails) are never read or
// persisted, and every output row is verified against `looksPersonal`.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import {
  SD_EXPORT_CONTROL,
  SD_SETTLE_CONTROL,
  SD_SOS_DATA_HOST,
  SD_SOS_HOST,
  SD_SOS_SOURCE_ID,
  SD_WHO_FILED_URL,
} from '../../../collect/recipes/sd/sd-sos.ts';
import { BrowserExportError, openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostAccessStop } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export { SD_SOS_SOURCE_ID, SD_WHO_FILED_URL };
export const SD_STATE = 'SD';
export const SD_SOS_HOSTS: readonly string[] = [SD_SOS_HOST, SD_SOS_DATA_HOST];
export const SD_SOS_DEFAULT_API_URL = `https://${SD_SOS_DATA_HOST}/api/Candidate/GetWhoFiledCandidates?eid=774`;

/** The exact six allow-listed columns written by `vip.sdsos.gov/who-filed` Export to CSV. */
export const SD_SOS_COLUMNS = [
  'Name',
  'Contest',
  'Political Party Preference',
  'District',
  'Election Date',
  'Ballot Order',
] as const;

/** Contact columns that must never be copied or parsed if added in a portal revision. */
export const SD_SOS_FORBIDDEN_COLUMNS: readonly string[] = [
  'Address',
  'Mailing Address',
  'Residential Address',
  'Email',
  'Email Address',
  'Phone',
  'Phone Number',
  'City',
  'Zip',
];

const COL = {
  name: 0,
  contest: 1,
  party: 2,
  district: 3,
  electionDate: 4,
  ballotOrder: 5,
} as const;

const MAX_BYTES = 20_000_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const SLASH_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const NO_DISTRICT_RE = /^(?:n\/a|none|statewide)?$/iu;
const NON_PARTISAN_RE = /^(?:non[\s-]?partisan|np|none|n\/a)$/iu;

/** One contact-free normalized South Dakota candidate row. */
export type SdSosRawRow = {
  readonly name: string;
  readonly contest: string;
  readonly party: string;
  readonly district: string;
  readonly electionDate: string;
  readonly ballotOrder: string;
};

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function csvQuote(value: string): string {
  const sanitized = value.replace(/\r?\n/gu, ' ');
  return /[",]/u.test(sanitized) ? `"${sanitized.replaceAll('"', '""')}"` : sanitized;
}

function decodeUtf8(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith('\ufeff') ? text.slice(1) : text;
}

/** Parses `YYYY-MM-DD` or `M/D/YYYY` (with optional time) into a valid ISO calendar date. */
export function parseSdDate(raw: string): string | null {
  const text = clean(raw);
  if (text === '') return null;
  let iso: string | null = null;
  const isoMatch = ISO_DATE_RE.exec(text);
  if (isoMatch !== null) {
    iso = `${isoMatch[1] ?? ''}-${isoMatch[2] ?? ''}-${isoMatch[3] ?? ''}`;
  } else {
    const slashMatch = SLASH_DATE_RE.exec(text);
    if (slashMatch !== null) {
      iso = `${slashMatch[3] ?? ''}-${(slashMatch[1] ?? '').padStart(2, '0')}-${(slashMatch[2] ?? '').padStart(2, '0')}`;
    }
  }
  if (iso === null || !IsoDateSchema.safeParse(iso).success) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Infers election kind from the parsed election date and ParseContext (June primary vs November general). */
export function sdElectionKind(date: string, parse: ParseContext): ElectionKind {
  const matched = parse.elections.find((election) => election.date === date);
  if (matched !== undefined) return matched.kind;
  const month = Number(date.slice(5, 7));
  if (month === 6) return 'primary';
  if (month === 11) return 'general';
  return 'special';
}

function pickJsonField(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    for (const [actualKey, value] of Object.entries(obj)) {
      if (actualKey.toLowerCase() === key.toLowerCase() && value !== null && value !== undefined) {
        if (typeof value === 'string' || typeof value === 'number') {
          return clean(String(value));
        }
      }
    }
  }
  return '';
}

function extractRowsFromJson(text: string): SdSosRawRow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FilingFormatError('South Dakota SOS JSON body is not valid JSON');
  }
  const items: unknown[] | null = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null
      ? (['candidates', 'Candidates', 'data', 'Data', 'results', 'Results', 'items', 'Items']
          .map((key) => (parsed as Record<string, unknown>)[key])
          .find((value): value is unknown[] => Array.isArray(value)) ?? null)
      : null;

  if (items === null) {
    throw new FilingFormatError('South Dakota SOS JSON body contains no candidate array');
  }

  const out: SdSosRawRow[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) {
      throw new FilingFormatError('South Dakota SOS JSON candidate item is not an object');
    }
    const obj = item as Record<string, unknown>;
    const name =
      pickJsonField(obj, ['Name', 'CandidateName', 'BallotName', 'FullName']) ||
      clean(
        `${pickJsonField(obj, ['FirstName', 'CandidateFirstName'])} ${pickJsonField(obj, ['LastName', 'CandidateLastName'])}`,
      );
    const contest = pickJsonField(obj, ['Contest', 'ContestName', 'Office', 'OfficeName', 'Race']);
    const party = pickJsonField(obj, [
      'Political Party Preference',
      'PoliticalPartyPreference',
      'Party',
      'PartyName',
      'PartyPreference',
    ]);
    const district = pickJsonField(obj, ['District', 'DistrictName', 'Jurisdiction']);
    const electionDate = pickJsonField(obj, ['Election Date', 'ElectionDate']);
    const ballotOrder = pickJsonField(obj, ['Ballot Order', 'BallotOrder']);
    out.push({ name, contest, party, district, electionDate, ballotOrder });
  }
  return out;
}

function extractRowsFromHtml(text: string): SdSosRawRow[] {
  const $ = load(text);
  const tables = $('table').toArray();
  const wanted = SD_SOS_COLUMNS.map((c) => c.toLowerCase());

  for (const table of tables) {
    const trs = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table').get(0) === table)
      .map((tr) =>
        $(tr)
          .children('th,td')
          .toArray()
          .map((cell) => clean($(cell).text())),
      )
      .filter((cells) => cells.length > 0);
    const [header, ...body] = trs;
    if (header === undefined) continue;
    const folded = header.map((h) => h.toLowerCase());
    const idxName = folded.indexOf(wanted[COL.name] ?? '');
    const idxContest = folded.indexOf(wanted[COL.contest] ?? '');
    const idxDate = folded.indexOf(wanted[COL.electionDate] ?? '');
    if (idxName === -1 || idxContest === -1 || idxDate === -1) continue;
    const idxParty = folded.indexOf(wanted[COL.party] ?? '');
    const idxDistrict = folded.indexOf(wanted[COL.district] ?? '');
    const idxOrder = folded.indexOf(wanted[COL.ballotOrder] ?? '');

    return body
      .filter((cells) => cells.length > 1)
      .map((cells) => ({
        name: clean(cells[idxName]),
        contest: clean(cells[idxContest]),
        party: idxParty >= 0 ? clean(cells[idxParty]) : '',
        district: idxDistrict >= 0 ? clean(cells[idxDistrict]) : '',
        electionDate: clean(cells[idxDate]),
        ballotOrder: idxOrder >= 0 ? clean(cells[idxOrder]) : '',
      }));
  }

  throw new FilingFormatError('South Dakota SOS HTML body contains no candidate table');
}

function extractRowsFromCsv(text: string): SdSosRawRow[] {
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('South Dakota SOS CSV body is not valid CSV');
  }
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('South Dakota SOS CSV body is empty');
  }
  const folded = header.map((h) => clean(h).toLowerCase());
  const indexes = SD_SOS_COLUMNS.map((col) => folded.indexOf(col.toLowerCase()));
  if (indexes.some((idx) => idx === -1)) {
    throw new FilingFormatError('South Dakota SOS CSV header does not match who-filed columns');
  }
  return data.map((record) => ({
    name: clean(record[indexes[COL.name] ?? -1]),
    contest: clean(record[indexes[COL.contest] ?? -1]),
    party: clean(record[indexes[COL.party] ?? -1]),
    district: clean(record[indexes[COL.district] ?? -1]),
    electionDate: clean(record[indexes[COL.electionDate] ?? -1]),
    ballotOrder: clean(record[indexes[COL.ballotOrder] ?? -1]),
  }));
}

/** Encodes normalized South Dakota rows into a deterministic contact-free 6-column CSV. */
export function encodeSdSosCsv(rows: readonly SdSosRawRow[]): Uint8Array {
  const sorted = [...rows].sort(
    (a, b) =>
      byteOrder(a.electionDate, b.electionDate) ||
      byteOrder(a.contest, b.contest) ||
      byteOrder(a.district, b.district) ||
      byteOrder(a.name, b.name),
  );
  const lines = [SD_SOS_COLUMNS.map(csvQuote).join(',')];
  for (const row of sorted) {
    lines.push(
      [row.name, row.contest, row.party, row.district, row.electionDate, row.ballotOrder]
        .map(csvQuote)
        .join(','),
    );
  }
  return new Uint8Array(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
}

/**
 * Pure parser: reads South Dakota candidate rows from the official `vip.sdsos.gov/who-filed` CSV
 * export, TotalVote public JSON payload, or HTML candidate table, stripping any contact fields and
 * validating every emitted row against `looksPersonal`.
 */
export function parseSdSos(
  raw: Uint8Array,
  parse: ParseContext,
  sourceUrl: string = SD_WHO_FILED_URL,
): ParseResult {
  const text = decodeUtf8(raw);
  const trimmed = text.trimStart();
  if (trimmed === '') {
    throw new FilingFormatError('South Dakota SOS body is empty');
  }

  let extracted: SdSosRawRow[];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    extracted = extractRowsFromJson(text);
  } else if (trimmed.startsWith('<')) {
    extracted = extractRowsFromHtml(text);
  } else {
    extracted = extractRowsFromCsv(text);
  }

  if (extracted.length === 0) {
    return {
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    };
  }

  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  let errors = 0;

  for (const item of extracted) {
    if (
      item.name === '' &&
      item.contest === '' &&
      item.party === '' &&
      item.district === '' &&
      item.electionDate === ''
    ) {
      continue;
    }

    if (item.party !== '') {
      partyLabels.add(item.party);
    }

    const electionDate = parseSdDate(item.electionDate);
    if (item.name === '' || item.contest === '' || electionDate === null) {
      errors += 1;
      continue;
    }

    const district =
      item.district === '' || NO_DISTRICT_RE.test(item.district) ? null : item.district;
    const party =
      item.party === '' || NON_PARTISAN_RE.test(item.party) ? null : filingParty(item.party);
    const officeText = district === null ? item.contest : `${item.contest}, ${district}`;
    const nameFormat = item.name.includes(',') ? 'last_first' : 'first_last';

    const row: AllowedFilingRow = {
      name: item.name,
      ...nameParts(item.name, nameFormat),
      office_text: officeText,
      district_text: district,
      jurisdiction_text: null,
      party,
      filed_on: null,
      status: 'filed',
      election_date: electionDate,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: SD_STATE,
      source: SD_SOS_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind: sdElectionKind(electionDate, parse),
        officeHint: null,
        facts: [],
      });
    } else if (JSON.stringify(existing.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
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

export type SdSosSession = Pick<FormBrowserSession, 'exportAfterChoices' | 'close'>;

export type SdSosDeps = {
  readonly fetcher?: Fetcher | null;
  readonly endpointUrl?: string;
  readonly openSession?: (ctx: AdapterContext) => Promise<SdSosSession>;
};

function pipelineFetcher(fetcher: Fetcher): PipelineFetcher | null {
  const candidate = fetcher as Partial<PipelineFetcher>;
  return typeof candidate.robotsFor === 'function' &&
    typeof candidate.acquireHostSlot === 'function' &&
    typeof candidate.isForbidden === 'function'
    ? (fetcher as PipelineFetcher)
    : null;
}

function asBrowserFetchError(run: AdapterContext['run'], error: unknown): FilingFetchError {
  if (error instanceof FilingFetchError) {
    if (error.reason === 'disallowed' || error.reason === 'challenge') {
      return recordHostAccessStop(run, SD_WHO_FILED_URL, error.reason);
    }
    return error;
  }
  if (error instanceof BrowserExportError) {
    switch (error.result) {
      case 'disallowed':
        return recordHostAccessStop(run, SD_WHO_FILED_URL, 'disallowed');
      case 'challenge':
        return recordHostAccessStop(run, SD_WHO_FILED_URL, 'challenge');
      case 'error':
        return new FilingFetchError('fetch_failed');
    }
  }
  return new FilingFetchError('fetch_failed');
}

async function openLiveSdSession(ctx: AdapterContext): Promise<SdSosSession> {
  const fetcher = pipelineFetcher(ctx.run.fetcher);
  if (fetcher === null) {
    throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
  }
  return openBrowserSession(fetcher, ctx.run.log, { hosts: SD_SOS_HOSTS });
}

/**
 * Fetches the public South Dakota candidate payload — via the honest browser session on
 * `vip.sdsos.gov/who-filed?eid=774` ("More Filters" + "Export to CSV") in live runs so the SPA
 * uses its own anonymous session with `sd-prd-publicportalapi.totalvote.com`, or via transient
 * stream when an explicit `fetcher`/`endpointUrl` override is supplied — extracts only the 6
 * allow-listed non-PII columns, normalizes to deterministic CSV, and stores a raw snapshot only
 * when the sanitized body SHA-256 changes.
 */
export async function fetchSdSos(
  ctx: AdapterContext,
  deps: SdSosDeps = {},
): Promise<RawSnapshot | null> {
  let rawBytes: Uint8Array;
  let sourceUrl: string;
  let status = 200;

  if (
    deps.openSession !== undefined ||
    (deps.fetcher === undefined && deps.endpointUrl === undefined)
  ) {
    assertHostAvailable(ctx.run, SD_WHO_FILED_URL);
    const opener = deps.openSession ?? openLiveSdSession;
    let session: SdSosSession;
    try {
      session = await opener(ctx);
    } catch (error) {
      throw asBrowserFetchError(ctx.run, error);
    }
    try {
      const exported = await session.exportAfterChoices({
        pageUrl: SD_WHO_FILED_URL,
        state: SD_STATE,
        choices: [],
        buttonText: SD_EXPORT_CONTROL,
        presses: [SD_SETTLE_CONTROL],
      });
      rawBytes = exported.bytes;
      status = exported.status;
      sourceUrl = SD_WHO_FILED_URL;
    } catch (error) {
      throw asBrowserFetchError(ctx.run, error);
    } finally {
      await session.close();
    }
  } else {
    const fetcher = deps.fetcher ?? ctx.run.fetcher;
    const endpointUrl = deps.endpointUrl ?? SD_SOS_DEFAULT_API_URL;
    const chunks: Buffer[] = [];
    const result = await fetcher.stream(
      {
        url: endpointUrl,
        class: 'adapter',
        state: SD_STATE,
        purpose: `stream:${SD_SOS_SOURCE_ID}`,
        maxBytes: MAX_BYTES,
        transientStream: true,
      },
      async (body, meta: StreamMeta) => {
        status = meta.status;
        if (meta.status !== 200) return 'abort';
        for await (const chunk of body as AsyncIterable<Uint8Array>) {
          chunks.push(Buffer.from(chunk));
        }
        return 'done';
      },
    );
    if (result.kind !== 'streamed') throw streamError(result);
    if (result.aborted || result.status !== 200) throw new FilingFetchError('fetch_failed');
    rawBytes = new Uint8Array(Buffer.concat(chunks));
    sourceUrl = endpointUrl;
  }

  const text = decodeUtf8(rawBytes);
  const trimmed = text.trimStart();
  const rows =
    trimmed.startsWith('{') || trimmed.startsWith('[')
      ? extractRowsFromJson(text)
      : trimmed.startsWith('<')
        ? extractRowsFromHtml(text)
        : extractRowsFromCsv(text);

  const normalized = encodeSdSosCsv(rows);
  const sha256 = createHash('sha256').update(normalized).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: SD_STATE,
    source: SD_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: normalized,
    url: sourceUrl,
    status,
  });
}

export function createSdSos(deps: SdSosDeps = {}): FilingAdapter {
  return {
    id: SD_SOS_SOURCE_ID,
    state: SD_STATE,
    class: 'form_driven',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchSdSos(ctx, deps),
    parse: (raw, parse) => parseSdSos(raw, parse),
  };
}

/** Registered South Dakota Secretary of State candidate list adapter (zero PII retained). */
export const sdSos: FilingAdapter = createSdSos();
