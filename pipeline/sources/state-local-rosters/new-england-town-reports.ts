// New Hampshire, Vermont, and Maine annual town reports & spring town-meeting result reader:
// 1. Loads and validates the 385-town annual report registry (`data/new-england-town-reports.yaml`)
//    including 189 nightly watch list pages active from January 15 and verified town-meeting
//    election-evening result feeds.
// 2. Parses town-report officer pages using column splitting, strict heading open/close boundaries
//    (every non-target committee heading closes the active office block so e.g. a recycling
//    committee treasurer is never read as Town Treasurer), spaced-letter heading rejection
//    (`B O A R D`), suffix preservation (`Sr.`, `Jr.`, `II`, `III`), mandatory term-end years
//    (last year in the line = term end), appointed/resigned/mid-year exclusion, and holding
//    ambiguous single-seat offices with two holders.
// 3. Enforces March-June town-meeting turnover guards:
//    - Terms ending in 2028 or later publish immediately.
//    - Terms ending in the current/vote year receive the town's vote day as `termEnd`
//      (Vermont: first Tuesday in March, e.g. 2027-03-02; New Hampshire: second Tuesday in March,
//      e.g. 2027-03-09; Maine: town meeting date in March-June, conservatively March 1 when the
//      exact day is unknown).
//    - Any holder whose term has ended (`termEnd <= today`) is NEVER published.
// 4. Supports nightly Jan 15+ edition discovery across the 189 list pages and election-evening
//    town result parsing + merging to replace expiring seats on vote night.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { stripInlinePii } from '../audit-rosters/officer-page-extract.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const NEW_ENGLAND_TOWN_REPORTS_FILE = 'data/new-england-town-reports.yaml';
export const SOURCE_IDS = ['nh-town-reports', 'vt-town-reports', 'me-town-reports'] as const;

export type NewEnglandReportState = 'NH' | 'VT' | 'ME';

const MAX_REPORT_BYTES = 25_000_000;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

function makeSource(
  key: (typeof SOURCE_IDS)[number],
  state: NewEnglandReportState,
  stateName: string,
  url: string,
): DirectorySource {
  return {
    key,
    state,
    name: `${stateName} Municipal Annual Town Reports`,
    publisher: `${stateName} Towns and Municipalities`,
    url,
    hosts: [],
    form: 'pdf',
    cadence: 'daily',
    terms: {
      decision: 'allow',
      url: null,
      sentence: `Public annual municipal town reports and town-meeting election results published on ${stateName} municipal websites, fetched in memory respecting robots.txt and denied hosts.`,
      readOn: '2026-12-29',
    },
    fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'selection', 'asOf'],
    notes:
      'Reads verified municipal town reports with strict heading open/close rules, mandatory term-end years, March-June town-meeting turnover guards, and nightly January 15+ list-page refresh.',
  };
}

export const NH_TOWN_REPORTS: DirectorySource = makeSource(
  'nh-town-reports',
  'NH',
  'New Hampshire',
  'https://www.nh.gov/municipal/',
);

export const VT_TOWN_REPORTS: DirectorySource = makeSource(
  'vt-town-reports',
  'VT',
  'Vermont',
  'https://www.vermont.gov/towns',
);

export const ME_TOWN_REPORTS: DirectorySource = makeSource(
  'me-town-reports',
  'ME',
  'Maine',
  'https://www.maine.gov/portal/government/municipal.html',
);

// --- Registry Schema & Loader --------------------------------------------------------------------

const HttpUrlSchema = z
  .url()
  .refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'must be http(s) URL');

const NewEnglandTownReportEntrySchema = z
  .object({
    state: z.enum(['ME', 'NH', 'VT']),
    town: z.string().min(1),
    census_key: z.string().regex(/^census:\d+$/u),
    report_url: HttpUrlSchema.nullable(),
    list_page_url: HttpUrlSchema.nullable(),
    edition: z.string().nullable(),
    pages: z.number().int().positive().nullable(),
    format: z.string().nullable(),
    officer_pages: z.array(z.number().int().positive()),
    layout: z.string().nullable(),
  })
  .strict();

const NewEnglandElectionEveningEntrySchema = z
  .object({
    state: z.enum(['ME', 'NH', 'VT']),
    town: z.string().min(1),
    result_url: HttpUrlSchema,
    vote_day: z.string().nullable(),
    form: z.string().nullable(),
  })
  .strict();

const NewEnglandTownReportsRegistrySchema = z
  .object({
    schema_version: z.literal(1),
    states: z.array(z.enum(['ME', 'NH', 'VT'])).min(1),
    watch_window_start_mmdd: z.string().regex(/^\d{2}-\d{2}$/u),
    watch_window_end_mmdd: z.string().regex(/^\d{2}-\d{2}$/u),
    reports: z.array(NewEnglandTownReportEntrySchema).min(1),
    election_evening_results: z.array(NewEnglandElectionEveningEntrySchema),
  })
  .strict();

export type NewEnglandTownReportEntry = z.infer<typeof NewEnglandTownReportEntrySchema>;
export type NewEnglandElectionEveningEntry = z.infer<typeof NewEnglandElectionEveningEntrySchema>;
export type NewEnglandTownReportsRegistry = z.infer<typeof NewEnglandTownReportsRegistrySchema>;

/** Loads and validates `data/new-england-town-reports.yaml`. */
export async function loadNewEnglandTownReportsRegistry(
  filePath: string = join(repoRoot(), NEW_ENGLAND_TOWN_REPORTS_FILE),
): Promise<NewEnglandTownReportsRegistry> {
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, filePath, NewEnglandTownReportsRegistrySchema);
}

// --- Town-Meeting Turnover Dates & Nightly Watch Window ------------------------------------------

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Nth Tuesday of March (1-indexed: 1 = VT Town Meeting Day, 2 = NH Town Meeting Day). */
export function nthTuesdayOfMarch(year: number, nth: 1 | 2): string {
  const march1Weekday = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const firstTuesday = 1 + ((2 - march1Weekday + 7) % 7);
  const day = firstTuesday + (nth - 1) * 7;
  return `${String(year)}-03-${pad2(day)}`;
}

/**
 * Computes the exact `termEnd` ISO date (`YYYY-MM-DD`) for an officer whose town report prints
 * term-end year `endYear`:
 * - Vermont: Town Meeting Day (first Tuesday in March, e.g. `2027-03-02`, 17 V.S.A. § 2640).
 * - New Hampshire: Town Meeting Day (second Tuesday in March, e.g. `2027-03-09`, RSA 39:1).
 * - Maine: Town's specific March-June meeting date when known (`townVoteMonthDay` as `MM-DD`
 *   in `03-01`..`06-30`), or conservative `YYYY-03-01` when unknown so no departed officer lingers.
 */
export function newEnglandTownTermEnd(
  state: NewEnglandReportState,
  endYear: number,
  townVoteMonthDay?: string | null,
): string | null {
  if (!Number.isInteger(endYear) || endYear < 2000 || endYear > 2050) return null;
  if (
    townVoteMonthDay !== undefined &&
    townVoteMonthDay !== null &&
    /^(?:0[3-6])-(?:0[1-9]|[12]\d|3[01])$/u.test(townVoteMonthDay)
  ) {
    return `${String(endYear)}-${townVoteMonthDay}`;
  }
  if (state === 'VT') return nthTuesdayOfMarch(endYear, 1);
  if (state === 'NH') return nthTuesdayOfMarch(endYear, 2);
  // Maine towns meet between March and June; when exact town vote day is unknown, use March 1
  // so no officer whose term ends that spring is displayed past the opening of Maine meeting season.
  return `${String(endYear)}-03-01`;
}

/**
 * True when an officer's term is still active on `today` (`YYYY-MM-DD`).
 * A name whose term has ended (`termEnd <= today`) is NEVER published.
 */
export function isNewEnglandTermActive(termEnd: string | null, today: string): boolean {
  if (termEnd === null) return false;
  return termEnd > today;
}

/**
 * True when the nightly town-report watch across the 189 verified list pages is active
 * (January 15 through June 30 each year).
 */
export function isNewEnglandReportWatchActive(today: string): boolean {
  const mmdd = today.slice(5, 10);
  return mmdd >= '01-15' && mmdd <= '06-30';
}

const REPORT_LINK_CUE_RE = /\b(?:annual|town)\s+report\b|town[-_ ]?report|annual[-_ ]?report/iu;

/**
 * Scans a town's annual-report list page HTML for newly published report PDF links carrying an
 * edition year newer than `currentEditionYear`.
 */
export function extractNewerTownReportLinks(
  html: string,
  listPageUrl: string,
  currentEditionYear: number,
): readonly { readonly url: string; readonly year: number; readonly label: string }[] {
  const $ = load(html);
  const found = new Map<string, { url: string; year: number; label: string }>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (
      href === '' ||
      href.startsWith('#') ||
      href.startsWith('mailto:') ||
      href.startsWith('javascript:')
    ) {
      return;
    }
    const label = words($(el).text());
    const combined = `${label} ${href}`;
    if (!REPORT_LINK_CUE_RE.test(combined) && !/\.pdf(?:\?|$)/iu.test(href)) return;
    const years = [...combined.matchAll(/\b(20[2-3]\d)\b/gu)].map((m) => Number(m[1]));
    const maxYear = years.length > 0 ? Math.max(...years) : null;
    if (maxYear === null || maxYear <= currentEditionYear) return;
    let resolved: string;
    try {
      resolved = new URL(href, listPageUrl).toString();
    } catch {
      return;
    }
    if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) return;
    if (!found.has(resolved)) {
      found.set(resolved, { url: resolved, year: maxYear, label: label || href });
    }
  });
  return [...found.values()].sort((a, b) => b.year - a.year || (a.url < b.url ? -1 : 1));
}

// --- Officer Page Parser (Ported from reader-model.py.txt) ---------------------------------------

export type NewEnglandOfficeKey =
  | 'supervisor-checklist'
  | 'trust-trustee'
  | 'public-funds'
  | 'cemetery'
  | 'library-trustee'
  | 'justice-of-the-peace'
  | 'school'
  | 'school-officer'
  | 'budget-committee'
  | 'planning-board'
  | 'board-of-health'
  | 'select-board'
  | 'assessor'
  | 'auditor'
  | 'lister'
  | 'town-clerk'
  | 'tax-collector'
  | 'delinquent-tax-collector'
  | 'treasurer'
  | 'moderator'
  | 'constable'
  | 'grand-juror'
  | 'town-agent'
  | 'road'
  | 'fire-ward'
  | 'water-sewer'
  | 'tree-warden';

const OFFICE_PATTERNS: readonly (readonly [NewEnglandOfficeKey, RegExp])[] = [
  [
    'supervisor-checklist',
    /supervisors?\W+(?:of\W+)?(?:the\W+)?(?:voter\W+)?check\s?-?list|check\s?-?list\W+supervisors?|supervisors? of checklist/iu,
  ],
  [
    'trust-trustee',
    /trustees?\W+(?:of|for)?\W*(?:the\W+)?(?:town\W+)?trust\W*(?:and capital )?\W*funds?|trust\W+funds?\W+trustees?|trustees? of (?:the )?trusts?\b|trustees? of trust/iu,
  ],
  ['public-funds', /public (?:funds?|money)/iu],
  [
    'cemetery',
    /cemeter(?:y|ies)(?: \w+)? (?:trustee|commission|board)|trustees? of (?:the )?(?:\w+ )?cemeter|cemetery/iu,
  ],
  [
    'library-trustee',
    /librar(?:y|ies)\W+(?:board of )?(?:\w+ )?trustee|trustees? of (?:the )?(?:\w+ ){0,4}librar|library (?:board|directors)|librar\w+ (?:trustee|commissioner)|friends?.{0,5}library trust/iu,
  ],
  ['justice-of-the-peace', /justices? of the peace/iu],
  [
    'school',
    /\b(?:[A-Z]\.?\s?){1,6}U\.?\s?(?:H\.?\s?)?S\.?\s?D?\.? (?:board|directors?)|school (?:board|directors?|committee|district (?:board|directors|officers))|(?:board of )?school directors|\b(?:rsu|msad|sad|aos|usd|uusd|umhs|mums)\b|\bm?\.?(?:r\.s\.u|s\.a\.d)\.? ?#? ?\d|high school (?:trustee|director|board)|\bcsd\b|school district|unified.{0,25}(?:board|directors)/iu,
  ],
  ['budget-committee', /budget (?:advisory )?(?:committee|comm)|advisory budget/iu],
  ['planning-board', /planning (?:board|comm)/iu],
  ['board-of-health', /board of health/iu],
  [
    'select-board',
    /select\s?-?\W?(?:board|m[ae]n|persons?|people|wom[ae]n)\b|board of select|overseers? of the poor|municipal officers|board of (?:listers and )?selectm/iu,
  ],
  ['assessor', /(?:board of )?assessors?\b/iu],
  ['auditor', /\bauditors?\b/iu],
  ['lister', /\blisters\b|^\W*(?:town |board of )?lister\b/iu],
  ['town-clerk', /town clerk|clerk\W+(?:and|&|\/)|^clerk\b|clerk\//iu],
  ['tax-collector', /(?:tax )?collector/iu],
  ['treasurer', /\btreasurer\b/iu],
  ['moderator', /\bmoderator\b/iu],
  ['constable', /\bconstables?\b/iu],
  ['grand-juror', /grand jur/iu],
  ['town-agent', /town agent|agent to (?:prosecute|deed|convey)|prosecute and defend/iu],
  ['road', /road (?:agent|commissioner)|highway commissioner/iu],
  ['fire-ward', /fire\s?wards?\b|fire commissioner|fire district|prudential/iu],
  [
    'water-sewer',
    /(?:water|sewer|sanitary|light|village|precinct).{0,20}(?:commission|trustee|district|board)/iu,
  ],
  ['tree-warden', /tree warden/iu],
];

const OFFICE_DISPLAY_TITLE: Readonly<Record<NewEnglandOfficeKey, string>> = {
  'supervisor-checklist': 'Supervisor of the Checklist',
  'trust-trustee': 'Trustee of Trust Funds',
  'public-funds': 'Trustee of Public Funds',
  cemetery: 'Cemetery Trustee',
  'library-trustee': 'Library Trustee',
  'justice-of-the-peace': 'Justice of the Peace',
  school: 'School Board',
  'school-officer': 'School District Officer',
  'budget-committee': 'Budget Committee',
  'planning-board': 'Planning Board',
  'board-of-health': 'Board of Health',
  'select-board': 'Select Board',
  assessor: 'Board of Assessors',
  auditor: 'Town Auditor',
  lister: 'Town Lister',
  'town-clerk': 'Town Clerk',
  'tax-collector': 'Tax Collector',
  'delinquent-tax-collector': 'Collector of Delinquent Taxes',
  treasurer: 'Town Treasurer',
  moderator: 'Town Moderator',
  constable: 'Constable',
  'grand-juror': 'Town Grand Juror',
  'town-agent': 'Town Agent',
  road: 'Road Commissioner',
  'fire-ward': 'Fire Ward',
  'water-sewer': 'Water and Sewer Commissioner',
  'tree-warden': 'Tree Warden',
};

const SINGLE_SEAT_OFFICES: ReadonlySet<NewEnglandOfficeKey> = new Set([
  'moderator',
  'town-clerk',
  'treasurer',
  'tax-collector',
  'delinquent-tax-collector',
  'road',
  'tree-warden',
]);

const OFFICE_CAPS: Readonly<Partial<Record<NewEnglandOfficeKey, number>>> = {
  'select-board': 5,
  moderator: 1,
  'town-clerk': 1,
  treasurer: 1,
  'tax-collector': 1,
  'delinquent-tax-collector': 1,
  'supervisor-checklist': 3,
  'trust-trustee': 5,
  lister: 5,
  auditor: 5,
  constable: 3,
  'justice-of-the-peace': 15,
  'library-trustee': 15,
  cemetery: 7,
  'budget-committee': 15,
  'planning-board': 9,
  assessor: 5,
  school: 15,
  'public-funds': 3,
  'grand-juror': 3,
  'town-agent': 2,
  road: 1,
};

/** Non-target committee/department headings that CLOSE the active office block. */
const OTHER_HEADING_RE =
  /recycling|scholarship|conservation|zoning|appeals|council on aging|recreation|historic|cultural|energy|assistant|deputy|ass'?t|administrator|manager|counsel|animal|building|code enf|health officer|emergency|fire (?:chief|dep)|police|highway|welfare|veteran|ballot|inspector|registrar|harbor|librarian|library director|sexton|surveyor|fence|weigher|solid waste|transfer|regional|representative|senator|congress|governor|legislat|capital|ad hoc|personnel|open space|economic|cable|technology|agricultur|town report|secretary|bookkeep|accountant|principal|superintendent|celebrat|memorial day|development review|poundkeeper|warden|director|coordinator|commission\b|committee\b|department|office hours|ambulance|rescue|old home|broadband|trail|forest|memorial|parks?\b|beach|pool|lake|dump|landfill|custodian|janitor|liaison|council|hazard|heritage|community|housing|ethics|charter|facilit|rail|bridge|dam\b|service|state of|county|federal|u\.?s\.? /iu;

const STOP_LINE_RE =
  /\b(?:alternate|alt|deputy|assistant|asst|ex.?officio|rep|represent\w*|liaison|resign\w*|retired|deceased|passed|died|vacan\w*|vacated|staff|sexton|student|moved|outgoing|former|stepped down|declined|did not run)\b/iu;

const APPOINTED_LINE_RE =
  /\b(?:appointed|appointment (?:term )?(?:expires|ends)|appt|app\.|\(a\)|appointee|interim|acting|to fill)\b/iu;

const PARTIAL_YEAR_RANGE_RE =
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\.?\s*[-\u2013\u2014/]\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\.?\b/iu;

const SPACED_LETTERS_RE = /^(?:[A-Z]\s+){3,}[A-Z](?:\s+[A-Z]\s+[A-Z])*$/u;

const NOT_NAME_RE =
  /\b(?:police|president|recording|liaison|representative|administrator|assistant|elected|appointed|appointments|staff|employees|personnel|committee|commission|coordinator|beach|department|offices?|contents|directory|reports?|board|school|district|manager|maintenance|supervisor|supervisors|officers?|officials?|municipal|control|health|emergency|terms?|welfare|planning|zoning|trustees?|custodian|community|incorporated|town hall|town|city|village|new hampshire|vermont|maine|recycling|conservation|selectmen|selectboard|select|moderator|treasurer|clerk|collector|tax|auditors?|listers?|constables?|assessors?|checklist|vacant|vacancy|open|position|unknown|none|tbd)\b/iu;

const ROLE_PREFIX_RE =
  /^\W*(?:vice[ -]?chair(?:man|person|woman)?|co-?chair|chair(?:man|person|woman)?|secretary|member|clerk|treasurer)\s*[,:\u2013-]\s*(?=[A-Z])/iu;

const START_YEAR_ONLY_RE = /\b(?:elected|since|appointed)\W*(?:in\s+)?20\d\d\s*$/iu;

const SKIP_PAGE_RE =
  /warrant|sample ballot|to see if the|minutes of|account|balance|appropriat|expended|vital statistics|article \d/iu;

/** Recognizes target elected offices in a heading (returns empty array if non-target or sub-committee). */
export function matchNewEnglandOffices(rawHeading: string): readonly NewEnglandOfficeKey[] {
  const t = rawHeading.replace(
    /\b(?:town )?clerk (?:and|&|\/) (?:town )?treasurer/giu,
    'town clerk / treasurer',
  );
  // If heading clearly names a non-target committee (e.g. "Recycling Committee Treasurer"), close block!
  if (
    /\b(?:recycling|conservation|zoning|recreation|historic|energy|solid waste|capital|scholarship|cable|broadband|cemetery association|friends of)\b/iu.test(
      t,
    )
  ) {
    return [];
  }
  let matched = OFFICE_PATTERNS.filter(([, re]) => re.test(t)).map(([key]) => key);
  if (matched.includes('supervisor-checklist')) matched = ['supervisor-checklist'];
  if (
    matched.includes('library-trustee') ||
    matched.includes('trust-trustee') ||
    matched.includes('cemetery') ||
    matched.includes('public-funds')
  ) {
    matched = matched
      .filter(
        (x) =>
          x === 'library-trustee' ||
          x === 'trust-trustee' ||
          x === 'cemetery' ||
          x === 'public-funds',
      )
      .slice(0, 1);
  }
  if (matched.includes('school')) {
    matched = /clerk|treasurer|moderator|auditor/iu.test(t) ? ['school-officer'] : ['school'];
  }
  if (matched.includes('water-sewer') || matched.includes('fire-ward')) {
    matched = matched.filter((x) => x === 'water-sewer' || x === 'fire-ward').slice(0, 1);
  }
  if (matched.includes('tax-collector') && /delinquent/iu.test(t)) {
    matched = ['delinquent-tax-collector'];
  }
  if (matched.includes('select-board')) {
    matched = matched.filter((x) => x === 'select-board' || x === 'assessor');
  }
  if (
    /deputy|assistant|ass.?t\b|sub-?committee|advisory committee|secretary to|clerk to|clerk of the works|admin/iu.test(
      t,
    ) &&
    !matched.includes('budget-committee')
  ) {
    return [];
  }
  return matched;
}

function normalizeReportText(raw: string): string {
  return raw
    .replace(/\ufffd{2,}/gu, ' ')
    .replace(/(?<=[A-Z])\ufffd/gu, '.')
    .replace(/\ufffd/gu, ' ')
    .replace(/\b(\d{1,2})[/-](\d{1,2})[/-](2[4-9]|3\d)\b/gu, '$1/$2/20$3')
    .replace(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\.?[-/ ]'?(2[4-9]|3[0-6])\b(?![/-]?\d)/giu,
      '20$1',
    )
    .replace(/\((2[4-9]|3[0-6])\)/gu, '20$1')
    .replace(/['\u2019\u2018](2[4-9]|3[0-6])\b/gu, '20$1')
    .replace(/\bclk\b/giu, 'Clerk')
    .replace(/\btx\b/giu, 'Tax')
    .replace(/\b(20[23]\d) ?E\b/gu, '$1')
    .replace(/\b(20[23]\d) ?A\b/gu, '$1 appointed')
    .replace(/\ufb01/gu, 'fi')
    .replace(/\ufb02/gu, 'fl')
    .replace(/CommiLee/gu, 'Committee')
    .replace(/\u2019/gu, "'")
    .trim();
}

/** Extracts all 4-digit years (`2010`-`2036`) in order from a line; the last year is the term end. */
export function extractYearsFromLine(text: string): readonly number[] {
  const expanded = text.replace(/(\d{1,2}\/\d{1,2}\/)(\d\d)\b(?!\d)/gu, '$120$2');
  const full = [...expanded.matchAll(/(?<![\d.,$#-])(20(?:1\d|2\d|3[0-6]))(?!\d)/gu)].map((m) =>
    Number(m[1]),
  );
  if (full.length > 0) return full;
  return [...expanded.matchAll(/['\u2018\u2019](1\d|2\d|3[0-6])\b/gu)].map(
    (m) => 2000 + Number(m[1]),
  );
}

/**
 * Cleans and validates a candidate officer name from a town report line.
 * Rejects spaced-letter headings (`B O A R D`), non-name headings, and contact/PII strings,
 * while preserving suffixes (`Jr.`, `Sr.`, `II`, `III`, `IV`).
 */
export function parseNewEnglandOfficerName(raw: string): string | null {
  const strippedPii = stripInlinePii(raw).cleaned;
  let cleaned = strippedPii.replace(ROLE_PREFIX_RE, '');
  // Strip trailing year/term/role annotations while keeping generational suffixes intact.
  cleaned = cleaned
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(
      /\s*[,\u2013-]\s*(?:co-?chair|chair(?:man|person|woman)?|vice[ -]?chair|secretary|clerk|treasurer|member|term\s+expires?.*)$/iu,
      '',
    )
    .replace(/\s+(?:term\s+)?(?:expires?|ends?|exp\.?)\b.*$/iu, '')
    .replace(/\s+(?:20\d\d(?:\s*[-\u2013\u2014]\s*20\d\d)?)\s*$/gu, '')
    .replace(/\s+[-\u2013\u2014]\s*$/gu, '')
    .replace(/\.{2,}\s*$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (cleaned === '') return null;
  if (SPACED_LETTERS_RE.test(cleaned)) return null;
  // Also reject spaced-out words inside longer strings like "B O A R D  O F  S E L E C T M E N"
  const singleCharTokens = cleaned.split(/\s+/u).filter((tok) => /^[A-Za-z]$/u.test(tok));
  if (singleCharTokens.length >= 3) return null;

  if (NOT_NAME_RE.test(cleaned)) return null;
  if (looksPersonal(cleaned)) return null;
  if (/\d/u.test(cleaned)) return null;

  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  // Preserve Sr./Jr./II/III/IV cleanly without cutting them short.
  return parsed.full;
}

export type ReportCell = {
  readonly x0: number;
  readonly x1: number;
  readonly text: string;
};

export type ReportRow = {
  readonly y: number;
  readonly cells: readonly ReportCell[];
};

export type ReportPageInput = {
  readonly pageNumber: number;
  readonly width?: number;
  readonly rows?: readonly ReportRow[];
  readonly text?: string;
};

/**
 * Splits positioned rows of a page into two columns ONLY when a vertical gutter runs down the page
 * and both sides contain their own office headings and names. Single-column office|name|year tables
 * stay intact as one column.
 */
export function splitReportColumns(
  rows: readonly ReportRow[],
  pageWidth: number,
): readonly (readonly ReportRow[])[] {
  const allCells = rows.flatMap((r) => r.cells.map((c) => ({ y: r.y, cell: c })));
  let best: { score: number; x: number } | null = null;
  const startX = Math.floor(pageWidth * 0.3);
  const endX = Math.floor(pageWidth * 0.7);

  for (let x = startX; x <= endX; x += 4) {
    const cross = allCells.filter((item) => item.cell.x0 < x - 1 && item.cell.x1 > x + 1).length;
    if (cross > Math.max(3, 0.12 * rows.length)) continue;

    const leftCells = allCells.filter((item) => item.cell.x1 <= x + 1).map((item) => item.cell);
    const rightCells = allCells.filter((item) => item.cell.x0 >= x - 1).map((item) => item.cell);

    const countOfficeHeadings = (cells: readonly ReportCell[]) =>
      cells.filter(
        (c) =>
          matchNewEnglandOffices(c.text).length > 0 &&
          c.text.length < 60 &&
          parseNewEnglandOfficerName(c.text) === null &&
          !STOP_LINE_RE.test(c.text),
      ).length;
    const countNames = (cells: readonly ReportCell[]) =>
      cells.filter((c) => parseNewEnglandOfficerName(c.text) !== null).length;

    const lo = countOfficeHeadings(leftCells);
    let ro = countOfficeHeadings(rightCells);
    const ln = countNames(leftCells);
    const rn = countNames(rightCells);

    if (ro < 2 && cross <= 2 && lo >= 3 && ln >= 8 && rn >= 8) {
      const otherHeadings = rightCells.filter(
        (c) =>
          OTHER_HEADING_RE.test(c.text) &&
          c.text.length < 60 &&
          parseNewEnglandOfficerName(c.text) === null,
      ).length;
      const rightOwnYears = rows.filter(
        (r) =>
          r.cells.some((c) => c.x0 >= x - 1 && parseNewEnglandOfficerName(c.text) !== null) &&
          r.cells.some((c) => c.x0 >= x - 1 && extractYearsFromLine(c.text).length > 0),
      ).length;
      if (otherHeadings >= 2 && rightOwnYears >= 0.4 * rn) ro = otherHeadings;
    }

    if (Math.min(lo, ro) >= 2 && Math.min(ln, rn) >= 3) {
      const sameLineOfficeName = rows.filter(
        (r) =>
          r.cells.some((c) => c.x1 <= x + 1 && matchNewEnglandOffices(c.text).length > 0) &&
          r.cells.some((c) => c.x0 >= x - 1 && parseNewEnglandOfficerName(c.text) !== null) &&
          !r.cells.some((c) => c.x1 <= x + 1 && parseNewEnglandOfficerName(c.text) !== null),
      ).length;
      const nameYearPairs = rows.filter(
        (r) =>
          r.cells.some(
            (c) =>
              c.x1 <= x + 1 &&
              parseNewEnglandOfficerName(c.text) !== null &&
              extractYearsFromLine(c.text).length === 0,
          ) &&
          !r.cells.some((c) => c.x1 <= x + 1 && extractYearsFromLine(c.text).length > 0) &&
          r.cells.some(
            (c) =>
              c.x0 >= x - 1 &&
              extractYearsFromLine(c.text).length > 0 &&
              parseNewEnglandOfficerName(c.text) === null &&
              matchNewEnglandOffices(c.text).length === 0,
          ) &&
          !r.cells.some((c) => c.x0 >= x - 1 && parseNewEnglandOfficerName(c.text) !== null),
      ).length;
      if (nameYearPairs >= 4) continue;
      const score =
        Math.min(ln, rn) +
        Math.min(lo, ro) -
        2 * cross -
        2 * sameLineOfficeName -
        Math.abs(x - pageWidth / 2) / pageWidth;
      if (score > 0 && (best === null || score > best.score)) {
        best = { score, x };
      }
    }
  }

  if (best === null) return [rows];
  const splitX = best.x;
  const colA: ReportRow[] = [];
  const colB: ReportRow[] = [];
  for (const row of rows) {
    const a = row.cells.filter((c) => (c.x0 + c.x1) / 2 < splitX || c.x0 < splitX - 40);
    const b = row.cells.filter((c) => !a.includes(c));
    if (a.length > 0) colA.push({ y: row.y, cells: a });
    if (b.length > 0) colB.push({ y: row.y, cells: b });
  }
  return [colA, colB];
}

function textToSyntheticRows(text: string): readonly ReportRow[] {
  const lines = text.split(/\r?\n/u);
  const rows: ReportRow[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    if (rawLine.trim() === '') continue;
    const parts = rawLine.includes('\t') ? rawLine.split(/\t+/u) : rawLine.split(/\s{2,}/u);
    const cells: ReportCell[] = [];
    let cursor = 0;
    for (const part of parts) {
      const cleaned = normalizeReportText(part);
      if (cleaned === '') continue;
      const idx = rawLine.indexOf(part, cursor);
      const x0 = idx >= 0 ? idx * 6 : cursor * 6;
      const x1 = x0 + Math.max(cleaned.length * 6, 12);
      cursor = Math.max(cursor, idx + part.length);
      cells.push({ x0, x1, text: cleaned });
    }
    if (cells.length > 0) {
      rows.push({ y: i * 14, cells });
    }
  }
  return rows;
}

export type ParsedNewEnglandReportOfficer = {
  readonly page: number;
  readonly office: NewEnglandOfficeKey;
  readonly officeTitle: string;
  readonly name: string;
  readonly endYear: number;
  readonly termEnd: string;
  readonly overCap: boolean;
  readonly line: string;
};

export type ParseNewEnglandReportOptions = {
  readonly state: NewEnglandReportState;
  readonly town: string;
  readonly today: string;
  /** Optional Maine town meeting month-day (`MM-DD`, e.g. `06-09`) for exact Maine turnover. */
  readonly townVoteMonthDay?: string | null;
};

export type ParseNewEnglandReportResult = {
  readonly officers: readonly ParsedNewEnglandReportOfficer[];
  readonly droppedExpired: number;
  readonly droppedUndated: number;
  readonly droppedAppointedOrStopped: number;
  readonly heldAmbiguousSeats: number;
};

type RawCandidate = {
  readonly page: number;
  readonly office: NewEnglandOfficeKey;
  readonly name: string;
  readonly endYear: number | null;
  readonly stopped: boolean;
  readonly appointed: boolean;
  readonly partialYear: boolean;
  readonly line: string;
};

function splitMultiNameCell(text: string): readonly string[] {
  if (text.length > 120) return [text];
  const parts = text
    .split(/(?<=\b20[23]\d)\)?[\s,;\u2013-]+(?=[A-Z][a-z]+\.? [A-Z])/u)
    .map((x) => x.replace(/^[ ,;\u2013-]+|[ ,;\u2013-]+$/gu, ''))
    .filter((x) => x !== '');
  return parts.length >= 2 ? parts : [text];
}

/**
 * Parses officer pages of a New Hampshire, Vermont, or Maine annual town report.
 * Enforces column splitting, strict heading open/close, mandatory term-end years,
 * appointed/resigned/mid-year exclusion, two-name single-seat holding, and March-June
 * town-meeting turnover guards (ended terms are NEVER returned).
 */
export function parseNewEnglandTownReportPages(
  pages: readonly ReportPageInput[],
  options: ParseNewEnglandReportOptions,
): ParseNewEnglandReportResult {
  const rawCandidates: RawCandidate[] = [];
  let section: '' | 'elected' | 'appointed' | 'mixed' = '';
  let prevPageNum: number | null = null;
  let droppedUndated = 0;
  let droppedAppointedOrStopped = 0;

  for (const page of pages) {
    if (prevPageNum === null || page.pageNumber !== prevPageNum + 1) {
      section = '';
    }
    prevPageNum = page.pageNumber;

    const baseRows =
      page.rows !== undefined
        ? page.rows.map((r) => ({
            y: r.y,
            cells: r.cells
              .map((c) => ({ ...c, text: normalizeReportText(c.text) }))
              .filter((c) => c.text !== ''),
          }))
        : textToSyntheticRows(page.text ?? '');

    const fullText = baseRows.map((r) => r.cells.map((c) => c.text).join(' ')).join(' ');
    const listy =
      /(?:elected|town|municipal) (?:town )?(?:officers|officials)|elected officials|elected offices|town government|terms? (?:expires?|ends)|directory|officers of the town|select\s?(?:board|m[ae]n)/iu.test(
        fullText,
      );
    if (
      !listy &&
      ((fullText.match(/\$|\d,\d{3}/gu)?.length ?? 0) > 12 || SKIP_PAGE_RE.test(fullText))
    ) {
      continue;
    }
    if (/article \d+.{0,900}article \d+/iu.test(fullText)) continue;
    if (/place of (?:birth|death|marriage)|date of (?:birth|death)/iu.test(fullText)) continue;

    // Expand inline "Name 2027  Other Name 2028" cells into separate cells.
    const expandedRows: ReportRow[] = baseRows
      .filter((r) => r.cells.length > 0)
      .map((r) => ({
        y: r.y,
        cells: r.cells.flatMap((c) => {
          const split = splitMultiNameCell(c.text);
          if (split.length <= 1) return [c];
          const w = (c.x1 - c.x0) / Math.max(c.text.length, 1);
          let cursor = c.x0;
          return split.map((piece) => {
            const cell = { x0: cursor, x1: cursor + piece.length * w, text: piece };
            cursor += (piece.length + 1) * w;
            return cell;
          });
        }),
      }));

    const columns = splitReportColumns(expandedRows, page.width ?? 612);

    for (const col of columns) {
      let activeOffices: readonly NewEnglandOfficeKey[] = [];
      let activeHeadingYear: number | null = null;
      let activeAppointed = false;

      for (const row of col) {
        const lineText = row.cells.map((c) => c.text).join(' ');
        if (lineText.length > 220 && row.cells.length < 3) {
          activeOffices = [];
          activeHeadingYear = null;
          activeAppointed = false;
          continue;
        }

        // Section transitions: Elected vs Appointed.
        if (
          /\belected (?:and|&|\/|or) appointed|appointed (?:and|&|\/|or) elected/iu.test(lineText)
        ) {
          section = 'mixed';
          activeOffices = [];
          continue;
        }
        const rowNames = row.cells.filter((c) => parseNewEnglandOfficerName(c.text) !== null);
        if (rowNames.length === 0) {
          if (
            lineText.length < 85 &&
            /^\W*(?:20\d\d )?(?:all )?(?:town )?(?:officers |officials |positions )?\W*(?:appointed|appointments|staff\b|employees)|(?:officials|officers|positions)\W*[-\u2013(]*\W*appointed|appointed (?:town |municipal )?(?:officers|officials|boards|positions|committees)|^\W*appointed\b|^(?:town|municipal) (?:office )?(?:staff|employees|personnel)\W*$|other (?:town )?personnel/iu.test(
              lineText,
            ) &&
            !/\belected\b|officials as of|vacan/iu.test(lineText)
          ) {
            section = 'appointed';
            activeOffices = [];
            continue;
          }
          if (
            lineText.length < 95 &&
            /elected\b.{0,30}(?:official|officer|position|board|by|on)|(?:official|officer)s?\W*[-\u2013]?\W*elected|^\W*elected\b/iu.test(
              lineText,
            ) &&
            matchNewEnglandOffices(lineText).length === 0
          ) {
            section = 'elected';
            activeOffices = [];
            continue;
          }
        }

        // Check inline "Office: Name 2028" or "Office   Name   2028" or standalone headings.
        for (let ci = 0; ci < row.cells.length; ci += 1) {
          const cell = row.cells[ci];
          if (cell === undefined) continue;
          const ct = cell.text;
          const inlineColon = /^(.{3,60}?)\s*[:\u2013\u2014-]\s+(.+)$/u.exec(ct);
          let parsedName = parseNewEnglandOfficerName(ct);
          let lineOffices: readonly NewEnglandOfficeKey[] | null = null;
          let lineAppointed = false;

          if (parsedName === null && inlineColon !== null) {
            const leftOff = matchNewEnglandOffices(inlineColon[1] ?? '');
            const rightName = parseNewEnglandOfficerName(inlineColon[2] ?? '');
            if (leftOff.length > 0 && rightName !== null) {
              parsedName = rightName;
              activeOffices = leftOff;
              activeHeadingYear = null;
              activeAppointed = APPOINTED_LINE_RE.test(inlineColon[1] ?? '');
            } else {
              const leftName = parseNewEnglandOfficerName(inlineColon[1] ?? '');
              const rightOff = matchNewEnglandOffices(inlineColon[2] ?? '');
              if (leftName !== null && rightOff.length > 0) {
                parsedName = leftName;
                lineOffices = rightOff;
                lineAppointed = APPOINTED_LINE_RE.test(inlineColon[2] ?? '');
              }
            }
          }

          if (parsedName === null) {
            // Check if this cell is an office heading (opens block) or another heading (closes block!).
            const matched = matchNewEnglandOffices(ct);
            if (matched.length > 0 && ct.length < 95) {
              // If office cell stands AFTER a name in the same row (e.g. "Jane Roe | Town Clerk | 2028"),
              // the name cell already consumed it; don't overwrite active block if no more names follow.
              if (ci > 0 && parseNewEnglandOfficerName(row.cells[ci - 1]?.text ?? '') !== null) {
                continue;
              }
              activeOffices = matched;
              const hy = extractYearsFromLine(ct);
              activeHeadingYear = hy.length > 0 ? (hy[hy.length - 1] ?? null) : null;
              activeAppointed =
                APPOINTED_LINE_RE.test(ct) ||
                (rowNames.length === 0 &&
                  APPOINTED_LINE_RE.test(lineText) &&
                  !/\belected\b/iu.test(lineText));
              continue;
            }
            // Any non-target committee/department heading CLOSES the active office block!
            if (
              OTHER_HEADING_RE.test(ct) &&
              ct.length < 90 &&
              !/expire|vacan|\bopen\b|chair|@|www|phone|resign/iu.test(ct) &&
              (ci === 0 || parseNewEnglandOfficerName(row.cells[ci - 1]?.text ?? '') === null)
            ) {
              activeOffices = [];
              activeHeadingYear = null;
              activeAppointed = false;
            }
            continue;
          }

          // Determine which office applies to this name: check cell immediately to the right first.
          if (lineOffices === null) {
            const nextCell = row.cells[ci + 1];
            if (nextCell !== undefined && nextCell.text.length < 60) {
              const rightOff = matchNewEnglandOffices(nextCell.text);
              if (
                rightOff.length > 0 &&
                parseNewEnglandOfficerName(nextCell.text) === null &&
                !(ci > 0 && matchNewEnglandOffices(row.cells[ci - 1]?.text ?? '').length > 0)
              ) {
                lineOffices = rightOff;
                lineAppointed = APPOINTED_LINE_RE.test(nextCell.text);
              } else if (
                OTHER_HEADING_RE.test(nextCell.text) &&
                parseNewEnglandOfficerName(nextCell.text) === null
              ) {
                // e.g. "Jane Roe | Recycling Committee | 2028" -> close and skip!
                activeOffices = [];
                continue;
              }
            }
          }

          const effectiveOffices = lineOffices ?? activeOffices;
          if (effectiveOffices.length === 0) continue;

          // Collect slice of cells belonging to this name up to the next name in the same row.
          let stopIdx = row.cells.length;
          for (let j = ci + 1; j < row.cells.length; j += 1) {
            if (parseNewEnglandOfficerName(row.cells[j]?.text ?? '') !== null) {
              stopIdx = j;
              break;
            }
          }
          const mineText = row.cells
            .slice(ci, stopIdx)
            .map((c) => c.text)
            .join(' ');
          const years = extractYearsFromLine(mineText);
          let endYear: number | null =
            years.length > 0 ? (years[years.length - 1] ?? null) : activeHeadingYear;
          if (years.length === 1 && START_YEAR_ONLY_RE.test(mineText)) {
            endYear = null;
          }

          const isStopped = STOP_LINE_RE.test(mineText.replace(/\bdeputy clerk\b/giu, ''));
          const isAppointed =
            section === 'appointed' ||
            activeAppointed ||
            lineAppointed ||
            APPOINTED_LINE_RE.test(mineText);
          const isPartialYear = PARTIAL_YEAR_RANGE_RE.test(mineText);

          for (const office of effectiveOffices.slice(0, 3)) {
            // Maine town meeting moderators are chosen per meeting (30-A M.R.S. 2524), never held between meetings.
            if (options.state === 'ME' && office === 'moderator') continue;
            rawCandidates.push({
              page: page.pageNumber,
              office,
              name: parsedName,
              endYear,
              stopped: isStopped,
              appointed: isAppointed,
              partialYear: isPartialYear,
              line: mineText.slice(0, 120),
            });
          }
        }
      }
    }
  }

  // Group by office and apply strict date, appointed, two-name-seat, and turnover filters.
  const byOffice = new Map<NewEnglandOfficeKey, RawCandidate[]>();
  for (const cand of rawCandidates) {
    if (cand.stopped || cand.appointed || cand.partialYear) {
      droppedAppointedOrStopped += 1;
      continue;
    }
    if (cand.endYear === null) {
      droppedUndated += 1;
      continue;
    }
    const list = byOffice.get(cand.office) ?? [];
    list.push(cand);
    byOffice.set(cand.office, list);
  }

  const officers: ParsedNewEnglandReportOfficer[] = [];
  let droppedExpired = 0;
  let heldAmbiguousSeats = 0;

  for (const [office, list] of byOffice) {
    // Deduplicate same person per office keeping highest endYear.
    const dedup = new Map<string, RawCandidate>();
    for (const item of list) {
      const key = item.name.toLowerCase().replace(/[^a-z]/gu, '');
      const prev = dedup.get(key);
      if (prev === undefined || (item.endYear ?? 0) > (prev.endYear ?? 0)) {
        dedup.set(key, item);
      }
    }
    const unique = [...dedup.values()];

    // Filter out any name whose term has ALREADY ended on `options.today`.
    const active: { cand: RawCandidate; termEnd: string }[] = [];
    for (const cand of unique) {
      const termEnd = newEnglandTownTermEnd(
        options.state,
        cand.endYear as number,
        options.townVoteMonthDay,
      );
      if (!isNewEnglandTermActive(termEnd, options.today) || termEnd === null) {
        droppedExpired += 1;
        continue;
      }
      active.push({ cand, termEnd });
    }

    // Hold a single-seat office when two different active names share the same seat/year!
    if (SINGLE_SEAT_OFFICES.has(office) && active.length > 1) {
      heldAmbiguousSeats += 1;
      continue;
    }

    const cap = OFFICE_CAPS[office] ?? 15;
    const overCap = active.length > cap;
    for (const { cand, termEnd } of active) {
      officers.push({
        page: cand.page,
        office,
        officeTitle: OFFICE_DISPLAY_TITLE[office],
        name: cand.name,
        endYear: cand.endYear as number,
        termEnd,
        overCap,
        line: cand.line,
      });
    }
  }

  return {
    officers: officers.sort(
      (a, b) =>
        a.office.localeCompare(b.office) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    ),
    droppedExpired,
    droppedUndated,
    droppedAppointedOrStopped,
    heldAmbiguousSeats,
  };
}

// --- Election-Evening Town Result Reader & Merger ------------------------------------------------

const JOKE_OR_NON_WINNER_WRITEIN_RE =
  /^(?:write[- ]?ins?|scattered|scattering|all others?|blanks?|undervotes?|overvotes?|none|no candidate|mickey mouse|donald duck|santa claus|anybody|nobody|myself|god|jesus)$/iu;

export type ElectionEveningWinner = {
  readonly office: NewEnglandOfficeKey;
  readonly officeTitle: string;
  readonly name: string;
  readonly votes: number;
  readonly termYears: number;
  readonly endYear: number;
  readonly termEnd: string;
  readonly writeIn: boolean;
};

/**
 * Parses town-meeting election-evening result text into verified winners.
 * Keeps only declared winners (or top-N with clear vote count >= 5 and non-joke name)
 * and computes exact `termEnd` aligned to the state's town-meeting calendar.
 */
export function parseNewEnglandElectionEveningResult(
  rawText: string,
  options: {
    readonly state: NewEnglandReportState;
    readonly voteDate: string;
    readonly townVoteMonthDay?: string | null;
  },
): readonly ElectionEveningWinner[] {
  const voteYear = Number(options.voteDate.slice(0, 4));
  if (!Number.isInteger(voteYear) || voteYear < 2020 || voteYear > 2050) return [];

  const lines = rawText.split(/\r?\n/u);
  const winners: ElectionEveningWinner[] = [];
  let activeOffice: NewEnglandOfficeKey | null = null;
  let activeTermYears = 1;
  let activeVoteFor = 1;
  let bucket: { name: string; votes: number; writeIn: boolean; markedWinner: boolean }[] = [];

  const flush = () => {
    if (activeOffice === null || bucket.length === 0) {
      bucket = [];
      return;
    }
    if (options.state === 'ME' && activeOffice === 'moderator') {
      bucket = [];
      return;
    }
    const valid = bucket.filter(
      (c) =>
        !JOKE_OR_NON_WINNER_WRITEIN_RE.test(c.name) &&
        (!c.writeIn || c.votes >= 5 || c.markedWinner),
    );
    const ranked = [...valid].sort(
      (a, b) =>
        Number(b.markedWinner) - Number(a.markedWinner) ||
        b.votes - a.votes ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    const topN = ranked.slice(0, activeVoteFor);
    const rest = ranked.slice(activeVoteFor);
    const topLast = topN[topN.length - 1];
    const restFirst = rest[0];
    // Hold tie at cutoff.
    const cutoffTie =
      restFirst !== undefined &&
      topLast !== undefined &&
      restFirst.votes === topLast.votes &&
      !topLast.markedWinner;
    const chosen = cutoffTie ? topN.filter((c) => c.votes > restFirst.votes) : topN;
    const endYear = voteYear + activeTermYears;
    const termEnd = newEnglandTownTermEnd(options.state, endYear, options.townVoteMonthDay);
    if (termEnd !== null) {
      for (const w of chosen) {
        if (w.votes <= 0 && !w.markedWinner) continue;
        winners.push({
          office: activeOffice,
          officeTitle: OFFICE_DISPLAY_TITLE[activeOffice],
          name: w.name,
          votes: w.votes,
          termYears: activeTermYears,
          endYear,
          termEnd,
          writeIn: w.writeIn,
        });
      }
    }
    bucket = [];
  };

  for (const rawLine of lines) {
    const line = normalizeReportText(rawLine);
    if (line === '') continue;

    // Check for office heading line.
    const headingOffices = matchNewEnglandOffices(line);
    const nameCandidate = parseNewEnglandOfficerName(line.replace(/\s+\d+(?:\s*\*)?$/u, ''));
    if (headingOffices.length > 0 && nameCandidate === null) {
      flush();
      activeOffice = headingOffices[0] ?? null;
      const termMatch = /\b(\d)\s*[- ]?(?:yr|year)s?\b/iu.exec(line);
      activeTermYears = termMatch?.[1] !== undefined ? Number(termMatch[1]) : 1;
      const voteForMatch = /\b(?:vote\s+for|elect)\s+(\d{1,2})\b/iu.exec(line);
      activeVoteFor = voteForMatch?.[1] !== undefined ? Number(voteForMatch[1]) : 1;
      continue;
    }

    if (activeOffice === null) continue;
    if (OTHER_HEADING_RE.test(line) && !/\d+\s*$/u.test(line)) {
      flush();
      activeOffice = null;
      continue;
    }

    const voteMatch = /^(.*?)\s+(\d{1,6})\s*(\*|elected|\(elected\)|winner)?\s*$/iu.exec(line);
    if (voteMatch?.[1] === undefined || voteMatch[2] === undefined) continue;
    const rawLabel = voteMatch[1].trim();
    const votes = Number(voteMatch[2]);
    const markedWinner = voteMatch[3] !== undefined;
    const isWriteIn = /\bwrite[- ]?in\b/iu.test(rawLabel);
    const strippedLabel = rawLabel.replace(/\(?\s*write[- ]?in\s*\)?:?\s*/giu, '').trim();
    if (JOKE_OR_NON_WINNER_WRITEIN_RE.test(strippedLabel)) continue;
    const parsedName = parseNewEnglandOfficerName(strippedLabel);
    if (parsedName === null) continue;
    bucket.push({ name: parsedName, votes, writeIn: isWriteIn, markedWinner });
  }
  flush();

  return winners;
}

/**
 * Merges active continuing officers from the annual town report with freshly elected
 * election-evening winners, dropping any officer whose term has expired on `today`.
 */
export function mergeReportWithElectionResult(
  reportOfficers: readonly ParsedNewEnglandReportOfficer[],
  electionWinners: readonly ElectionEveningWinner[],
  today: string,
): readonly {
  readonly office: NewEnglandOfficeKey;
  readonly officeTitle: string;
  readonly name: string;
  readonly termEnd: string;
  readonly source: 'town_report' | 'election_result';
}[] {
  const merged = new Map<
    string,
    {
      office: NewEnglandOfficeKey;
      officeTitle: string;
      name: string;
      termEnd: string;
      source: 'town_report' | 'election_result';
    }
  >();

  for (const r of reportOfficers) {
    if (!isNewEnglandTermActive(r.termEnd, today)) continue;
    const key = `${r.office}|${r.name.toLowerCase().replace(/[^a-z]/gu, '')}`;
    merged.set(key, {
      office: r.office,
      officeTitle: r.officeTitle,
      name: r.name,
      termEnd: r.termEnd,
      source: 'town_report',
    });
  }

  for (const w of electionWinners) {
    if (!isNewEnglandTermActive(w.termEnd, today)) continue;
    // For single-seat offices, a freshly elected winner supersedes an older report holder.
    if (SINGLE_SEAT_OFFICES.has(w.office)) {
      for (const [k, existing] of merged) {
        if (existing.office === w.office && existing.source === 'town_report') {
          merged.delete(k);
        }
      }
    }
    const key = `${w.office}|${w.name.toLowerCase().replace(/[^a-z]/gu, '')}`;
    merged.set(key, {
      office: w.office,
      officeTitle: w.officeTitle,
      name: w.name,
      termEnd: w.termEnd,
      source: 'election_result',
    });
  }

  return [...merged.values()].sort(
    (a, b) => a.office.localeCompare(b.office) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
}

// --- Live Directory Readers (NH / VT / ME) -------------------------------------------------------

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

async function readStateTownReports(
  ctx: RunContext,
  source: DirectorySource,
  state: NewEnglandReportState,
): Promise<DirectoryRead> {
  let registry: NewEnglandTownReportsRegistry;
  try {
    registry = await loadNewEnglandTownReportsRegistry();
  } catch {
    return { kind: 'fetch_error', directory: source.key, url: source.url };
  }

  const entries = registry.reports.filter((r) => r.state === state && r.report_url !== null);
  const rows: DirectoryRow[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const entry of entries) {
    if (entry.report_url === null) continue;
    let bytes: Uint8Array;
    try {
      const fetched = await readInMemory(
        ctx.fetcher,
        {
          url: entry.report_url,
          class: 'crawl',
          state,
          transientStream: true,
        },
        MAX_REPORT_BYTES,
      );
      if (fetched.kind !== 'read') {
        failed.push(entry.report_url);
        continue;
      }
      bytes = fetched.bytes;
      documents += 1;
    } catch {
      failed.push(entry.report_url);
      continue;
    }

    let pageTexts: readonly string[];
    try {
      if (isPdfBytes(bytes)) {
        const extracted = await extractPdfText(bytes);
        pageTexts = extracted.text.split('\f');
      } else {
        pageTexts = [new TextDecoder('utf-8', { fatal: false }).decode(bytes)];
      }
    } catch {
      continue;
    }

    const targetPages: ReportPageInput[] =
      entry.officer_pages.length > 0
        ? entry.officer_pages
            .filter((p) => p >= 1 && p <= pageTexts.length)
            .map((p) => ({ pageNumber: p, text: pageTexts[p - 1] ?? '' }))
        : pageTexts.slice(0, 20).map((text, idx) => ({ pageNumber: idx + 1, text }));

    const parsed = parseNewEnglandTownReportPages(targetPages, {
      state,
      town: entry.town,
      today: ctx.today,
    });

    for (const officer of parsed.officers) {
      if (officer.overCap) continue;
      const parsedHolder = holderName(officer.name);
      if (parsedHolder === null) continue;
      const row = directoryRow({
        directory: source.key,
        unit: {
          state,
          name: entry.town,
          kind: entry.town.toLowerCase().endsWith(' city') ? 'city' : 'township',
          county: null,
        },
        officeTitle: officer.officeTitle,
        bodyName: officer.officeTitle,
        holder: parsedHolder,
        termEnd: officer.termEnd,
        selection: 'elected',
        asOf: entry.edition ?? ctx.today,
        readOn: ctx.today,
        sourceUrl: entry.report_url,
        quote: officer.line,
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: source.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused: [],
    failed,
    unreadLines: [],
  };
}

export function readNhTownReports(ctx: RunContext): Promise<DirectoryRead> {
  return readStateTownReports(ctx, NH_TOWN_REPORTS, 'NH');
}

export function readVtTownReports(ctx: RunContext): Promise<DirectoryRead> {
  return readStateTownReports(ctx, VT_TOWN_REPORTS, 'VT');
}

export function readMeTownReports(ctx: RunContext): Promise<DirectoryRead> {
  return readStateTownReports(ctx, ME_TOWN_REPORTS, 'ME');
}
