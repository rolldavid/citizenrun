// Fulton County, Georgia Registration and Elections municipal & special-election qualifying
// candidate adapter (`ga-fulton-qualifying`).
//
// Reads official candidate qualifying tables published on Fulton County's Candidate Information
// page (`https://fultoncountyga.gov/inside-fulton-county/fulton-county-departments/registration-and-elections/candidate-information`).
// Supports both single unified tables (with a Municipality/City column) and section-headed
// per-municipality tables (e.g. `<h2>City of Atlanta</h2><table>...</table>`). Extracts only
// public candidate name, office, municipality, district/post/ward, party (when partisan),
// qualifying date, and status; drops any row containing personal contact information (`looksPersonal`)
// and returns `listedEmpty: true` cleanly on valid pages published outside an active qualifying window.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling } from '@citizenrun/shared';
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const GA_FULTON_QUALIFYING_SOURCE_ID = 'ga-fulton-qualifying';
export const GA_FULTON_QUALIFYING_STATE = 'GA';
export const GA_FULTON_QUALIFYING_URL =
  'https://fultoncountyga.gov/inside-fulton-county/fulton-county-departments/registration-and-elections/candidate-information';

const FULTON_MUNICIPALITIES: readonly string[] = [
  'Atlanta',
  'Alpharetta',
  'Chattahoochee Hills',
  'College Park',
  'East Point',
  'Fairburn',
  'Hapeville',
  'Johns Creek',
  'Milton',
  'Mountain Park',
  'Palmetto',
  'Roswell',
  'Sandy Springs',
  'South Fulton',
  'Union City',
];

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const STATUS_SUFFIX_RE = /\s*\((withdrawn|disqualified|incumbent|i)\)\s*$/iu;
const WRITTEN_DATE_RE =
  /\b(January|Jan\.?|February|Feb\.?|March|Mar\.?|April|Apr\.?|May|June|Jun\.?|July|Jul\.?|August|Aug\.?|September|Sept?\.?|October|Oct\.?|November|Nov\.?|December|Dec\.?)\s+(\d{1,2}),?\s+(20\d{2})\b/iu;
const NUMERIC_DATE_RE = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/u;
const ISO_DATE_RE = /\b(20\d{2}-\d{2}-\d{2})\b/u;

function clean(text: string | null | undefined): string {
  return (text ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function fold(text: string): string {
  return clean(text).toLowerCase();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Parses `YYYY-MM-DD`, `M/D/YYYY`, `M/D/YY`, or `Month D, YYYY` into ISO `YYYY-MM-DD`. */
export function parseFultonDate(raw: string): string | null {
  const value = clean(raw);
  if (value === '' || /^-+$/u.test(value)) return null;

  const iso = ISO_DATE_RE.exec(value);
  if (iso?.[1] !== undefined) {
    const [y, m, d] = iso[1].split('-').map(Number);
    if (
      y !== undefined &&
      m !== undefined &&
      d !== undefined &&
      m >= 1 &&
      m <= 12 &&
      d >= 1 &&
      d <= daysInMonth(y, m)
    ) {
      return iso[1];
    }
    return null;
  }

  const num = NUMERIC_DATE_RE.exec(value);
  if (num !== null) {
    const month = Number(num[1]);
    const day = Number(num[2]);
    const yearRaw = num[3] ?? '';
    const year = yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
    if (month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  const written = WRITTEN_DATE_RE.exec(value);
  if (written !== null) {
    const monthKey = (written[1] ?? '').replace(/\.$/u, '').toLowerCase();
    const month = MONTHS[monthKey];
    const day = Number(written[2]);
    const year = Number(written[3]);
    if (month !== undefined && day >= 1 && day <= daysInMonth(year, month)) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

function detectMunicipality(text: string): string | null {
  const cleaned = clean(text);
  if (cleaned === '') return null;
  for (const city of FULTON_MUNICIPALITIES) {
    const escaped = city.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'iu').test(cleaned)) {
      return city;
    }
  }
  const cityOf = /\b(?:city|town)\s+of\s+([a-z][a-z .'-]+?)(?:\s*(?:-|,|\(|$))/iu.exec(cleaned);
  if (cityOf?.[1] !== undefined) {
    return clean(cityOf[1]);
  }
  return null;
}

function normalizeParty(raw: string): AllowedFilingRow['party'] {
  const f = fold(raw);
  if (
    f === '' ||
    f === 'np' ||
    f === 'nonpartisan' ||
    f === 'non-partisan' ||
    f === 'none' ||
    f === '-'
  ) {
    return null;
  }
  if (f === 'd' || f === 'dem' || f === 'democrat' || f === 'democratic') return 'democratic';
  if (f === 'r' || f === 'rep' || f === 'republican') return 'republican';
  if (f === 'l' || f === 'lib' || f === 'libertarian') return 'libertarian';
  if (f === 'i' || f === 'ind' || f === 'independent') return 'independent';
  return 'other';
}

/** Resolves clean candidate name and filing status from candidate and status cells. */
export function resolveFultonCandidateStatus(
  rawName: string,
  rawStatus: string,
): {
  readonly name: string;
  readonly status: CandidacyStatusFromFiling;
  readonly statusLabel: string;
} {
  let name = clean(rawName);
  let suffixStatus: CandidacyStatusFromFiling | null = null;
  let suffixLabel: string | null = null;

  const suffixMatch = STATUS_SUFFIX_RE.exec(name);
  if (suffixMatch !== null) {
    const tag = (suffixMatch[1] ?? '').toLowerCase();
    name = clean(name.slice(0, suffixMatch.index));
    if (tag === 'withdrawn') {
      suffixStatus = 'withdrawn';
      suffixLabel = 'Withdrawn';
    } else if (tag === 'disqualified') {
      suffixStatus = 'disqualified';
      suffixLabel = 'Disqualified';
    }
  }

  const statusFold = fold(rawStatus);
  if (suffixStatus !== null) {
    return { name, status: suffixStatus, statusLabel: suffixLabel ?? 'Withdrawn' };
  }
  if (/\bwithdr(?:awn|ew)\b/iu.test(statusFold)) {
    return { name, status: 'withdrawn', statusLabel: clean(rawStatus) || 'Withdrawn' };
  }
  if (/\bdisqualif(?:ied)?\b|\bineligible\b|\bremoved\b/iu.test(statusFold)) {
    return { name, status: 'disqualified', statusLabel: clean(rawStatus) || 'Disqualified' };
  }
  if (/\bqualif(?:ied)?\b|\bcertified\b|\bactive\b|\bapproved\b|\byes\b/iu.test(statusFold)) {
    return { name, status: 'qualified', statusLabel: clean(rawStatus) || 'Qualified' };
  }
  return {
    name,
    status: statusFold === '' ? 'qualified' : 'filed',
    statusLabel: clean(rawStatus) || 'Qualified',
  };
}

type ColumnMap = {
  readonly candidate: number;
  readonly office: number;
  readonly jurisdiction: number | null;
  readonly district: number | null;
  readonly party: number | null;
  readonly filedOn: number | null;
  readonly status: number | null;
  readonly electionDate: number | null;
};

function mapHeaderColumns(header: readonly string[]): ColumnMap | null {
  let candidate: number | null = null;
  let office: number | null = null;
  let jurisdiction: number | null = null;
  let district: number | null = null;
  let party: number | null = null;
  let filedOn: number | null = null;
  let status: number | null = null;
  let electionDate: number | null = null;

  for (let index = 0; index < header.length; index += 1) {
    const cell = fold(header[index] ?? '');
    if (candidate === null && /\b(?:candidate|name|qualified\s+candidate)\b/u.test(cell)) {
      candidate = index;
    } else if (
      office === null &&
      /\b(?:office|contest|race|position|seat\s+sought)\b/u.test(cell)
    ) {
      office = index;
    } else if (
      jurisdiction === null &&
      /\b(?:municipality|city|jurisdiction|locality)\b/u.test(cell)
    ) {
      jurisdiction = index;
    } else if (district === null && /\b(?:district|post|ward|seat)\b/u.test(cell)) {
      district = index;
    } else if (party === null && /\b(?:party|affiliation)\b/u.test(cell)) {
      party = index;
    } else if (
      filedOn === null &&
      /\b(?:qualif(?:ying|ied)\s+date|date\s+(?:filed|qualified)|filed\s+(?:on|date))\b/u.test(cell)
    ) {
      filedOn = index;
    } else if (electionDate === null && /\belection\s+date\b/u.test(cell)) {
      electionDate = index;
    } else if (status === null && /\bstatus\b/u.test(cell)) {
      status = index;
    }
  }

  if (candidate === null || office === null) return null;
  return {
    candidate,
    office,
    jurisdiction,
    district,
    party,
    filedOn,
    status,
    electionDate,
  };
}

/**
 * Pure parser for Fulton County Registration & Elections Candidate Information HTML pages.
 * Extracts municipal and special-election qualifying candidates with zero personal contact data.
 */
export function parseGaFultonQualifying(raw: Uint8Array): ParseResult {
  const html = decodeHtml(raw, null);
  const $ = load(html);
  $('br').replaceWith(' ');

  const pageText = clean($('title, h1, h2, h3, .page-title, main').text());
  if (!/\b(?:fulton|candidate|qualifying|election)\b/iu.test(pageText)) {
    throw new FilingFormatError('Fulton County Candidate Information page heading not found');
  }

  const pageElectionDate = parseFultonDate(clean($('h1, .election-date').text()));
  const pageIsSpecial = /\bspecial\s+election\b/iu.test(clean($('h1, title').text()));

  const tables = $('table').toArray();
  const rows: ParsedFiling[] = [];
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  let errors = 0;
  let matchedTables = 0;

  for (const table of tables) {
    const tableRows = $(table)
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

    const header = tableRows[0];
    if (header === undefined) continue;
    const cols = mapHeaderColumns(header);
    if (cols === null) continue;
    matchedTables += 1;

    const sectionHeading = clean(
      $(table).find('caption').first().text() || $(table).prevAll('h2, h3, h4').first().text(),
    );
    const sectionCity = detectMunicipality(sectionHeading);
    const sectionElectionDate = parseFultonDate(sectionHeading) ?? pageElectionDate;
    const sectionIsSpecial = /\bspecial\b/iu.test(sectionHeading) || pageIsSpecial;

    for (const cells of tableRows.slice(1)) {
      if (cells.every((c) => c === '')) continue;
      const rawCandidate = cells[cols.candidate] ?? '';
      const rawOffice = cells[cols.office] ?? '';
      const rawJurisdiction = cols.jurisdiction !== null ? (cells[cols.jurisdiction] ?? '') : '';
      const rawDistrict = cols.district !== null ? (cells[cols.district] ?? '') : '';
      const rawParty = cols.party !== null ? (cells[cols.party] ?? '') : '';
      const rawFiled = cols.filedOn !== null ? (cells[cols.filedOn] ?? '') : '';
      const rawStatus = cols.status !== null ? (cells[cols.status] ?? '') : '';
      const rawElectionDate = cols.electionDate !== null ? (cells[cols.electionDate] ?? '') : '';

      const { name, status, statusLabel } = resolveFultonCandidateStatus(rawCandidate, rawStatus);
      statusLabels.add(statusLabel);

      const electionDate = parseFultonDate(rawElectionDate) ?? sectionElectionDate;
      if (name === '' || rawOffice === '' || electionDate === null) {
        errors += 1;
        continue;
      }

      const filedOn = rawFiled !== '' ? parseFultonDate(rawFiled) : null;
      if (rawFiled !== '' && !/^-+$/u.test(rawFiled) && filedOn === null) {
        errors += 1;
        continue;
      }

      const jurisdiction =
        clean(rawJurisdiction) || detectMunicipality(rawOffice) || sectionCity || 'Fulton County';

      const officeText =
        rawDistrict !== '' && !fold(rawOffice).includes(fold(rawDistrict))
          ? `${rawOffice} ${rawDistrict}`
          : rawOffice;

      const party = normalizeParty(rawParty);
      if (rawParty !== '') {
        partyLabels.add(rawParty);
      }

      const row: AllowedFilingRow = {
        name,
        ...nameParts(name, 'first_last'),
        office_text: officeText,
        district_text: rawDistrict || null,
        jurisdiction_text: jurisdiction,
        party,
        filed_on: filedOn,
        status,
        election_date: electionDate,
        source_url: GA_FULTON_QUALIFYING_URL,
      };

      if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
        errors += 1;
        continue;
      }

      const key = filingKey({
        state: GA_FULTON_QUALIFYING_STATE,
        source: GA_FULTON_QUALIFYING_SOURCE_ID,
        electionDate: row.election_date,
        officeText: `${jurisdiction} ${row.office_text}`,
        rawName: row.name,
      });
      const serialized = JSON.stringify(row);
      const previous = seen.get(key);
      if (previous !== undefined) {
        if (previous !== serialized) errors += 1;
        continue;
      }
      seen.set(key, serialized);

      const isSpecial = sectionIsSpecial || /\bspecial\b|\bunexpired\b/iu.test(officeText);
      rows.push({
        row,
        electionKind: isSpecial ? 'special' : 'general',
        officeHint: null,
        facts: [],
      });
    }
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    ...(matchedTables === 0 || rows.length === 0 ? { listedEmpty: true } : {}),
  };
}

function fetchError(
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

/** Downloads Fulton County's Candidate Information HTML page into raw/filings/GA/. */
export async function fetchGaFultonQualifying(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous =
    ctx.previous !== null && ctx.previous.url === GA_FULTON_QUALIFYING_URL ? ctx.previous : null;
  const bodyKey = rawSnapshotKey(
    GA_FULTON_QUALIFYING_STATE,
    GA_FULTON_QUALIFYING_SOURCE_ID,
    ctx.run.now,
    'html',
  );
  const result = await fetcher.download(
    {
      url: GA_FULTON_QUALIFYING_URL,
      class: 'adapter',
      state: GA_FULTON_QUALIFYING_STATE,
      purpose: `snapshot:${GA_FULTON_QUALIFYING_SOURCE_ID}`,
      ...(previous !== null
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw fetchError(result);
  }
  if (previous !== null && result.sha256 === previous.sha256) {
    await ctx.run.bucket.delete([bodyKey]);
    return null;
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: GA_FULTON_QUALIFYING_URL,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

export function createGaFultonQualifying(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: GA_FULTON_QUALIFYING_SOURCE_ID,
    state: GA_FULTON_QUALIFYING_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchGaFultonQualifying(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseGaFultonQualifying(raw),
  };
}

/** Registered Fulton County municipal & special-election qualifying candidate adapter. */
export const gaFultonQualifying: FilingAdapter = createGaFultonQualifying({ fetcher: null });
