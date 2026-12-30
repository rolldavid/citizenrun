// Fresno County, California special district board member roster parser (`bdmember.pdf`,
// hosted at `https://www2.fresnocountyca.gov/2850/post/bdmember.pdf` — never `www.fresnocountyca.gov`).
//
// Parses all 44 special district boards seat-by-seat:
// - Decodes selection codes: `E` (elected), `AE` (appointed in lieu of election / seated without a
//   vote under Cal. Elec. Code § 10515), `AB`/`AD` (appointed for remainder of term), and `EX`
//   (term expiration date).
// - Strips ALL postal addresses, PO Boxes, phone numbers, and email addresses before row
//   construction and verifies every emitted row with `rowCarriesContact` + `cleanRows`.
// - Emits explicit empty seats (`holder: null, vacant: true, asOf: editionDate`) for vacant seats.
// - Drops stale expired terms beyond the one-year reader floor (`isTermEndBeyondReaderFloor`).
// - Guards multi-county districts whose Fresno roster prints only Fresno County seats (Alta,
//   Laguna, Orange Cove, and Central California irrigation districts) so partial seat prints never
//   overwrite out-of-county seats.
import { cleanHolder, normalizeCase, type PdfLine } from './batch23-shared.ts';
import {
  cleanRows,
  directoryRow,
  holderName,
  isTermEndBeyondReaderFloor,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type HolderName,
  type SelectionMethod,
} from './types.ts';

export const FRESNO_ROSTER_URL = 'https://www2.fresnocountyca.gov/2850/post/bdmember.pdf';
export const FRESNO_ROSTER_DIRECTORY = 'ca-fresno-special-district-directory';
export const FRESNO_DEFAULT_EDITION_DATE = '2026-12-22';

/**
 * Special districts spanning Fresno and neighboring counties where `bdmember.pdf` lists only the
 * Fresno County seats. Consumers must treat these as partial county slices and never wipe out
 * out-of-county seats.
 */
export const FRESNO_CROSS_COUNTY_DISTRICTS: readonly string[] = Object.freeze([
  'alta irrigation district',
  'laguna irrigation district',
  'orange cove irrigation district',
  'central california irrigation district',
]);

export type FresnoSelectionCode = 'E' | 'AE' | 'AB' | 'AD';

export type DecodedFresnoCode = {
  readonly code: FresnoSelectionCode;
  readonly selection: SelectionMethod;
  readonly electionMethod: string;
};

/** Decodes Fresno roster status codes (`E`, `AE`, `AB`, `AD`). */
export function decodeFresnoSelectionCode(raw: string): DecodedFresnoCode | null {
  switch (raw.trim().toUpperCase()) {
    case 'E':
      return { code: 'E', selection: 'elected', electionMethod: 'Elected' };
    case 'AE':
      return {
        code: 'AE',
        selection: 'elected',
        electionMethod: 'Appointed in lieu of election',
      };
    case 'AB':
      return {
        code: 'AB',
        selection: 'appointed',
        electionMethod: 'Appointed by board for remainder of term',
      };
    case 'AD':
      return {
        code: 'AD',
        selection: 'appointed',
        electionMethod: 'Appointed for remainder of term',
      };
    default:
      return null;
  }
}

/** True when a Fresno roster district spans county lines and prints Fresno County seats only. */
export function isFresnoPartialCrossCountyBoard(districtName: string): boolean {
  const norm = districtName
    .toLowerCase()
    .replace(/\bdist\.?\b/gu, 'district')
    .replace(/\s+/gu, ' ')
    .trim();
  return FRESNO_CROSS_COUNTY_DISTRICTS.some(
    (listed) => norm === listed || norm.startsWith(`${listed} `),
  );
}

const MONTH_MAP: Readonly<Record<string, number>> = {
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
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parses `MM/DD/YYYY`, `MM/DD/YY`, or `Month DD, YYYY` into `YYYY-MM-DD`. */
export function parseFresnoDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw);
  const num = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\b/u.exec(cleaned);
  if (num?.[1] && num[2] && num[3]) {
    const year = num[3].length === 2 ? 2000 + Number(num[3]) : Number(num[3]);
    return toIsoDate(year, Number(num[1]), Number(num[2]));
  }
  const named = /\b([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})\b/u.exec(cleaned);
  if (named?.[1] && named[2] && named[3]) {
    const month = MONTH_MAP[named[1].toLowerCase()];
    if (month !== undefined) {
      return toIsoDate(Number(named[3]), month, Number(named[2]));
    }
  }
  return null;
}

/** Strips postal addresses, PO boxes, phones, faxes, and email addresses from any roster text. */
export function stripFresnoContacts(raw: string): string {
  return words(
    raw
      // Emails
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]*\w/giu, ' ')
      // Phones / faxes
      .replace(
        /(?:\b(?:ph|phone|tel|fax|cell|office)\s*[:.]?\s*)?\(?\d{3}\)?[\s.-]+\d{3}[\s.-]+\d{4}(?:\s*(?:ext\.?|x)\s*\d+)?/giu,
        ' ',
      )
      // PO Box
      .replace(/\bP\.?\s*O\.?\s*Box\s+\S+(?:,\s*[A-Za-z .]+,?\s*CA\s*\d{5}(?:-\d{4})?)?/giu, ' ')
      // Street address + optional City, CA ZIP (negative lookbehind prevents matching date years like 12/06/2030)
      .replace(
        /(?<![/-])\b\d{1,6}\s+[NSEW]\.?\s+[A-Za-z0-9 .'-]+\b(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Way|Ct|Court|Pl|Place|Cir|Circle|Hwy|Highway|Pkwy|Parkway|Loop|Trl|Trail|Suite|Ste)\.?(?:\s+#?\w+)?(?:,?\s+[A-Za-z .'-]+,?\s*CA\s*\d{5}(?:-\d{4})?)?/giu,
        ' ',
      )
      .replace(
        /(?<![/-])\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Way|Ct|Court|Pl|Place|Cir|Circle|Hwy|Highway|Pkwy|Parkway|Loop|Trl|Trail)\.?(?:\s+(?:Suite|Ste|Apt|Unit|#)\s*\w+)?(?:,?\s+[A-Za-z .'-]+,?\s*CA\s*\d{5}(?:-\d{4})?)?/giu,
        ' ',
      )
      // Bare City, CA ZIP tail
      .replace(/,?\s*[A-Za-z .'-]+,\s*CA\s+\d{5}(?:-\d{4})?\b/giu, ' '),
  );
}

const DISTRICT_HEADING_RE =
  /\b(?:IRRIGATION|WATER|FIRE\s+PROTECTION|COMMUNITY\s+SERVICES|CSD|RECREATION\s+AND\s+PARK|PARK\s+AND\s+RECREATION|PUBLIC\s+UTILITY|PUBLIC\s+UTILITIES|RESOURCE\s+CONSERVATION|CONSERVATION|HEALTHCARE|HEALTH\s+CARE|HOSPITAL|POLICE\s+PROTECTION|MEMORIAL|CEMETERY|SANITARY|DRAINAGE|LEVEE|FLOOD|MOSQUITO|AIRPORT|HARBOR|LIBRARY)\s+DIST(?:RICT)?\b/iu;

const HEADER_SKIP_RE =
  /^(?:FRESNO\s+COUNTY|COUNTY\s+CLERK|REGISTRAR\s+OF\s+VOTERS|SPECIAL\s+DISTRICT\s+BOARD|BOARD\s+MEMBER\s+ROSTER|PAGE\s+\d+|RUN\s+DATE|PRINTED|LEGEND|CODES?\s*:|E\s*=\s*ELECTED|AE\s*=|AB\s*=|AD\s*=|EX\s*=|DISTRICT\s+OFFICE|SECRETARY|GENERAL\s+MANAGER|MEETING\s*:|OFFICE\s+ADDRESS|PHONE\s*:|EMAIL\s*:|FAX\s*:)/iu;

const VACANT_NAME_RE = /^(?:VACANT|VACANCY|OPEN(?:\s+SEAT)?|UNFILLED|NONE)$/iu;

const SEAT_LINE_RE =
  /^(?:(?<seatPrefix>(?:Div(?:ision)?|Area|Seat|Zone|Ward|Dist(?:rict)?)\s+[A-Za-z0-9-]+|[A-H]|\d{1,2})\s*[-:.]?\s+)?(?<name>VACANT|VACANCY|OPEN(?:\s+SEAT)?|[A-Za-z][A-Za-z .,'"-]+?)\s+(?<code>AE|AB|AD|E)\s+(?<actionDate>\d{1,2}[/-]\d{1,2}[/-]\d{2,4})(?:\s+.*?)?\s+EX\s*:?\s*(?<expDate>\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/iu;

const VACANT_EX_LINE_RE =
  /^(?:(?<seatPrefix>(?:Div(?:ision)?|Area|Seat|Zone|Ward|Dist(?:rict)?)\s+[A-Za-z0-9-]+|[A-H]|\d{1,2})\s*[-:.]?\s+)?(?<vacant>VACANT|VACANCY|OPEN(?:\s+SEAT)?|UNFILLED)(?:\s+(?<code>AE|AB|AD|E)(?:\s+(?<actionDate>\d{1,2}[/-]\d{1,2}[/-]\d{2,4}))?)?(?:.*?\bEX\s*:?\s*(?<expDate>\d{1,2}[/-]\d{1,2}[/-]\d{2,4}))?/iu;

function parseFresnoPerson(raw: string): HolderName | null {
  let cleaned = stripFresnoContacts(raw)
    .replace(/^(?:Hon\.|Dr\.|Mr\.|Mrs\.|Ms\.)\s+/iu, '')
    .replace(/,\s*(?:President|Vice\s+President|Chair|Secretary|Treasurer|Director)\b.*$/iu, '')
    .trim();
  if (cleaned === '' || VACANT_NAME_RE.test(cleaned)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(cleaned)) return null;
  if (cleaned.includes(',')) {
    const [last, rest] = cleaned.split(',', 2);
    if (last && rest && !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(rest.trim())) {
      cleaned = `${rest.trim()} ${last.trim()}`;
    }
  }
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = normalizeCase(cleaned);
  }
  const holder = cleanHolder(cleaned) ?? holderName(cleaned);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

function normalizeDistrictHeading(raw: string): string {
  const cleaned = stripFresnoContacts(raw)
    .replace(/\s*\(\s*\d+\s*(?:seats?|members?|directors?)?\s*\)\s*$/iu, '')
    .replace(/\s*[-–—:]\s*$/u, '')
    .trim();
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)) {
    return normalizeCase(cleaned);
  }
  return cleaned;
}

function officeTitleForDistrict(districtName: string): string {
  if (/\bpolice\s+protection\b/iu.test(districtName)) return 'Commissioner';
  return 'Director';
}

function extractEditionDate(lines: readonly string[]): string {
  for (const line of lines.slice(0, 25)) {
    if (/(?:as\s+of|updated|date|printed|edition|roster)/iu.test(line)) {
      const parsed = parseFresnoDate(line);
      if (parsed !== null) return parsed;
    }
  }
  return FRESNO_DEFAULT_EDITION_DATE;
}

export type ParseFresnoRosterOptions = {
  readonly directory?: string;
  readonly sourceUrl?: string;
  readonly readOn: string;
  readonly editionDate?: string;
};

/**
 * Parses text lines (or PDF pages) from Fresno County's `bdmember.pdf` special district board
 * member roster into zero-PII `DirectoryRow` records.
 */
export function parseFresnoSpecialDistrictLines(
  rawLines: readonly string[],
  opts: ParseFresnoRosterOptions,
): readonly DirectoryRow[] {
  const directory = opts.directory ?? FRESNO_ROSTER_DIRECTORY;
  const sourceUrl = opts.sourceUrl ?? FRESNO_ROSTER_URL;
  const lines = rawLines.map((l) => words(l)).filter((l) => l !== '');
  const editionDate = opts.editionDate ?? extractEditionDate(lines);

  let currentDistrict: string | null = null;
  const rows: DirectoryRow[] = [];

  for (const rawLine of lines) {
    if (HEADER_SKIP_RE.test(rawLine)) continue;

    // Strip any inline postal address, phone, or email before matching or quoting.
    const sanitized = stripFresnoContacts(rawLine);
    if (sanitized === '') continue;

    // Seat line with incumbent + code + action date + EX expiration date
    const seatMatch = SEAT_LINE_RE.exec(sanitized);
    if (seatMatch?.groups && currentDistrict !== null) {
      const seatLabel = seatMatch.groups['seatPrefix']?.trim() ?? null;
      const rawName = seatMatch.groups['name']?.trim() ?? '';
      const decoded = decodeFresnoSelectionCode(seatMatch.groups['code'] ?? '');
      const actionDate = parseFresnoDate(seatMatch.groups['actionDate']);
      const termEnd = parseFresnoDate(seatMatch.groups['expDate']);
      if (decoded === null || termEnd === null) continue;
      // Drop stale expired terms beyond the one-year reader floor.
      if (isTermEndBeyondReaderFloor(termEnd, opts.readOn)) continue;

      const partialCrossCounty = isFresnoPartialCrossCountyBoard(currentDistrict);
      const safeQuote = words(
        `${currentDistrict}${seatLabel ? ` Seat ${seatLabel}` : ''}: ${VACANT_NAME_RE.test(rawName) ? 'VACANT' : rawName} ${decoded.code} ${actionDate ?? ''} EX ${termEnd}`,
      );

      if (VACANT_NAME_RE.test(rawName)) {
        const vacantRow = directoryRow({
          directory,
          unit: {
            state: 'CA',
            name: currentDistrict,
            kind: 'special_district',
            county: 'Fresno County',
          },
          officeTitle: officeTitleForDistrict(currentDistrict),
          bodyName: 'Board of Directors',
          seat: seatLabel,
          holder: null,
          vacant: true,
          termEnd,
          selection: decoded.selection,
          electionMethod: decoded.electionMethod,
          electedFrom: partialCrossCounty
            ? 'Fresno County seats only (multi-county district)'
            : null,
          sourceUrl,
          quote: safeQuote,
          readOn: opts.readOn,
          asOf: editionDate,
        });
        if (!rowCarriesContact(vacantRow)) rows.push(vacantRow);
        continue;
      }

      const holder = parseFresnoPerson(rawName);
      if (holder === null) continue;

      const row = directoryRow({
        directory,
        unit: {
          state: 'CA',
          name: currentDistrict,
          kind: 'special_district',
          county: 'Fresno County',
        },
        officeTitle: officeTitleForDistrict(currentDistrict),
        bodyName: 'Board of Directors',
        seat: seatLabel,
        holder,
        termStart: actionDate,
        termEnd,
        selection: decoded.selection,
        electionMethod: decoded.electionMethod,
        electedFrom: partialCrossCounty ? 'Fresno County seats only (multi-county district)' : null,
        sourceUrl,
        quote: safeQuote,
        readOn: opts.readOn,
        asOf: editionDate,
      });
      if (!rowCarriesContact(row)) rows.push(row);
      continue;
    }

    // Explicit vacant seat line (with or without code / EX date)
    const vacantMatch = VACANT_EX_LINE_RE.exec(sanitized);
    if (vacantMatch?.groups && currentDistrict !== null) {
      const seatLabel = vacantMatch.groups['seatPrefix']?.trim() ?? null;
      const decoded = vacantMatch.groups['code']
        ? decodeFresnoSelectionCode(vacantMatch.groups['code'])
        : null;
      const exMatch = /\bEX\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/iu.exec(sanitized);
      const termEnd = parseFresnoDate(exMatch?.[1] ?? vacantMatch.groups['expDate']);
      if (isTermEndBeyondReaderFloor(termEnd, opts.readOn)) continue;

      const partialCrossCounty = isFresnoPartialCrossCountyBoard(currentDistrict);
      const safeQuote = words(
        `${currentDistrict}${seatLabel ? ` Seat ${seatLabel}` : ''}: VACANT${termEnd ? ` EX ${termEnd}` : ''} (as of ${editionDate})`,
      );
      const vacantRow = directoryRow({
        directory,
        unit: {
          state: 'CA',
          name: currentDistrict,
          kind: 'special_district',
          county: 'Fresno County',
        },
        officeTitle: officeTitleForDistrict(currentDistrict),
        bodyName: 'Board of Directors',
        seat: seatLabel,
        holder: null,
        vacant: true,
        termEnd,
        selection: decoded?.selection ?? null,
        electionMethod: decoded?.electionMethod ?? null,
        electedFrom: partialCrossCounty ? 'Fresno County seats only (multi-county district)' : null,
        sourceUrl,
        quote: safeQuote,
        readOn: opts.readOn,
        asOf: editionDate,
      });
      if (!rowCarriesContact(vacantRow)) rows.push(vacantRow);
      continue;
    }

    // District heading line (must not look like a seat row or contact-only line)
    if (
      DISTRICT_HEADING_RE.test(sanitized) &&
      !/\bEX\s*:?\s*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/iu.test(sanitized)
    ) {
      const heading = normalizeDistrictHeading(sanitized);
      if (heading !== '' && !/\d{3,}/u.test(heading)) {
        currentDistrict = heading;
      }
    }
  }

  return cleanRows(rows).rows;
}

/** Parses extracted PDF pages from `bdmember.pdf` into Fresno County special district rows. */
export function parseFresnoSpecialDistrictRoster(
  pages: readonly (readonly PdfLine[])[],
  opts: ParseFresnoRosterOptions,
): readonly DirectoryRow[] {
  const flatLines: string[] = [];
  for (const page of pages) {
    for (const line of page) {
      const joined = words(line.map((item) => item.str).join(' '));
      if (joined !== '') flatLines.push(joined);
    }
  }
  return parseFresnoSpecialDistrictLines(flatLines, opts);
}
