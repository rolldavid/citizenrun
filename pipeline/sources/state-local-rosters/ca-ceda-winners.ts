// California Elections Data Archive (CEDA) 2024 local election winners delivered as one directory
// list (not certified election results). Reads Table 2.1 across the reviewed 2024 school-district,
// county (community services districts), and city workbooks:
//   - School, community college, and county boards of education: full-term Elected=Yes winners
//     with December 2028 term ends (short 2-year terms ended December 2026 and are excluded).
//   - County book community services districts: full-term Elected=Yes directors with December 2028
//     term ends.
//   - City book: full-term November 5, 2024 numbered City Council winners emitted strictly as city
//     district join references for `ca-roster` (never directly seating council members or
//     overwriting fresher full city rosters).
import { parseName } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { CEDA_2024_REPORTS, parseCeda2024Winners } from '../state-results/ca-ceda.ts';
import type { CedaBook, CedaWinner } from '../state-results/ca-ceda.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { CA_ROSTER } from './ca.ts';

export const SOURCE_IDS = ['ca-ceda-2024-winners'] as const;

export const CA_CEDA_2024_WINNERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'California Elections Data Archive — 2024 Local Election Winners',
  publisher: 'California Secretary of State and California State University, Sacramento',
  url: CEDA_2024_REPORTS.school.url,
  hosts: ['elections.cdn.sos.ca.gov', 'www.sos.ca.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.ca.gov/administration/privacy-policy/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Table 2.1 full-term Elected=Yes winners from the reviewed 2024 California Elections Data Archive school-district, county (community services districts), and city workbooks. Handed on as a single directory list (never as certified results); 2024 short terms are excluded, multi-county districts are deduplicated, county boards of education stay isolated from adjacent school districts, and city rows supply only missing district labels to the California Roster.',
};

const PDF_MAX_BYTES = 15_000_000;
const NUMBERED_SEAT_RE = /^[1-9]\d?$/u;
const COUNCIL_TITLE_RE = /^(?:city\s+council|town\s+council|council)$/iu;

function titleCaseCounty(raw: string): string {
  const lowered = words(raw).toLowerCase();
  return lowered.replace(
    /(^|[\s-])([a-z])/gu,
    (_m, sep: string, ch: string) => sep + ch.toUpperCase(),
  );
}

/** Normalizes CEDA's compact school/college district names to full Census-style district names. */
export function normalizeCedaSchoolDistrictName(raw: string): string {
  const cleaned = words(raw);
  if (/\bdistrict$/iu.test(cleaned)) return cleaned;
  if (/\bcommunity\s+college$/iu.test(cleaned)) return `${cleaned} District`;
  if (/\b(?:unified|elementary|union\s+high|high|union|joint)$/iu.test(cleaned)) {
    return `${cleaned} School District`;
  }
  return cleaned;
}

/** Expands CEDA county-book CSD/SD headings (`DIRECTOR, Arvin CSD`) to full district names. */
export function normalizeCedaCsdName(raw: string): string {
  const stripped = words(raw).replace(/^DIRECTOR,\s*/iu, '');
  if (/\bCSD$/iu.test(stripped)) {
    return stripped.replace(/\bCSD$/iu, 'Community Services District');
  }
  if (/San\s+Ramon\s+SD$/iu.test(stripped)) {
    return stripped.replace(/\bSD$/iu, 'Services District');
  }
  return stripped;
}

function formatSchoolSeat(seat: string | null): string | null {
  if (seat === null) return null;
  const cleaned = words(seat);
  if (cleaned === '') return null;
  if (/^(?:trustee\s+area|area|district|seat|division|ward)\b/iu.test(cleaned)) return cleaned;
  return `Trustee Area ${cleaned}`;
}

function formatDistrictSeat(seat: string | null): string | null {
  if (seat === null) return null;
  const cleaned = words(seat);
  if (cleaned === '') return null;
  if (/^(?:division|district|area|seat|ward)\b/iu.test(cleaned)) return cleaned;
  return `Division ${cleaned}`;
}

function normalizeCandidateText(raw: string): string {
  return words(
    raw.replace(/\s*"[^"]*"\s*/gu, ' ').replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu, ' $1'),
  );
}

/** Converts 2024 CEDA school-district workbook full-term winners into directory rows. */
export function cedaSchoolWinnerRows(
  winners: readonly CedaWinner[],
  readOn: string,
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const sourceUrl = CEDA_2024_REPORTS.school.url;

  for (const winner of winners) {
    if (winner.book !== 'school' || winner.term !== 'Full') continue;
    const holder = holderName(normalizeCandidateText(winner.fullName));
    if (holder === null) {
      unread.push(`${winner.county} | ${winner.office} | ${winner.fullName}`);
      continue;
    }
    const county = titleCaseCounty(winner.county);
    const seat = formatSchoolSeat(winner.seat);

    if (winner.isCountyBoardOfEducation) {
      // Multi-county reporting files repeat a neighbor county's board of education under the
      // reporting county's column (e.g. "Lassen County Office of Education" reported by Modoc).
      // Extract the county named by the office itself so winners land on their own county once.
      const officeCountyMatch =
        /^(?:the\s+)?([A-Za-z][A-Za-z\s.'-]+?)\s+County\s+(?:Office\s+of\s+Education|Board\s+of\s+Education|Superintendent\s+of\s+Schools)\b/iu.exec(
          winner.office.trim(),
        );
      const boeCounty =
        officeCountyMatch?.[1] !== undefined
          ? titleCaseCounty(officeCountyMatch[1].trim())
          : county;
      const dedupeKey = `boe|${boeCounty.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(
        directoryRow({
          directory: CA_CEDA_2024_WINNERS.key,
          unit: { state: 'CA', name: boeCounty, kind: 'county', county: boeCounty },
          officeTitle: 'County Board of Education Member',
          bodyName: 'County Board of Education',
          seat,
          holder,
          termEnd: winner.termEnd,
          selection: 'elected',
          sourceUrl,
          asOf: winner.electionDate,
          quote: words(
            `${boeCounty} County | ${winner.office}${seat ? ` | ${seat}` : ''} | Full | ${holder.full} | Elected: Yes (${winner.electionDate})`,
          ),
          readOn,
        }),
      );
      continue;
    }

    const districtName = normalizeCedaSchoolDistrictName(winner.office);
    const dedupeKey = `school|${districtName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const isCollege = /\bcommunity\s+college\b/iu.test(districtName);
    rows.push(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: districtName, kind: 'school_district', county },
        officeTitle: 'Governing Board Member',
        bodyName: isCollege ? 'Board of Trustees' : 'Board of Education',
        seat,
        holder,
        termEnd: winner.termEnd,
        selection: 'elected',
        sourceUrl,
        asOf: winner.electionDate,
        quote: words(
          `${county} County | ${districtName}${seat ? ` | ${seat}` : ''} | Full | ${holder.full} | Elected: Yes (${winner.electionDate})`,
        ),
        readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Converts 2024 CEDA county workbook full-term Community Services District winners into directory rows. */
export function cedaCountyCsdWinnerRows(
  winners: readonly CedaWinner[],
  readOn: string,
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const sourceUrl = CEDA_2024_REPORTS.county.url;

  for (const winner of winners) {
    if (winner.book !== 'county' || winner.term !== 'Full' || !winner.isCommunityServicesDistrict) {
      continue;
    }
    const holder = holderName(normalizeCandidateText(winner.fullName));
    if (holder === null) {
      unread.push(`${winner.county} | ${winner.office} | ${winner.fullName}`);
      continue;
    }
    const county = titleCaseCounty(winner.county);
    const districtName = normalizeCedaCsdName(winner.office);
    const seat = formatDistrictSeat(winner.seat);
    const dedupeKey = `csd|${districtName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    rows.push(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: districtName, kind: 'special_district', county },
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        seat,
        holder,
        termEnd: winner.termEnd,
        selection: 'elected',
        sourceUrl,
        asOf: winner.electionDate,
        quote: words(
          `${county} County | ${districtName}${seat ? ` | ${seat}` : ''} | Full | ${holder.full} | Elected: Yes (${winner.electionDate})`,
        ),
        readOn,
      }),
    );
  }

  return { rows, unread };
}

/**
 * Converts 2024-11-05 CEDA city workbook full-term numbered City Council winners into city
 * district reference rows used solely to populate missing district labels on `ca-roster` rows.
 */
export function cedaCityCouncilDistrictRows(
  winners: readonly CedaWinner[],
  readOn: string,
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const sourceUrl = CEDA_2024_REPORTS.city.url;

  for (const winner of winners) {
    if (
      winner.book !== 'city' ||
      winner.electionDate !== '2024-11-05' ||
      winner.term !== 'Full' ||
      winner.office !== 'CITY COUNCIL' ||
      winner.city === null ||
      winner.seat === null ||
      !NUMBERED_SEAT_RE.test(winner.seat)
    ) {
      continue;
    }
    const holder = holderName(normalizeCandidateText(winner.fullName));
    if (holder === null) {
      unread.push(`${winner.county} | ${winner.city} | ${winner.seat} | ${winner.fullName}`);
      continue;
    }
    const county = titleCaseCounty(winner.county);
    const cityName = words(winner.city);
    const seat = `District ${winner.seat}`;
    const dedupeKey = `city|${county.toLowerCase()}|${cityName.toLowerCase()}|${seat.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    rows.push(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: cityName, kind: 'city', county },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder,
        termEnd: winner.termEnd,
        selection: 'elected',
        sourceUrl,
        asOf: winner.electionDate,
        quote: words(
          `${cityName}, ${county} County | City Council | ${seat} | Full | ${holder.full} | Elected: Yes (${winner.electionDate})`,
        ),
        readOn,
      }),
    );
  }

  return { rows, unread };
}

export type CaCitySeatRow = {
  readonly directory: string;
  readonly unit_name: string;
  readonly unit_kind: string | null;
  readonly unit_county?: string | null | undefined;
  readonly office_title: string | null;
  readonly seat: string | null;
  readonly name: string | null;
  readonly first: string | null;
  readonly last: string | null;
};

function foldToken(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function foldCityName(raw: string): string {
  return foldToken(raw)
    .replace(/^(?:city|town)\s+of\s+/u, '')
    .replace(/\s+(?:city|town)$/u, '');
}

function personNameTokens(row: Pick<CaCitySeatRow, 'name' | 'first' | 'last'>): {
  readonly first3: string;
  readonly last: string;
} | null {
  let first = row.first;
  let last = row.last;
  if ((first === null || last === null) && row.name !== null) {
    const parsed = parseName(row.name, 'auto');
    first ??= parsed.first;
    last ??= parsed.last;
  }
  const normFirst = foldToken(first ?? '').replace(/\s+/gu, '');
  const normLast = foldToken(last ?? '');
  if (normFirst.length < 3 || normLast === '') return null;
  return { first3: normFirst.slice(0, 3), last: normLast };
}

/**
 * Joins unseated `ca-roster` California city council members against 2024 CEDA city winners by
 * city, exact last name, and first three letters of first name, taking ONLY the district/seat
 * label from CEDA. Refuses any `(city, district)` where two distinct last names won, and removes
 * the raw CEDA city rows so CEDA never directly seats departed members or overwrites fresher full
 * city rosters.
 */
export function enrichCaliforniaRosterCitySeats<T extends CaCitySeatRow>(
  rows: readonly T[],
): {
  readonly rows: T[];
  readonly enriched: number;
  readonly skippedAmbiguous: number;
  readonly cityRowsDropped: number;
} {
  const cedaCityRows = rows.filter(
    (row) =>
      row.directory === CA_CEDA_2024_WINNERS.key &&
      row.unit_kind === 'city' &&
      row.seat !== null &&
      row.name !== null,
  );
  if (cedaCityRows.length === 0) {
    return { rows: [...rows], enriched: 0, skippedAmbiguous: 0, cityRowsDropped: 0 };
  }

  // Track distinct last names per (city, county, district); refuse any district with >1 surname.
  const surnamesBySeat = new Map<string, Set<string>>();
  const candidates: {
    readonly cityKey: string;
    readonly countyKey: string;
    readonly seatKey: string;
    readonly seat: string;
    readonly first3: string;
    readonly last: string;
  }[] = [];

  for (const row of cedaCityRows) {
    const tokens = personNameTokens(row);
    if (tokens === null || row.seat === null) continue;
    const cityKey = foldCityName(row.unit_name);
    const countyKey = foldToken(row.unit_county ?? '');
    const seatKey = `${cityKey}|${countyKey}|${foldToken(row.seat)}`;
    const set = surnamesBySeat.get(seatKey) ?? new Set<string>();
    set.add(tokens.last);
    surnamesBySeat.set(seatKey, set);
    candidates.push({
      cityKey,
      countyKey,
      seatKey,
      seat: row.seat,
      first3: tokens.first3,
      last: tokens.last,
    });
  }

  const byPersonKey = new Map<string, { readonly seat: string; readonly countyKey: string }[]>();
  let skippedAmbiguous = 0;
  for (const cand of candidates) {
    if ((surnamesBySeat.get(cand.seatKey)?.size ?? 0) > 1) {
      skippedAmbiguous += 1;
      continue;
    }
    const personKey = `${cand.cityKey}|${cand.last}|${cand.first3}`;
    const list = byPersonKey.get(personKey) ?? [];
    list.push({ seat: cand.seat, countyKey: cand.countyKey });
    byPersonKey.set(personKey, list);
  }

  const out: T[] = [];
  let enriched = 0;
  let cityRowsDropped = 0;

  for (const row of rows) {
    if (row.directory === CA_CEDA_2024_WINNERS.key && row.unit_kind === 'city') {
      cityRowsDropped += 1;
      continue;
    }
    if (
      row.directory === CA_ROSTER.key &&
      (row.unit_kind === 'city' || row.unit_kind === 'town') &&
      row.seat === null &&
      row.name !== null &&
      row.office_title !== null &&
      COUNCIL_TITLE_RE.test(row.office_title)
    ) {
      const tokens = personNameTokens(row);
      if (tokens !== null) {
        const cityKey = foldCityName(row.unit_name);
        const rowCounty = foldToken(row.unit_county ?? '');
        const matches = (
          byPersonKey.get(`${cityKey}|${tokens.last}|${tokens.first3}`) ?? []
        ).filter((m) => rowCounty === '' || m.countyKey === '' || m.countyKey === rowCounty);
        const distinctSeats = [...new Set(matches.map((m) => m.seat))];
        if (distinctSeats.length === 1 && distinctSeats[0] !== undefined) {
          out.push({ ...row, seat: distinctSeats[0] });
          enriched += 1;
          continue;
        }
      }
    }
    out.push(row);
  }

  return { rows: out, enriched, skippedAmbiguous, cityRowsDropped };
}

export type CedaBookParser = (book: CedaBook, bytes: Uint8Array) => Promise<readonly CedaWinner[]>;

/**
 * Fetches and parses the three reviewed 2024 CEDA Table 2.1 PDF workbooks (`school`, `county`,
 * `city`) and returns their full-term winners under one directory key (`ca-ceda-2024-winners`).
 */
export async function readCaCeda2024Winners(
  ctx: RunContext,
  deps: { readonly parseBook?: CedaBookParser } = {},
): Promise<DirectoryRead> {
  const directory = CA_CEDA_2024_WINNERS.key;
  const parseBook = deps.parseBook ?? parseCeda2024Winners;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const books: readonly CedaBook[] = ['school', 'county', 'city'];
  for (const book of books) {
    const spec = CEDA_2024_REPORTS[book];
    const file = await fetchBody(ctx, spec.url, {
      class: 'adapter',
      maxBytes: PDF_MAX_BYTES,
      state: 'CA',
    });
    if (file.kind === 'deferred') return readFailure(directory, file);
    if (file.kind === 'refused') {
      refused.push(spec.url);
      continue;
    }
    if (file.kind === 'fetch_error') {
      failed.push(spec.url);
      continue;
    }
    documents += 1;
    let winners: readonly CedaWinner[];
    try {
      winners = await parseBook(book, file.bytes);
    } catch {
      failed.push(spec.url);
      continue;
    }
    const converted =
      book === 'school'
        ? cedaSchoolWinnerRows(winners, ctx.today)
        : book === 'county'
          ? cedaCountyCsdWinnerRows(winners, ctx.today)
          : cedaCityCouncilDistrictRows(winners, ctx.today);
    allRows.push(...converted.rows);
    allUnread.push(...converted.unread);
  }

  const clean = cleanRows(allRows);
  if (clean.rows.length === 0) {
    if (refused.length === books.length) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? CA_CEDA_2024_WINNERS.url,
        status: null,
      };
    }
    if (failed.length > 0) {
      return { kind: 'fetch_error', directory, url: failed[0] ?? CA_CEDA_2024_WINNERS.url };
    }
    return { kind: 'format', directory, url: CA_CEDA_2024_WINNERS.url };
  }

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, allUnread.length),
    refused,
    failed,
    unreadLines: withoutContact(allUnread),
  };
}
