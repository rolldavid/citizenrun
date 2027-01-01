// Dutchess County, New York Board of Elections certified summary PDF reader (`ny-dutchess-results`)
// and New York Even-Year Election Law (L. 2023, ch. 741) term-expiration guards.
//
// Reads Dutchess County's official summary PDFs for the 2023, 2025, and 2026 November general
// elections (certified since December 15, 2026), extracts certified dates, sums New York fusion
// party lines per candidate, extracts vote-for counts and unexpired/rest-of-term flags, and
// preserves ward labels for Dutchess towns and cities.
//
// Enforces New York term-expiration guards:
// - Ward seats of Hyde Park, Poughkeepsie town, and Wappinger run 2-year terms: take ONLY from
//   2026 (2023 and 2025 winners are expired and must never be seated).
// - City seats won in 2023 with 2-year terms ended December 31, 2025: never seat expired winners.
// - Two-year local terms won in 2025 end December 31, 2026 under New York's Even-Year Law
//   (L. 2023, ch. 741): never seat them as active holders past 2026-12-31.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import { parseNyContestMeta } from './contest-maps/ny.ts';
import { decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ny-dutchess-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const DUTCHESS_RESULTS_INDEX_URL = 'https://elections.dutchessny.gov/election-results/';
const DUTCHESS_HOST = 'elections.dutchessny.gov';
const COUNTY_NAME = 'Dutchess County';

/** Verified official Dutchess County summary PDFs with text layers (2023, 2025, 2026). */
export const DUTCHESS_OFFICIAL_SUMMARY_PDFS: Readonly<
  Record<string, { readonly url: string; readonly certifiedOn: string }>
> = Object.freeze({
  '2023-11-07': {
    url: 'https://elections.dutchessny.gov/wp-content/uploads/2024/02/2023-GE-Results-w-Candidate-Totals.pdf',
    certifiedOn: '2023-12-01',
  },
  '2025-11-04': {
    url: 'https://elections.dutchessny.gov/wp-content/uploads/2025/11/GE25-Official-Summary-Results.pdf',
    certifiedOn: '2025-11-26',
  },
  '2026-11-03': {
    url: 'https://elections.dutchessny.gov/wp-content/uploads/2026/12/Summary-Results-12-15.pdf',
    certifiedOn: '2026-12-15',
  },
});

/**
 * Dutchess County towns whose council ward seats run two-year terms:
 * Hyde Park, Poughkeepsie (town), and Wappinger. Under New York's Even-Year Law, their 2023
 * winners ended 2025-12-31 and their 2025 winners ended 2026-12-31; current holders come ONLY
 * from 2026.
 */
export const DUTCHESS_TWO_YEAR_WARD_TOWNS: ReadonlySet<string> = new Set([
  'hyde park',
  'poughkeepsie',
  'wappinger',
]);

const UNOFFICIAL_RE = /\b(?:unofficial|preliminary|election\s+night|draft)\b/iu;
const CERTIFIED_DATE_MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const PARTY_CODE_MAP: Readonly<Record<string, string>> = {
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  D: 'DEM',
  REP: 'REP',
  REPUBLICAN: 'REP',
  R: 'REP',
  CON: 'Conservative',
  CONSERVATIVE: 'Conservative',
  CRV: 'Conservative',
  C: 'Conservative',
  WFP: 'WFP',
  WOR: 'WFP',
  WF: 'WFP',
  'WORKING FAMILIES': 'WFP',
  IND: 'Independence',
  INDEPENDENCE: 'Independence',
  IDP: 'Independence',
  INDEPENDENT: 'Independence',
  LIB: 'LIB',
  LIBERTARIAN: 'LIB',
  GRN: 'GRN',
  GREEN: 'GRN',
};
const MAJOR_PARTIES: ReadonlySet<string> = new Set(['DEM', 'REP']);

function toValidIso(year: number, month: number, day: number): string | null {
  if (year < 2018 || year > 2050 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Extracts an explicit certification date (`YYYY-MM-DD`) from Dutchess County summary PDF text or
 * its official filename (for example `Certified December 15, 2026`, `Official Results 12/15/2026`,
 * or `Summary-Results-12-15.pdf` paired with election year `2026`).
 */
export function extractDutchessCertifiedDate(
  text: string,
  options?: { readonly fileUrl?: string | null; readonly electionDate?: string | null },
): string | null {
  const namedRe =
    /\b(?:certified|official(?:\s+(?:canvass|summary|results))?|canvass\s+certified|date\s+certified)\b[^.\n]{0,40}?\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu;
  const named = namedRe.exec(text);
  if (named?.[1] && named[2] && named[3]) {
    const m = CERTIFIED_DATE_MONTHS[named[1].toLowerCase()];
    if (m !== undefined) {
      const iso = toValidIso(Number(named[3]), m, Number(named[2]));
      if (iso !== null) return iso;
    }
  }
  const numericRe =
    /\b(?:certified|official(?:\s+(?:canvass|summary|results))?|canvass\s+certified|date\s+certified)\b[^.\n]{0,40}?\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/iu;
  const numeric = numericRe.exec(text);
  if (numeric?.[1] && numeric[2] && numeric[3]) {
    const yr = numeric[3].length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3]);
    const iso = toValidIso(yr, Number(numeric[1]), Number(numeric[2]));
    if (iso !== null) return iso;
  }
  const url = options?.fileUrl ?? '';
  const electionYear = options?.electionDate ? Number(options.electionDate.slice(0, 4)) : null;
  if (url !== '') {
    const pathDate = /\/(20\d{2})\/(\d{2})\/[^/]*?(\d{1,2})-(\d{1,2})\.pdf$/iu.exec(url);
    if (pathDate?.[1] && pathDate[3] && pathDate[4]) {
      const yr = Number(pathDate[1]);
      const iso = toValidIso(yr, Number(pathDate[3]), Number(pathDate[4]));
      if (iso !== null) return iso;
    }
    if (electionYear !== null && Number.isInteger(electionYear)) {
      const fileMd = /Summary-Results-(\d{1,2})-(\d{1,2})\.pdf$/iu.exec(url);
      if (fileMd?.[1] && fileMd[2]) {
        const iso = toValidIso(electionYear, Number(fileMd[1]), Number(fileMd[2]));
        if (iso !== null) return iso;
      }
    }
  }
  if (options?.electionDate !== undefined && options.electionDate !== null) {
    const known = DUTCHESS_OFFICIAL_SUMMARY_PDFS[options.electionDate];
    if (known !== undefined) return known.certifiedOn;
  }
  return null;
}

export type NyEvenYearGuardInput = {
  /** Election date (`YYYY-MM-DD`). */
  readonly electionDate: string;
  /** Office title or slug (used to identify Dutchess 2-year ward towns and city vs town offices). */
  readonly officeTitleOrSlug: string;
  /** Jurisdiction kind when known (`city`, `township`, `county`, etc.). */
  readonly jurisdictionKind?: 'city' | 'township' | 'county' | 'village' | null;
  /** Office type id when known (e.g. `city-council`, `mayor`, `township-board`). */
  readonly officeTypeId?: string | null;
  /** Explicit or template term length in years, when known. */
  readonly termYears?: number | null;
  /** Whether the contest fills an unexpired / remainder term. */
  readonly unexpired?: boolean;
  /** Explicit ballot-printed term end (`YYYY-MM-DD`), when known. */
  readonly printedTermEnd?: string | null;
  /** Evaluation date (`YYYY-MM-DD`). */
  readonly today: string;
};

export type NyEvenYearGuardResult = {
  /** Effective statutory last day of the term (`YYYY-MM-DD`), or null if no override applies. */
  readonly effectiveTermEnd: string | null;
  /** True when the winner's term has ended and must NEVER be seated as a current holder. */
  readonly expired: boolean;
  /** Machine-readable reason when a guard fires, else null. */
  readonly reason:
    | 'dutchess_two_year_ward_requires_2026'
    | 'ny_even_year_law_2025_two_year_ended_2026'
    | 'ny_2023_city_two_year_ended_2025'
    | 'ny_2023_two_year_ended_2025'
    | null;
};

function isDutchessTwoYearWardSeat(
  officeTitleOrSlug: string,
  jurisdictionKind?: string | null,
): boolean {
  const norm = officeTitleOrSlug
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const hasWard = /\bward\b/u.test(norm);
  if (!hasWard) return false;
  if (jurisdictionKind === 'city') return false;
  // Distinguish Poughkeepsie town from Poughkeepsie city: city ward seats are handled separately.
  if (/\bpoughkeepsie\s+city\b/u.test(norm) || /\bcity\s+of\s+poughkeepsie\b/u.test(norm)) {
    return false;
  }
  for (const town of DUTCHESS_TWO_YEAR_WARD_TOWNS) {
    if (norm.includes(town)) return true;
  }
  return false;
}

function isNyCityOffice(officeTitleOrSlug: string, jurisdictionKind?: string | null): boolean {
  if (jurisdictionKind === 'city') return true;
  if (jurisdictionKind === 'township' || jurisdictionKind === 'county') return false;
  const norm = officeTitleOrSlug
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  if (/\b(?:town|township|village|county)\b/u.test(norm)) return false;
  return /\bcity\b/u.test(norm);
}

/**
 * Evaluates New York Even-Year Election Law (L. 2023, ch. 741) and Dutchess County 2-year ward
 * expiration guards for a New York local election winner:
 *
 * 1. Ward seats of Hyde Park, Poughkeepsie town, and Wappinger run 2-year terms: winners from
 *    2023 (ended 2025-12-31) and 2025 (shortened to 2026-12-31 under the Even-Year Law) are NEVER
 *    seated; take these seats ONLY from 2026.
 * 2. Any 2-year local term won in November 2025 ends on 2026-12-31 under New York's Even-Year Law
 *    (L. 2023, ch. 741): NEVER seat it past 2026-12-31 (and mark expired whenever evaluated on
 *    2027-01-01 or later, or when filtering 2025 winners against the post-2026 handover).
 * 3. Any NY city seat won in 2023 with a 2-year term (or an unexpired 2-year remainder) ended
 *    2025-12-31: NEVER seat expired 2023 city winners.
 */
export function evaluateNyEvenYearGuard(input: NyEvenYearGuardInput): NyEvenYearGuardResult {
  const year = Number(input.electionDate.slice(0, 4));
  if (!Number.isInteger(year)) {
    return { effectiveTermEnd: null, expired: false, reason: null };
  }

  // 1. Dutchess two-year town ward seats (Hyde Park, Poughkeepsie town, Wappinger): take ONLY from 2026.
  if (isDutchessTwoYearWardSeat(input.officeTitleOrSlug, input.jurisdictionKind)) {
    if (year === 2023) {
      return {
        effectiveTermEnd: '2025-12-31',
        expired: true,
        reason: 'dutchess_two_year_ward_requires_2026',
      };
    }
    if (year === 2025) {
      return {
        effectiveTermEnd: '2026-12-31',
        expired: true,
        reason: 'dutchess_two_year_ward_requires_2026',
      };
    }
  }

  // 2. NY city seats won in 2023 with 2-year terms (or printed end <= 2025-12-31) are over.
  if (year === 2023 && isNyCityOffice(input.officeTitleOrSlug, input.jurisdictionKind)) {
    if (
      input.termYears === 2 ||
      (input.printedTermEnd !== undefined &&
        input.printedTermEnd !== null &&
        input.printedTermEnd <= input.today)
    ) {
      return {
        effectiveTermEnd: input.printedTermEnd ?? '2025-12-31',
        expired: true,
        reason: 'ny_2023_city_two_year_ended_2025',
      };
    }
  }

  // 3. Any NY 2-year local term won in 2023 ended 2025-12-31.
  if (year === 2023 && input.termYears === 2) {
    return {
      effectiveTermEnd: '2025-12-31',
      expired: input.today >= '2026-01-01',
      reason: 'ny_2023_two_year_ended_2025',
    };
  }

  // 4. Under New York's Even-Year Law (L. 2023, ch. 741), a 2-year term won in 2025 ends
  //    December 31, 2026 (one-year transition term) — NEVER seat it.
  if (
    year === 2025 &&
    input.termYears === 2 &&
    !isNyCityOffice(input.officeTitleOrSlug, input.jurisdictionKind)
  ) {
    return {
      effectiveTermEnd: '2026-12-31',
      expired: true,
      reason: 'ny_even_year_law_2025_two_year_ended_2026',
    };
  }

  // 5. Four-year town/county terms won in 2025 are shortened to 3 years (ending 2028-12-31) under L. 2023, ch. 741.
  if (
    year === 2025 &&
    input.termYears === 4 &&
    input.unexpired !== true &&
    !isNyCityOffice(input.officeTitleOrSlug, input.jurisdictionKind)
  ) {
    return {
      effectiveTermEnd: '2028-12-31',
      expired: input.today >= '2029-01-01',
      reason: null,
    };
  }

  return { effectiveTermEnd: null, expired: false, reason: null };
}

/**
 * Extracts official Dutchess County General Election summary PDF links from the county Board of
 * Elections results index page, merged with the verified 2023, 2025, and 2026 summary PDFs.
 * Unofficial or preliminary links are always ignored.
 */
export function parseDutchessResultsLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const links = new Map<string, string>(
    Object.entries(DUTCHESS_OFFICIAL_SUMMARY_PDFS).map(([date, entry]) => [date, entry.url]),
  );
  const $ = load(html);
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== DUTCHESS_HOST) return;
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (/\bprimary\b/iu.test(combined)) return;
    if (!/\b(?:summary|candidate\s+totals|official|general|ge\d{2})\b/iu.test(combined)) return;
    const yearMatch =
      /\b(20\d{2})\b/u.exec(text) ??
      /\bge(\d{2})\b/iu.exec(pathText) ??
      /\b(20\d{2})\b/u.exec(pathText);
    if (!yearMatch?.[1]) return;
    const yr = yearMatch[1].length === 2 ? 2000 + Number(yearMatch[1]) : Number(yearMatch[1]);
    if (yr < 2023 || yr > 2050) return;
    const novDate = novemberDateForYear(yr);
    if (novDate !== null && !links.has(novDate)) {
      links.set(novDate, resolved.toString());
    }
  });
  return links;
}

function novemberDateForYear(year: number): string | null {
  // First Tuesday after the first Monday in November.
  const nov1Dow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - nov1Dow + 7) % 7);
  const tuesday = firstMonday + 1;
  return `${String(year)}-11-${String(tuesday).padStart(2, '0')}`;
}

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const key = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (key === '') return null;
  return PARTY_CODE_MAP[key] ?? null;
}

type FusionRow = {
  readonly name: string;
  votes: number;
  readonly partyVotes: Map<string, number>;
  readonly partyOrder: string[];
};

function mergeFusionCandidate(
  map: Map<string, FusionRow>,
  name: string,
  party: string | null,
  votes: number,
): void {
  const key = name.toLowerCase();
  let entry = map.get(key);
  if (entry === undefined) {
    entry = { name, votes: 0, partyVotes: new Map(), partyOrder: [] };
    map.set(key, entry);
  }
  entry.votes += votes;
  if (party !== null) {
    if (!entry.partyVotes.has(party)) entry.partyOrder.push(party);
    entry.partyVotes.set(party, (entry.partyVotes.get(party) ?? 0) + votes);
  }
}

function pickFusionParty(entry: FusionRow): string | null {
  if (entry.partyOrder.length === 0) return null;
  const majors = entry.partyOrder.filter((p) => MAJOR_PARTIES.has(p));
  const pool = majors.length > 0 ? majors : entry.partyOrder;
  let best = pool[0] ?? null;
  let bestVotes = best === null ? -1 : (entry.partyVotes.get(best) ?? 0);
  for (const p of pool.slice(1)) {
    const v = entry.partyVotes.get(p) ?? 0;
    if (v > bestVotes) {
      best = p;
      bestVotes = v;
    }
  }
  return best;
}

export type DutchessParseResult = {
  readonly official: boolean;
  readonly certifiedOn: string | null;
  readonly tallies: readonly ContestTally[];
};

const CANDIDATE_PARTY_PREFIX_RE =
  /^(?<party>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families)\s+(?<name>.+)$/iu;
const CANDIDATE_PARTY_SUFFIX_RE =
  /^(?<name>.+?)\s*(?:\((?<p1>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families)\)|[-–—]\s*(?<p2>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families))$/iu;

function splitCandidateParty(
  rawName: string,
  rawParty: string | null,
): { readonly name: string; readonly party: string | null } {
  const existingParty = normalizeParty(rawParty);
  const trimmed = rawName.trim();
  const prefix = CANDIDATE_PARTY_PREFIX_RE.exec(trimmed);
  if (prefix?.groups?.['name'] !== undefined) {
    const p = normalizeParty(prefix.groups['party']);
    if (p !== null) {
      return { name: prefix.groups['name'].trim(), party: existingParty ?? p };
    }
  }
  const suffix = CANDIDATE_PARTY_SUFFIX_RE.exec(trimmed);
  if (suffix?.groups?.['name'] !== undefined) {
    const p = normalizeParty(suffix.groups['p1'] ?? suffix.groups['p2']);
    if (p !== null) {
      return { name: suffix.groups['name'].trim(), party: existingParty ?? p };
    }
  }
  return { name: trimmed, party: existingParty };
}

/**
 * Parses a Dutchess County official summary PDF (2023, 2025, or 2026) into `ContestTally` records
 * scoped to `Dutchess County`. Sums New York fusion party lines per candidate, attaches inline
 * Vote-For counts and ward labels, and extracts the certification date.
 */
export async function parseDutchessSummaryPdf(
  raw: Uint8Array,
  options?: { readonly electionDate?: string | null; readonly fileUrl?: string | null },
): Promise<DutchessParseResult> {
  const electionDate = options?.electionDate ?? null;
  const electionLabel =
    electionDate !== null ? `${electionDate.slice(0, 4)} General Election` : undefined;
  const parsed = await parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: COUNTY_NAME,
    electionLabel,
    requireExplicitCertification: true,
  });

  if (parsed.tallies.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'no certified contests were parsed from Dutchess PDF');
  }

  const fused: ContestTally[] = parsed.tallies.map((tally) => {
    const fusion = new Map<string, FusionRow>();
    const writeIns: ContestTally['candidates'][number][] = [];
    for (const cand of tally.candidates) {
      if (cand.writeIn) {
        writeIns.push(cand);
        continue;
      }
      const split = splitCandidateParty(cand.name, cand.partyText);
      mergeFusionCandidate(fusion, split.name, split.party, cand.votes);
    }
    const candidates = [
      ...[...fusion.values()].map((entry) => ({
        name: entry.name,
        partyText: pickFusionParty(entry),
        votes: entry.votes,
        writeIn: false,
      })),
      ...writeIns,
    ].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const contestName = tally.contestName.replace(/([a-z])(Member\s+of\b)/gu, '$1 $2');
    const meta = parseNyContestMeta(contestName, electionDate);
    return {
      ...tally,
      contestName,
      jurisdictionText: COUNTY_NAME,
      districtText: tally.districtText ?? meta.wardOrDistrict,
      magnitude: tally.magnitude ?? meta.voteFor,
      candidates,
    };
  });

  const bannerSample = [
    parsed.electionLabel ?? '',
    ...fused.slice(0, 3).map((t) => t.electionLabel ?? ''),
  ].join(' ');
  const certifiedOn = extractDutchessCertifiedDate(bannerSample, {
    fileUrl: options?.fileUrl ?? null,
    electionDate,
  });

  return {
    official: parsed.certification.certified,
    certifiedOn,
    tallies: sortTallies(fused),
  };
}

export const nyDutchessResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official Results',
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const known = new Set<string>(Object.keys(DUTCHESS_OFFICIAL_SUMMARY_PDFS));
    const page = await fetchPage(ctx, nyDutchessResults, DUTCHESS_RESULTS_INDEX_URL);
    if (page !== null) {
      for (const date of parseDutchessResultsLinks(decodeText(page.bytes), page.finalUrl).keys()) {
        known.add(date);
      }
    }
    return [...known].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    let url = DUTCHESS_OFFICIAL_SUMMARY_PDFS[date]?.url;
    if (url === undefined) {
      const page = await fetchPage(ctx, nyDutchessResults, DUTCHESS_RESULTS_INDEX_URL);
      if (page === null) return null;
      url = parseDutchessResultsLinks(decodeText(page.bytes), page.finalUrl).get(date);
    }
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `dutchess-${date}.pdf`,
    );
    return downloadExport(ctx, nyDutchessResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseDutchessSummaryPdf(raw, { electionDate: date })).tallies;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    return (
      await parseDutchessSummaryPdf(raw, {
        electionDate: stored.date,
        fileUrl: stored.url,
      })
    ).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (
        await parseDutchessSummaryPdf(raw, {
          electionDate: stored.date,
          fileUrl: stored.url,
        })
      ).official;
    } catch {
      return false;
    }
  },
};
