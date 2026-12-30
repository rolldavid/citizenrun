// Parsers and incumbent-preservation guards for 2027 Wisconsin municipal filing feeds:
// - City of Neenah Common Council (9 seats across 3 aldermanic districts, 1 term per district
//   expiring each April 2027–2029) and spring candidate listing (declarations, signature dates, and
//   districtless noncandidacy notices held for review when middle-initial matching is ambiguous);
// - City of Eau Claire City Council candidate tracker (incumbent labels, approved/pending
//   candidates, and Notification of Noncandidacy rows);
// - Noncandidacy term-preservation guard: filing a Notification of Noncandidacy marks the incumbent
//   as `not_running` for the upcoming election ONLY and NEVER terminates, shortens (`until`), or
//   vacates the incumbent's current sitting term before the statutory term end.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, BOfficeholder } from '@citizenrun/shared';
import { load } from 'cheerio';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const WI_2027_SPRING_DATE = '2027-04-06';
export const NEENAH_FILING_CLOSE_DATE = '2027-01-05';

export const NEENAH_SOURCE_ID = 'wi-neenah-council-2027';
export const NEENAH_OFFICE_SLUG = 'wi-neenah-city-common-council';
export const NEENAH_ROSTER_URL = 'https://www.ci.neenah.wi.us/common-council/';
export const NEENAH_ELECTION_INFO_URL =
  'https://www.ci.neenah.wi.us/departments/clerk/election-information/';
export const NEENAH_FILINGS_URL =
  'https://www.ci.neenah.wi.us/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-27-2026-1.pdf';
export const NEENAH_EXPECTED_SEATS = 9;
export const NEENAH_EXPECTED_DISTRICTS = 3;

export const EAU_CLAIRE_SOURCE_ID = 'wi-eau-claire-council-2027';
export const EAU_CLAIRE_OFFICE_SLUG = 'wi-eau-claire-city-common-council';
export const EAU_CLAIRE_CENSUS_KEY = 'census:177137';
export const EAU_CLAIRE_TRACKER_URL =
  'https://www.eauclairewi.gov/DocumentCenter/View/2481/2027-Eau-Claire-City-Council-Candidate-Status?bidId=';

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

function foldName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z]/gu, '');
}

function firstLastTokens(raw: string): readonly [string, string] | null {
  const parts = clean(raw).split(' ').filter(Boolean);
  if (parts.length < 2) return null;
  return [foldName(parts[0] ?? ''), foldName(parts[parts.length - 1] ?? '')];
}

function isValidPersonName(raw: string): boolean {
  const name = clean(raw);
  if (name === '' || looksPersonal(name)) return false;
  if (/\d|@|:|\/|www\./iu.test(name)) return false;
  return name.split(' ').length >= 2;
}

// ---------------------------------------------------------------------------------------------
// 0. Dynamic clerk-index PDF discovery and filing-close staleness guard for Neenah.

export type DiscoveredNeenahPdfLink = {
  readonly url: string;
  readonly versionDate: string | null;
  readonly linkText: string;
};

export type NeenahUrlStaleness = {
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
 * Extracts the version date encoded in a Neenah candidate-listing PDF filename (e.g.
 * `updated-12-27-2026`, `updated-01-04-2027`, `2027-01-05`, or `01-04-27`).
 */
export function parseNeenahFilingDateFromUrl(url: string): string | null {
  const name = urlBasename(url);
  const ymd = /(?:^|[-_.\s])(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?=$|[-_.\s]|(?:\.pdf))/iu.exec(
    name,
  );
  if (ymd !== null) {
    const iso = isoDateIfValid(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    if (iso !== null) return iso;
  }
  const mdy =
    /(?:^|[-_.\s])(?:updated[-_.\s]*)?(\d{1,2})[-_.](\d{1,2})[-_.](\d{2}|\d{4})(?=$|[-_.\s]|(?:\.pdf))/iu.exec(
      name,
    );
  if (mdy !== null) {
    const rawYear = Number(mdy[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const iso = isoDateIfValid(year, Number(mdy[1]), Number(mdy[2]));
    if (iso !== null) return iso;
  }
  return null;
}

const NEENAH_FILENAME_DATE_SUFFIX_RE =
  /[-_.\s]*(?:updated[-_.\s]*)?(?:\d{4}[-_.]\d{1,2}[-_.]\d{1,2}|\d{1,2}[-_.]\d{1,2}[-_.]\d{2,4})(?:[-_.\s]+\d+)?(?=\.pdf$)/iu;
const NEENAH_LINK_TEXT_RE =
  /(?:2027\b.*candidate\s+listing|candidate\s+listing.*2027|2027\b.*spring\s+election.*candidate|candidate\s+listing.*spring\s+election)/iu;
const NEENAH_FILENAME_BASE_RE =
  /(?:2027[-_\s]+candidate[-_\s]+listing|candidate[-_\s]+listing[-_\s]+spring[-_\s]+election)/iu;

function trailingRevisionNumber(url: string): number {
  const name = urlBasename(url);
  const m = /[-_](\d+)\.pdf$/iu.exec(name);
  return m?.[1] !== undefined ? Number(m[1]) : 0;
}

/**
 * Inspects the City of Neenah Clerk election-information page HTML and picks the newest PDF link
 * matching `2027 Candidate Listing` / `Spring Election`, ignoring any date suffix in the filename.
 */
export function discoverNeenahFilingsPdfUrl(
  html: string,
  baseUrl: string = NEENAH_ELECTION_INFO_URL,
): DiscoveredNeenahPdfLink | null {
  const $ = load(html);
  const candidates: {
    readonly url: string;
    readonly versionDate: string | null;
    readonly linkText: string;
    readonly revision: number;
    readonly order: number;
  }[] = [];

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
    const strippedFilename = urlBasename(url).replace(NEENAH_FILENAME_DATE_SUFFIX_RE, '');
    const matchesText = NEENAH_LINK_TEXT_RE.test(linkText);
    const matchesFilename = NEENAH_FILENAME_BASE_RE.test(strippedFilename);
    if (!matchesText && !matchesFilename) return;

    candidates.push({
      url,
      versionDate: parseNeenahFilingDateFromUrl(url),
      linkText,
      revision: trailingRevisionNumber(url),
      order: order++,
    });
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const dateA = a.versionDate ?? '';
    const dateB = b.versionDate ?? '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    if (a.revision !== b.revision) return b.revision - a.revision;
    return b.order - a.order;
  });

  const best = candidates[0];
  if (best === undefined) return null;
  return {
    url: best.url,
    versionDate: best.versionDate,
    linkText: best.linkText,
  };
}

/**
 * Checks whether the date encoded in a resolved Neenah candidate-listing PDF filename is older
 * than the statutory filing close date (`2027-01-05`).
 */
export function checkNeenahFilingUrlStaleness(
  url: string,
  filingCloseDate: string = NEENAH_FILING_CLOSE_DATE,
): NeenahUrlStaleness {
  const versionDate = parseNeenahFilingDateFromUrl(url);
  if (versionDate !== null && versionDate < filingCloseDate) {
    return {
      stale: true,
      versionDate,
      filingCloseDate,
      warning: `Neenah candidate list filename date (${versionDate}) is older than filing close (${filingCloseDate}): ${url}`,
    };
  }
  return {
    stale: false,
    versionDate,
    filingCloseDate,
    warning: null,
  };
}

// ---------------------------------------------------------------------------------------------
// 1. Neenah Common Council 9-seat roster & 2027 candidate listing parser.

export type NeenahRosterSeat = {
  readonly district: 1 | 2 | 3;
  readonly name: string;
  /** Month-precision expiration (`YYYY-04`), never inferred to an unprinted calendar day. */
  readonly termEndMonth: string;
  readonly sourceUrl: string;
};

export type NeenahRosterParseResult = {
  readonly seats: readonly NeenahRosterSeat[];
  readonly seatCount: number;
  readonly districtCount: number;
  readonly cohortsByDistrict: ReadonlyMap<1 | 2 | 3, readonly string[]>;
};

const NEENAH_DISTRICT_RE =
  /([123])(?:st|nd|rd)\s+Aldermanic\s+District\s*[–—-]\s*Term\s+Expiration:\s*April\s+(20\d{2})/iu;

/**
 * Parses the City of Neenah Common Council roster HTML into its 9 district-and-term positions
 * across 3 aldermanic districts (one term per district ending each April across a 3-year cycle),
 * preserving month-level expiration precision (`YYYY-04`).
 */
export function parseNeenahCouncilRoster(
  html: string,
  sourceUrl: string = NEENAH_ROSTER_URL,
): NeenahRosterParseResult {
  const $ = load(html);
  const seats: NeenahRosterSeat[] = [];

  $('tr').each((_, tr) => {
    const rowText = clean($(tr).text());
    const match = NEENAH_DISTRICT_RE.exec(rowText);
    if (match === null) return;
    const rawName = clean($(tr).find('strong').first().text());
    if (!isValidPersonName(rawName)) return;
    const district = Number(match[1]) as 1 | 2 | 3;
    const termEndMonth = `${match[2] ?? ''}-04`;
    seats.push({
      district,
      name: rawName,
      termEndMonth,
      sourceUrl,
    });
  });

  if (seats.length === 0) {
    throw new FilingFormatError('Neenah Common Council roster HTML has no parseable member rows');
  }

  const cohortsByDistrict = new Map<1 | 2 | 3, string[]>();
  for (const seat of seats) {
    const list = cohortsByDistrict.get(seat.district) ?? [];
    list.push(seat.termEndMonth);
    cohortsByDistrict.set(seat.district, list.sort());
  }

  return {
    seats,
    seatCount: seats.length,
    districtCount: cohortsByDistrict.size,
    cohortsByDistrict,
  };
}

export type NeenahCandidateRowInput = {
  readonly district: string | null;
  readonly candidateName: string;
  readonly kind: 'declared' | 'noncandidacy';
  readonly filedOn: string;
  readonly papersSubmittedOn?: string | null;
};

export type NoncandidacyNoticeRecord = {
  readonly officeSlug: string;
  readonly jurisdictionKey: string | null;
  readonly district: string | null;
  readonly incumbentName: string;
  readonly noticeDate: string | null;
  /** True when the notice omits the district and only matches a roster member with extra middle detail. */
  readonly requiresIdentityReview: boolean;
  readonly sourceUrl: string;
};

export type NeenahFilingsParseOutput = ParseResult & {
  readonly noncandidacyNotices: readonly NoncandidacyNoticeRecord[];
};

/**
 * Parses Neenah's 2027 spring candidate listing, keeping declarations separate from Notification
 * of Noncandidacy notices and flagging districtless notices with middle-initial differences for
 * review instead of guessing a district assignment by name alone.
 */
export function parseNeenahCandidateFilings(
  entries: readonly NeenahCandidateRowInput[],
  options?: {
    readonly rosterSeats?: readonly NeenahRosterSeat[];
    readonly sourceUrl?: string;
  },
): NeenahFilingsParseOutput {
  const sourceUrl = options?.sourceUrl ?? NEENAH_FILINGS_URL;
  const rows: ParsedFiling[] = [];
  const noncandidacyNotices: NoncandidacyNoticeRecord[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;

  for (const entry of entries) {
    const cleanedName = clean(entry.candidateName.replace(/\s*\(I\)\s*$/iu, ''));
    if (!isValidPersonName(cleanedName)) {
      errors += 1;
      continue;
    }

    const district =
      entry.district !== null && clean(entry.district) !== '' ? clean(entry.district) : null;
    const filedOn = parseSlashDate(entry.filedOn);

    if (entry.kind === 'noncandidacy') {
      let requiresIdentityReview = district === null;
      if (district === null && options?.rosterSeats !== undefined) {
        const exact = options.rosterSeats.filter((s) => foldName(s.name) === foldName(cleanedName));
        if (exact.length === 1) {
          requiresIdentityReview = false;
        } else {
          const fl = firstLastTokens(cleanedName);
          const hasFuzzy =
            fl !== null &&
            options.rosterSeats.some((s) => {
              const peer = firstLastTokens(s.name);
              return peer !== null && peer[0] === fl[0] && peer[1] === fl[1];
            });
          requiresIdentityReview = hasFuzzy || exact.length === 0;
        }
      }
      noncandidacyNotices.push({
        officeSlug: NEENAH_OFFICE_SLUG,
        jurisdictionKey: null,
        district,
        incumbentName: cleanedName,
        noticeDate: filedOn,
        requiresIdentityReview,
        sourceUrl,
      });
      continue;
    }

    const hasPapers =
      entry.papersSubmittedOn !== undefined && clean(entry.papersSubmittedOn ?? '') !== '';
    const status = hasPapers ? 'filed' : 'filed';
    statusLabels.add(hasPapers ? 'declared_with_papers' : 'declared');

    const districtLabel = district !== null ? `District ${district}` : null;
    const row: AllowedFilingRow = {
      name: cleanedName,
      ...nameParts(cleanedName, 'first_last'),
      office_text: districtLabel !== null ? `Alderperson, ${districtLabel}` : 'Alderperson',
      district_text: districtLabel,
      jurisdiction_text: 'Neenah',
      party: null,
      filed_on: filedOn,
      status,
      election_date: WI_2027_SPRING_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'WI',
      source: NEENAH_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({
      row,
      electionKind: 'general',
      officeHint: NEENAH_OFFICE_SLUG,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(),
    noncandidacyNotices,
  };
}

// ---------------------------------------------------------------------------------------------
// 2. Eau Claire City Council 2027 candidate tracker parser.

export type EauClaireTrackerRowInput =
  | {
      readonly kind: 'incumbent';
      readonly district: string;
      readonly incumbentName: string;
      readonly noncandidacyDate?: string | null;
    }
  | {
      readonly kind: 'candidate';
      readonly district: string;
      readonly candidateName: string;
      readonly status: 'Approved' | 'Pending';
      readonly filedOn: string;
      readonly papersSubmittedOn?: string | null;
    };

export type EauClaireIncumbentObservation = {
  readonly district: string;
  readonly name: string;
  readonly noncandidacyDate: string | null;
};

export type EauClaireParseOutput = ParseResult & {
  readonly incumbents: readonly EauClaireIncumbentObservation[];
  readonly noncandidacyNotices: readonly NoncandidacyNoticeRecord[];
};

/**
 * Parses Eau Claire's City Council candidate tracker, keeping incumbent observations, approved/pending
 * candidate filings, and Notification of Noncandidacy notices cleanly separated.
 */
export function parseEauClaireCandidateTracker(
  entries: readonly EauClaireTrackerRowInput[],
  sourceUrl: string = EAU_CLAIRE_TRACKER_URL,
): EauClaireParseOutput {
  const rows: ParsedFiling[] = [];
  const incumbents: EauClaireIncumbentObservation[] = [];
  const noncandidacyNotices: NoncandidacyNoticeRecord[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;

  for (const entry of entries) {
    const district = clean(entry.district);

    if (entry.kind === 'incumbent') {
      const name = clean(entry.incumbentName.replace(/^Incumbent:\s*/iu, ''));
      if (!isValidPersonName(name)) {
        errors += 1;
        continue;
      }
      const noticeDate =
        entry.noncandidacyDate !== undefined && entry.noncandidacyDate !== null
          ? parseSlashDate(entry.noncandidacyDate)
          : null;
      incumbents.push({ district, name, noncandidacyDate: noticeDate });
      if (noticeDate !== null) {
        noncandidacyNotices.push({
          officeSlug: EAU_CLAIRE_OFFICE_SLUG,
          jurisdictionKey: EAU_CLAIRE_CENSUS_KEY,
          district,
          incumbentName: name,
          noticeDate,
          requiresIdentityReview: false,
          sourceUrl,
        });
      }
      continue;
    }

    const name = clean(entry.candidateName);
    if (!isValidPersonName(name)) {
      errors += 1;
      continue;
    }

    const filedOn = parseSlashDate(entry.filedOn);
    const status = entry.status === 'Approved' ? 'qualified' : 'filed';
    statusLabels.add(entry.status);

    const districtLabel = `District ${district}`;
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'first_last'),
      office_text: `City Council, ${districtLabel}`,
      district_text: districtLabel,
      jurisdiction_text: 'Eau Claire',
      party: null,
      filed_on: filedOn,
      status,
      election_date: WI_2027_SPRING_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'WI',
      source: EAU_CLAIRE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({
      row,
      electionKind: 'general',
      officeHint: EAU_CLAIRE_OFFICE_SLUG,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(),
    incumbents,
    noncandidacyNotices,
  };
}

// ---------------------------------------------------------------------------------------------
// 3. CRITICAL GUARD: Notification of Noncandidacy NEVER terminates a current sitting term early.

export type SittingTermNoncandidacyOutcome = {
  readonly holder: BOfficeholder;
  readonly termPreserved: boolean;
  readonly markedNotRunning: boolean;
};

/**
 * Applies verified Notification of Noncandidacy records against sitting `BOfficeholder` rows:
 * - Marks `not_running: true` for the upcoming election when the incumbent filed a noncandidacy
 *   notice (and identity does not require review);
 * - NEVER sets or truncates `until` to the notice date or `today`, and NEVER removes the incumbent
 *   from office before their sitting term naturally ends!
 */
export function applyNoncandidacyGuard(input: {
  readonly today: string;
  readonly holders: readonly BOfficeholder[];
  readonly personNamesByKey: ReadonlyMap<string, string>;
  readonly notices: readonly NoncandidacyNoticeRecord[];
}): readonly SittingTermNoncandidacyOutcome[] {
  return input.holders.map((holder) => {
    const personName = input.personNamesByKey.get(holder.person_key) ?? '';
    const matched = input.notices.find(
      (notice) =>
        !notice.requiresIdentityReview &&
        notice.officeSlug === holder.office_key &&
        foldName(notice.incumbentName) === foldName(personName) &&
        (notice.district === null ||
          holder.seat_label === null ||
          holder.seat_label.toLowerCase().includes(notice.district.toLowerCase())),
    );

    if (matched === undefined) {
      return { holder, termPreserved: true, markedNotRunning: false };
    }

    // Critical invariant: `until` stays strictly unchanged (the incumbent serves out their full
    // sitting term); only `not_running` is marked true for the next election.
    const updated: BOfficeholder = {
      ...holder,
      not_running: true,
      until: holder.until,
    };

    const stillSitting = updated.until === null || updated.until >= input.today;
    return {
      holder: updated,
      termPreserved: stillSitting && updated.until === holder.until,
      markedNotRunning: true,
    };
  });
}
