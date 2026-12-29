// Minnesota March 2024, 2025, and 2026 township election winners from verified local newspapers
// and radio stations (Faribault Daily News, Lonsdale Area News Review, KYMN Radio, Chisago County
// Press, Caledonia Argus, KRWC Radio, and Maple Lake Messenger).
//
// Uses directory key `mn-town-results` (outside the `mn-NNNNN-townships` county-register family)
// so single supervisors and officers place directly through the general local placement path
// without requiring a designated chair. Enforces strict guards:
// - Forest Township (Rice County) is excluded because a 2025 winner left and an appointed
//   supervisor sits;
// - Northfield Township Treasurer (Rice County) is held (unsettled 3-vote write-in);
// - Verified appointed township clerk/treasurer offices are never seated;
// - Unreliable Monticello seat letters (A/B repeated across 2025 and 2026) are stripped;
// - Exact March term-end dates (2027-03-09, 2028-03-14, 2029-03-13) are preserved;
// - Any 2026 story printed before 2026-03-10 is held.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-town-results'] as const;

export const MN_MARCH_2026_ELECTION_DATE = '2026-03-10';

export type MnTownResultOffice = 'Supervisor' | 'Clerk' | 'Treasurer' | 'Clerk-Treasurer';

export type MnTownResultStory = {
  readonly id: string;
  readonly outlet: string;
  readonly county: 'Rice' | 'Dakota' | 'Chisago' | 'Houston' | 'Wright';
  readonly electionYear: 2024 | 2025 | 2026;
  readonly publishedDate: string;
  readonly url: string;
};

export const MN_TOWN_RESULT_STORIES: readonly MnTownResultStory[] = Object.freeze([
  {
    id: 'rice-2024',
    outlet: 'Faribault Daily News',
    county: 'Rice',
    electionYear: 2024,
    publishedDate: '2024-03-13',
    url: 'https://www.southernminn.com/faribault_daily_news/news/township-annual-meetings-give-power-to-the-people/article_ee810a1a-e162-11ee-bfe5-07d0f13cb3d1.html',
  },
  {
    id: 'rice-2025',
    outlet: 'Lonsdale Area News Review',
    county: 'Rice',
    electionYear: 2025,
    publishedDate: '2025-03-13',
    url: 'https://www.southernminn.com/lonsdale_area_news_review/news/turnout-up-in-some-townships-erin-voters-nix-appointing-board-members/article_c8932c1a-0043-11f0-a18f-5fd4b12c2d5b.html',
  },
  {
    id: 'rice-2026',
    outlet: 'Faribault Daily News',
    county: 'Rice',
    electionYear: 2026,
    publishedDate: '2026-03-14',
    url: 'https://www.southernminn.com/faribault_daily_news/community/two-ties-and-a-date-change-2026-township-election-results/article_b7083caa-2629-4327-8b57-e7cdb47105b6.html',
  },
  {
    id: 'dakota-2026',
    outlet: 'KYMN Radio',
    county: 'Dakota',
    electionYear: 2026,
    publishedDate: '2026-03-13',
    url: 'https://kymnradio.net/2026/03/13/township-elections-rowan-defeats-chesky-in-greenvale-tie-broken-by-lot-in-bridgewater/',
  },
  {
    id: 'chisago-2026',
    outlet: 'Chisago County Press',
    county: 'Chisago',
    electionYear: 2026,
    publishedDate: '2026-03-12',
    url: 'https://chisagocountypress.com/news/2026/mar/12/good-turnout-for-township-voting',
  },
  {
    id: 'houston-2024',
    outlet: 'Caledonia Argus',
    county: 'Houston',
    electionYear: 2024,
    publishedDate: '2024-03-14',
    url: 'https://www.hometownsource.com/caledonia/news/local/crooked-creek-township-agrees-to-new-fire-district-contract-at-annual-meeting/article_de4fcd9e-e189-11ee-b337-e72b44249e4e.html',
  },
  {
    id: 'wright-2026',
    outlet: 'KRWC Radio',
    county: 'Wright',
    electionYear: 2026,
    publishedDate: '2026-03-11',
    url: 'https://krwc1360.com/wright-county-townships-elect-2026-officers/',
  },
  {
    id: 'wright-2025',
    outlet: 'KRWC Radio',
    county: 'Wright',
    electionYear: 2025,
    publishedDate: '2025-03-12',
    url: 'https://krwc1360.com/wright-county-townships-elect-2025-officers/',
  },
  {
    id: 'wright-2024',
    outlet: 'Maple Lake Messenger',
    county: 'Wright',
    electionYear: 2024,
    publishedDate: '2024-03-20',
    url: 'https://maplelakemessenger.com/2024/03/township-election-results/',
  },
]);

export type MnResultTownSpec = {
  readonly county: MnTownResultStory['county'];
  readonly town: string;
  readonly censusKey: string;
  /** True when unreliable seat letters printed in news stories must be dropped. */
  readonly dropSeatLetters?: boolean;
};

/** Verified county-scoped township catalog for local election result stories (excluding Forest). */
export const MN_TOWN_RESULT_TOWNS: readonly MnResultTownSpec[] = Object.freeze([
  // Rice County (13 towns; Forest census:129054 is intentionally excluded)
  { county: 'Rice', town: 'Bridgewater', censusKey: 'census:129053' },
  { county: 'Rice', town: 'Cannon City', censusKey: 'census:168346' },
  { county: 'Rice', town: 'Erin', censusKey: 'census:168347' },
  { county: 'Rice', town: 'Northfield', censusKey: 'census:168349' },
  { county: 'Rice', town: 'Richland', censusKey: 'census:107147' },
  { county: 'Rice', town: 'Shieldsville', censusKey: 'census:129055' },
  { county: 'Rice', town: 'Walcott', censusKey: 'census:168350' },
  { county: 'Rice', town: 'Warsaw', censusKey: 'census:168351' },
  { county: 'Rice', town: 'Webster', censusKey: 'census:129056' },
  { county: 'Rice', town: 'Wells', censusKey: 'census:202028' },
  { county: 'Rice', town: 'Wheatland', censusKey: 'census:168352' },
  { county: 'Rice', town: 'Wheeling', censusKey: 'census:168353' },
  // Dakota County
  { county: 'Dakota', town: 'Greenvale', censusKey: 'census:106997' },
  { county: 'Dakota', town: 'Sciota', censusKey: 'census:128867' },
  { county: 'Dakota', town: 'Waterford', censusKey: 'census:167897' },
  // Chisago County
  { county: 'Chisago', town: 'Amador', censusKey: 'census:202010' },
  { county: 'Chisago', town: 'Chisago Lake', censusKey: 'census:167834' },
  { county: 'Chisago', town: 'Franconia', censusKey: 'census:128849' },
  { county: 'Chisago', town: 'Sunrise', censusKey: 'census:167837' },
  // Houston County
  { county: 'Houston', town: 'Crooked Creek', censusKey: 'census:107020' },
  // Wright County
  { county: 'Wright', town: 'Albion', censusKey: 'census:107210' },
  { county: 'Wright', town: 'Buffalo', censusKey: 'census:168546' },
  { county: 'Wright', town: 'Chatham', censusKey: 'census:208572' },
  { county: 'Wright', town: 'Cokato', censusKey: 'census:168547' },
  { county: 'Wright', town: 'Corinna', censusKey: 'census:138690' },
  { county: 'Wright', town: 'Franklin', censusKey: 'census:208573' },
  { county: 'Wright', town: 'French Lake', censusKey: 'census:168548' },
  { county: 'Wright', town: 'Maple Lake', censusKey: 'census:107211' },
  { county: 'Wright', town: 'Marysville', censusKey: 'census:129131' },
  { county: 'Wright', town: 'Middleville', censusKey: 'census:168549' },
  { county: 'Wright', town: 'Monticello', censusKey: 'census:168550', dropSeatLetters: true },
  { county: 'Wright', town: 'Rockford', censusKey: 'census:183878' },
  { county: 'Wright', town: 'Stockholm', censusKey: 'census:168551' },
  { county: 'Wright', town: 'Victor', censusKey: 'census:168552' },
  { county: 'Wright', town: 'Woodland', censusKey: 'census:129133' },
]);

/** Townships excluded from result-story seating (Forest had a post-election vacancy filled by appointment). */
export const EXCLUDED_RESULT_TOWNS: ReadonlySet<string> = new Set(['rice|forest']);

/** Verified appointed township officer seats that must never be seated as elected offices. */
export const APPOINTED_TOWN_OFFICES: ReadonlySet<string> = new Set([
  'rice|bridgewater|clerk',
  'rice|forest|clerk',
  'rice|forest|treasurer',
  'rice|northfield|clerk',
  'rice|webster|clerk',
  'wright|monticello|treasurer',
  'chisago|franconia|clerk',
  'chisago|amador|clerk',
]);

/** Individual result seats held pending confirmation (Northfield Treasurer: 3-vote write-in). */
export const HELD_RESULT_SEATS: ReadonlySet<string> = new Set(['rice|northfield|treasurer']);

export const MN_TOWN_RESULTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota Local Newspaper and Radio March Township Election Results (2024–2026)',
  publisher: 'Local Minnesota newspapers and radio stations',
  url: MN_TOWN_RESULT_STORIES[2]?.url ?? '',
  hosts: [
    'www.southernminn.com',
    'krwc1360.com',
    'kymnradio.net',
    'chisagocountypress.com',
    'www.hometownsource.com',
    'maplelakemessenger.com',
  ],
  form: 'html',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-26' },
  fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads March 2024, 2025, and 2026 Minnesota township election winners across Rice, Wright, Dakota, Chisago, and Houston counties. Excludes Forest Township, holds Northfield Treasurer, skips appointed clerk/treasurer offices, drops unreliable Monticello seat letters, and sets exact March term-end dates.',
};

const norm = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\b(?:township|twp\.?|town\s+of)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

export function isExcludedMnResultTown(county: string, town: string): boolean {
  return EXCLUDED_RESULT_TOWNS.has(`${county.toLowerCase()}|${norm(town)}`);
}

export function isAppointedMnTownOffice(
  county: string,
  town: string,
  office: MnTownResultOffice,
): boolean {
  if (office === 'Supervisor') return false;
  const base = `${county.toLowerCase()}|${norm(town)}`;
  if (office === 'Clerk-Treasurer') {
    return (
      APPOINTED_TOWN_OFFICES.has(`${base}|clerk`) && APPOINTED_TOWN_OFFICES.has(`${base}|treasurer`)
    );
  }
  return APPOINTED_TOWN_OFFICES.has(`${base}|${office.toLowerCase()}`);
}

export function isHeldMnTownResultSeat(
  county: string,
  town: string,
  office: MnTownResultOffice,
): boolean {
  return HELD_RESULT_SEATS.has(`${county.toLowerCase()}|${norm(town)}|${office.toLowerCase()}`);
}

/** Exact March town election dates (second Tuesday in March, Minn. Stat. 205.075, subd. 1). */
const MARCH_ELECTION_DATES: Readonly<Record<number, string>> = Object.freeze({
  2024: '2024-03-12',
  2025: '2025-03-11',
  2026: '2026-03-10',
  2027: '2027-03-09',
  2028: '2028-03-14',
  2029: '2029-03-13',
  2030: '2030-03-12',
});

/** Computes the exact March term-end date for a Minnesota March-election town winner. */
export function mnMarchTermEnd(
  electionYear: 2024 | 2025 | 2026,
  office: MnTownResultOffice,
  specialTermYears?: 1 | 2 | null,
): string | null {
  const years =
    specialTermYears !== undefined && specialTermYears !== null
      ? specialTermYears
      : office === 'Supervisor'
        ? 3
        : 2;
  return MARCH_ELECTION_DATES[electionYear + years] ?? null;
}

const UNSAFE_NAME_RE =
  /\b(?:unknown|vacant|vacancy|none|open|unfilled|pending|tbd|write[\s-]?in|appointed|outgoing|retiring|former|defeated|lost|tie|tied|supervisor|clerk|treasurer|township|chair(?:man|person)?|board|voters|ballots|votes|unopposed|elected|county|meeting|district|election|results?)\b/iu;

const DEFEATED_OR_OUTGOING_RE =
  /\b(?:outgoing|retiring|stepped\s+down|did\s+not\s+seek|did\s+not\s+file|lost\s+to|defeated\s+by|trailed|fell\s+short|unsuccessful|runner[\s-]?up|tie\s+unresolved|tie\s+to\s+be\s+decided)\b/iu;

const OFFICE_CLAUSE_RE =
  /\b(clerk\s*\/\s*treasurer|clerk-treasurer|supervisor|clerk|treasurer)\b/iu;

const SPECIAL_TERM_RE =
  /\b(?:(one|1)[-\s]+year\s+(?:special|unexpired|term)|special\s+(?:election|term)\s+(?:to|through|ending)\s+(?:march\s+)?2027|(two|2)[-\s]+year\s+(?:special|unexpired)\s+term)\b/iu;

function detectSpecialTermYears(clause: string, electionYear: 2024 | 2025 | 2026): 1 | 2 | null {
  const m = SPECIAL_TERM_RE.exec(clause);
  if (m === null) {
    if (/\bspecial\s+election\b/iu.test(clause) && /\b2027\b/u.test(clause)) {
      const diff = 2027 - electionYear;
      if (diff === 1 || diff === 2) return diff;
    }
    return null;
  }
  if (m[1] !== undefined) return 1;
  if (m[2] !== undefined) return 2;
  const diff = 2027 - electionYear;
  return diff === 1 || diff === 2 ? diff : null;
}

function normalizeOfficeLabel(raw: string): MnTownResultOffice | null {
  const lower = raw.toLowerCase().replace(/\s+/gu, '');
  if (lower === 'supervisor') return 'Supervisor';
  if (lower === 'clerk') return 'Clerk';
  if (lower === 'treasurer') return 'Treasurer';
  if (lower === 'clerk/treasurer' || lower === 'clerk-treasurer') return 'Clerk-Treasurer';
  return null;
}

function cleanWinnerName(raw: string) {
  const cleaned = words(raw)
    .replace(/^(?:incumbent|re-?elected|elected|winner|supervisor|clerk|treasurer)\s+/giu, '')
    .replace(/\s+(?:won|defeated|beat|received|garnered|earned|got|was|is|with|unopposed).*$/iu, '')
    .trim();
  const holder = holderName(cleaned);
  if (holder === null || holder.full !== cleaned) return null;
  if (UNSAFE_NAME_RE.test(cleaned) || hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

type VoteEntry = {
  readonly holder: NonNullable<ReturnType<typeof cleanWinnerName>>;
  readonly votes: number;
};

/**
 * Extracts the winning candidate name from a race clause. Handles:
 * - Tally lists (`Jane Doe (45) defeated John Smith (32)`, `Jane Doe, 45; John Smith, 32`);
 * - Winner verbs (`Jane Doe won unopposed`, `Jane Doe was re-elected`, `Jane Doe won by lot`);
 * - Simple `Office: Jane Doe` lines in structured county result summaries.
 * Refuses unresolved ties and defeated/outgoing-only clauses.
 */
function extractWinnerFromClause(
  clause: string,
): NonNullable<ReturnType<typeof cleanWinnerName>> | null {
  if (
    DEFEATED_OR_OUTGOING_RE.test(clause) &&
    !/\b(?:defeated|beat|won|re-?elected|elected)\b/iu.test(clause)
  ) {
    return null;
  }

  // Pattern 1: explicit vote tallies (`Name (45)` or `Name - 45` or `Name, 45` or `Name with 45 votes`)
  const tallyRe =
    /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s*(?:\((\d{1,5})(?:\s+votes?)?\)|(?:,\s*|\s*[-–—:]\s*|\s+with\s+|\s+received\s+)(\d{1,5})(?:\s+votes?)?\b)/gu;
  const tallies: VoteEntry[] = [];
  for (const m of clause.matchAll(tallyRe)) {
    const holder = cleanWinnerName(m[1] ?? '');
    const votes = Number(m[2] ?? m[3] ?? 'NaN');
    if (holder !== null && Number.isFinite(votes)) {
      tallies.push({ holder, votes });
    }
  }
  if (tallies.length > 0) {
    tallies.sort((a, b) => b.votes - a.votes);
    const top = tallies[0];
    const second = tallies[1];
    if (top === undefined) return null;
    if (second !== undefined && top.votes === second.votes) {
      // Tie: only accept when the story explicitly states a lot/coin-flip winner.
      const lotMatch =
        /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s+(?:won\s+(?:the\s+)?(?:tie(?:breaker)?|draw|drawing|coin\s+(?:flip|toss)|by\s+lot)|was\s+(?:drawn|selected|declared\s+(?:the\s+)?winner))\b/u.exec(
          clause,
        );
      return lotMatch?.[1] !== undefined ? cleanWinnerName(lotMatch[1]) : null;
    }
    return top.holder;
  }

  // Pattern 2: narrative winner sentence (`Jane Doe defeated/beat/won/was elected/re-elected`)
  const verbMatch =
    /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s+(?:defeated|beat|won(?:\s+re-?election|\s+unopposed|\s+by\s+lot)?|was\s+(?:re-?)?elected|ran\s+unopposed)\b/u.exec(
      clause,
    );
  if (verbMatch?.[1] !== undefined) {
    const holder = cleanWinnerName(verbMatch[1]);
    if (holder !== null) return holder;
  }

  // Pattern 3: `Office [Seat X]: Jane Doe` structured result line
  const colonMatch =
    /\b(?:clerk\s*\/\s*treasurer|clerk-treasurer|supervisor|clerk|treasurer)(?:\s+(?:seat|position)\s*[A-E1-5])?(?:\s*\([^)]{1,40}\))?\s*[:\-–—]\s*([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\b/iu.exec(
      clause,
    );
  if (colonMatch?.[1] !== undefined) {
    const holder = cleanWinnerName(colonMatch[1]);
    if (holder !== null) return holder;
  }

  return null;
}

function matchTownHeading(
  line: string,
  countyTowns: readonly MnResultTownSpec[],
): { readonly spec: MnResultTownSpec | null; readonly excluded: boolean } {
  const cleaned = norm(line);
  if (cleaned === '') return { spec: null, excluded: false };
  if (/\bforest\b/iu.test(cleaned)) {
    return { spec: null, excluded: true };
  }
  const matches: { readonly spec: MnResultTownSpec; readonly len: number }[] = [];
  for (const spec of countyTowns) {
    const key = norm(spec.town);
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const re = new RegExp(`(?:^|\\b)${escaped}(?:\\s+(?:township|twp))?(?:$|\\b)`, 'iu');
    if (re.test(cleaned)) {
      matches.push({ spec, len: key.length });
    }
  }
  if (matches.length === 0) return { spec: null, excluded: false };
  matches.sort((a, b) => b.len - a.len);
  const best = matches[0];
  if (best === undefined) return { spec: null, excluded: false };
  const tied = matches.filter(
    (m) => m.len === best.len && m.spec.censusKey !== best.spec.censusKey,
  );
  return tied.length === 0 ? { spec: best.spec, excluded: false } : { spec: null, excluded: false };
}

/**
 * Parses a local newspaper or radio Minnesota March township election results HTML page into
 * `DirectoryRow` records, enforcing Forest exclusion, appointed-office exclusion, Northfield
 * Treasurer hold, pre-March-10 2026 hold, Monticello seat-letter stripping, and exact term-end
 * dates (`2027-03-09`, `2028-03-14`, `2029-03-13`).
 */
export function parseMnTownResultStory(
  html: string,
  story: MnTownResultStory,
  readOn: string,
): DirectoryRow[] {
  // Hold any 2026 story published before the March 10, 2026 annual town election.
  if (story.electionYear === 2026 && story.publishedDate < MN_MARCH_2026_ELECTION_DATE) {
    return [];
  }

  const countyTowns = MN_TOWN_RESULT_TOWNS.filter((t) => t.county === story.county);
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside').remove();

  const rawBlocks: string[] = [];
  $('h1, h2, h3, h4, p, li, tr').each((_, el) => {
    const text = words($(el).text());
    if (text !== '') rawBlocks.push(text);
  });

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentTown: MnResultTownSpec | null = null;
  let currentExcluded = false;

  for (const block of rawBlocks) {
    // Check if the block starts with or is a township heading (`Cannon City Township`, `Bridgewater:`)
    const headingCandidate =
      block.length <= 90 && !OFFICE_CLAUSE_RE.test(block)
        ? block
        : (block.match(/^([A-Z][A-Za-z .'-]{2,35}(?:\s+Township)?)\s*[:\-–—]/u)?.[1] ?? '');

    if (headingCandidate !== '') {
      const matched = matchTownHeading(headingCandidate, countyTowns);
      if (matched.excluded) {
        currentTown = null;
        currentExcluded = true;
        continue;
      }
      if (matched.spec !== null) {
        currentTown = matched.spec;
        currentExcluded = false;
      }
    }

    // Inline sentence mentioning a township name directly (common in KYMN / Chisago Press / Caledonia Argus)
    let rowTown = currentExcluded ? null : currentTown;
    if (rowTown === null && !currentExcluded) {
      const inlineMatch = matchTownHeading(block, countyTowns);
      if (inlineMatch.excluded) continue;
      if (inlineMatch.spec !== null) {
        rowTown = inlineMatch.spec;
      }
    } else if (rowTown !== null) {
      // If a narrative paragraph switches explicitly to another township in the same county, update.
      const explicitTwp = block.match(/\b([A-Z][A-Za-z'-]+(?:\s+[A-Z][A-Za-z'-]+)?)\s+Township\b/u);
      if (explicitTwp?.[1] !== undefined) {
        const switched = matchTownHeading(explicitTwp[1], countyTowns);
        if (switched.excluded) {
          currentTown = null;
          currentExcluded = true;
          continue;
        }
        if (switched.spec !== null) {
          rowTown = switched.spec;
          currentTown = switched.spec;
        }
      }
    }

    if (rowTown === null) continue;
    if (isExcludedMnResultTown(story.county, rowTown.town)) continue;

    // Split multi-office paragraphs on semicolons or sentence boundaries while keeping vote pairs together.
    const clauses = block
      .split(/(?<=[.!?;])\s+(?=(?:In\s+|For\s+|Supervisor|Clerk|Treasurer|[A-Z][a-z]+\s+[A-Z]))/u)
      .map((c) => c.trim())
      .filter((c) => c.length > 0);

    for (const clause of clauses) {
      const officeMatch = OFFICE_CLAUSE_RE.exec(clause);
      if (officeMatch?.[1] === undefined) continue;
      const office = normalizeOfficeLabel(officeMatch[1]);
      if (office === null) continue;

      if (isAppointedMnTownOffice(story.county, rowTown.town, office)) continue;
      if (isHeldMnTownResultSeat(story.county, rowTown.town, office)) continue;

      const holder = extractWinnerFromClause(clause);
      if (holder === null) continue;

      const specialYears = detectSpecialTermYears(clause, story.electionYear);
      const termEnd = mnMarchTermEnd(story.electionYear, office, specialYears);
      if (termEnd === null) continue;
      if (termEnd < readOn) continue;

      const dedupeKey = `${rowTown.censusKey}|${office}|${holder.full.toLowerCase()}|${termEnd}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: SOURCE_IDS[0],
          unit: {
            state: 'MN',
            county: story.county,
            kind: 'township',
            name: rowTown.town,
          },
          officeTitle: office,
          bodyName: office === 'Supervisor' ? 'Board of Supervisors' : null,
          seat: null,
          holder,
          termEnd,
          selection: 'elected',
          asOf: story.publishedDate,
          readOn,
          sourceUrl: story.url,
          quote: `${rowTown.town} Township (${story.county} County) | ${office} | ${holder.full} | term to ${termEnd}`,
        }),
      );
    }
  }

  return cleanRows(rows).rows;
}

/** Reads March 2024–2026 Minnesota township election result stories from local papers and radio. */
export async function readMnTownResults(
  ctx: RunContext,
  stories: readonly MnTownResultStory[] = MN_TOWN_RESULT_STORIES,
): Promise<DirectoryRead> {
  const allRows: DirectoryRow[] = [];
  const failed: string[] = [];
  const decoder = new TextDecoder('utf-8');
  let pagesRead = 0;

  for (const story of stories) {
    if (story.electionYear === 2026 && story.publishedDate < MN_MARCH_2026_ELECTION_DATE) {
      continue;
    }
    const response = await fetchBody(ctx, story.url, {
      class: 'adapter',
      maxBytes: 4_000_000,
      state: 'MN',
    });
    if (response.kind !== 'ok') {
      failed.push(story.url);
      continue;
    }
    pagesRead += 1;
    allRows.push(...parseMnTownResultStory(decoder.decode(response.bytes), story, ctx.today));
  }

  if (pagesRead === 0 && failed.length > 0) {
    return readFailure(SOURCE_IDS[0], {
      kind: 'fetch_error',
      url: stories[0]?.url ?? MN_TOWN_RESULTS.url,
    });
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, 0),
    refused: [],
    failed,
    unreadLines: [],
  };
}
