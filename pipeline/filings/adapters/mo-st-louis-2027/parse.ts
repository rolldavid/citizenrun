// Parsers and guards for City of St. Louis, Missouri 2027 Board of Election Commissioners
// candidate filing lists (March 2, 2027 municipal primary including the Ward 3 unexpired-term
// special primary alongside April 2029 regular scheduling, and April 6, 2027 school board list).
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { load } from 'cheerio';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const MO_STL_PRIMARY_SOURCE_ID = 'mo-st-louis-primary-2027';
export const MO_STL_SCHOOL_SOURCE_ID = 'mo-st-louis-school-2027';
export const MO_STL_PRIMARY_DATE = '2027-03-02';
export const MO_STL_GENERAL_DATE = '2027-04-06';
export const MO_STL_FILING_CLOSE_DATE = '2027-01-05';
export const MO_STL_WARD_3_SLUG = 'mo-st-louis-city-st-louis-alderperson-ward-3';

export const MO_STL_INDEX_URL =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/index.cfm';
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

export type DiscoveredStLouisPdfLink = {
  readonly url: string;
  readonly versionDate: string | null;
  readonly linkText: string;
};

export type DiscoveredStLouisFilingUrls = {
  readonly primary: DiscoveredStLouisPdfLink | null;
  readonly school: DiscoveredStLouisPdfLink | null;
};

export type StLouisUrlStaleness = {
  readonly stale: boolean;
  readonly versionDate: string | null;
  readonly filingCloseDate: string;
  readonly warning: string | null;
};

function urlBasename(url: string): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/').pop() ?? '';
    return decodeURIComponent(segment);
  } catch {
    return url.split('/').pop() ?? url;
  }
}

function isoDateIfValid(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Extracts the revision date encoded in a St. Louis Board of Election Commissioners PDF filename
 * (e.g. `Rev-26-12-28` -> `2026-12-28`, `Rev-27-01-04` -> `2027-01-04`, or `Rev-2027-01-05`).
 */
export function parseStLouisRevisionDateFromUrl(url: string): string | null {
  const name = urlBasename(url);
  const revFullYear =
    /rev[-_.\s]*(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?=$|[-_.\s]|(?:\.pdf))/iu.exec(name);
  if (revFullYear !== null) {
    const iso = isoDateIfValid(
      Number(revFullYear[1]),
      Number(revFullYear[2]),
      Number(revFullYear[3]),
    );
    if (iso !== null) return iso;
  }
  const revShort = /rev[-_.\s]*(\d{1,2})[-_.](\d{1,2})[-_.](\d{1,2})(?=$|[-_.\s]|(?:\.pdf))/iu.exec(
    name,
  );
  if (revShort !== null) {
    const a = Number(revShort[1]);
    const b = Number(revShort[2]);
    const c = Number(revShort[3]);
    // St. Louis filenames use `Rev-YY-MM-DD` (e.g. `Rev-26-12-28`, `Rev-27-01-04`).
    if (a >= 20 && a <= 39) {
      const iso = isoDateIfValid(2000 + a, b, c);
      if (iso !== null) return iso;
    }
    if (c >= 20 && c <= 39) {
      const iso = isoDateIfValid(2000 + c, a, b);
      if (iso !== null) return iso;
    }
  }
  const mdy = /(?:^|[-_.\s])(\d{1,2})[-_.](\d{1,2})[-_.](20\d{2})(?=$|[-_.\s]|(?:\.pdf))/iu.exec(
    name,
  );
  if (mdy !== null) {
    const iso = isoDateIfValid(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
    if (iso !== null) return iso;
  }
  return null;
}

const STL_REV_SUFFIX_RE =
  /[-_.\s]*(?:rev[-_.\s]*)?(?:\d{4}[-_.]\d{1,2}[-_.]\d{1,2}|\d{1,2}[-_.]\d{1,2}[-_.]\d{2,4})(?:[-_.\s]+\d+)?(?=\.pdf$)/iu;
const STL_PRIMARY_STEM_RE =
  /^(?:list[-_\s]+of[-_\s]+candidates[-_\s]+(?:general|primary|municipal)[-_\s]+2027|list[-_\s]+of[-_\s]+candidates.*(?:primary|alderman|municipal).*2027)\.pdf$/iu;
const STL_SCHOOL_STEM_RE =
  /^(?:list[-_\s]+of[-_\s]+candidates[-_\s]+general|list[-_\s]+of[-_\s]+candidates.*school.*)\.pdf$/iu;

function trailingRevisionNumber(url: string): number {
  const name = urlBasename(url);
  const m = /[-_](\d+)\.pdf$/iu.exec(name);
  return m?.[1] !== undefined ? Number(m[1]) : 0;
}

/**
 * Inspects the St. Louis Election Board candidate list index page HTML to resolve the newest
 * municipal primary and school board candidate PDF links by matching base filenames without the
 * `Rev-YY-MM-DD` date suffix.
 */
export function discoverStLouisFilingPdfUrls(
  html: string,
  baseUrl: string = MO_STL_INDEX_URL,
): DiscoveredStLouisFilingUrls {
  const $ = load(html);
  type Candidate = DiscoveredStLouisPdfLink & { readonly revision: number; readonly order: number };
  const primaryCandidates: Candidate[] = [];
  const schoolCandidates: Candidate[] = [];

  let order = 0;
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href === undefined || href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (!/\.pdf$/iu.test(resolved.pathname)) return;

    const url = resolved.href;
    const linkText = clean($(el).text());
    const strippedFilename = urlBasename(url).replace(STL_REV_SUFFIX_RE, '');
    const candidate: Candidate = {
      url,
      versionDate: parseStLouisRevisionDateFromUrl(url),
      linkText,
      revision: trailingRevisionNumber(url),
      order: order++,
    };

    const isPrimaryStem = STL_PRIMARY_STEM_RE.test(strippedFilename);
    const isSchoolStem = !isPrimaryStem && STL_SCHOOL_STEM_RE.test(strippedFilename);
    const isSchoolText =
      /\b(?:school|board\s+of\s+education)\b/iu.test(linkText) && /\bcandidate/iu.test(linkText);
    const isPrimaryText =
      !isSchoolText &&
      /\b(?:primary|municipal|alderman|alderperson|march)\b/iu.test(linkText) &&
      /\bcandidate/iu.test(linkText);

    if (isPrimaryStem || (isPrimaryText && !isSchoolStem)) {
      primaryCandidates.push(candidate);
    } else if (isSchoolStem || isSchoolText) {
      schoolCandidates.push(candidate);
    }
  });

  const pickNewest = (list: Candidate[]): DiscoveredStLouisPdfLink | null => {
    if (list.length === 0) return null;
    list.sort((a, b) => {
      const dateA = a.versionDate ?? '';
      const dateB = b.versionDate ?? '';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      if (a.revision !== b.revision) return b.revision - a.revision;
      return b.order - a.order;
    });
    const best = list[0];
    if (best === undefined) return null;
    return {
      url: best.url,
      versionDate: best.versionDate,
      linkText: best.linkText,
    };
  };

  return {
    primary: pickNewest(primaryCandidates),
    school: pickNewest(schoolCandidates),
  };
}

/**
 * Checks whether the revision date encoded in a St. Louis candidate-list PDF filename is older
 * than the statutory filing close date (`2027-01-05`).
 */
export function checkStLouisFilingUrlStaleness(
  url: string,
  kind: 'primary' | 'school',
  filingCloseDate: string = MO_STL_FILING_CLOSE_DATE,
): StLouisUrlStaleness {
  const versionDate = parseStLouisRevisionDateFromUrl(url);
  if (versionDate !== null && versionDate < filingCloseDate) {
    return {
      stale: true,
      versionDate,
      filingCloseDate,
      warning: `St. Louis ${kind} candidate list filename date (${versionDate}) is older than filing close (${filingCloseDate}): ${url}`,
    };
  }
  return {
    stale: false,
    versionDate,
    filingCloseDate,
    warning: null,
  };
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
  const explicitUnexpired = /\b(?:UNEXPIRED|REST\s+OF\s+(?:A\s+)?TERM)\b/u.test(upper);
  if (upper.startsWith('PRESIDENT')) {
    return {
      slug: 'mo-st-louis-city-st-louis-president-of-the-board-of-aldermen',
      districtText: null,
      isUnexpired: explicitUnexpired,
    };
  }
  const ward = /\bWARD\s+(\d{1,2})\b/u.exec(upper);
  if (ward?.[1] !== undefined) {
    return {
      slug: `mo-st-louis-city-st-louis-alderperson-ward-${ward[1]}`,
      districtText: `Ward ${ward[1]}`,
      // Ward 3's regular election is April 2029; any March 2, 2027 Ward 3 contest fills the unexpired rest of term.
      isUnexpired: explicitUnexpired || ward[1] === '3',
    };
  }
  return { slug: null, districtText: null, isUnexpired: explicitUnexpired };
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
    if (!/(?:SCHOOLS?\s+BOARD|BOARD\s+OF\s+EDUCATION)/iu.test(heading) || looksPersonal(heading)) {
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
