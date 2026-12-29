// Parsers and guards for City of St. Louis, Missouri 2027 Board of Election Commissioners
// candidate filing lists (March 2, 2027 municipal primary including the Ward 3 unexpired-term
// special primary alongside April 2029 regular scheduling, and April 6, 2027 school board list).
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const MO_STL_PRIMARY_SOURCE_ID = 'mo-st-louis-primary-2027';
export const MO_STL_SCHOOL_SOURCE_ID = 'mo-st-louis-school-2027';
export const MO_STL_PRIMARY_DATE = '2027-03-02';
export const MO_STL_GENERAL_DATE = '2027-04-06';
export const MO_STL_WARD_3_SLUG = 'mo-st-louis-city-st-louis-alderperson-ward-3';

export const MO_STL_PRIMARY_PDF_URL =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-2027-Rev-26-12-28.pdf';
export const MO_STL_SCHOOL_PDF_URL =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-Rev-26-12-28.pdf';

function clean(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function parseSlashDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/u.exec(clean(raw));
  if (m === null) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const yr = Number(m[3]);
  const year = yr < 100 ? 2000 + yr : yr;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isValidCandidateName(raw: string): boolean {
  const name = clean(raw);
  if (name === '' || looksPersonal(name)) return false;
  if (/\d|@|:|\/|www\./iu.test(name)) return false;
  return name.split(' ').length >= 2;
}

export type StLouisPdfEntry = {
  readonly officeHeading: string;
  readonly candidateName: string;
  readonly filedOn: string;
  /** Star marker column x-coordinate (tolerates 1-point horizontal drift between x=53 and x=54). */
  readonly starMarkerX?: number | null;
  readonly starMarkerChar?: string | null;
};

export type StLouisPrimaryParseOutput = ParseResult & {
  readonly unexpiredPrimaryCount: number;
  readonly dateConflicts: readonly {
    readonly candidateName: string;
    readonly filedOn: string;
    readonly headerDate: string;
  }[];
};

function resolveStLouisPrimarySlug(officeHeading: string): {
  readonly slug: string | null;
  readonly districtText: string | null;
  readonly isUnexpired: boolean;
} {
  const upper = clean(officeHeading).toUpperCase();
  const isUnexpired = /\bUNEXPIRED\b/u.test(upper);
  if (upper.startsWith('PRESIDENT')) {
    return {
      slug: 'mo-st-louis-city-st-louis-president-of-the-board-of-aldermen',
      districtText: null,
      isUnexpired,
    };
  }
  const ward = /\bWARD\s+(\d{1,2})\b/u.exec(upper);
  if (ward?.[1] !== undefined) {
    return {
      slug: `mo-st-louis-city-st-louis-alderperson-ward-${ward[1]}`,
      districtText: `Ward ${ward[1]}`,
      isUnexpired,
    };
  }
  return { slug: null, districtText: null, isUnexpired };
}

/**
 * Parses City of St. Louis March 2, 2027 municipal primary candidate filings:
 * - Tolerates 1-point horizontal drift on the starred ballot label (`x=53` or `x=54`);
 * - Keeps signature verification pending (`status: 'filed'`);
 * - Preserves Ward 3 `(TO FILL UNEXPIRED TERM)` as a March 2, 2027 unexpired-term primary
 *   (`election_date: '2027-03-02'`, `officeHint: 'mo-st-louis-city-st-louis-alderperson-ward-3'`)
 *   without altering its April 2029 regular election schedule.
 */
export function parseStLouisPrimaryFilings(
  entries: readonly StLouisPdfEntry[],
  options?: {
    readonly headerDate?: string | null;
    readonly sourceUrl?: string;
  },
): StLouisPrimaryParseOutput {
  const sourceUrl = options?.sourceUrl ?? MO_STL_PRIMARY_PDF_URL;
  const headerDate = options?.headerDate ?? null;
  const rows: ParsedFiling[] = [];
  const dateConflicts: { candidateName: string; filedOn: string; headerDate: string }[] = [];
  const seen = new Set<string>();
  let errors = 0;
  let unexpiredPrimaryCount = 0;

  for (const entry of entries) {
    if (entry.starMarkerChar !== undefined && entry.starMarkerChar !== null) {
      if (entry.starMarkerChar !== '*') {
        throw new FilingFormatError(`unexpected St. Louis ballot marker: ${entry.starMarkerChar}`);
      }
      if (
        entry.starMarkerX !== undefined &&
        entry.starMarkerX !== null &&
        entry.starMarkerX !== 53 &&
        entry.starMarkerX !== 54
      ) {
        throw new FilingFormatError(
          `unexpected St. Louis ballot marker x-coordinate: ${String(entry.starMarkerX)}`,
        );
      }
    }

    const name = clean(entry.candidateName);
    if (!isValidCandidateName(name)) {
      errors += 1;
      continue;
    }

    const filedOn = parseSlashDate(entry.filedOn);
    if (headerDate !== null && filedOn !== null && filedOn > headerDate) {
      dateConflicts.push({ candidateName: name, filedOn, headerDate });
    }

    const resolved = resolveStLouisPrimarySlug(entry.officeHeading);
    if (resolved.isUnexpired) {
      unexpiredPrimaryCount += 1;
    }

    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'first_last'),
      office_text: clean(entry.officeHeading),
      district_text: resolved.districtText,
      jurisdiction_text: 'St. Louis',
      party: null,
      filed_on: filedOn,
      status: 'filed',
      election_date: MO_STL_PRIMARY_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'MO',
      source: MO_STL_PRIMARY_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({
      row,
      electionKind: 'primary',
      officeHint: resolved.slug,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: ['filed'],
    unexpiredPrimaryCount,
    dateConflicts,
  };
}

export type StLouisSchoolParseOutput = ParseResult & {
  readonly dateConflicts: readonly {
    readonly candidateName: string;
    readonly filedOn: string;
    readonly headerDate: string;
  }[];
  readonly heldCitywideCount: number;
};

/**
 * Parses City of St. Louis Board of Education candidate filings (April 6, 2027 general):
 * - Flags any filing dated after the PDF's printed header date (e.g., Dec 28 under a Dec 24
 *   header) while retaining both dates;
 * - Keeps `officeHint: null` for citywide school titles so they are never misassigned onto
 *   subdistrict seats without proof.
 */
export function parseStLouisSchoolFilings(
  entries: readonly StLouisPdfEntry[],
  options?: {
    readonly headerDate?: string | null;
    readonly sourceUrl?: string;
  },
): StLouisSchoolParseOutput {
  const sourceUrl = options?.sourceUrl ?? MO_STL_SCHOOL_PDF_URL;
  const headerDate = options?.headerDate ?? null;
  const rows: ParsedFiling[] = [];
  const dateConflicts: { candidateName: string; filedOn: string; headerDate: string }[] = [];
  const seen = new Set<string>();
  let errors = 0;
  let heldCitywideCount = 0;

  for (const entry of entries) {
    const name = clean(entry.candidateName);
    if (!isValidCandidateName(name)) {
      errors += 1;
      continue;
    }
    const heading = clean(entry.officeHeading);
    if (!/SCHOOLS?\s+BOARD/iu.test(heading)) {
      errors += 1;
      continue;
    }

    const filedOn = parseSlashDate(entry.filedOn);
    if (headerDate !== null && filedOn !== null && filedOn > headerDate) {
      dateConflicts.push({ candidateName: name, filedOn, headerDate });
    }

    heldCitywideCount += 1;
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'first_last'),
      office_text: heading,
      district_text: null,
      jurisdiction_text: 'St. Louis',
      party: null,
      filed_on: filedOn,
      status: 'filed',
      election_date: MO_STL_GENERAL_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'MO',
      source: MO_STL_SCHOOL_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({
      row,
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: ['filed'],
    dateConflicts,
    heldCitywideCount,
  };
}
