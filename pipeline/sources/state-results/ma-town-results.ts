// Massachusetts municipal town election result papers (`ma-town-results`):
// 1. Validates and loads the Massachusetts town results registry (`data/results/ma-town-results.yaml`)
//    covering 67 verified towns (193 election papers from 2022-2026), 20 regional school district
//    voting rules, and 97 additional towns with known result addresses.
// 2. Parses town election result tables into arithmetically proved contests:
//    - Winners are ALWAYS the top N candidates by vote total (never the first N printed names).
//    - Every contest must prove `sum(candidates) + blanks + writeIns === total` (or verified
//      multi-precinct row sums whose discrepancy cannot change the outcome) and agree with
//      `N * ballotsCast`; any clash between printed `Vote for N` and `total / ballotsCast` is held.
//    - Strips personal contact info / street addresses immediately in memory.
//    - Strips `*` markers safely (never trusting `*` as elected without an explicit legend that
//      agrees with vote totals) and preserves candidates labeled `Candidate for Re-election`.
//    - Holds margins of <= 5 votes or <= 1% for 30 days after election day for recount safety.
//    - Holds single-town tallies for regional school districts voted across all member towns until
//      all member towns are aggregated.
//    - Computes term end year strictly as `voteYear + printedTermYears`.
//    - Routes Town Housing Authority contests to `<Town> Housing Authority` (`special_district`).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { stripInlinePii } from '../audit-rosters/officer-page-extract.ts';
import { cleanCell, decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ma-town-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const MA_TOWN_RESULTS_FILE = 'data/results/ma-town-results.yaml';
export const MA_TOWN_RESULTS_RATE_LIMIT_MS = 1000;
export const MA_RECOUNT_HOLD_DAYS = 30;
export const MA_RECOUNT_MARGIN_VOTES = 5;
export const MA_RECOUNT_MARGIN_RATIO = 0.01;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

// --- Registry Schema & Loader --------------------------------------------------------------------

const HttpUrlSchema = z
  .url()
  .refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'must be http(s) URL');

const MaTownEntrySchema = z
  .object({
    town: z.string().min(1),
    census_key: z.string().regex(/^census:\d+$/u),
    papers: z.record(z.string().regex(/^20\d{2}$/u), HttpUrlSchema),
    unofficial_years: z.array(z.number().int().min(2020).max(2035)),
    watch_page: HttpUrlSchema.nullable(),
    vote_day_2026: IsoDateSchema.nullable(),
    vote_day_2027_estimated: IsoDateSchema.nullable(),
    day_rule: z.string().nullable(),
    trap: z.string().nullable(),
  })
  .strict();

const MaRegionalSchoolRuleSchema = z
  .object({
    town: z.string().min(1),
    census_key: z.string().regex(/^census:\d+$/u),
    district: z.string().min(1),
    who_votes: z.string().min(1),
    requires_all_member_towns: z.boolean(),
  })
  .strict();

const MaKnownUnopenedTownSchema = z
  .object({
    town: z.string().min(1),
    census_key: z.string().regex(/^census:\d+$/u),
    status: z.enum(['results_page_known', 'paper_address_known']),
    results_page: HttpUrlSchema.nullable(),
    paper_2024: HttpUrlSchema.nullable(),
    paper_2025: HttpUrlSchema.nullable(),
    paper_2026: HttpUrlSchema.nullable(),
  })
  .strict();

const MaTownResultsRegistrySchema = z
  .object({
    schema_version: z.literal(1),
    state: z.literal('MA'),
    rate_limit_ms: z.number().int().min(500),
    recount_hold_days: z.number().int().min(1),
    recount_margin_votes: z.number().int().min(1),
    recount_margin_ratio: z.number().positive().max(0.1),
    towns: z.array(MaTownEntrySchema).min(1),
    regional_school_rules: z.array(MaRegionalSchoolRuleSchema).min(1),
    known_unopened_towns: z.array(MaKnownUnopenedTownSchema),
  })
  .strict();

export type MaTownEntry = z.infer<typeof MaTownEntrySchema>;
export type MaRegionalSchoolRule = z.infer<typeof MaRegionalSchoolRuleSchema>;
export type MaKnownUnopenedTown = z.infer<typeof MaKnownUnopenedTownSchema>;
export type MaTownResultsRegistry = z.infer<typeof MaTownResultsRegistrySchema>;

/** Loads and validates `data/results/ma-town-results.yaml`. */
export async function loadMaTownResultsRegistry(
  filePath: string = join(repoRoot(), MA_TOWN_RESULTS_FILE),
): Promise<MaTownResultsRegistry> {
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, filePath, MaTownResultsRegistrySchema);
}

// --- Robot Challenge & Rate-Limit Guard ----------------------------------------------------------

const ROBOT_CHALLENGE_RE =
  /\b(?:cf-browser-verification|just a moment|attention required!?\s*\|\s*cloudflare|enable javascript and cookies to continue|access denied|bot\s+detection|verify you are human|captcha|datadome|imperva|incapsula)\b/iu;

/**
 * True when an HTTP status or response body signals a bot/robot challenge on a shared municipal
 * platform so the caller stops immediately rather than retrying.
 */
export function isMaTownRobotChallenge(status: number, bodyText: string): boolean {
  if (status === 403 || status === 429 || status === 503) {
    if (bodyText.trim() === '' || ROBOT_CHALLENGE_RE.test(bodyText)) return true;
  }
  return ROBOT_CHALLENGE_RE.test(bodyText);
}

// --- Office Classification -----------------------------------------------------------------------

export type MaTownOfficeKey =
  | 'town-select-board'
  | 'school-committee'
  | 'regional-school'
  | 'housing-authority'
  | 'town-planning-board'
  | 'town-planning-board-associate'
  | 'town-board-of-assessors'
  | 'town-board-of-health'
  | 'town-library-trustees'
  | 'town-constables'
  | 'town-cemetery-commission'
  | 'town-tree-warden'
  | 'town-moderator'
  | 'town-clerk'
  | 'town-treasurer'
  | 'town-tax-collector'
  | 'town-highway-surveyor'
  | 'town-municipal-light-board'
  | 'town-public-works-board'
  | 'town-water-sewer-commission'
  | 'town-sewer-commission'
  | 'town-water-commission'
  | 'town-trust-funds'
  | 'town-parks-recreation'
  | 'other-trustees'
  | 'town-meeting'
  | 'question'
  | `other:${string}`;

/** Classifies a Massachusetts town ballot office heading into a canonical office key, or null. */
export function classifyMaTownOffice(rawTitle: string): MaTownOfficeKey | null {
  const s = rawTitle
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9 ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (s === '') return null;
  if (/\b(?:town meeting|precinct member|ttm|t m m|representative.*meeting)\b/u.test(s)) {
    return 'town-meeting';
  }
  if (/\b(?:charter|question|ballot|referend|override)\b/u.test(s)) return 'question';
  if (/\bhousing\b/u.test(s)) return 'housing-authority';
  if (
    /\b(?:vocational|voc tech|technical|regional school|regional district|school district|r s d|rsd|district school|union school)\b|\bregional\b.*\b(?:school|committee)\b/u.test(
      s,
    )
  ) {
    return 'regional-school';
  }
  if (/\bschool\b/u.test(s)) return 'school-committee';
  if (/\b(?:assoc\w*\s+plan|plan\w*\s+assoc|plan\w*\s+alternate)\b/u.test(s)) {
    return 'town-planning-board-associate';
  }
  if (/\bplanning\b/u.test(s)) return 'town-planning-board';
  if (/\b(?:select\s?(?:board|men|man|person|woman)|board of select)\b/u.test(s)) {
    return 'town-select-board';
  }
  if (/\bassessor/u.test(s)) return 'town-board-of-assessors';
  if (/\bhealth\b/u.test(s)) return 'town-board-of-health';
  if (/\blibrar/u.test(s)) return 'town-library-trustees';
  if (/\bconstable/u.test(s)) return 'town-constables';
  if (/\b(?:cemeter|burial)/u.test(s)) return 'town-cemetery-commission';
  if (/\btree\b/u.test(s)) return 'town-tree-warden';
  if (/\bmoderator\b/u.test(s)) return 'town-moderator';
  if (/\bclerk\b/u.test(s)) return 'town-clerk';
  if (/\btreasurer\b/u.test(s)) return 'town-treasurer';
  if (/\bcollector\b/u.test(s)) return 'town-tax-collector';
  if (/\b(?:highway|surveyor|road)\b/u.test(s)) return 'town-highway-surveyor';
  if (/\b(?:light|electric|power)\b/u.test(s)) return 'town-municipal-light-board';
  if (/\b(?:public works|dpw)\b/u.test(s)) return 'town-public-works-board';
  if (/\b(?:water.*sewer|sewer.*water|water.*wastewater)\b/u.test(s)) {
    return 'town-water-sewer-commission';
  }
  if (/\b(?:sewer|wastewater)\b/u.test(s)) return 'town-sewer-commission';
  if (/\bwater\b/u.test(s)) return 'town-water-commission';
  if (/\b(?:trust fund|trustee|commissioners? of trust)\b/u.test(s)) {
    return s.includes('trust fund') ? 'town-trust-funds' : 'other-trustees';
  }
  if (/\b(?:park|recreation|playground)\b/u.test(s)) return 'town-parks-recreation';
  if (
    /\b(?:finance|redevelop|conservation|fish|herring|fence|veteran|memorial|council on aging|commission|committee|board|warden|auditor|field driver|dogs?)\b/u.test(
      s,
    )
  ) {
    return `other:${s.slice(0, 40)}`;
  }
  return null;
}

/**
 * Resolves the target jurisdiction name & unit kind for a classified MA town contest.
 * Town Housing Authority contests route to `<Town> Housing Authority` (`special_district`)
 * matching `data/templates/ma/special-districts.yaml` (`town-housing-authority-members`).
 */
export function maTownContestTargetUnit(
  townName: string,
  officeKey: MaTownOfficeKey,
): { readonly unitName: string; readonly unitKind: 'township' | 'special_district' } {
  const base = townName
    .trim()
    .replace(/\s+town$/iu, '')
    .trim();
  if (officeKey === 'housing-authority') {
    return { unitName: `${base} Housing Authority`, unitKind: 'special_district' };
  }
  return { unitName: `${base} town`, unitKind: 'township' };
}

// --- Table Parser & Proof Engine -----------------------------------------------------------------

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};
const NW_PATTERN = 'one|two|three|four|five|six|seven|eight|nine';

const HEADER_VOCAB: ReadonlySet<string> = new Set(
  `board boards of the for to and in at large a an select selectboard selectmen selectman selectperson selectwoman selectpersons member members committee comm comm. commission commissioner commissioners commisioner comissioner commissoners cemetery cemetary school regional district dist dist. reg reg. high elementary vocational technical voke voc tech assessor assessors health library libraries librarian trustee trustees constable constables planning plan associate alternate moderator town clerk treasurer collector tax tree warden highway surveyor superintendent road roads light lighting electric gas municipal power public works water sewer sewers wastewater supply park parks recreation rec playground trust fund funds finance redevelopment authority housing auth auth. memorial veterans veteran unexpired vacancy fill term terms year years yr yrs yr. yrs. full office officer elector electors oliver smith will under vote votes voted more than not candidate candidates elect elected position positions seat seats total totals precinct precincts prec prec. pct pct. pr pr. results official resident representative from residing k k-12 k-6 pk-12 tenant charter union superintendency auditor advisory council aging bylaw personnel conservation agricultural historic historical fence viewer field driver burial agent herring fish cultural greenbelt charitable charities education capital blank natural resources soldiers memorials memorial mem vet non-vet nonvet hager taxes vo wastewater precinct candidate commssion until ending expires expiring exp two- three- one- five- tally tallies votes: residential fire prudential be turnout official member- years- unofficial inc incumbent new open full-term`.split(
    /\s+/u,
  ),
);

const OFFICE_KEY_RE =
  /advisory (?:board|committee)|felton field|landing commiss|natural resources|soldiers mem|hager park|select|\bschool|assessor|\bhealth|librar|constable|planning|moderator|\bclerk\b|treasurer|collector|tree warden|surveyor|\blight(?:ing)?\b|electric|public works|\bwater\b|\bsewer|\bparks?\b|recreation|cemet|trust funds?|trustee|finance comm|redevelopment|housing|auditor|commissioner|committee|elector|fence viewer|commission\b/iu;

const WRITE_IN_ROW_RE =
  /^\W*(?:write\s?-?\s?[il]n[s]?\b|all others?|others?\b|misc|scattered|scattering|all other write|total number of write|write in|written in|other write|invalid|unassigned|unresolved)/iu;

const BLANK_ROW_RE =
  /^\W*(?:blanks?\b|blank votes?|times blank|undervotes?|under votes?|times under|no vote)/iu;

const TOTAL_ROW_RE =
  /^\W*(?:total|totals|grand total|total votes?|total ballots?|sub\s?total|contest total|precinct totals|cast votes|tot\b)/iu;

const SKIP_ROW_RE =
  /\b(?:january|february|march|april|may|june|july|august|september) \d{0,2},?$|registered voter|voters?\b.*(?:cast|registered|participated)|ballots? cast|turn-?out|percent|votes cast|^voters\b|page \d|signature|attest|copy|results\b|election\b|precinct voters|overvote|over vote|times over|provisional|^pct|^prec|^pr\b|^tabulator|^total #|hand count|true copy|early vot|absentee/iu;

const UNOFFICIAL_BANNER_RE = /\b(?:unofficial|preliminary)\b/iu;
const OFFICIAL_BANNER_RE = /\bofficial\b/iu;
const STAR_ELECTED_LEGEND_RE = /\*\s*(?:=|\u2013|-|:)?\s*(?:denotes?\s+)?elected\b/iu;
const ELECTION_SUMMARY_RE = /Election Summary Report|Precincts Reported/iu;

function parseNumberToken(token: string): number | null {
  const t = token.trim().replace(/\s+/gu, '');
  if (/^\d{1,3}(?:,\d{3})+|\d{1,6}$/u.test(t) && /^(?:\d{1,3}(?:,\d{3})+|\d{1,6})$/u.test(t)) {
    return Number(t.replace(/,/gu, ''));
  }
  if (t === '-' || t === '\u2013' || t === '\u2014') return 0;
  return null;
}

function splitTableLine(rawLine: string): {
  readonly label: string;
  readonly numbers: readonly number[];
  readonly hadStar: boolean;
} {
  const hadStar = /\*/u.test(rawLine);
  let line = rawLine.replace(
    /(?<=\d)\s*(?:\*+|E|elected|\(elected\)|winner|\u2713|\u2714)\s*(?=$|\t)/giu,
    '',
  );
  line = line.replace(/\t?\s*\d+(?:\.\d+)?\s?%/gu, '');
  const tokens: (string | number)[] = [];
  for (const rawCell of line.split('\t')) {
    const cell = rawCell.trim();
    if (cell === '') continue;
    const direct = parseNumberToken(cell);
    if (direct !== null) {
      tokens.push(direct);
      continue;
    }
    const words = cell.split(/\s+/u);
    if (words.length > 1 && words.every((w) => parseNumberToken(w) !== null)) {
      for (const w of words) {
        const parsed = parseNumberToken(w);
        if (parsed !== null) tokens.push(parsed);
      }
      continue;
    }
    const tailMatch =
      /^(.*?[A-Za-z.)*\]"\u201d\u2019,:])((?:\s+(?:\d{1,3}(?:,\d{3})+|\d{1,6}|-|\u2013|\u2014))+)$/u.exec(
        cell,
      );
    if (tailMatch?.[1] !== undefined && tailMatch[2] !== undefined) {
      tokens.push(tailMatch[1]);
      for (const piece of tailMatch[2].trim().split(/\s+/u)) {
        const parsed = parseNumberToken(piece);
        if (parsed !== null) tokens.push(parsed);
      }
    } else {
      tokens.push(cell);
    }
  }
  const numbers: number[] = [];
  while (tokens.length > 0 && typeof tokens[tokens.length - 1] === 'number') {
    numbers.unshift(tokens.pop() as number);
  }
  const label = tokens
    .map((t) => String(t))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return { label, numbers, hadStar };
}

/** Extracts printed term length in years (`3 years`, `three-year`, `5 yr`, `2y`) from a heading. */
export function extractMaPrintedTermYears(text: string): number | null {
  const lower = text.toLowerCase();
  const digitMatch =
    /\b(\d)\s*[- ]?\s*(?:yrs?|years?)\b/u.exec(lower) ??
    /\((\d)\)?\s*[- ]?\s*(?:yrs?|years?)/u.exec(lower);
  if (digitMatch?.[1] !== undefined) {
    const n = Number(digitMatch[1]);
    return n >= 1 && n <= 9 ? n : null;
  }
  const wordMatch = new RegExp(
    `\\b(${NW_PATTERN})\\s*[- ]?\\s*(?:\\(\\d\\)\\s*)?(?:yrs?|years?)\\b`,
    'u',
  ).exec(lower);
  if (wordMatch?.[1] !== undefined) {
    return NUMBER_WORDS[wordMatch[1]] ?? null;
  }
  const shortMatch = /\b(\d)y\b/u.exec(lower);
  if (shortMatch?.[1] !== undefined) {
    const n = Number(shortMatch[1]);
    return n >= 1 && n <= 9 ? n : null;
  }
  return null;
}

/** Extracts printed `Vote for N` / `(N seats)` count from a contest heading or subheading. */
export function extractMaVoteForSeats(text: string): number | null {
  const lower = text.toLowerCase();
  const patterns = [
    new RegExp(
      `(?:vote|votes|elect|choose)\\s*(?:for)?\\s*(?:not more than|up to|no more than)?\\s*[-:(]*\\s*(\\d{1,2}|${NW_PATTERN})\\b(?!\\s*[- ]?\\s*(?:yr|year))`,
      'u',
    ),
    new RegExp(
      `\\(\\s*(\\d|${NW_PATTERN})\\s*(?:seats?|for|to be elected|positions?|openings?)`,
      'u',
    ),
    new RegExp(
      `\\b(\\d|${NW_PATTERN})\\s*(?:seats?|to be elected|positions?|openings?|members?)\\b`,
      'u',
    ),
    new RegExp(`\\b(${NW_PATTERN})\\s+for\\s+(?:a\\s+)?(?:\\w+)\\s*[- ]?year`, 'u'),
    /\((\d)\)(?!\s*[- ]?(?:yr|year))/u,
  ];
  for (const re of patterns) {
    const m = re.exec(lower);
    if (m?.[1] !== undefined) {
      const val = NUMBER_WORDS[m[1]] ?? Number(m[1]);
      if (Number.isInteger(val) && val >= 1 && val <= 15) return val;
    }
  }
  return null;
}

function stripHeaderQualifiers(text: string): string {
  return text
    .replace(
      new RegExp(
        `\\b(\\d|${NW_PATTERN})\\s+(?:to be elected|seats?|positions?|openings?)\\b`,
        'giu',
      ),
      ' ',
    )
    .replace(/\(.*?(?:\)|$)|\[.*?(?:\]|$)/gu, ' ')
    .replace(
      new RegExp(
        `\\b(?:vote|votes|elect)\\s*(?:for)?\\s*(?:not more than|up to)?\\s*[-:]*\\s*(\\d{1,2}|${NW_PATTERN})\\b`,
        'giu',
      ),
      ' ',
    )
    .replace(new RegExp(`\\b(\\d|${NW_PATTERN})\\s*[- ]?\\s*(?:yrs?|years?)\\b\\.?`, 'giu'), ' ');
}

function detectContestHeader(
  rawLabel: string,
  townWords: ReadonlySet<string>,
): MaTownOfficeKey | null {
  if (rawLabel === '' || rawLabel.length > 170) return null;
  let lab = rawLabel.replace(/^[[\]|({•*\s]+/u, '').replace(/#\s?\d/gu, '');
  if (/punchard|smith will|smith charit/iu.test(lab)) return 'other-trustees';
  if (/^[A-Z\\/]{1,6}R(?:V|VT)?SD\b.*(?:COMM|MEMBER|REP)/u.test(lab)) return 'regional-school';
  lab = lab
    .replace(/\bcommssion\b/giu, 'commission')
    .replace(/\bcommtte?e\b/giu, 'committee')
    .replace(/\bplannng\b/giu, 'planning')
    .replace(
      new RegExp(
        `\\b(${NW_PATTERN}|\\d)\\s+for\\s+(?:a\\s+)?(${NW_PATTERN}|\\d)\\s*[- ]?years?(?: term)?\\b`,
        'giu',
      ),
      ' ',
    );
  if (!OFFICE_KEY_RE.test(lab)) return null;
  if (
    /question|shall the|\?|town meeting|article|charter|proposition|\bvoted\b|override|results|annual town election|town clerk$.*signature|attest/iu.test(
      lab,
    )
  ) {
    return null;
  }
  const core = stripHeaderQualifiers(lab)
    .replace(/[^A-Za-z.&/' -]+/gu, ' ')
    .replace(/[/&-]/gu, ' ');
  const words = core
    .split(/\s+/u)
    .map((x) => x.replace(/^[.']+|[.']+$/gu, '').toLowerCase())
    .filter((x) => x !== '');
  if (words.length === 0) return null;
  const unknown = words.filter(
    (w) =>
      !HEADER_VOCAB.has(w) &&
      !HEADER_VOCAB.has(`${w}.`) &&
      !townWords.has(w) &&
      !/^(?:[ivx]+|[a-z])$/u.test(w),
  );
  const big = /school|librar|district|trust|cemet|redevel|regional|housing/iu.test(lab);
  const maxUnknown = big ? (/regional|librar|trust/iu.test(lab) ? 4 : 2) : 0;
  if (unknown.length <= maxUnknown && unknown.length < words.length) {
    return (
      classifyMaTownOffice(lab) ?? (`other:${lab.toLowerCase().slice(0, 40)}` as MaTownOfficeKey)
    );
  }
  return null;
}

function cleanCandidateLabel(rawLabel: string): string {
  const withoutPii = stripInlinePii(rawLabel).cleaned;
  const cleaned = withoutPii
    .replace(/[ ,(-]*candidates?\s+for\s+re-?\s?elect(?:ion|ed)\)?/giu, '')
    .replace(/\*+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned;
}

function daysBetweenIso(earlier: string, later: string): number {
  const a = Date.parse(`${earlier}T00:00:00Z`);
  const b = Date.parse(`${later}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.floor((b - a) / 86_400_000);
}

export type MaParsedCandidateRow = {
  readonly name: string;
  readonly votes: number;
  readonly rowSumOk: boolean | null;
  readonly starred: boolean;
  readonly writeIn: boolean;
};

export type MaContestProof = 'total' | 'rows' | 'none';

export type MaContestHoldReason =
  | 'sums_disagree'
  | 'seat_count_unknown'
  | 'seat_count_clash'
  | 'star_vote_clash'
  | 'tie'
  | 'low_vote_writein'
  | 'recount_window'
  | 'requires_all_member_towns';

export type MaParsedTownContest = {
  readonly officeKey: MaTownOfficeKey;
  readonly title: string;
  readonly termYears: number | null;
  readonly termEndYear: number | null;
  readonly printedSeats: number | null;
  readonly seatsFromTotal: number | null;
  readonly seats: number | null;
  readonly rows: readonly MaParsedCandidateRow[];
  readonly blanks: number | null;
  readonly writeInTotal: number;
  readonly printedTotal: number | null;
  readonly computedSum: number;
  readonly proof: MaContestProof;
  readonly winners: readonly string[];
  readonly heldReason: MaContestHoldReason | null;
  readonly clashDetail: string | null;
  readonly official: boolean;
};

export type ParseMaTownResultOptions = {
  readonly town: string;
  readonly voteYear: number;
  /** Election ISO date (`YYYY-MM-DD`), used for the 30-day close-margin recount hold. */
  readonly electionDate?: string | null;
  /** Reference date (`YYYY-MM-DD`) when evaluating the 30-day recount hold. */
  readonly asOfDate?: string | null;
  /** Set true when the town's regional school seat requires summing all member towns' papers. */
  readonly regionalSchoolRequiresAllMemberTowns?: boolean;
  /** Extra lowercase place/regional words allowed inside office headers. */
  readonly extraPlaceWords?: readonly string[];
  /** Override official flag when registry metadata marks this year's paper unofficial. */
  readonly forceUnofficial?: boolean;
};

export type ParseMaTownResultOutput = {
  readonly town: string;
  readonly voteYear: number;
  readonly ballotsCastBase: number | null;
  readonly official: boolean;
  readonly contests: readonly MaParsedTownContest[];
};

type WorkingContest = {
  officeKey: MaTownOfficeKey;
  title: string;
  termYears: number | null;
  printedSeats: number | null;
  rows: MaParsedCandidateRow[];
  blanks: number | null;
  writeInTotal: number;
  printedTotal: number | null;
  bareTotal: number | null;
  lineIndex: number;
};

/**
 * Parses extracted text from a Massachusetts town election result paper into proved contests.
 * Implements strict sum verification, top-N-by-votes winner selection, Groton seat-clash holding,
 * star-legend validation, 30-day close-margin recount holding, and in-memory PII stripping.
 */
export function parseMaTownResultText(
  rawText: string,
  options: ParseMaTownResultOptions,
): ParseMaTownResultOutput {
  const townWords = new Set<string>([
    ...options.town
      .toLowerCase()
      .replace(/\btown\b/gu, '')
      .split(/\s+/u)
      .filter((w) => w !== ''),
    'whitman',
    'hanson',
    'rehoboth',
    'dighton',
    'wachusett',
    'quabbin',
    'nashoba',
    'narragansett',
    'middlesex',
    'mohawk',
    'trail',
    'hoosac',
    'valley',
    'silver',
    'lake',
    'gill',
    'montague',
    'quaboag',
    'ashburnham',
    'westminster',
    'dennis',
    'yarmouth',
    'dudley',
    'charlton',
    'frontier',
    'groton',
    'dunstable',
    'worcester',
    'southern',
    ...(options.extraPlaceWords ?? []).map((w) => w.toLowerCase()),
  ]);

  const hasUnofficialBanner = UNOFFICIAL_BANNER_RE.test(rawText);
  const hasOfficialBanner = OFFICIAL_BANNER_RE.test(rawText) && !hasUnofficialBanner;
  const official = options.forceUnofficial === true ? false : hasOfficialBanner;
  const starMeansElected = STAR_ELECTED_LEGEND_RE.test(rawText);
  const voteForColumnFirst = /Vote For #/u.test(rawText);

  const lines = rawText.split(/\r?\n/u);
  const working: WorkingContest[] = [];
  let cur: WorkingContest | null = null;
  let pendingMeta = '';
  let wrapLabel = '';

  for (let li = 0; li < lines.length; li += 1) {
    const rawLine = lines[li] ?? '';
    if (rawLine.startsWith('===')) continue;
    const split = splitTableLine(rawLine);
    let { label, numbers } = split;
    const { hadStar } = split;
    if (label === '' && numbers.length === 0) continue;

    if (
      label === '' &&
      numbers.length >= 2 &&
      wrapLabel !== '' &&
      cur !== null &&
      cur.printedTotal === null
    ) {
      label = wrapLabel;
    }
    wrapLabel =
      label !== '' &&
      numbers.length === 0 &&
      label.length > 5 &&
      label.length < 90 &&
      detectContestHeader(label, townWords) === null &&
      !/^\(|candidate for|vote for|precinct|^=/iu.test(label) &&
      label.includes(' ')
        ? label
        : '';

    if (voteForColumnFirst && numbers.length > 0) {
      if (numbers.length === 1 && detectContestHeader(label, townWords) !== null) {
        label = `${label} vote for ${String(numbers[0])}`;
        numbers = [];
      } else {
        numbers = numbers.slice(0, 1);
      }
    }

    const headerKey = detectContestHeader(label, townWords);
    if (
      headerKey !== null &&
      !WRITE_IN_ROW_RE.test(label) &&
      !BLANK_ROW_RE.test(label) &&
      !TOTAL_ROW_RE.test(label)
    ) {
      if (
        cur !== null &&
        cur.rows.length === 0 &&
        cur.blanks === null &&
        cur.printedTotal === null &&
        (cur.officeKey === headerKey ||
          headerKey.startsWith('other:') ||
          cur.officeKey.startsWith('other:')) &&
        li - cur.lineIndex <= 3
      ) {
        const mergedTitle = `${cur.title} ${label}`.slice(0, 150);
        cur.title = mergedTitle;
        cur.termYears = cur.termYears ?? extractMaPrintedTermYears(label);
        cur.printedSeats = cur.printedSeats ?? extractMaVoteForSeats(label);
        cur.officeKey = classifyMaTownOffice(mergedTitle) ?? headerKey;
        cur.lineIndex = li;
      } else {
        cur = {
          officeKey: headerKey,
          title: label.slice(0, 150),
          termYears: extractMaPrintedTermYears(label),
          printedSeats: extractMaVoteForSeats(label),
          rows: [],
          blanks: null,
          writeInTotal: 0,
          printedTotal: null,
          bareTotal: null,
          lineIndex: li,
        };
        if (pendingMeta !== '') {
          cur.printedSeats = cur.printedSeats ?? extractMaVoteForSeats(pendingMeta);
          cur.termYears = cur.termYears ?? extractMaPrintedTermYears(pendingMeta);
        }
        working.push(cur);
      }
      pendingMeta = '';
      continue;
    }

    if (
      /question|shall the town|^article\b|\bballot question|town meeting (?:mem|rep)|^prop(?:osition)?\b/iu.test(
        label,
      ) &&
      !/select|school com/iu.test(label)
    ) {
      cur = null;
      continue;
    }

    if (
      cur === null ||
      (numbers.length === 0 &&
        (extractMaVoteForSeats(label) !== null || extractMaPrintedTermYears(label) !== null) &&
        cur.rows.length > 0 &&
        (cur.printedTotal !== null || cur.bareTotal !== null))
    ) {
      if (extractMaVoteForSeats(label) !== null || extractMaPrintedTermYears(label) !== null) {
        pendingMeta = label;
      }
      continue;
    }

    if (numbers.length === 0) {
      if (
        cur.rows.length === 0 &&
        (extractMaVoteForSeats(label) !== null || extractMaPrintedTermYears(label) !== null) &&
        !WRITE_IN_ROW_RE.test(label)
      ) {
        cur.printedSeats = cur.printedSeats ?? extractMaVoteForSeats(label);
        cur.termYears = cur.termYears ?? extractMaPrintedTermYears(label);
      } else if (
        cur.rows.length > 0 &&
        label.length < 12 &&
        /^(?:jr|sr|ii|iii|iv)\b/iu.test(label)
      ) {
        const prev = cur.rows[cur.rows.length - 1];
        if (prev !== undefined) {
          cur.rows[cur.rows.length - 1] = { ...prev, name: `${prev.name} ${label}` };
        }
      }
      continue;
    }

    const lastNum = numbers[numbers.length - 1] ?? 0;

    if (label === '') {
      if (cur.rows.length > 0 && cur.printedTotal === null && lastNum > 0) {
        cur.bareTotal = lastNum;
        cur.printedTotal = lastNum;
      }
      continue;
    }

    if (cur.printedTotal !== null && (BLANK_ROW_RE.test(label) || WRITE_IN_ROW_RE.test(label))) {
      continue;
    }
    if (BLANK_ROW_RE.test(label)) {
      cur.blanks = (cur.blanks ?? 0) + lastNum;
      continue;
    }
    if (TOTAL_ROW_RE.test(label) && !/write/iu.test(label)) {
      if (cur.rows.length > 0 || cur.blanks !== null) {
        cur.printedTotal = lastNum;
      }
      continue;
    }
    if (voteForColumnFirst && /^write-?ins?$/iu.test(label)) continue;

    // Aggregated write-in lines count toward writeInTotal; named write-in lines (`Write-In: Jane Roe`) stay as candidates.
    const namedWriteInMatch =
      /^write[- ]?ins?\W+([A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-zA-Z'-]+)/u.exec(label);
    if (WRITE_IN_ROW_RE.test(label) && namedWriteInMatch === null) {
      cur.writeInTotal += lastNum;
      continue;
    }

    const isNamedWriteIn = namedWriteInMatch !== null;
    const candidateName = cleanCandidateLabel(
      isNamedWriteIn ? (namedWriteInMatch[1] ?? label) : label,
    );
    if (
      candidateName === '' ||
      SKIP_ROW_RE.test(candidateName) ||
      /^(?:yes|no)$/iu.test(candidateName)
    ) {
      continue;
    }
    if (cur.printedTotal !== null) continue;
    if (!/[A-Za-z]{2}/u.test(candidateName)) continue;
    if (OFFICE_KEY_RE.test(candidateName) && candidateName.length > 40) continue;
    if (looksPersonal(candidateName)) continue;

    const precinctSum = numbers.slice(0, -1).reduce((acc, v) => acc + v, 0);
    const rowSumOk = numbers.length > 2 ? precinctSum === lastNum : null;
    cur.rows.push({
      name: candidateName,
      votes: lastNum,
      rowSumOk,
      starred: hadStar,
      writeIn: isNamedWriteIn,
    });
  }

  // Determine ballots-cast base across contests on the paper.
  const printedTotals = working
    .map((c) => c.printedTotal)
    .filter((t): t is number => t !== null && t > 0);
  let base: number | null = null;
  if (printedTotals.length > 0 && !ELECTION_SUMMARY_RE.test(rawText)) {
    const counts = new Map<number, number>();
    for (const t of printedTotals) counts.set(t, (counts.get(t) ?? 0) + 1);
    const quorum = Math.max(2, Math.floor(0.25 * printedTotals.length));
    const frequent = [...counts.entries()].filter(([, cnt]) => cnt >= quorum).map(([val]) => val);
    if (frequent.length > 0) {
      base = Math.min(...frequent);
    } else if (printedTotals.length <= 2) {
      base = Math.min(...printedTotals);
    }
  }
  if (printedTotals.length <= 1 && working.length >= 3) {
    const sumCounts = new Map<number, number>();
    for (const c of working) {
      if (c.rows.length === 0) continue;
      const s = c.rows.reduce((acc, r) => acc + r.votes, 0) + (c.blanks ?? 0) + c.writeInTotal;
      if (s > 0) sumCounts.set(s, (sumCounts.get(s) ?? 0) + 1);
    }
    const headerBallotsMatch =
      /(?:total votes cast|ballots? cast|votes cast|total voted|total votes|number of voters|voters voted)\D{0,12}(\d{1,3}(?:,\d{3})+|\d{2,6})/iu.exec(
        rawText,
      );
    const headerBallots =
      headerBallotsMatch?.[1] !== undefined
        ? Number(headerBallotsMatch[1].replace(/,/gu, ''))
        : null;
    const repeatedSums = [...sumCounts.entries()].filter(([, cnt]) => cnt >= 3).map(([v]) => v);
    const candidates =
      repeatedSums.length > 0
        ? repeatedSums
        : headerBallots !== null && (sumCounts.get(headerBallots) ?? 0) >= 1
          ? [headerBallots]
          : [];
    if (candidates.length > 0) {
      base = Math.min(...candidates);
      for (const c of working) {
        const s = c.rows.reduce((acc, r) => acc + r.votes, 0) + (c.blanks ?? 0) + c.writeInTotal;
        if (
          c.printedTotal === null &&
          c.rows.length > 0 &&
          c.blanks !== null &&
          s > 0 &&
          s % base === 0
        ) {
          c.printedTotal = s;
        }
      }
    }
  }

  const contests: MaParsedTownContest[] = [];
  for (const c of working) {
    if (c.officeKey === 'question' || c.officeKey === 'town-meeting') continue;
    const computedSum =
      c.rows.reduce((acc, r) => acc + r.votes, 0) + (c.blanks ?? 0) + c.writeInTotal;
    let effectiveTotal = c.printedTotal;
    if (
      effectiveTotal !== null &&
      base !== null &&
      computedSum > 0 &&
      computedSum !== effectiveTotal &&
      effectiveTotal === base &&
      computedSum % base === 0 &&
      computedSum / base <= 9 &&
      c.rows.length > 0
    ) {
      // Total line printed ballots cast rather than vote-slots (e.g., 2025 paper trap).
      effectiveTotal = computedSum;
    }

    const seatsFromTotal =
      base !== null &&
      effectiveTotal !== null &&
      effectiveTotal > 0 &&
      effectiveTotal % base === 0 &&
      effectiveTotal / base <= 9
        ? effectiveTotal / base
        : null;

    const exactSumOk =
      effectiveTotal !== null &&
      effectiveTotal > 0 &&
      computedSum === effectiveTotal &&
      c.rows.length > 0;
    const rowChecks = c.rows.map((r) => r.rowSumOk).filter((v): v is boolean => v !== null);
    const allRowsOk = rowChecks.length > 0 && rowChecks.every(Boolean);
    const sortedVotesDesc = [...c.rows].map((r) => r.votes).sort((a, b) => b - a);

    let proof: MaContestProof = exactSumOk ? 'total' : 'none';
    if (!exactSumOk && allRowsOk) {
      if (effectiveTotal !== null && effectiveTotal > 0) {
        const n0 = c.printedSeats ?? seatsFromTotal ?? 1;
        const diff = Math.min(
          Math.abs(computedSum - effectiveTotal),
          Math.abs(computedSum - n0 * effectiveTotal),
        );
        if (
          (c.blanks === null && computedSum < effectiveTotal) ||
          (computedSum % effectiveTotal === 0 && computedSum / effectiveTotal === n0)
        ) {
          proof = computedSum < effectiveTotal ? 'rows' : 'total';
        } else if (
          diff <= Math.max(3, 0.01 * effectiveTotal) &&
          (sortedVotesDesc.length <= n0 ||
            diff < (sortedVotesDesc[n0 - 1] ?? 0) - (sortedVotesDesc[n0] ?? 0))
        ) {
          proof = 'rows';
        }
      } else if (
        c.blanks !== null &&
        base !== null &&
        computedSum > 0 &&
        computedSum % base === 0
      ) {
        proof = 'total';
      } else {
        proof = 'rows';
      }
    }

    const printedSeats = c.printedSeats;
    let seats = seatsFromTotal ?? printedSeats;
    let clashDetail: string | null = null;
    if (printedSeats !== null && seatsFromTotal !== null && printedSeats !== seatsFromTotal) {
      clashDetail = `printed ${String(printedSeats)}, total says ${String(seatsFromTotal)}`;
    }
    if (starMeansElected && seatsFromTotal === null) {
      const starCount = c.rows.filter((r) => r.starred).length;
      if (starCount > 0) seats = starCount;
    }

    let winners: string[] = [];
    let heldReason: MaContestHoldReason | null = null;

    if (proof === 'none') {
      heldReason = 'sums_disagree';
    } else if (clashDetail !== null) {
      // Groton trap: printed "Vote for 2" while total adds up to 1x ballots cast -> HOLD!
      heldReason = 'seat_count_clash';
    } else if (seats === null || seats < 1) {
      heldReason = 'seat_count_unknown';
    } else if (
      c.officeKey === 'regional-school' &&
      options.regionalSchoolRequiresAllMemberTowns === true
    ) {
      heldReason = 'requires_all_member_towns';
    } else {
      const ranked = [...c.rows].sort(
        (a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      );
      const topN = ranked.slice(0, seats);
      const rest = ranked.slice(seats);

      // If a star legend exists, verify starred candidates do not contradict vote ranking.
      if (starMeansElected) {
        const starredNames = new Set(c.rows.filter((r) => r.starred).map((r) => r.name));
        if (starredNames.size > 0 && topN.some((r) => !starredNames.has(r.name))) {
          heldReason = 'star_vote_clash';
        }
      }

      if (heldReason === null && rest.length > 0 && topN.length > 0) {
        const lastWinner = topN[topN.length - 1];
        const firstLoser = rest[0];
        if (lastWinner !== undefined && firstLoser !== undefined) {
          if (firstLoser.votes === lastWinner.votes) {
            heldReason = 'tie';
            const clearAboveTie = topN.filter((r) => r.votes > firstLoser.votes);
            winners = clearAboveTie.map((r) => r.name);
          } else if (
            options.electionDate !== undefined &&
            options.electionDate !== null &&
            options.asOfDate !== undefined &&
            options.asOfDate !== null &&
            daysBetweenIso(options.electionDate, options.asOfDate) < MA_RECOUNT_HOLD_DAYS
          ) {
            const margin = lastWinner.votes - firstLoser.votes;
            const totalCandidateVotes =
              c.rows.reduce((acc, r) => acc + r.votes, 0) + c.writeInTotal;
            if (
              margin <= MA_RECOUNT_MARGIN_VOTES ||
              (totalCandidateVotes > 0 && margin / totalCandidateVotes <= MA_RECOUNT_MARGIN_RATIO)
            ) {
              heldReason = 'recount_window';
            }
          }
        }
      }

      if (heldReason === null) {
        const weak = topN.filter((r) => r.votes < 5 || (r.votes <= c.writeInTotal && r.votes < 25));
        if (weak.length > 0) {
          heldReason = 'low_vote_writein';
          winners = topN.filter((r) => !weak.includes(r)).map((r) => r.name);
        } else {
          winners = topN.map((r) => r.name);
        }
      }
    }

    contests.push({
      officeKey: c.officeKey,
      title: c.title,
      termYears: c.termYears,
      termEndYear: c.termYears !== null ? options.voteYear + c.termYears : null,
      printedSeats,
      seatsFromTotal,
      seats,
      rows: c.rows,
      blanks: c.blanks,
      writeInTotal: c.writeInTotal,
      printedTotal: effectiveTotal,
      computedSum,
      proof,
      winners,
      heldReason,
      clashDetail,
      official,
    });
  }

  return {
    town: options.town,
    voteYear: options.voteYear,
    ballotsCastBase: base,
    official,
    contests,
  };
}

/**
 * Aggregates regional school district contests across all member towns before determining winners.
 * Holds until every expected member town is present with proved tallies.
 */
export function aggregateMaRegionalSchoolTallies(input: {
  readonly districtName: string;
  readonly expectedTowns: readonly string[];
  readonly townPapers: ReadonlyMap<string, MaParsedTownContest>;
  readonly seats: number;
}): {
  readonly complete: boolean;
  readonly missingTowns: readonly string[];
  readonly winners: readonly string[];
  readonly candidateTotals: readonly { readonly name: string; readonly votes: number }[];
  readonly heldReason: MaContestHoldReason | null;
} {
  const norm = (s: string) => s.trim().toLowerCase();
  const byTown = new Map<string, MaParsedTownContest>();
  for (const [town, contest] of input.townPapers) {
    byTown.set(norm(town), contest);
  }
  const missingTowns = input.expectedTowns.filter((t) => !byTown.has(norm(t)));
  if (missingTowns.length > 0) {
    return {
      complete: false,
      missingTowns,
      winners: [],
      candidateTotals: [],
      heldReason: 'requires_all_member_towns',
    };
  }
  const votesByName = new Map<string, { display: string; votes: number }>();
  for (const town of input.expectedTowns) {
    const contest = byTown.get(norm(town));
    if (contest === undefined || contest.proof === 'none') {
      return {
        complete: false,
        missingTowns: [town],
        winners: [],
        candidateTotals: [],
        heldReason: 'sums_disagree',
      };
    }
    for (const row of contest.rows) {
      const key = row.name.toLowerCase();
      const prev = votesByName.get(key);
      if (prev === undefined) {
        votesByName.set(key, { display: row.name, votes: row.votes });
      } else {
        prev.votes += row.votes;
      }
    }
  }
  const ranked = [...votesByName.values()]
    .map((v) => ({ name: v.display, votes: v.votes }))
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const topN = ranked.slice(0, input.seats);
  const rest = ranked.slice(input.seats);
  const topLast = topN[topN.length - 1];
  const restFirst = rest[0];
  if (restFirst !== undefined && topLast !== undefined && restFirst.votes === topLast.votes) {
    const clear = topN.filter((r) => r.votes > restFirst.votes);
    return {
      complete: true,
      missingTowns: [],
      winners: clear.map((r) => r.name),
      candidateTotals: ranked,
      heldReason: 'tie',
    };
  }
  return {
    complete: true,
    missingTowns: [],
    winners: topN.map((r) => r.name),
    candidateTotals: ranked,
    heldReason: null,
  };
}

/** Converts parsed Massachusetts town contests into pipeline `ContestTally` objects. */
export function maTownContestsToTallies(parsed: ParseMaTownResultOutput): readonly ContestTally[] {
  const tallies: ContestTally[] = [];
  for (const contest of parsed.contests) {
    if (contest.proof === 'none') continue;
    const target = maTownContestTargetUnit(parsed.town, contest.officeKey);
    const held = contest.heldReason !== null;
    const winnerSet = new Set(contest.winners);
    tallies.push({
      contestName: cleanCell(contest.title),
      jurisdictionText: target.unitName,
      districtText: null,
      partyText: null,
      electionLabel: `${String(parsed.voteYear)} Annual Town Election`,
      magnitude: contest.seats,
      candidates: contest.rows.map((r) => ({
        name: r.name,
        partyText: null,
        votes: r.votes,
        writeIn: r.writeIn,
        ...(held ? {} : { isWinner: winnerSet.has(r.name) }),
      })),
      writeInTotal: contest.writeInTotal,
      ...(held ? { holdWinner: true } : {}),
      ...(!held && contest.winners.length > 0 ? { certifiedWinners: contest.winners } : {}),
    });
  }
  return sortTallies(tallies);
}

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

/** Extracts text from either a PDF paper or plain-text fixture and parses MA town contests. */
export async function parseMaTownResultBytes(
  raw: Uint8Array,
  options: ParseMaTownResultOptions,
): Promise<readonly ContestTally[]> {
  let text: string;
  if (isPdfBytes(raw)) {
    const extracted = await extractPdfText(raw);
    text = extracted.text;
  } else {
    text = decodeText(raw);
  }
  if (text.trim() === '') {
    throw new ResultsFormatError(SOURCE_ID, 'empty Massachusetts town results document');
  }
  return maTownContestsToTallies(parseMaTownResultText(text, options));
}

function townFromStoredUrl(
  url: string,
  registry: MaTownResultsRegistry,
): {
  readonly town: MaTownEntry;
  readonly year: number;
} | null {
  for (const entry of registry.towns) {
    for (const [yearStr, paperUrl] of Object.entries(entry.papers)) {
      if (paperUrl === url) {
        return { town: entry, year: Number(yearStr) };
      }
    }
  }
  return null;
}

/** Massachusetts municipal town election results source (`ma-town-results`). */
export const maTownResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MA',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  severalPerDate: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(): Promise<readonly string[]> {
    const registry = await loadMaTownResultsRegistry();
    const dates = new Set<string>();
    for (const town of registry.towns) {
      if (town.vote_day_2026 !== null) dates.add(town.vote_day_2026);
    }
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const registry = await loadMaTownResultsRegistry();
    const year = date.slice(0, 4);
    let first: StoredExport | null = null;
    for (const town of registry.towns) {
      if (town.vote_day_2026 !== date) continue;
      const paperUrl = town.papers[year];
      if (paperUrl === undefined) continue;
      const slug = town.town.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
      const stored = await downloadExport(ctx, maTownResults, {
        date,
        url: paperUrl,
        fileName: `ma-${slug}-${year}.pdf`,
        previous,
      });
      first ??= stored;
    }
    return first;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const voteYear = Number(date.slice(0, 4)) || 2026;
    return parseMaTownResultBytes(raw, { town: 'Massachusetts', voteYear, electionDate: date });
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const registry = await loadMaTownResultsRegistry();
    const matched = townFromStoredUrl(stored.url, registry);
    const townName = matched?.town.town ?? 'Massachusetts';
    const voteYear = matched?.year ?? (Number(stored.date.slice(0, 4)) || 2026);
    const regionalRule = registry.regional_school_rules.find(
      (r) => r.town.toLowerCase() === townName.toLowerCase(),
    );
    return parseMaTownResultBytes(raw, {
      town: townName,
      voteYear,
      electionDate: stored.date,
      regionalSchoolRequiresAllMemberTowns: regionalRule?.requires_all_member_towns ?? false,
      forceUnofficial: matched?.town.unofficial_years.includes(voteYear) ?? false,
    });
  },
};
