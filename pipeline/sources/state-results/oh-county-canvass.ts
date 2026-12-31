// Ohio five-county 2023 and 2025 certified local election canvass reader (`oh-county-canvass`).
//
// Reads official certified November 7, 2023 and November 4, 2025 general election canvass PDFs
// across five Ohio counties (Ashtabula, Clermont, Crawford, Williams, and Wyandot):
// - ES&S Electionware summary and Group Detail PDFs for Ashtabula (2023, 2025), Clermont
//   (2023, 2025), Crawford (2023, 2025), and Wyandot (2025);
// - Hart Verity precinct-level Canvass Results Report PDF for Williams (2025), using the
//   official precinct code set printed on each contest page to identify the municipality,
//   township, or school district while holding any contest without a verified place;
// - Cleanly records Wyandot 2023 (image-only scan, 0 extractable text glyphs) and Williams 2023
//   (not published in the county document center) as skipped without guessing.
//
// Enforces:
// - Explicit certification banner guard (`OFFICIAL RESULTS`, `Official Results`, `Official Canvass`);
// - Exact `Vote For N` parsing with zero guessed seat counts when omitted;
// - Multi-seat winner selection with exact tie holding and named vs invalid write-in reconciliation;
// - Strict county scoping (`countyScoped: true`) preventing cross-county bleed onto namesake units;
// - Statutory two-year city council repeat-contest guard (R.C. 731.03 / R.C. 733.09) so 2023
//   city council or council-president winners superseded by a 2025 ballot are dropped.
import { looksPersonal } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import type { ParseContext } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  evaluateCanvassCertification,
  normalizePartyCode,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import { contestRow, kindFromSource, siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import { resolveOffice as resolveOh } from './contest-maps/oh.ts';
import { extractOhMiContestTerm } from './oh-mi-local-terms.ts';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export {
  OH_VILLAGE_DEFAULT_CYCLE,
  evaluateOhVillageVacancyPath,
  reconcileOhEmptyBallotCohort,
  reconcileOhVillageServiceEvents,
  type OhCohortPartitionResult,
  type OhEmptyBallotWatchRow,
  type OhReconciledEventDisposition,
  type OhVillageEventKind,
  type OhVillageServiceEvent,
} from './oh-village-events.ts';

export const OH_CANVASS_SOURCE_ID = 'oh-county-canvass' as const;
export const SOURCE_IDS = [OH_CANVASS_SOURCE_ID] as const;

export const OH_CANVASS_2023_DATE = '2023-11-07' as const;
export const OH_CANVASS_2025_DATE = '2025-11-04' as const;
export const OH_FIVE_COUNTY_ELECTION_DATES = Object.freeze([
  OH_CANVASS_2023_DATE,
  OH_CANVASS_2025_DATE,
] as const);

export type OhFiveCountyDate = (typeof OH_FIVE_COUNTY_ELECTION_DATES)[number];
export type OhCanvassFormat = 'electionware' | 'hart_precinct_canvass' | 'scan' | 'unavailable';
export type OhCanvassSkipReason = 'image_only_scan' | 'not_published';

export type OhFiveCountyCanvassEntry = {
  readonly countyFips: string;
  readonly slug: 'ashtabula' | 'clermont' | 'crawford' | 'williams' | 'wyandot';
  readonly county: string;
  readonly electionDate: OhFiveCountyDate;
  readonly format: OhCanvassFormat;
  readonly url: string | null;
  readonly skipReason?: OhCanvassSkipReason;
};

/**
 * Registry of official November 2023 and November 2025 certified canvass PDFs for Ashtabula,
 * Clermont, Crawford, Williams, and Wyandot counties in Ohio.
 */
export const OH_FIVE_COUNTY_SOURCES: readonly OhFiveCountyCanvassEntry[] = Object.freeze([
  // --- Ashtabula County (39007) ---
  {
    countyFips: '39007',
    slug: 'ashtabula',
    county: 'Ashtabula County',
    electionDate: OH_CANVASS_2025_DATE,
    format: 'electionware',
    url: 'https://www.boe.ohio.gov/ashtabula/c/elecres/20251104results.pdf',
  },
  {
    countyFips: '39007',
    slug: 'ashtabula',
    county: 'Ashtabula County',
    electionDate: OH_CANVASS_2023_DATE,
    format: 'electionware',
    url: 'https://www.boe.ohio.gov/ashtabula/c/elecres/20231107results.pdf',
  },

  // --- Clermont County (39025) ---
  {
    countyFips: '39025',
    slug: 'clermont',
    county: 'Clermont County',
    electionDate: OH_CANVASS_2025_DATE,
    format: 'electionware',
    url: 'https://boe.clermontcountyohio.gov/2025GENSummayOfficialResults.pdf',
  },
  {
    countyFips: '39025',
    slug: 'clermont',
    county: 'Clermont County',
    electionDate: OH_CANVASS_2023_DATE,
    format: 'electionware',
    url: 'https://boe.clermontcountyohio.gov/Clermont%27s%20Official%20Canvass.pdf',
  },

  // --- Crawford County (39033) ---
  {
    countyFips: '39033',
    slug: 'crawford',
    county: 'Crawford County',
    electionDate: OH_CANVASS_2025_DATE,
    format: 'electionware',
    url: 'https://crawfordcountyohioboe.gov/wp-content/uploads/Official-Summary-Report-11-4-2025.pdf',
  },
  {
    countyFips: '39033',
    slug: 'crawford',
    county: 'Crawford County',
    electionDate: OH_CANVASS_2023_DATE,
    format: 'electionware',
    url: 'https://crawfordcountyohioboe.gov/wp-content/uploads/Official-Summary-Report-11-7-2023.pdf',
  },

  // --- Williams County (39171) ---
  {
    countyFips: '39171',
    slug: 'williams',
    county: 'Williams County',
    electionDate: OH_CANVASS_2025_DATE,
    format: 'hart_precinct_canvass',
    url: 'https://www.williamscountyoh.gov/DocumentCenter/View/3378/Official-Canvass-Results-November-4-2025',
  },
  {
    countyFips: '39171',
    slug: 'williams',
    county: 'Williams County',
    electionDate: OH_CANVASS_2023_DATE,
    format: 'unavailable',
    url: null,
    skipReason: 'not_published',
  },

  // --- Wyandot County (39175) ---
  {
    countyFips: '39175',
    slug: 'wyandot',
    county: 'Wyandot County',
    electionDate: OH_CANVASS_2025_DATE,
    format: 'electionware',
    url: 'https://www.boe.ohio.gov/wyandot/c/elecres/20251104results.pdf',
  },
  {
    countyFips: '39175',
    slug: 'wyandot',
    county: 'Wyandot County',
    electionDate: OH_CANVASS_2023_DATE,
    format: 'scan',
    url: 'https://www.boe.ohio.gov/wyandot/c/elecres/20231107results.pdf',
    skipReason: 'image_only_scan',
  },
]);

/** The 8 machine-readable certified county-year exports actively fetched by this source. */
export const OH_FIVE_COUNTY_ACTIVE_SOURCES: readonly OhFiveCountyCanvassEntry[] = Object.freeze(
  OH_FIVE_COUNTY_SOURCES.filter(
    (entry): entry is OhFiveCountyCanvassEntry & { readonly url: string } =>
      entry.skipReason === undefined && entry.url !== null,
  ),
);

const BY_URL = new Map<string, OhFiveCountyCanvassEntry>(
  OH_FIVE_COUNTY_SOURCES.flatMap((entry) =>
    entry.url !== null ? [[entry.url, entry] as const] : [],
  ),
);
const BY_FIPS_DATE = new Map<string, OhFiveCountyCanvassEntry>(
  OH_FIVE_COUNTY_SOURCES.map((entry) => [`${entry.countyFips}|${entry.electionDate}`, entry]),
);

/** Deterministic FIPS-prefixed stored export file name for cross-county aggregation matching. */
export function ohFiveCountyFileName(entry: OhFiveCountyCanvassEntry): string {
  return `${entry.countyFips}-${entry.slug}-${entry.electionDate}.pdf`;
}

/** Resolves the five-county metadata record from a stored export's URL or object key. */
export function ohFiveCountyByStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): OhFiveCountyCanvassEntry | null {
  const byUrl = BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const match = /^(\d{5})-[a-z]+-(\d{4}-\d{2}-\d{2})\.pdf$/u.exec(base);
  if (match?.[1] !== undefined && match[2] !== undefined) {
    return BY_FIPS_DATE.get(`${match[1]}|${match[2]}`) ?? null;
  }
  const fipsOnly = /^(\d{5})-/u.exec(base)?.[1];
  if (fipsOnly !== undefined && stored.date) {
    return BY_FIPS_DATE.get(`${fipsOnly}|${stored.date}`) ?? null;
  }
  return null;
}

// --- Shared placeholder, ballot-issue, and write-in classification -------------------------------

const NON_CANDIDATE_PLACEHOLDER_RE =
  /^(?:no\s+(?:other\s+)?valid\s+petitions?\s+filed|no\s+valid\s+petition|no\s+petitions?\s+filed|no\s+(?:other\s+)?candidates?\s+filed|no\s+valid\s+candidates?(?:\s+filed)?|no\s+certified\s+candidates?|no\s+candidate|no\s+one\s+filed|none\s+filed|none\s+of\s+the\s+above|no\s+filing|vacant|over\s*votes?|under\s*votes?|blank(?:\s+votes?|\s+ballots?)?|blanks?|void(?:\s+votes?)?|spoiled|cast\s+votes?|times\s+cast|times\s+counted|ballots?\s+cast|registered\s+voters?|residual\s+votes?|total(?:\s+votes(?:\s+cast)?)?|contest\s+totals?|unassigned)$/iu;

const INVALID_WRITEIN_NAME_RE =
  /^(?:[({[]\s*)?(?:invalid\d*|not\s+valid|unqualified|unresolved|miscellaneous|misc\.?|none|scattered|scattering|blank|no\s+valid\s+write[\s-]*in)(?:\s*[)}\]])?$/iu;

const AGGREGATE_WRITEIN_RE =
  /^(?:write[\s-]*in\s+totals?|total\s+write[\s-]*ins?|write[\s-]*ins?|write[\s-]*in\s+votes?|scattered|scattering|all\s+others)$/iu;

const UNRESOLVED_WRITEIN_RE =
  /^(?:not\s+assigned|unresolved\s+write[\s-]*ins?|unqualified\s+write[\s-]*ins?|write[\s-]*in\s*\((?:unqualified|miscellaneous|invalid\d*)\)|miscellaneous\s*\(write[\s-]*in\))$/iu;

const NAMED_WRITEIN_RE =
  /^(?:write[\s-]*in\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\((?:write[\s-]*in|w\.?i\.?|w)\)\*?|w\/i\s*[:–—-]?\s*(?<nameC>.+))$/iu;

const BALLOT_ISSUE_TITLE_RE =
  /\b(?:tax\s+levy|proposed\s+(?:tax|levy|bond|charter|ordinance|resolution|zoning|amendment|\(ordinance\/resolution\))|local\s+(?:liquor|option)|sunday\s+sales|state\s+issue\s+#?\d+|issue\s+#?\d+|question\s+#?\d+|bond\s+issue|electric\s+aggregation|gas\s+aggregation|income\s+tax|sales\s+tax|levy\s+(?:renewal|additional|replacement)|(?:renewal|additional|replacement|fire|library|school|road|roads|police|ambulance|ems|park)\s+levy|schools?\s+bond|constitutional\s+amendment|charter\s+(?:amendment|revisions?)|referendum|recall)\b|^\d{1,2}\s+[A-Z0-9 .'-]+\s+\d*(?:\.\d+)?M\s+/iu;

const BALLOT_ISSUE_CHOICE_RE =
  /^(?:for\s+(?:the\s+)?(?:tax\s+)?levy|against\s+(?:the\s+)?(?:tax\s+)?levy|for\s+the\s+tax|against\s+the\s+tax|for\s+the\s+bond\s+issue|against\s+the\s+bond\s+issue|for\s+the\s+income\s+tax|against\s+the\s+income\s+tax|for\s+the\s+ordinance|against\s+the\s+ordinance|for\s+the\s+amendment|against\s+the\s+amendment|for\s+the\s+charter(?:\s+revisions?)?|against\s+the\s+charter(?:\s+revisions?)?|for\s+the\s+issue|against\s+the\s+issue|for\s+approval|against\s+approval|yes|no|for|against|approve|reject)$/iu;

const PARTY_PREFIX_RE = /^(?<party>REP|DEM|LIB|IND|GRN|NP|NON|CON)\s+(?<name>.+)$/iu;
const PARTY_SUFFIX_RE =
  /^(?<name>.+?)\s*\((?<party>D|R|I|L|G|NP|DEM|REP|IND|LIB|GRN|NON|Democrat(?:ic)?|Republican|Libertarian|Independent|Non-?Partisan)\)\*?$/iu;

const SKIP_ELECTIONWARE_LINE_RE =
  /^(?:summary\s+results\s+report(?:\s*-\s*group\s+detail)?|election\s+summary(?:\s+report|\s+with\s+groups)?\b|official\s+(?:results|summary|canvass|final|election\s+results)|certified\s+(?:official|final|canvass|results)|final\s+official|unofficial\s+(?:results|summary|canvass|election\s+results)|report\s+generated\s+with\s+electionware|page\s+\d+(?:\s+of\s+\d+)?|run\s+time|run\s+date|printed\s+on|canvass\s+date|registered\s+voters|ballots?\s+cast|voter\s+turnout|turnout|number\s+of\s+precincts\b|precincts?\s+(?:reporting|reported|counted|complete|partially\s+reported)|(?:\d+\s+of\s+\d+\s+|\d+\s+)precincts?\s+(?:reporting|reported|counted)\b|election\s+day\s+precincts\s+reporting|absentee\/\s*early\s+precincts\s+reporting|times\s+(?:cast|counted|blanked)|statistics|electionware|(?:over|under)\s*votes?\s*$|contest\s+totals?\b)/iu;

const OVER_UNDER_RESIDUAL_RE = /^(?:over|under)\s*votes?:?\s+([\d,]+)/iu;

const WRAPPED_GROUP_HEADER_RE =
  /^(?:(?:candidate|choice|party|total|vote\s*%|pct\.?|%|election|day|absentee|mail|in-person|provisional|early|voting|polled|polls)(?:\s+|$))+$/iu;

const DATE_LINE_RE =
  /^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},\s+\d{4}(?:\s+[A-Z][A-Za-z .'-]+\s+County(?:,\s*Ohio)?)?$/iu;

const ELECTION_TITLE_LINE_RE =
  /^(?:(?:official|certified|unofficial|final)\s+)?(?:20\d{2}\s+)?(?:general|municipal|primary|special)\s+election(?:\s+20\d{2})?$/iu;

const TOTAL_VOTES_CAST_RE =
  /^(?:total\s+votes\s+cast|cast\s+votes)\s*[:–—-]?\s*([\d,]+)(?:\s+[\d.,%\s]+)?$/iu;

const CONTEST_TOTALS_LINE_RE = /^contest\s+totals?\s*[:–—-]?\s*([\d,]+)(?:\s+[\d.,%\s]+)?$/iu;

const VOTE_INT_TOKEN = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PERCENT_TOKEN = /^\d{1,3}(?:\.\d+)?%$/u;

/** True when a label is a ballot placeholder such as "No Valid Petition Filed". */
export function isOhCanvassPlaceholder(label: string): boolean {
  const cleaned = cleanCell(label).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return true;
  return NON_CANDIDATE_PLACEHOLDER_RE.test(cleaned);
}

/** True when a write-in detail label denotes invalid/unqualified votes rather than a person. */
export function isInvalidWriteInLabel(name: string): boolean {
  const cleaned = cleanCell(name).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return true;
  return INVALID_WRITEIN_NAME_RE.test(cleaned);
}

function classifyChoiceLabel(raw: string): {
  readonly kind:
    'candidate' | 'named_writein' | 'writein_totals' | 'unresolved_writein' | 'non_candidate';
  readonly name: string;
  readonly partyText: string | null;
} {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  if (isOhCanvassPlaceholder(cleaned)) {
    return { kind: 'non_candidate', name: cleaned, partyText: null };
  }
  if (AGGREGATE_WRITEIN_RE.test(cleaned)) {
    return { kind: 'writein_totals', name: 'Write-In', partyText: null };
  }
  if (UNRESOLVED_WRITEIN_RE.test(cleaned)) {
    return { kind: 'unresolved_writein', name: cleaned, partyText: null };
  }
  const namedWi = NAMED_WRITEIN_RE.exec(cleaned);
  if (namedWi?.groups !== undefined) {
    const rawName = cleanCell(
      namedWi.groups['nameA'] ?? namedWi.groups['nameB'] ?? namedWi.groups['nameC'] ?? '',
    );
    if (isInvalidWriteInLabel(rawName)) {
      return { kind: 'unresolved_writein', name: rawName, partyText: null };
    }
    if (isOhCanvassPlaceholder(rawName) || looksPersonal(rawName)) {
      return { kind: 'non_candidate', name: rawName, partyText: null };
    }
    return { kind: 'named_writein', name: rawName, partyText: null };
  }

  let name = cleaned;
  let partyText: string | null = null;
  const suffix = PARTY_SUFFIX_RE.exec(name);
  if (suffix?.groups?.['name'] !== undefined) {
    name = cleanCell(suffix.groups['name']);
    const party = normalizePartyCode(suffix.groups['party']);
    partyText = party === 'NP' ? null : party;
  } else {
    const prefix = PARTY_PREFIX_RE.exec(name);
    if (prefix?.groups?.['name'] !== undefined) {
      name = cleanCell(prefix.groups['name']);
      const party = normalizePartyCode(prefix.groups['party']);
      partyText = party === 'NP' ? null : party;
    }
  }

  if (isOhCanvassPlaceholder(name) || looksPersonal(name)) {
    return { kind: 'non_candidate', name, partyText: null };
  }
  return { kind: 'candidate', name, partyText };
}

function parseVoteLine(line: string): { readonly label: string; readonly votes: number } | null {
  const tokens = line.split(/\s+/u);
  if (tokens.length < 2) return null;
  let idx = tokens.length - 1;
  const trailing: { readonly kind: 'int' | 'pct'; readonly value: number }[] = [];
  while (idx >= 1) {
    const tok = tokens[idx];
    if (tok === undefined) break;
    if (PERCENT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'pct', value: Number(tok.slice(0, -1)) });
      idx -= 1;
      continue;
    }
    if (VOTE_INT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'int', value: Number(tok.replaceAll(',', '')) });
      idx -= 1;
      continue;
    }
    break;
  }
  const counts = trailing.filter((t) => t.kind === 'int').map((t) => t.value);
  if (counts.length === 0) return null;

  const label = tokens
    .slice(0, idx + 1)
    .join(' ')
    .replace(/:$/u, '')
    .trim();
  if (label === '' || /^\d+$/u.test(label)) return null;

  // In ES&S Electionware (both Summary and Group Detail), TOTAL is the first integer column
  // (immediately before VOTE % and mode columns).
  let votes: number;
  if (counts.length === 1) {
    votes = counts[0] ?? 0;
  } else {
    const first = counts[0] ?? 0;
    const last = counts.at(-1) ?? 0;
    const sumAfterFirst = counts.slice(1).reduce((a, b) => a + b, 0);
    const sumBeforeLast = counts.slice(0, -1).reduce((a, b) => a + b, 0);
    if (trailing[0]?.kind === 'int' && trailing[1]?.kind === 'pct') {
      votes = first;
    } else if (counts.length >= 3 && first === sumAfterFirst && last !== sumBeforeLast) {
      votes = first;
    } else if (counts.length >= 3 && last === sumBeforeLast && first !== sumAfterFirst) {
      votes = last;
    } else {
      votes = first;
    }
  }
  return { label, votes };
}

function isNumberedHeadingLine(line: string): boolean {
  const lastToken = line.split(/\s+/u).at(-1) ?? '';
  if (PERCENT_TOKEN.test(lastToken)) return false;
  return /\b(?:Ward|District|Dist\.?|Sub-?District|Subdist\.?|ESC|Issue|No\.?|#)\s+\d{1,3}$/iu.test(
    line,
  );
}

// --- Parsed output types -------------------------------------------------------------------------

export type OhCanvassWithheldReason =
  'arithmetic_mismatch' | 'missing_vote_for' | 'unidentified_place';

export type OhCanvassWithheldContest = {
  readonly contestName: string;
  readonly reason: OhCanvassWithheldReason;
  readonly printedTotal: number | null;
  readonly computedTotal: number;
};

export type OhFiveCountyParseResult = {
  readonly official: boolean;
  readonly certificationReason: string;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly withheld: readonly OhCanvassWithheldContest[];
  readonly skippedIssues: number;
  readonly skippedPlaceholders: number;
  readonly deduplicatedContests: number;
};

// --- PDF text extraction -------------------------------------------------------------------------

type PositionedGlyph = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

function groupPageRows(items: readonly PositionedGlyph[]): {
  readonly y: number;
  readonly items: readonly PositionedGlyph[];
}[] {
  const rows: { y: number; items: PositionedGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= 2.5);
    if (existing === undefined) {
      rows.push({ y: item.y, items: [item] });
    } else {
      existing.items.push(item);
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => ({
      y: row.y,
      items: [...row.items].sort((a, b) => a.x - b.x),
    }));
}

/** Extracts reading-order text lines from an Ohio county canvass PDF via `unpdf`. */
export async function extractOhCanvassPdfLines(raw: Uint8Array): Promise<readonly string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(OH_CANVASS_SOURCE_ID, 'the export is not a readable PDF');
  }
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PositionedGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      items.push({ x, y, text });
    }
    for (const row of groupPageRows(items)) {
      const joined = row.items
        .map((item) => item.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (joined !== '') lines.push(joined);
    }
  }
  return lines;
}

// --- ES&S Electionware parser (Ashtabula, Clermont, Crawford, Wyandot) ---------------------------

/**
 * Parses lines from an ES&S Electionware summary or Group Detail canvass PDF into canonical
 * `ContestTally` records. Enforces explicit certification banners, exact `Vote For N` parsing
 * (withholding contests missing `Vote For` when `requireVoteFor` is enabled), write-in subtotal
 * reconciliation without double-counting, placeholder removal, and printed-total verification.
 */
export function parseOhCanvassElectionwareLines(
  rawLines: readonly string[],
  opts: {
    readonly county: string;
    readonly electionLabel?: string | null | undefined;
    readonly requireVoteFor?: boolean | undefined;
  },
): OhFiveCountyParseResult {
  const lines = rawLines
    .map((line) => cleanCell(line).replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');

  if (lines.length === 0) {
    return {
      official: false,
      certificationReason: 'empty_text',
      electionLabel: opts.electionLabel ?? null,
      tallies: [],
      withheld: [],
      skippedIssues: 0,
      skippedPlaceholders: 0,
      deduplicatedContests: 0,
    };
  }

  const cert = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: true,
  });
  const official = cert.accepted && cert.certified;
  const electionLabel = opts.electionLabel ?? detectElectionLabel(lines);
  const requireVoteFor = opts.requireVoteFor ?? true;

  if (!official) {
    return {
      official: false,
      certificationReason: cert.reason,
      electionLabel,
      tallies: [],
      withheld: [],
      skippedIssues: 0,
      skippedPlaceholders: 0,
      deduplicatedContests: 0,
    };
  }

  const tallies: ContestTally[] = [];
  const withheld: OhCanvassWithheldContest[] = [];
  const seenSignatures = new Set<string>();
  let skippedIssues = 0;
  let skippedPlaceholders = 0;
  let deduplicatedContests = 0;

  let currentTitle: string | null = null;
  let currentMagnitude: number | null = null;
  let sawCandidateSection = false;
  let ballotEntries: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[] = [];
  let rawChoiceLabels: string[] = [];
  let writeInTotalsLine = 0;
  let unresolvedWriteInSum = 0;
  let printedTotal: number | null = null;
  let residualVotes = 0;

  const reset = (): void => {
    currentTitle = null;
    currentMagnitude = null;
    sawCandidateSection = false;
    ballotEntries = [];
    rawChoiceLabels = [];
    writeInTotalsLine = 0;
    unresolvedWriteInSum = 0;
    printedTotal = null;
    residualVotes = 0;
  };

  const flush = (): void => {
    if (
      currentTitle === null ||
      (rawChoiceLabels.length === 0 && writeInTotalsLine === 0 && unresolvedWriteInSum === 0)
    ) {
      reset();
      return;
    }

    const cleanTitle = stripVoteForClause(currentTitle);
    const isIssue =
      BALLOT_ISSUE_TITLE_RE.test(cleanTitle) ||
      (rawChoiceLabels.length > 0 &&
        rawChoiceLabels.every((choice) => BALLOT_ISSUE_CHOICE_RE.test(choice)));
    if (isIssue) {
      skippedIssues += 1;
      reset();
      return;
    }

    // Reconcile Electionware `Write-In Totals` subtotal against named write-in rows + invalid/not-assigned rows.
    const ballotCandSum = ballotEntries
      .filter((entry) => !entry.writeIn)
      .reduce((sum, entry) => sum + entry.votes, 0);
    const namedWriteInSum = ballotEntries
      .filter((entry) => entry.writeIn)
      .reduce((sum, entry) => sum + entry.votes, 0);

    let aggregateWriteIns: number;
    if (writeInTotalsLine > 0) {
      if (
        namedWriteInSum + unresolvedWriteInSum === writeInTotalsLine &&
        (printedTotal === null || ballotCandSum + writeInTotalsLine === printedTotal)
      ) {
        aggregateWriteIns = unresolvedWriteInSum;
      } else if (
        namedWriteInSum <= writeInTotalsLine &&
        (printedTotal === null || ballotCandSum + writeInTotalsLine === printedTotal)
      ) {
        aggregateWriteIns = writeInTotalsLine - namedWriteInSum;
      } else if (
        printedTotal !== null &&
        ballotCandSum + namedWriteInSum + unresolvedWriteInSum === printedTotal
      ) {
        aggregateWriteIns = unresolvedWriteInSum;
      } else {
        aggregateWriteIns = writeInTotalsLine + unresolvedWriteInSum;
      }
    } else {
      aggregateWriteIns = unresolvedWriteInSum;
    }

    const computedTotal = ballotCandSum + namedWriteInSum + aggregateWriteIns;

    // Contests with only placeholder lines (e.g. "No Valid Petition Filed 0") and 0 votes cast.
    if (ballotEntries.length === 0 && aggregateWriteIns === 0) {
      reset();
      return;
    }

    if (
      printedTotal !== null &&
      computedTotal !== printedTotal &&
      computedTotal + residualVotes !== printedTotal
    ) {
      withheld.push({
        contestName: cleanTitle,
        reason: 'arithmetic_mismatch',
        printedTotal,
        computedTotal,
      });
      reset();
      return;
    }

    if (requireVoteFor && currentMagnitude === null) {
      withheld.push({
        contestName: cleanTitle,
        reason: 'missing_vote_for',
        printedTotal,
        computedTotal,
      });
      reset();
      return;
    }

    const acc = new ContestAccumulator(cleanTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const entry of ballotEntries) {
      acc.add({
        choice: entry.name,
        namedWriteIn: entry.writeIn ? entry.name : null,
        partyText: entry.partyText,
        votes: entry.votes,
        place: opts.county,
        magnitude: currentMagnitude,
      });
    }
    if (aggregateWriteIns > 0) {
      acc.add({
        choice: 'Write-In',
        namedWriteIn: null,
        partyText: null,
        votes: aggregateWriteIns,
        place: opts.county,
        magnitude: currentMagnitude,
      });
    }

    const tally = acc.tally(OH_CANVASS_SOURCE_ID, opts.county);
    const sig = [
      tally.contestName.toLowerCase(),
      String(tally.magnitude ?? ''),
      tally.candidates.map((c) => `${c.name.toLowerCase()}:${String(c.votes)}`).join(','),
      String(tally.writeInTotal),
    ].join('|');
    if (seenSignatures.has(sig)) {
      deduplicatedContests += 1;
    } else {
      seenSignatures.add(sig);
      tallies.push(tally);
    }
    reset();
  };

  for (const line of lines) {
    const residualMatch = OVER_UNDER_RESIDUAL_RE.exec(line);
    if (residualMatch?.[1] !== undefined && rawChoiceLabels.length > 0) {
      residualVotes += Number(residualMatch[1].replaceAll(',', ''));
      continue;
    }
    if (
      SKIP_ELECTIONWARE_LINE_RE.test(line) ||
      WRAPPED_GROUP_HEADER_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_TITLE_LINE_RE.test(line)
    ) {
      if (WRAPPED_GROUP_HEADER_RE.test(line) && currentTitle !== null) {
        sawCandidateSection = true;
      }
      if (CONTEST_TOTALS_LINE_RE.test(line) && currentTitle !== null && printedTotal !== null) {
        flush();
      }
      continue;
    }

    const totalMatch = TOTAL_VOTES_CAST_RE.exec(line);
    if (totalMatch?.[1] !== undefined) {
      if (
        currentTitle !== null &&
        (rawChoiceLabels.length > 0 || writeInTotalsLine > 0 || unresolvedWriteInSum > 0)
      ) {
        printedTotal = Number(totalMatch[1].replaceAll(',', ''));
        flush();
      }
      continue;
    }

    const voteFor = parseVoteFor(line);
    if (voteFor !== null) {
      const stripped = stripVoteForClause(line);
      if (
        stripped !== '' &&
        (rawChoiceLabels.length > 0 || writeInTotalsLine > 0 || unresolvedWriteInSum > 0)
      ) {
        flush();
      }
      if (stripped !== '') {
        currentTitle = stripped;
      }
      currentMagnitude = voteFor;
      sawCandidateSection = true;
      continue;
    }

    if (currentTitle !== null && !isNumberedHeadingLine(line)) {
      const parsedVote = parseVoteLine(line);
      if (parsedVote !== null && (sawCandidateSection || rawChoiceLabels.length > 0)) {
        rawChoiceLabels.push(parsedVote.label);
        if (BALLOT_ISSUE_CHOICE_RE.test(parsedVote.label)) {
          sawCandidateSection = true;
          continue;
        }
        const classified = classifyChoiceLabel(parsedVote.label);
        if (classified.kind === 'non_candidate') {
          skippedPlaceholders += 1;
          sawCandidateSection = true;
          continue;
        }
        if (classified.kind === 'writein_totals') {
          writeInTotalsLine += parsedVote.votes;
          sawCandidateSection = true;
          continue;
        }
        if (classified.kind === 'unresolved_writein') {
          unresolvedWriteInSum += parsedVote.votes;
          sawCandidateSection = true;
          continue;
        }
        ballotEntries.push({
          name: classified.name,
          partyText: classified.partyText,
          votes: parsedVote.votes,
          writeIn: classified.kind === 'named_writein',
        });
        sawCandidateSection = true;
        continue;
      }
    }

    // Start of a new contest heading.
    if (rawChoiceLabels.length > 0 || writeInTotalsLine > 0 || unresolvedWriteInSum > 0) {
      flush();
    }
    // Vote For N already read and no candidate followed yet: keep the office title rather than
    // replacing it with a table header or precinct reporting line.
    if (
      currentTitle !== null &&
      currentMagnitude !== null &&
      rawChoiceLabels.length === 0 &&
      writeInTotalsLine === 0 &&
      unresolvedWriteInSum === 0
    ) {
      continue;
    }
    if (line.length >= 3 && line.length <= 200 && !/^\d[\d,.\s%]*$/u.test(line)) {
      currentTitle = line;
      currentMagnitude = parseVoteFor(line);
      sawCandidateSection = currentMagnitude !== null;
    }
  }
  flush();

  return {
    official,
    certificationReason: cert.reason,
    electionLabel,
    tallies: sortTallies(tallies),
    withheld,
    skippedIssues,
    skippedPlaceholders,
    deduplicatedContests,
  };
}

function detectElectionLabel(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 25)) {
    const match = /\b(20\d{2}\s+(?:General|Primary|Special|Municipal)\s+Election)\b/iu.exec(line);
    if (match?.[1] !== undefined) return match[1].trim();
  }
  return null;
}

// --- Williams County Hart Verity Precinct Canvass parser -----------------------------------------

export type WilliamsPrecinctUnitKind = 'municipality' | 'township' | 'school_district';

function precinctSetKey(precincts: readonly string[]): string {
  return [...new Set(precincts.map((p) => p.replace(/\s+/gu, ' ').trim().toUpperCase()))]
    .sort()
    .join('|');
}

/**
 * Exact Williams County Board of Elections precinct-code signatures mapping bare Hart Verity
 * contest titles (which omit place names) to their official Williams County municipality,
 * township, or school district. Unlisted precinct sets return `null` so no place is guessed.
 */
const WILLIAMS_PRECINCT_UNITS: ReadonlyMap<string, string> = new Map([
  // Municipalities (cities and villages)
  [`municipality|${precinctSetKey(['012 - FLOBLAK'])}`, 'Village of Blakeslee'],
  [
    `municipality|${precinctSetKey(['001 - BRA', '002 - BRB', '003 - BRC', '004 - BRD', '005 - BRE', '006 - BRF'])}`,
    'City of Bryan',
  ],
  [`municipality|${precinctSetKey(['001 - BRA'])}`, 'City of Bryan'],
  [`municipality|${precinctSetKey(['002 - BRB'])}`, 'City of Bryan'],
  [`municipality|${precinctSetKey(['003 - BRC', '004 - BRD'])}`, 'City of Bryan'],
  [`municipality|${precinctSetKey(['005 - BRE', '006 - BRF'])}`, 'City of Bryan'],
  [`municipality|${precinctSetKey(['021 - EDG'])}`, 'Village of Edgerton'],
  [`municipality|${precinctSetKey(['012 - FLOEDON'])}`, 'Village of Edon'],
  [`municipality|${precinctSetKey(['013 - JFNHOLI', '014 - MADHOLI'])}`, 'Village of Holiday City'],
  [`municipality|${precinctSetKey(['025 - MPA', '026 - MPB'])}`, 'Village of Montpelier'],
  [`municipality|${precinctSetKey(['015 - PNR'])}`, 'Village of Pioneer'],
  [`municipality|${precinctSetKey(['023 - STR'])}`, 'Village of Stryker'],
  [`municipality|${precinctSetKey(['008 - WUN'])}`, 'Village of West Unity'],

  // Townships (all 12 Williams County townships)
  [`township|${precinctSetKey(['007 - BDYMILL', '007 - BDYSTRY', '008 - WUN'])}`, 'Brady Township'],
  [`township|${precinctSetKey(['009 - BDG'])}`, 'Bridgewater Township'],
  [
    `township|${precinctSetKey(['010 - CNOBRYN', '010 - CNOEDGE', '011 - CSOBRYN', '011 - CSOCENT', '011 - CSOEDGE'])}`,
    'Center Township',
  ],
  [
    `township|${precinctSetKey(['012 - FLOTWP', '012 - FLOBLAK', '012 - FLOEDON'])}`,
    'Florence Township',
  ],
  [
    `township|${precinctSetKey(['013 - JFNBRYN', '013 - JFNMILL', '013 - JFNMONT', '013 - JFNNCEN', '013 - JFNSTRY', '013 - JFNHOLI'])}`,
    'Jefferson Township',
  ],
  [`township|${precinctSetKey(['014 - MADTWP', '014 - MADHOLI'])}`, 'Madison Township'],
  [`township|${precinctSetKey(['016 - MILMILL', '016 - MILNCEN'])}`, 'Millcreek Township'],
  [`township|${precinctSetKey(['017 - NWT'])}`, 'Northwest Township'],
  [
    `township|${precinctSetKey(['018 - PNOBRYN', '018 - PNOSTRY', '019 - PSOBRYN', '019 - PSOCENT', '019 - PSOSTRY'])}`,
    'Pulaski Township',
  ],
  [`township|${precinctSetKey(['022 - SPF', '023 - STR'])}`, 'Springfield Township'],
  [`township|${precinctSetKey(['020 - STJ', '021 - EDG'])}`, 'St. Joseph Township'],
  [
    `township|${precinctSetKey(['024 - SUPBRYN', '024 - SUPEDON', '024 - SUPMONT'])}`,
    'Superior Township',
  ],

  // School districts (all 8 Williams County school districts)
  [
    `school_district|${precinctSetKey([
      '001 - BRA',
      '002 - BRB',
      '003 - BRC',
      '004 - BRD',
      '005 - BRE',
      '006 - BRF',
      '010 - CNOBRYN',
      '011 - CSOBRYN',
      '013 - JFNBRYN',
      '018 - PNOBRYN',
      '019 - PSOBRYN',
      '024 - SUPBRYN',
    ])}`,
    'Bryan City School District',
  ],
  [
    `school_district|${precinctSetKey(['011 - CSOCENT', '019 - PSOCENT'])}`,
    'Central Local School District',
  ],
  [
    `school_district|${precinctSetKey(['010 - CNOEDGE', '011 - CSOEDGE', '020 - STJ', '021 - EDG'])}`,
    'Edgerton Local School District',
  ],
  [
    `school_district|${precinctSetKey(['012 - FLOTWP', '012 - FLOBLAK', '012 - FLOEDON', '017 - NWT', '024 - SUPEDON'])}`,
    'Edon Northwest Local School District',
  ],
  [
    `school_district|${precinctSetKey(['007 - BDYMILL', '008 - WUN', '013 - JFNMILL', '016 - MILMILL'])}`,
    'Millcreek-West Unity Local School District',
  ],
  [
    `school_district|${precinctSetKey(['013 - JFNMONT', '024 - SUPMONT', '025 - MPA', '026 - MPB'])}`,
    'Montpelier Exempted Village School District',
  ],
  [
    `school_district|${precinctSetKey(['009 - BDG', '013 - JFNNCEN', '013 - JFNHOLI', '014 - MADTWP', '014 - MADHOLI', '015 - PNR', '016 - MILNCEN'])}`,
    'North Central Local School District',
  ],
  [
    `school_district|${precinctSetKey(['007 - BDYSTRY', '013 - JFNSTRY', '018 - PNOSTRY', '019 - PSOSTRY', '022 - SPF', '023 - STR'])}`,
    'Stryker Local School District',
  ],
]);

/** Identifies the Williams County unit name from an office heading and its exact precinct set. */
export function resolveWilliamsPrecinctUnit(
  contestTitle: string,
  precincts: readonly string[],
): string | null {
  if (precincts.length === 0) return null;
  let kind: WilliamsPrecinctUnitKind | null = null;
  if (/\b(?:township\s+trustee|township\s+fiscal\s+officer)\b/iu.test(contestTitle)) {
    kind = 'township';
  } else if (/\bboard\s+of\s+education\b/iu.test(contestTitle)) {
    kind = 'school_district';
  } else if (/\b(?:mayor|member\s+of\s+council|president\s+of\s+council)\b/iu.test(contestTitle)) {
    kind = 'municipality';
  }
  if (kind === null) return null;
  return WILLIAMS_PRECINCT_UNITS.get(`${kind}|${precinctSetKey(precincts)}`) ?? null;
}

export type HartPrecinctTablePage = {
  readonly bannerLines: readonly string[];
  readonly contestTitle: string | null;
  readonly headerCells: readonly string[];
  readonly precinctRows: readonly (readonly string[])[];
  readonly totalsCells: readonly string[] | null;
};

/**
 * Extracts structured Hart Verity precinct canvass tables from PDF bytes (used for Williams
 * County's `Official-Canvass-Results-November-4-2025.pdf`), preserving exact column cell boundaries.
 */
export async function extractWilliamsPrecinctPages(
  raw: Uint8Array,
): Promise<readonly HartPrecinctTablePage[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(OH_CANVASS_SOURCE_ID, 'the export is not a readable PDF');
  }
  const pages: HartPrecinctTablePage[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PositionedGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      items.push({ x, y, text });
    }
    const rows = groupPageRows(items);
    const bannerLines: string[] = [];
    let contestTitle: string | null = null;
    let headerCells: string[] = [];
    const precinctRows: string[][] = [];
    let totalsCells: string[] | null = null;
    let inTable = false;

    for (const row of rows) {
      const cells = row.items.map((item) => item.text);
      const joined = cells.join(' ').replace(/\s+/gu, ' ').trim();
      if (!inTable) {
        if (cells[0] === 'Precinct' && cells.some((c) => /^Cast Votes$/iu.test(c))) {
          headerCells = cells;
          inTable = true;
          continue;
        }
        if (parseVoteFor(joined) !== null && !/^\d{3}\s*-/u.test(joined)) {
          contestTitle = joined;
          continue;
        }
        bannerLines.push(joined);
      } else {
        if (cells[0] === 'Totals') {
          totalsCells = cells;
          continue;
        }
        if (/^\d{3}\s*-\s*[A-Z0-9]/u.test(cells[0] ?? '')) {
          precinctRows.push(cells);
        }
      }
    }
    pages.push({ bannerLines, contestTitle, headerCells, precinctRows, totalsCells });
  }
  return pages;
}

/**
 * Parses tab-delimited serialized Hart Verity precinct pages (also used by saved test fixtures)
 * into `HartPrecinctTablePage` structures.
 */
export function parseWilliamsPrecinctFixtureText(text: string): readonly HartPrecinctTablePage[] {
  const pages: HartPrecinctTablePage[] = [];
  const rawPages = text.split(/\n--- PAGE \d+ ---\n/u);
  for (const chunk of rawPages) {
    const lines = chunk
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .filter((l) => l !== '' && !/^--- PAGE \d+ ---$/u.test(l));
    if (lines.length === 0) continue;
    const bannerLines: string[] = [];
    let contestTitle: string | null = null;
    let headerCells: string[] = [];
    const precinctRows: string[][] = [];
    let totalsCells: string[] | null = null;
    let inTable = false;
    for (const line of lines) {
      const cells = line.split('\t').map((c) => cleanCell(c));
      if (!inTable) {
        if (cells[0] === 'Precinct' && cells.some((c) => /^Cast Votes$/iu.test(c))) {
          headerCells = cells;
          inTable = true;
          continue;
        }
        if (parseVoteFor(line) !== null && !/^\d{3}\s*-/u.test(line)) {
          contestTitle = line;
          continue;
        }
        bannerLines.push(line);
      } else {
        if (cells[0] === 'Totals') {
          totalsCells = cells;
          continue;
        }
        if (/^\d{3}\s*-\s*[A-Z0-9]/u.test(cells[0] ?? '')) {
          precinctRows.push(cells);
        }
      }
    }
    pages.push({ bannerLines, contestTitle, headerCells, precinctRows, totalsCells });
  }
  return pages;
}

/**
 * Parses Hart Verity precinct canvass pages (Williams County 2025) into county-scoped
 * `ContestTally` records with full vertical (precinct sum === Totals) and horizontal
 * (candidate sum === Cast Votes) arithmetic verification and precinct-based unit identification.
 */
export function parseWilliamsPrecinctPages(
  pages: readonly HartPrecinctTablePage[],
  opts?: {
    readonly county?: string | undefined;
    readonly electionLabel?: string | null | undefined;
  },
): OhFiveCountyParseResult {
  const county = opts?.county ?? 'Williams County';
  const bannerSample = pages
    .slice(0, 3)
    .flatMap((p) => p.bannerLines)
    .join('\n');
  const cert = evaluateCanvassCertification(bannerSample, { requireExplicitCertification: true });
  const official = cert.accepted && cert.certified;
  const electionLabel = opts?.electionLabel ?? '2025 General Election';

  if (!official) {
    return {
      official: false,
      certificationReason: cert.reason,
      electionLabel,
      tallies: [],
      withheld: [],
      skippedIssues: 0,
      skippedPlaceholders: 0,
      deduplicatedContests: 0,
    };
  }

  const tallies: ContestTally[] = [];
  const withheld: OhCanvassWithheldContest[] = [];
  let skippedIssues = 0;
  let skippedPlaceholders = 0;

  type OpenHartContest = {
    readonly rawTitle: string;
    readonly candidateHeaders: readonly string[];
    readonly castVotesColIdx: number;
    readonly precincts: string[];
    readonly colSums: number[];
    castVotesSum: number;
    printedTotals: readonly number[] | null;
    printedCastVotes: number | null;
    corruptRow: boolean;
  };

  let open: OpenHartContest | null = null;

  const flushOpen = (): void => {
    if (open === null) return;
    const current = open;
    open = null;

    const cleanTitle = stripVoteForClause(current.rawTitle);
    const magnitude = parseVoteFor(current.rawTitle);
    const isIssue =
      BALLOT_ISSUE_TITLE_RE.test(cleanTitle) ||
      (current.candidateHeaders.length > 0 &&
        current.candidateHeaders.every((header) => BALLOT_ISSUE_CHOICE_RE.test(header)));
    if (isIssue) {
      skippedIssues += 1;
      return;
    }

    const expectedTotals = current.printedTotals;
    const verticalMismatch =
      expectedTotals === null ||
      expectedTotals.length !== current.colSums.length ||
      current.colSums.some((sum, idx) => sum !== expectedTotals[idx]) ||
      (current.printedCastVotes !== null && current.castVotesSum !== current.printedCastVotes);

    const candVotesTotal = current.colSums.reduce((a, b) => a + b, 0);
    const horizontalMismatch =
      current.printedCastVotes !== null && candVotesTotal !== current.printedCastVotes;

    if (current.corruptRow || verticalMismatch || horizontalMismatch) {
      withheld.push({
        contestName: cleanTitle,
        reason: 'arithmetic_mismatch',
        printedTotal: current.printedCastVotes,
        computedTotal: candVotesTotal,
      });
      return;
    }

    if (magnitude === null) {
      withheld.push({
        contestName: cleanTitle,
        reason: 'missing_vote_for',
        printedTotal: current.printedCastVotes,
        computedTotal: candVotesTotal,
      });
      return;
    }

    // Identify the municipality, township, or school district from the official precinct set.
    const trimmedTitle = cleanTitle.replace(/[\s\-–—:,]+$/u, '').trim();
    const unitName = resolveWilliamsPrecinctUnit(trimmedTitle, current.precincts);
    const qualifiedTitle = unitName !== null ? `${trimmedTitle} - ${unitName}` : trimmedTitle;

    const acc = new ContestAccumulator(qualifiedTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    let validEntries = 0;
    for (let i = 0; i < current.candidateHeaders.length; i += 1) {
      const header = current.candidateHeaders[i] ?? '';
      const votes = current.colSums[i] ?? 0;
      const classified = classifyChoiceLabel(header);
      if (classified.kind === 'non_candidate') {
        skippedPlaceholders += 1;
        continue;
      }
      if (classified.kind === 'writein_totals' || classified.kind === 'unresolved_writein') {
        if (votes > 0) {
          acc.add({
            choice: 'Write-In',
            namedWriteIn: null,
            partyText: null,
            votes,
            place: county,
            magnitude,
          });
          validEntries += 1;
        }
        continue;
      }
      acc.add({
        choice: classified.name,
        namedWriteIn: classified.kind === 'named_writein' ? classified.name : null,
        partyText: classified.partyText,
        votes,
        place: county,
        magnitude,
      });
      validEntries += 1;
    }

    if (validEntries === 0) {
      return;
    }
    tallies.push(acc.tally(OH_CANVASS_SOURCE_ID, county));
  };

  for (const page of pages) {
    if (page.contestTitle === null || page.headerCells.length < 3) continue;
    const castIdx = page.headerCells.findIndex((cell) => /^Cast Votes$/iu.test(cell));
    if (castIdx < 2) continue;
    const candHeaders = page.headerCells.slice(1, castIdx);

    const sameAsOpen =
      open !== null &&
      open.rawTitle === page.contestTitle &&
      open.candidateHeaders.length === candHeaders.length &&
      open.candidateHeaders.every((h, idx) => h === candHeaders[idx]);

    if (!sameAsOpen) {
      flushOpen();
      open = {
        rawTitle: page.contestTitle,
        candidateHeaders: candHeaders,
        castVotesColIdx: castIdx,
        precincts: [],
        colSums: candHeaders.map(() => 0),
        castVotesSum: 0,
        printedTotals: null,
        printedCastVotes: null,
        corruptRow: false,
      };
    }

    if (open === null) continue;
    for (const row of page.precinctRows) {
      const pctName = row[0] ?? '';
      if (pctName !== '') open.precincts.push(pctName);
      if (row.length <= open.castVotesColIdx) {
        open.corruptRow = true;
        continue;
      }
      for (let i = 0; i < candHeaders.length; i += 1) {
        const rawNum = row[i + 1] ?? '';
        if (!VOTE_INT_TOKEN.test(rawNum)) {
          open.corruptRow = true;
          continue;
        }
        open.colSums[i] = (open.colSums[i] ?? 0) + Number(rawNum.replaceAll(',', ''));
      }
      const rawCast = row[open.castVotesColIdx] ?? '';
      if (!VOTE_INT_TOKEN.test(rawCast)) {
        open.corruptRow = true;
      } else {
        open.castVotesSum += Number(rawCast.replaceAll(',', ''));
      }
    }

    if (page.totalsCells !== null) {
      if (page.totalsCells.length <= open.castVotesColIdx) {
        open.corruptRow = true;
      } else {
        const totals: number[] = [];
        let ok = true;
        for (let i = 0; i < candHeaders.length; i += 1) {
          const tok = page.totalsCells[i + 1] ?? '';
          if (!VOTE_INT_TOKEN.test(tok)) {
            ok = false;
            break;
          }
          totals.push(Number(tok.replaceAll(',', '')));
        }
        const castTok = page.totalsCells[open.castVotesColIdx] ?? '';
        if (!ok || !VOTE_INT_TOKEN.test(castTok)) {
          open.corruptRow = true;
        } else {
          open.printedTotals = totals;
          open.printedCastVotes = Number(castTok.replaceAll(',', ''));
        }
      }
      flushOpen();
    }
  }
  flushOpen();

  return {
    official,
    certificationReason: cert.reason,
    electionLabel,
    tallies: sortTallies(tallies),
    withheld,
    skippedIssues,
    skippedPlaceholders,
    deduplicatedContests: 0,
  };
}

// --- Winner determination & 2023-vs-2025 two-year city council guard -----------------------------

export type OhCanvassWinnerDecision = {
  readonly status: 'decided' | 'tie_held' | 'missing_magnitude' | 'no_votes';
  readonly winners: readonly {
    readonly name: string;
    readonly votes: number;
    readonly partyText: string | null;
    readonly writeIn: boolean;
  }[];
  readonly tiedAtCutoff: readonly string[];
  readonly magnitude: number | null;
};

/**
 * Determines winners for a parsed Ohio canvass tally strictly from `tally.magnitude` (`Vote For N`).
 * - Never guesses seat count when `tally.magnitude` is null.
 * - Holds candidates tied on the seat boundary (and does not award a seat across a tie).
 * - Preserves clear winners strictly above a boundary tie when multi-seat contests tie only for
 *   the last seat(s).
 */
export function decideOhCanvassWinners(tally: ContestTally): OhCanvassWinnerDecision {
  if (tally.magnitude === null || tally.magnitude < 1) {
    return { status: 'missing_magnitude', winners: [], tiedAtCutoff: [], magnitude: null };
  }
  const ranked = [...tally.candidates]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  if (ranked.length === 0) {
    return { status: 'no_votes', winners: [], tiedAtCutoff: [], magnitude: tally.magnitude };
  }

  const seats = tally.magnitude;
  if (ranked.length <= seats) {
    return {
      status: 'decided',
      winners: ranked.map((c) => ({
        name: c.name,
        votes: c.votes,
        partyText: c.partyText,
        writeIn: c.writeIn,
      })),
      tiedAtCutoff: [],
      magnitude: seats,
    };
  }

  const lastWinningVotes = ranked[seats - 1]?.votes ?? 0;
  const firstLosingVotes = ranked[seats]?.votes ?? -1;
  if (lastWinningVotes === firstLosingVotes) {
    const clearWinners = ranked
      .filter((c) => c.votes > lastWinningVotes)
      .map((c) => ({
        name: c.name,
        votes: c.votes,
        partyText: c.partyText,
        writeIn: c.writeIn,
      }));
    const tiedAtCutoff = ranked.filter((c) => c.votes === lastWinningVotes).map((c) => c.name);
    return {
      status: 'tie_held',
      winners: clearWinners,
      tiedAtCutoff,
      magnitude: seats,
    };
  }

  return {
    status: 'decided',
    winners: ranked.slice(0, seats).map((c) => ({
      name: c.name,
      votes: c.votes,
      partyText: c.partyText,
      writeIn: c.writeIn,
    })),
    tiedAtCutoff: [],
    magnitude: seats,
  };
}

/**
 * True when a 2023 Ohio local contest explicitly carries an expired term (e.g. `UTE 12-31-25`,
 * 2-year term) or is a statutory 2-year City President of Council (R.C. 733.09).
 */
export function isOh2023ExpiredContest(contestName: string, today = '2026-12-01'): boolean {
  const term = extractOhMiContestTerm(contestName);
  if (term !== null) {
    if (term.endDate !== null && term.endDate < today) return true;
    if (term.years !== null && term.years <= 2 && term.endDate === null && today >= '2026-01-01') {
      return true;
    }
  }
  if (/\bpresident\s+of\s+council\b/iu.test(contestName) && today >= '2026-01-01') {
    return true;
  }
  return false;
}

function cityCouncilRepeatSignature(tally: ContestTally): {
  readonly signature: string;
  readonly isWard: boolean;
  readonly magnitude: number | null;
} | null {
  const title = tally.contestName.toLowerCase().replace(/\s+/gu, ' ').trim();
  // Villages have statutory 4-year staggered council terms (R.C. 731.09); never drop them here.
  if (
    /\bvillage\b/iu.test(title) ||
    /\btownship\b/iu.test(title) ||
    /\bboard\s+of\s+education\b/iu.test(title)
  ) {
    return null;
  }
  if (!/\bcouncil\b/iu.test(title) || /\bpresident\s+of\s+council\b/iu.test(title)) {
    return null;
  }
  // Extract ward number and city name if present.
  const wardMatch = /\bward\s+(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\s+ward\b/iu.exec(title);
  const wardNum = wardMatch?.[1] ?? wardMatch?.[2] ?? null;
  const cityMatch =
    /\bcity\s+of\s+([a-z][a-z .'-]+?)(?:\s+ward\s+\d+|\s*$)/iu.exec(title) ??
    /\bcouncil\s+(?:ward\s+\d+\s+)?([a-z][a-z .'-]+?)\s+ward\s+\d+/iu.exec(title);
  const city = cityMatch?.[1]?.replace(/\s+at[- ]large$/iu, '').trim();
  if (!city) return null;
  if (wardNum !== null) {
    return { signature: `${city}|ward-${wardNum}`, isWard: true, magnitude: tally.magnitude };
  }
  if (/\bat[- ]large\b/iu.test(title)) {
    return { signature: `${city}|at-large`, isWard: false, magnitude: tally.magnitude };
  }
  return null;
}

/**
 * R.C. 731.03 statutory two-year city council guard: drops any 2023 city council contest whose
 * exact ward or same-magnitude at-large seat stood again on the city's 2025 ballot (such as
 * Conneaut, Bucyrus, and Galion), while preserving staggered four-year city councils whose 2025
 * ballot elected different wards or a different staggered half (such as Ashtabula Wards 1-2,
 * Geneva 4+3, Loveland 3+4, and Milford 4+3) and all four-year villages, townships, and schools.
 */
export function filterSuperseded2023CityContests(
  tallies2023: readonly ContestTally[],
  tallies2025: readonly ContestTally[],
): {
  readonly retained: readonly ContestTally[];
  readonly superseded: readonly ContestTally[];
} {
  const sigs2025 = new Map<
    string,
    { readonly isWard: boolean; readonly magnitudes: Set<number | null> }
  >();
  for (const tally of tallies2025) {
    const sig = cityCouncilRepeatSignature(tally);
    if (sig === null) continue;
    const existing = sigs2025.get(sig.signature);
    if (existing === undefined) {
      sigs2025.set(sig.signature, { isWard: sig.isWard, magnitudes: new Set([sig.magnitude]) });
    } else {
      existing.magnitudes.add(sig.magnitude);
    }
  }

  const retained: ContestTally[] = [];
  const superseded: ContestTally[] = [];
  for (const tally of tallies2023) {
    if (isOh2023ExpiredContest(tally.contestName)) {
      superseded.push(tally);
      continue;
    }
    const sig = cityCouncilRepeatSignature(tally);
    if (sig !== null) {
      const match2025 = sigs2025.get(sig.signature);
      if (
        match2025 !== undefined &&
        (sig.isWard || (sig.magnitude !== null && match2025.magnitudes.has(sig.magnitude)))
      ) {
        superseded.push(tally);
        continue;
      }
    }
    retained.push(tally);
  }
  return { retained, superseded };
}

// --- County-scoped Ohio municipal, township, and school-board contest resolver -------------------

const OH_FIVE_COUNTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
  'school-board',
]);

/**
 * Resolves county-scoped Ohio five-county canvass contests strictly onto units belonging to the
 * reporting county (`countyGeoids.includes(countyFips)`):
 * - Covers city/village mayors, councils, city officers (President of Council, Auditor, Treasurer,
 *   Clerk, Director of Law), township trustees, township fiscal officers, and school boards.
 * - Never bleeds onto same-name townships, villages, or school districts in another county.
 * - Refuses contests without a printed `Vote For N` magnitude (never guesses).
 * - Refuses contests with no valid candidate (write-in-only or placeholder-only).
 * - Drops 2023 contests with expired terms (`UTE 12-31-25`, 2-year terms, 2023 President of Council).
 */
export function resolveOhCountyCanvass(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'OH' ||
    source.id !== OH_CANVASS_SOURCE_ID ||
    source.severalPerDate !== true ||
    source.countyScoped !== true ||
    electionDate > parse.today
  ) {
    return null;
  }
  if (tally.magnitude === null || tally.magnitude < 1) {
    return null;
  }
  if (!tally.candidates.some((candidate) => !candidate.writeIn && candidate.votes > 0)) {
    return null;
  }
  if (
    electionDate === OH_CANVASS_2023_DATE &&
    isOh2023ExpiredContest(tally.contestName, parse.today)
  ) {
    return null;
  }

  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (countyFips === null || !/^39\d{3}$/u.test(countyFips)) {
    return null;
  }

  const allowedUnitKeys = new Set<string>();
  for (const unit of inventory.units) {
    if (
      unit.active &&
      (unit.kind === 'city' || unit.kind === 'township' || unit.kind === 'school_district') &&
      unit.countyGeoids.includes(countyFips)
    ) {
      allowedUnitKeys.add(unit.key);
    }
  }
  if (allowedUnitKeys.size === 0) {
    return null;
  }

  const scopedParse: ParseContext = {
    ...parse,
    jurisdictions: parse.jurisdictions.filter((unit) => allowedUnitKeys.has(unit.key)),
    offices: parse.offices.filter(
      (office) =>
        !office.placeholder &&
        allowedUnitKeys.has(office.jurisdictionKey) &&
        OH_FIVE_COUNTY_OFFICE_TYPES.has(office.officeTypeId),
    ),
  };

  const row = contestRow('OH', tally, electionDate, sourceUrl);
  const officeSlug = resolveOh(row, scopedParse);
  if (officeSlug === null) {
    return null;
  }

  const calendar = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === null);
  if (chosen !== undefined) {
    return {
      officeSlug,
      kind: chosen.kind,
      party: chosen.party,
      electionKey: chosen.key,
    };
  }
  const kind = kindFromSource('OH', tally, electionDate, parse, source.id);
  if (kind === null) {
    return null;
  }
  return {
    officeSlug,
    kind,
    party: null,
    electionKey: null,
  };
}

// --- High-level PDF parser dispatch & StateResultsSource registration ----------------------------

/** Parses raw bytes of one of the five Ohio county canvass PDFs into canonical tallies. */
export async function parseOhFiveCountyPdf(
  raw: Uint8Array,
  entry: Pick<OhFiveCountyCanvassEntry, 'county' | 'electionDate' | 'format' | 'skipReason'>,
): Promise<OhFiveCountyParseResult> {
  if (entry.skipReason !== undefined || entry.format === 'scan' || entry.format === 'unavailable') {
    return {
      official: false,
      certificationReason: entry.skipReason ?? 'unavailable',
      electionLabel: null,
      tallies: [],
      withheld: [],
      skippedIssues: 0,
      skippedPlaceholders: 0,
      deduplicatedContests: 0,
    };
  }
  const electionLabel =
    entry.electionDate === OH_CANVASS_2025_DATE ? '2025 General Election' : '2023 General Election';
  if (entry.format === 'hart_precinct_canvass') {
    const pages = await extractWilliamsPrecinctPages(raw);
    return parseWilliamsPrecinctPages(pages, { county: entry.county, electionLabel });
  }
  const lines = await extractOhCanvassPdfLines(raw);
  return parseOhCanvassElectionwareLines(lines, {
    county: entry.county,
    electionLabel,
    requireVoteFor: true,
  });
}

export const ohCountyCanvassResults: StateResultsSource = {
  id: OH_CANVASS_SOURCE_ID,
  state: 'OH',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  expectedExportUrls(date: string): readonly string[] {
    return OH_FIVE_COUNTY_ACTIVE_SOURCES.filter((entry) => entry.electionDate === date).map(
      (entry) => entry.url as string,
    );
  },

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve([...OH_FIVE_COUNTY_ELECTION_DATES]);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = OH_FIVE_COUNTY_ACTIVE_SOURCES.filter((entry) => entry.electionDate === date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    for (const entry of entries) {
      if (entry.url === null) continue;
      try {
        const stored = await downloadExport(ctx, ohCountyCanvassResults, {
          date,
          url: entry.url,
          fileName: ohFiveCountyFileName(entry),
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (!(error instanceof ResultsFetchError)) throw error;
        ctx.log.warn('results_export.county_fetch_failed', {
          state: 'OH',
          source: OH_CANVASS_SOURCE_ID,
          countyFips: entry.countyFips,
          electionDate: date,
        });
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = ohFiveCountyByStored(stored);
    if (entry === null) {
      throw new ResultsFormatError(
        OH_CANVASS_SOURCE_ID,
        'cannot determine Ohio county for stored canvass export',
      );
    }
    return (await parseOhFiveCountyPdf(raw, entry)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    const entry = ohFiveCountyByStored(stored);
    if (entry === null || entry.skipReason !== undefined) {
      return false;
    }
    try {
      return (await parseOhFiveCountyPdf(raw, entry)).official;
    } catch {
      return false;
    }
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const electionDate: OhFiveCountyDate =
      date === OH_CANVASS_2023_DATE ? OH_CANVASS_2023_DATE : OH_CANVASS_2025_DATE;
    const lines = await extractOhCanvassPdfLines(raw);
    if (
      lines.some(
        (line) =>
          /\bCanvass Results Report\b/iu.test(line) &&
          /\bWilliams County\b/iu.test(lines.slice(0, 10).join(' ')),
      )
    ) {
      const pages = await extractWilliamsPrecinctPages(raw);
      return parseWilliamsPrecinctPages(pages, {
        county: 'Williams County',
        electionLabel: `${electionDate.slice(0, 4)} General Election`,
      }).tallies;
    }
    return parseOhCanvassElectionwareLines(lines, {
      county: 'Ohio County',
      electionLabel: `${electionDate.slice(0, 4)} General Election`,
      requireVoteFor: true,
    }).tallies;
  },
};

export const SOURCE: StateResultsSource = ohCountyCanvassResults;
