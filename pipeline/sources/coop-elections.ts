// Co-op and pension board elections (R-037, D-1016): the annual meeting and director or trustee
// election calendars of the electric co-ops EIA-861 lists, and of the public pension
// systems whose member-elected trustees the state templates hold, read from each organisation's own
// site; and each pension system's member counts from its annual report, which become the
// `electorate` of a trustee office whose template title names that group of members.
//
// Every date and count is written only as a sentence of the page states it, with the page URL, the
// sentence as the quote and `checked_at`, and is kept only when the quote is on the page and the
// value is in the quote. A date without its year, an approximate count ("more than", "over"), or
// two different values for one thing stay null ("not known yet"). Quotes that hold an email
// address, a phone number or a street address are cut to the clause that states the value, or
// dropped (D-084); no person's name, contact detail or photo is read.
//
// Requests are crawl-class calls through the run's fetcher; nothing passes a challenge or a sign-in
// page, a host whose terms refuse automated collection is never walked (D-331, D-982), and the
// walk stays on the organisation's own site.
import { load } from 'cheerio';
import {
  FieldMetaRowSchema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
  text,
} from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { looksLikePdf, registrableDomain } from '../crawlers/discover.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { websiteRequestUrl } from '../crawlers/website-validate.ts';
import { pageLinks, safeHttpsUrl } from '../crawl/bodies-discover.ts';
import type { BodiesRegisters, Link } from '../crawl/bodies-discover.ts';
import { inBounds, isSignInUrl } from '../crawl/bounds.ts';
import type { SiteBounds } from '../crawl/bounds.ts';
import { mainText } from '../crawl/daily.ts';
import { forbiddenPlatformOf } from '../crawl/registry-schema.ts';
import { TERMS_LINK_RULE, findTermsLink, screenTerms } from '../crawl/terms-screen.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { normaliseOrgName } from './irs-eobmf.ts';

export const SOURCE_IDS = ['coop-elections', 'pension-board-reports'] as const;

/** The stage file the rows are kept in, one row per co-op or pension system read. */
export const COOP_ELECTIONS_FILE = 'coop_elections';

/** Requests one target may take, its home page and terms page included. */
export const COOP_REQUESTS_MAX = 8;
export const PENSION_REQUESTS_MAX = 10;
/** Annual reports opened per pension system: the newest by the year their link names. */
export const ANNUAL_REPORTS_MAX = 2;
/** A report whose link names a year older than this many years before the run's is not opened. */
export const ANNUAL_REPORT_MAX_AGE_YEARS = 2;
/** Targets read at once; the fetcher keeps each host's own pace. */
export const TARGETS_IN_FLIGHT = 8;
/** A target read this many days ago is read again. */
export const ELECTIONS_RECHECK_DAYS = 7;
/** Dates kept: from this many days before the run to this many days after it. */
export const EVENT_PAST_DAYS = 400;
export const EVENT_FUTURE_DAYS = 1100;
export const QUOTE_MAX = 400;
export const PAGES_MAX = 12;
export const EVENTS_MAX = 24;
/** The smallest and largest member count a pension system's report may state. */
export const MEMBER_COUNT_MIN = 10;
export const MEMBER_COUNT_MAX = 5_000_000;

// ---------------------------------------------------------------------------------------------
// Shapes

export const TARGET_KINDS = ['coop', 'pension'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export const ELECTION_EVENTS = [
  'annual_meeting',
  'election',
  'voting_opens',
  'voting_closes',
  'nomination_deadline',
] as const;
export type ElectionEvent = (typeof ELECTION_EVENTS)[number];

export const MEMBER_GROUPS = ['total', 'active', 'retired'] as const;
export type MemberGroup = (typeof MEMBER_GROUPS)[number];

export const PAGE_ROLES = ['home', 'election', 'annual_meeting', 'annual_report', 'board'] as const;
export type PageRole = (typeof PAGE_ROLES)[number];

export const TARGET_OUTCOMES = [
  'read',
  'no_site',
  'excluded',
  'forbidden_platform',
  'terms_refused',
  'terms_held',
  'terms_unread',
  'not_named',
  'not_html',
  'challenged',
  'blocked',
  'deferred',
  'unreachable',
] as const;
export type TargetOutcome = (typeof TARGET_OUTCOMES)[number];

/** A quote: a sentence of the page, never holding an email, phone number or street address. */
const QuoteSchema = text(QUOTE_MAX).refine((value) => !looksPersonal(value), 'personal data');

export const ElectionEventFactSchema = z.strictObject({
  event: z.enum(ELECTION_EVENTS),
  date: IsoDateSchema,
  source_url: SafeUrlSchema,
  quote: QuoteSchema,
  checked_at: IsoInstantSchema,
});
export type ElectionEventFact = z.infer<typeof ElectionEventFactSchema>;

export const MemberCountFactSchema = z.strictObject({
  group: z.enum(MEMBER_GROUPS),
  count: z.int().min(MEMBER_COUNT_MIN).max(MEMBER_COUNT_MAX),
  /** The date the report counts the members on, when the quote states it. */
  as_of: IsoDateSchema.nullable(),
  source_url: SafeUrlSchema,
  quote: QuoteSchema,
  checked_at: IsoInstantSchema,
});
export type MemberCountFact = z.infer<typeof MemberCountFactSchema>;

export const ElectionPageSchema = z.strictObject({ url: SafeUrlSchema, role: z.enum(PAGE_ROLES) });
export type ElectionPage = z.infer<typeof ElectionPageSchema>;

/** One co-op or pension system read: its site, the pages read and what they state. */
export const CoopElectionRowSchema = z.strictObject({
  target_key: z.string().regex(/^(?:coop:[0-9]{1,10}|pension:[A-Z]{2}:[a-z0-9-]{1,80})$/),
  kind: z.enum(TARGET_KINDS),
  state: StateCodeSchema,
  site: SafeUrlSchema.nullable(),
  outcome: z.enum(TARGET_OUTCOMES),
  pages: z.array(ElectionPageSchema).max(PAGES_MAX),
  events: z.array(ElectionEventFactSchema).max(EVENTS_MAX),
  member_counts: z.array(MemberCountFactSchema).max(MEMBER_GROUPS.length),
  read_on: IsoDateSchema,
});
export type CoopElectionRow = z.infer<typeof CoopElectionRowSchema>;

/** The fields a row may carry: nothing else reaches a file (D-084). */
export const ROW_FIELDS: readonly string[] = Object.freeze(
  Object.keys(CoopElectionRowSchema.shape),
);

/** One organisation whose site is read. */
export type ElectionTarget = {
  /** A candidate root named by a dated, matched Form 990, still to be checked. */
  readonly fromReturn?: true;
  readonly key: string;
  readonly kind: TargetKind;
  readonly state: string;
  /** Names the home page must show, any one of them (title, site name, heading, header, footer). */
  readonly names: readonly string[];
  /** For a co-op, the words of its name the page must show, in any order. */
  readonly nameWords: readonly string[] | null;
  /** The https home page, or null when no source gives one. */
  readonly site: string | null;
  /** Pages a source names on the site (a template's roster page), read as board pages. */
  readonly pages: readonly string[];
  /** The template entries of a pension system whose offices the row speaks for. */
  readonly entries: readonly string[];
};

// ---------------------------------------------------------------------------------------------
// Targets

/** The co-ops the stage-2 jurisdictions name, with listed websites or private discovery leads. */
export type CoopSite = {
  /** A candidate root named by a dated, matched Form 990, still to be checked. */
  readonly fromReturn?: true;
  readonly jurisdictionKey: string;
  readonly name: string;
  readonly state: string;
  readonly website: string | null;
};

const LEGAL_WORDS = new Set([
  'inc',
  'incorporated',
  'corp',
  'corporation',
  'co',
  'company',
  'llc',
  'the',
  'of',
  'and',
]);
const GENERIC_COOP_WORDS = new Set([
  ...LEGAL_WORDS,
  'electric',
  'elec',
  'electrical',
  'cooperative',
  'coop',
  'association',
  'assn',
  'assoc',
  'membership',
  'member',
  'power',
  'energy',
  'light',
  'utility',
  'utilities',
  'service',
  'services',
  'rural',
]);

/** Lower case, apostrophes dropped, `co-op` as `coop`, every other run of non-letters a space. */
export function nameText(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/\bco-op/g, 'coop')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The words of a co-op's name a page must show: its distinctive words, else its whole name. */
export function coopNameWords(name: string): readonly string[] {
  const words = nameText(name)
    .split(' ')
    .filter((word) => word !== '');
  const core = words.filter((word) => !GENERIC_COOP_WORDS.has(word));
  if (core.length > 0) return core;
  return words.filter((word) => !LEGAL_WORDS.has(word));
}

/** One target per co-op of the states in scope; a co-op with no usable website is `no_site`. */
export function coopTargets(
  coops: readonly CoopSite[],
  states: ReadonlySet<string> | 'all',
): readonly ElectionTarget[] {
  const out: ElectionTarget[] = [];
  for (const coop of coops) {
    if (states !== 'all' && !states.has(coop.state)) continue;
    if (!/^coop:[0-9]{1,10}$/.test(coop.jurisdictionKey)) continue;
    const request = coop.website === null ? null : websiteRequestUrl(coop.website);
    const site = request === null ? null : safeHttpsUrl(request.replace(/^http:/, 'https:'));
    out.push({
      key: coop.jurisdictionKey,
      ...(coop.fromReturn ? { fromReturn: true as const } : {}),
      kind: 'coop',
      state: coop.state,
      names: [coop.name],
      nameWords: coopNameWords(coop.name),
      site,
      pages: [],
      entries: [],
    });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** A public pension system with member-elected trustees in a state template. */
export type PensionSystem = {
  readonly key: string;
  readonly state: string;
  /** The system's names, any one of which its home page shows. */
  readonly names: readonly string[];
  readonly site: string;
  /** The keys of the template's `pension-board` entries that are this system's trustees. */
  readonly entries: readonly string[];
};

/**
 * The systems whose official sites are read. Each home page must name its system before anything
 * on the site is read; a page that does not is `not_named` and the system's offices stay as the
 * template left them. Template entries no system here covers are read from their `roster_url`.
 */
export const PENSION_SYSTEMS: readonly PensionSystem[] = Object.freeze([
  {
    key: 'calpers',
    state: 'CA',
    names: ['CalPERS', "California Public Employees' Retirement System"],
    site: 'https://www.calpers.ca.gov/',
    entries: [
      'calpers-member-trustees',
      'calpers-state-member-trustee',
      'calpers-school-member-trustee',
      'calpers-public-agency-member-trustee',
      'calpers-retired-member-trustee',
    ],
  },
  {
    key: 'calstrs',
    state: 'CA',
    names: ['CalSTRS', "California State Teachers' Retirement System"],
    site: 'https://www.calstrs.com/',
    entries: ['calstrs-k12-member-trustees', 'calstrs-community-college-member-trustee'],
  },
  {
    key: 'copera',
    state: 'CO',
    names: ['Colorado PERA', 'Public Employees’ Retirement Association of Colorado'],
    site: 'https://www.copera.org/',
    entries: [
      'pera-trustee-state-division',
      'pera-trustee-school-division',
      'pera-trustee-local-government-division',
      'pera-trustee-judicial-division',
      'pera-trustee-retiree',
      'pera-trustee-denver-public-schools',
    ],
  },
  {
    key: 'dcrb',
    state: 'DC',
    names: ['DCRB', 'District of Columbia Retirement Board'],
    site: 'https://dcrb.dc.gov/',
    entries: ['retirement-board-elected-trustees'],
  },
  {
    key: 'ers',
    state: 'HI',
    names: ['Employees’ Retirement System of the State of Hawaii', 'ERS'],
    site: 'https://ers.ehawaii.gov/',
    entries: ['ers-member-trustee'],
  },
  {
    key: 'trs',
    state: 'IL',
    names: ['Teachers’ Retirement System of the State of Illinois', 'TRS Illinois', 'TRS'],
    site: 'https://www.trsil.org/',
    entries: ['trs-teacher-trustees', 'trs-annuitant-trustees'],
  },
  {
    key: 'surs',
    state: 'IL',
    names: ['SURS', 'State Universities Retirement System'],
    site: 'https://www.surs.org/',
    entries: ['surs-participant-trustees', 'surs-annuitant-trustees'],
  },
  {
    key: 'srs',
    state: 'IL',
    names: ['State Retirement Systems', 'State Employees’ Retirement System'],
    site: 'https://www.srs.illinois.gov/',
    entries: ['sers-participant-trustees', 'sers-annuitant-trustees', 'gars-annuitant-trustee'],
  },
  {
    key: 'imrf',
    state: 'IL',
    names: ['IMRF', 'Illinois Municipal Retirement Fund'],
    site: 'https://www.imrf.org/',
    entries: ['imrf-employee-trustees', 'imrf-annuitant-trustee'],
  },
  {
    key: 'msrb',
    state: 'MA',
    names: ['Massachusetts State Retirement Board', 'State Retirement Board'],
    site: 'https://www.mass.gov/orgs/massachusetts-state-retirement-board',
    entries: ['state-retirement-board-elected-members'],
  },
  {
    key: 'mtrs',
    state: 'MA',
    names: ['Teachers’ Retirement System', 'MTRS'],
    site: 'https://www.mass.gov/orgs/teachers-retirement-system',
    entries: ['teachers-retirement-board-elected-members'],
  },
  {
    key: 'srps',
    state: 'MD',
    names: ['Maryland State Retirement and Pension System', 'State Retirement Agency'],
    site: 'https://sra.maryland.gov/',
    entries: ['srps-trustee-employees', 'srps-trustee-teachers', 'srps-trustee-state-police'],
  },
  {
    key: 'mnpera',
    state: 'MN',
    names: ['PERA', 'Public Employees Retirement Association'],
    site: 'https://www.mnpera.org/',
    entries: ['pera-member-trustees'],
  },
  {
    key: 'msrs',
    state: 'MN',
    names: ['MSRS', 'Minnesota State Retirement System'],
    site: 'https://www.msrs.state.mn.us/',
    entries: [
      'msrs-state-employee-directors',
      'msrs-state-patrol-director',
      'msrs-correctional-director',
      'msrs-retired-director',
    ],
  },
  {
    key: 'tra',
    state: 'MN',
    names: ['TRA', 'Teachers Retirement Association'],
    site: 'https://minnesotatra.org/',
    entries: ['tra-member-trustees', 'tra-retiree-trustee'],
  },
  {
    key: 'mosers',
    state: 'MO',
    names: ['MOSERS', 'Missouri State Employees’ Retirement System'],
    site: 'https://www.mosers.org/',
    entries: ['mosers-employee-trustee', 'mosers-retiree-trustee'],
  },
  {
    key: 'mpers',
    state: 'MO',
    names: ['MPERS', 'MoDOT and Patrol Employees’ Retirement System'],
    site: 'https://www.mpers.org/',
    entries: [
      'mpers-transportation-employee-trustee',
      'mpers-patrol-employee-trustee',
      'mpers-transportation-retiree-trustee',
      'mpers-patrol-retiree-trustee',
    ],
  },
  {
    key: 'psrs-peers',
    state: 'MO',
    names: ['PSRS', 'PEERS', 'Public School and Education Employee Retirement Systems of Missouri'],
    site: 'https://www.psrs-peers.org/',
    entries: ['psrs-peers-elected-trustee'],
  },
  {
    key: 'pers',
    state: 'MS',
    names: ['PERS', 'Public Employees’ Retirement System of Mississippi'],
    site: 'https://www.pers.ms.gov/',
    entries: ['pers-board-elected-trustees'],
  },
  {
    key: 'nmpera',
    state: 'NM',
    names: ['PERA', 'Public Employees Retirement Association of New Mexico'],
    site: 'https://www.nmpera.org/',
    entries: [
      'pera-board-state-coverage-plan-members',
      'pera-board-municipal-coverage-plan-members',
      'pera-board-retired-members',
    ],
  },
  {
    key: 'nystrs',
    state: 'NY',
    names: ['NYSTRS', 'New York State Teachers’ Retirement System'],
    site: 'https://www.nystrs.org/',
    entries: ['nystrs-teacher-members', 'nystrs-retired-member'],
  },
  {
    key: 'opers',
    state: 'OH',
    names: ['OPERS', 'Ohio Public Employees Retirement System'],
    site: 'https://www.opers.org/',
    entries: ['opers-employee-members', 'opers-retirant-members'],
  },
  {
    key: 'strs',
    state: 'OH',
    names: ['STRS Ohio', 'State Teachers Retirement System of Ohio'],
    site: 'https://www.strsoh.org/',
    entries: ['strs-contributing-members', 'strs-retired-teacher-member'],
  },
  {
    key: 'sers',
    state: 'OH',
    names: ['SERS', 'School Employees Retirement System of Ohio'],
    site: 'https://www.ohsers.org/',
    entries: ['sers-employee-members', 'sers-retirant-members'],
  },
  {
    key: 'opf',
    state: 'OH',
    names: ['OP&F', 'Ohio Police & Fire Pension Fund', 'Ohio Police and Fire Pension Fund'],
    site: 'https://www.op-f.org/',
    entries: [
      'opf-police-members',
      'opf-firefighter-members',
      'opf-police-retirant-member',
      'opf-firefighter-retirant-member',
    ],
  },
  {
    key: 'hprs',
    state: 'OH',
    names: ['HPRS', 'Highway Patrol Retirement System'],
    site: 'https://www.ohprs.org/',
    entries: ['hprs-employee-members', 'hprs-retirant-members'],
  },
  {
    key: 'psers',
    state: 'PA',
    names: ['PSERS', 'Public School Employees’ Retirement System'],
    site: 'https://www.psers.pa.gov/',
    entries: [
      'psers-professional-members',
      'psers-annuitant-member',
      'psers-nonprofessional-member',
    ],
  },
  {
    key: 'sdrs',
    state: 'SD',
    names: ['SDRS', 'South Dakota Retirement System'],
    site: 'https://sdrs.sd.gov/',
    entries: ['sdrs-elected-trustees'],
  },
]);

/** A template's `pension-board` entry (statewide, or an office entry of a county or city type). */
export type PensionEntry = {
  readonly state: string;
  readonly key: string;
  readonly title: string;
  readonly rosterUrl: string | null;
};

const ENTRY_KEY = /^[a-z0-9][a-z0-9-]{0,79}$/;

/**
 * One target per system with at least one entry in the given templates, then one per remaining
 * entry that names a roster page (read from that page's site). Entries with neither are listed
 * `unsited`, never given a guessed site.
 */
export function pensionTargets(
  entries: readonly PensionEntry[],
  states: ReadonlySet<string> | 'all',
): { readonly targets: readonly ElectionTarget[]; readonly unsited: readonly PensionEntry[] } {
  const inScope = entries.filter((entry) => states === 'all' || states.has(entry.state));
  const covered = new Set<string>();
  const targets: ElectionTarget[] = [];
  for (const system of PENSION_SYSTEMS) {
    const own = inScope.filter(
      (entry) => entry.state === system.state && system.entries.includes(entry.key),
    );
    if (own.length === 0) continue;
    for (const entry of own) covered.add(`${entry.state}:${entry.key}`);
    const rosters = own
      .map((entry) => (entry.rosterUrl === null ? null : safeHttpsUrl(entry.rosterUrl)))
      .filter((url): url is string => url !== null);
    targets.push({
      key: `pension:${system.state}:${system.key}`,
      kind: 'pension',
      state: system.state,
      names: system.names,
      nameWords: null,
      site: system.site,
      pages: [...new Set(rosters)],
      entries: own.map((entry) => entry.key),
    });
  }
  const unsited: PensionEntry[] = [];
  for (const entry of inScope) {
    if (covered.has(`${entry.state}:${entry.key}`)) continue;
    const roster = entry.rosterUrl === null ? null : safeHttpsUrl(entry.rosterUrl);
    if (roster === null || !ENTRY_KEY.test(entry.key)) {
      unsited.push(entry);
      continue;
    }
    targets.push({
      key: `pension:${entry.state}:${entry.key}`,
      kind: 'pension',
      state: entry.state,
      names: [boardName(entry.title)],
      nameWords: null,
      site: `${new URL(roster).origin}/`,
      pages: [roster],
      entries: [entry.key],
    });
  }
  return { targets, unsited };
}

/** The board's name in a template title: the part before the first comma. */
function boardName(title: string): string {
  return (title.split(',')[0] ?? title).trim();
}

/** The targets due to be read: never read, or read at least ELECTIONS_RECHECK_DAYS ago. */
export function dueTargets(
  targets: readonly ElectionTarget[],
  previous: readonly CoopElectionRow[],
  today: string,
): readonly ElectionTarget[] {
  const readOn = new Map(previous.map((row) => [row.target_key, row]));
  const limit = Date.parse(`${today}T00:00:00Z`) - ELECTIONS_RECHECK_DAYS * DAY_MS;
  return targets.filter((target) => {
    const last = readOn.get(target.key);
    if (!last) return true;
    // A routine weekly refresh cannot clear a refusal or a challenge.
    if (
      target.kind === 'coop' &&
      (target.fromReturn || target.site === null) &&
      ['terms_refused', 'terms_held', 'challenged', 'blocked', 'excluded'].includes(last.outcome)
    )
      return false;
    return Date.parse(`${last.read_on}T00:00:00Z`) <= limit;
  });
}

// ---------------------------------------------------------------------------------------------
// Sentences and dates

const DAY_MS = 86_400_000;

const MONTH_NAMES: readonly (readonly string[])[] = [
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sept', 'sep'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
];
const MONTH_OF = new Map<string, number>(
  MONTH_NAMES.flatMap((names, index) => names.map((name) => [name, index + 1] as const)),
);
const MONTH = `(${MONTH_NAMES.flat().join('|')})\\.?`;
const DAY = String.raw`([0-9]{1,2})(?:st|nd|rd|th)?`;
const YEAR = String.raw`((?:19|20)[0-9]{2})`;

/** The date forms read: `June 4, 2026`, `4 June 2026`, `6/4/2026`, `06/04/26`, `2026-06-04`. */
const DATE_FORMS: readonly {
  readonly pattern: RegExp;
  readonly parts: 'mdy' | 'dmy' | 'num' | 'iso';
}[] = [
  {
    pattern: new RegExp(String.raw`(?<![a-z])${MONTH}\s+${DAY},?\s+${YEAR}(?![0-9])`, 'giu'),
    parts: 'mdy',
  },
  {
    pattern: new RegExp(String.raw`(?<![0-9])${DAY}\s+${MONTH},?\s+${YEAR}(?![0-9])`, 'giu'),
    parts: 'dmy',
  },
  {
    pattern: /(?<![0-9/])([0-9]{1,2})\/([0-9]{1,2})\/((?:19|20)?[0-9]{2})(?![0-9/])/gu,
    parts: 'num',
  },
  { pattern: /(?<![0-9-])((?:19|20)[0-9]{2})-([0-9]{2})-([0-9]{2})(?![0-9-])/gu, parts: 'iso' },
];

export type DateMention = { readonly iso: string; readonly start: number; readonly end: number };

function isoOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** Every full date (with its year) the text writes, in order of position, overlaps removed. */
export function datesIn(value: string): readonly DateMention[] {
  const found: DateMention[] = [];
  for (const form of DATE_FORMS) {
    for (const match of value.matchAll(form.pattern)) {
      const [, a = '', b = '', c = ''] = match;
      let iso: string | null = null;
      if (form.parts === 'mdy')
        iso = isoOf(Number(c), MONTH_OF.get(a.toLowerCase()) ?? 0, Number(b));
      else if (form.parts === 'dmy')
        iso = isoOf(Number(c), MONTH_OF.get(b.toLowerCase()) ?? 0, Number(a));
      else if (form.parts === 'num')
        iso = isoOf(c.length === 2 ? 2000 + Number(c) : Number(c), Number(a), Number(b));
      else iso = isoOf(Number(a), Number(b), Number(c));
      if (iso !== null) found.push({ iso, start: match.index, end: match.index + match[0].length });
    }
  }
  found.sort((x, y) => x.start - y.start || y.end - x.end);
  const out: DateMention[] = [];
  for (const mention of found) {
    const last = out[out.length - 1];
    if (last !== undefined && mention.start < last.end) continue;
    out.push(mention);
  }
  return out;
}

const NO_SPLIT_BEFORE_PERIOD = new Set([
  ...MONTH_NAMES.flat(),
  'mon',
  'tue',
  'tues',
  'wed',
  'thu',
  'thur',
  'thurs',
  'fri',
  'sat',
  'sun',
  'a.m',
  'p.m',
  'st',
  'no',
  'inc',
  'co',
  'mr',
  'mrs',
  'ms',
  'dr',
  'u.s',
  'vs',
  'approx',
]);

/** The text's lines, each cut into sentences at a period that does not end an abbreviation. */
export function sentencesIn(value: string): readonly string[] {
  const out: string[] = [];
  for (const raw of value.split(/[\n\f\r]+/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line === '') continue;
    let start = 0;
    for (const match of line.matchAll(/[.!?]\s+(?=[A-Z"“(])/g)) {
      const before = line.slice(start, match.index).split(' ').pop()?.toLowerCase() ?? '';
      if (NO_SPLIT_BEFORE_PERIOD.has(before) || /^[a-z]$/.test(before)) continue;
      const sentence = line.slice(start, match.index + 1).trim();
      if (sentence !== '') out.push(sentence);
      start = match.index + match[0].length;
    }
    const rest = line.slice(start).trim();
    if (rest !== '') out.push(rest);
  }
  return out;
}

/** The shortest quote between the cuts that holds `[start, end)` and passes `ok`. */
function shortestBetween(
  sentence: string,
  cuts: readonly number[],
  start: number,
  end: number,
  ok: (quote: string) => boolean,
): string | null {
  let best: string | null = null;
  for (const from of cuts) {
    if (from > start || end - from > QUOTE_MAX) continue;
    for (const to of cuts) {
      if (to < end || to <= from) continue;
      if (to - from > QUOTE_MAX) break;
      const quote = sentence
        .slice(from, to)
        .replace(/^[\s;,:()|–—]+|[\s;,(|–—]+$/g, '')
        .trim();
      if (ok(quote)) {
        if (best === null || quote.length < best.length) best = quote;
        break;
      }
    }
  }
  return best;
}

/**
 * The quote for a value at `[start, end)` of a sentence: the whole sentence when it is at most
 * QUOTE_MAX characters, holds every pattern and no personal detail; else the shortest run of its
 * clauses that does; else the shortest run of its words. A quote is always a piece of the
 * sentence as written, so it stays grounded on the page.
 */
export function quoteAround(
  sentence: string,
  start: number,
  end: number,
  must: readonly RegExp[],
): string | null {
  const ok = (quote: string) =>
    quote.length > 0 &&
    quote.length <= QUOTE_MAX &&
    !looksPersonal(quote) &&
    must.every((pattern) => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(quote));
  if (ok(sentence.trim())) return sentence.trim();
  const sorted = (cuts: Iterable<number>) => [...new Set(cuts)].sort((a, b) => a - b);
  const clauses = sorted([
    0,
    sentence.length,
    ...[...sentence.matchAll(/[;,:()|–—]/g)].map((match) => match.index + 1),
  ]);
  const byClause = shortestBetween(sentence, clauses, start, end, ok);
  if (byClause !== null) return byClause;
  const words = sorted([
    0,
    sentence.length,
    ...[...sentence.matchAll(/\s+/g)].map((match) => match.index),
  ]);
  return shortestBetween(sentence, words, start, end, ok);
}

// ---------------------------------------------------------------------------------------------
// Events

const ANNUAL_MEETING = /\bannual\s+(?:membership\s+|members[’']?\s+|business\s+)?meetings?\b/iu;
const ELECTION = /\belections?\b/iu;
const VOTING = /\b(?:vot(?:e|es|ed|ing)|ballots?|polls?|elections?)\b/iu;
const BOARD = /\b(?:directors?|trustees?|board)\b/iu;
const NOMINATION =
  /\b(?:nominat\w*|petitions?|candidate\s+(?:applications?|packets?|forms?|filing)|declarations?\s+of\s+candidacy|(?:apply|application)\s+to\s+run)\b/iu;
const CLOSES =
  /\b(?:(?:must|should)\s+be\s+(?:received|returned|postmarked|submitted|cast)|received\s+by|returned\s+by|postmarked\s+by|due|deadline|clos(?:e|es|ed|ing)|ends?|ending|until|through|thru|no\s+later\s+than)\b/iu;
const OPENS = /\b(?:open(?:s|ed|ing)?|begin(?:s|ning)?|start(?:s|ing)?|mailed|sent)\b/iu;
/** The words between the two dates of a range (`May 1, 2026 through May 31, 2026`). */
const RANGE_JOIN = /^\s*(?:to|through|thru|until|-|–|—)\s*$/iu;
/** A benefit or payment choice called an election, which is no board election. */
const NOT_BOARD_ELECTION =
  /\b(?:(?:benefit|payment|payout|option|beneficiary|tax|withholding|deferral|deferred|coverage|plan|retirement|irrevocable)\s+elections?|elections?\s+(?:forms?|of\s+(?:benefits?|coverage|payment)))\b/iu;

/** What a quote must say for each event, beside its date. */
const EVENT_WORDS: Readonly<Record<ElectionEvent, RegExp>> = {
  annual_meeting: ANNUAL_MEETING,
  election: ELECTION,
  nomination_deadline: NOMINATION,
  voting_opens: /\b(?:open(?:s|ed|ing)?|begin(?:s|ning)?|start(?:s|ing)?|mailed|sent|from)\b/iu,
  voting_closes: new RegExp(String.raw`${CLOSES.source}|\s(?:to|-|–|—)\s`, 'iu'),
};

function lastIndexOf(pattern: RegExp, value: string): number {
  let last = -1;
  for (const match of value.matchAll(new RegExp(pattern.source, 'giu'))) last = match.index;
  return last;
}

/** Where a date stands in its sentence. */
type DatePlace = {
  /** The words between the date and the date before it (or the sentence's start). */
  readonly window: string;
  /** The sentence has no other date. */
  readonly only: boolean;
  /** The next date follows through a range word: this one opens the range. */
  readonly opensRange: boolean;
};

/**
 * The events a date is. A board election's sentence (one about voting, ballots, nominations or an
 * election of directors or trustees, or any such sentence on an election page) gives a nomination deadline,
 * a voting window's opening or closing from the nearest such word before the date, or else the
 * election itself; an annual meeting's sentence gives the meeting. A date the words do not tie to
 * one of these is no event.
 */
export function eventsForDate(
  sentence: string,
  place: DatePlace,
  electionPage: boolean,
): readonly ElectionEvent[] {
  const election =
    (VOTING.test(sentence) || NOMINATION.test(sentence)) &&
    !NOT_BOARD_ELECTION.test(sentence) &&
    (BOARD.test(sentence) || electionPage);
  const annual = ANNUAL_MEETING.test(sentence);
  if (!election && !annual) return [];
  if (election) {
    if (NOMINATION.test(place.window)) return ['nomination_deadline'];
    if (RANGE_JOIN.test(place.window)) return ['voting_closes'];
    const closes = lastIndexOf(CLOSES, place.window);
    const opens = lastIndexOf(OPENS, place.window);
    if (closes >= 0 || opens >= 0) return closes > opens ? ['voting_closes'] : ['voting_opens'];
    if (place.opensRange) return ['voting_opens'];
  }
  const scope =
    ANNUAL_MEETING.test(place.window) || ELECTION.test(place.window)
      ? place.window
      : place.only
        ? sentence
        : '';
  const out: ElectionEvent[] = [];
  if (ANNUAL_MEETING.test(scope)) out.push('annual_meeting');
  if (election && ELECTION.test(scope)) out.push('election');
  return out;
}

/** True when the quote is on the page and states the event and the date (PIPE-grounding). */
export function eventGrounded(fact: ElectionEventFact, page: TextKeys): boolean {
  return (
    isQuoteGrounded(fact.quote, page) &&
    datesIn(fact.quote).some((mention) => mention.iso === fact.date) &&
    EVENT_WORDS[fact.event].test(fact.quote)
  );
}

function withinWindow(iso: string, today: string): boolean {
  const day = Date.parse(`${iso}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  return day >= now - EVENT_PAST_DAYS * DAY_MS && day <= now + EVENT_FUTURE_DAYS * DAY_MS;
}

/**
 * The annual meeting and election dates a page's text states, each grounded against the page.
 * `electionPage` is true for a page whose role is an election or annual meeting page, where a
 * sentence need not name the board itself.
 */
export function eventsIn(input: {
  readonly text: string;
  readonly url: string;
  readonly electionPage: boolean;
  readonly today: string;
  readonly checkedAt: string;
}): readonly ElectionEventFact[] {
  const keys = textKeys(input.text);
  const out: ElectionEventFact[] = [];
  for (const sentence of sentencesIn(input.text)) {
    const mentions = datesIn(sentence);
    mentions.forEach((mention, index) => {
      const before = mentions[index - 1];
      const after = mentions[index + 1];
      const place: DatePlace = {
        window: sentence.slice(before?.end ?? 0, mention.start),
        only: mentions.length === 1,
        opensRange:
          after !== undefined && RANGE_JOIN.test(sentence.slice(mention.end, after.start)),
      };
      if (!withinWindow(mention.iso, input.today)) return;
      for (const event of eventsForDate(sentence, place, input.electionPage)) {
        const quote = quoteAround(sentence, mention.start, mention.end, [EVENT_WORDS[event]]);
        if (quote === null) continue;
        const fact = ElectionEventFactSchema.safeParse({
          event,
          date: mention.iso,
          source_url: input.url,
          quote,
          checked_at: input.checkedAt,
        });
        if (fact.success && eventGrounded(fact.data, keys)) out.push(fact.data);
      }
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Member counts

const NUMBER = String.raw`(?<![0-9.,])([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{2,7})(?![0-9]|[.,][0-9])`;
const AS_OF = String.raw`(?:\s+as\s+of\s+[A-Za-z]+\.?\s+[0-9]{1,2},?\s+[0-9]{4})?`;
const JOIN = String.raw`\s*(?:[:\-–]|\bwas\b|\bis\b|\bof\b|\btotal(?:ed|led|s)?\b|\breached\b|=)?\s*`;
const RETIRED_WORDS = String.raw`(?:retirees|retired\s+members|annuitants|retirants)`;
const NOT_BENEFICIARIES = String.raw`(?!\s+(?:and|&)\s+(?:beneficiar|survivor|disab))`;

const COUNT_PATTERNS: readonly { readonly group: MemberGroup; readonly pattern: RegExp }[] = [
  {
    group: 'total',
    pattern: new RegExp(
      String.raw`\btotal\s+(?:system\s+)?membership\b${AS_OF}${JOIN}${NUMBER}`,
      'giu',
    ),
  },
  {
    group: 'total',
    pattern: new RegExp(String.raw`\btotal\s+members\b${AS_OF}${JOIN}${NUMBER}`, 'giu'),
  },
  { group: 'total', pattern: new RegExp(String.raw`${NUMBER}\s+total\s+members\b`, 'giu') },
  {
    group: 'active',
    pattern: new RegExp(
      String.raw`\bactive\s+members\b(?!\s+(?:and|&))${AS_OF}${JOIN}${NUMBER}`,
      'giu',
    ),
  },
  {
    group: 'active',
    pattern: new RegExp(String.raw`${NUMBER}\s+active\s+members\b(?!\s+(?:and|&))`, 'giu'),
  },
  {
    group: 'retired',
    pattern: new RegExp(
      String.raw`\b${RETIRED_WORDS}\b${NOT_BENEFICIARIES}${AS_OF}${JOIN}${NUMBER}`,
      'giu',
    ),
  },
  {
    group: 'retired',
    pattern: new RegExp(String.raw`${NUMBER}\s+${RETIRED_WORDS}\b${NOT_BENEFICIARIES}`, 'giu'),
  },
];

const APPROXIMATE_BEFORE =
  /(?:more\s+than|over|nearly|approximately|approx\.?|about|almost|roughly|around|some|exceed(?:s|ing)?|up\s+to|less\s+than|under|fewer\s+than|~)\s*$/iu;
const APPROXIMATE_AFTER = /^\s*(?:\+|million|thousand|percent|%|\.[0-9])/iu;

function digitsOf(written: string): number {
  return Number(written.replace(/,/g, ''));
}

function countWritten(count: number, quote: string): boolean {
  const plain = String(count);
  const grouped = count.toLocaleString('en-US');
  return [plain, grouped].some((form) =>
    new RegExp(String.raw`(?<![0-9.,])${form}(?![0-9]|[.,][0-9])`, 'u').test(quote),
  );
}

const GROUP_WORDS: Readonly<Record<MemberGroup, RegExp>> = {
  total: /\btotal\b/iu,
  active: /\bactive\s+members\b/iu,
  retired: new RegExp(String.raw`\b${RETIRED_WORDS}\b`, 'iu'),
};

/** True when the quote is on the page and states the group and the count (PIPE-grounding). */
export function countGrounded(fact: MemberCountFact, page: TextKeys): boolean {
  return (
    isQuoteGrounded(fact.quote, page) &&
    countWritten(fact.count, fact.quote) &&
    GROUP_WORDS[fact.group].test(fact.quote) &&
    (fact.as_of === null || datesIn(fact.quote).some((mention) => mention.iso === fact.as_of))
  );
}

/** The member counts an annual report's text states exactly, each grounded against the report. */
export function memberCountsIn(input: {
  readonly text: string;
  readonly url: string;
  readonly checkedAt: string;
}): readonly MemberCountFact[] {
  const keys = textKeys(input.text);
  const out: MemberCountFact[] = [];
  for (const sentence of sentencesIn(input.text)) {
    for (const { group, pattern } of COUNT_PATTERNS) {
      for (const match of sentence.matchAll(pattern)) {
        const written = match[1] ?? '';
        const at = match.index + match[0].lastIndexOf(written);
        if (APPROXIMATE_BEFORE.test(sentence.slice(Math.max(0, at - 30), at))) continue;
        if (APPROXIMATE_AFTER.test(sentence.slice(at + written.length))) continue;
        const count = digitsOf(written);
        // A plain four-digit number in the range of years is a year, not a count.
        if (!written.includes(',') && written.length === 4 && count >= 1900 && count <= 2100)
          continue;
        const quote = quoteAround(sentence, match.index, match.index + match[0].length, [
          GROUP_WORDS[group],
        ]);
        if (quote === null) continue;
        const asOfMatch = /\bas\s+of\s+/iu.exec(quote);
        const asOf =
          asOfMatch === null
            ? null
            : (datesIn(quote).find(
                (mention) => mention.start === asOfMatch.index + asOfMatch[0].length,
              )?.iso ?? null);
        const fact = MemberCountFactSchema.safeParse({
          group,
          count,
          as_of: asOf,
          source_url: input.url,
          quote,
          checked_at: input.checkedAt,
        });
        if (fact.success && countGrounded(fact.data, keys)) out.push(fact.data);
      }
    }
  }
  return out;
}

/**
 * One count per group: the group's only value, else the only value of its newest `as_of`. A group
 * whose reports state two values with no newer date to tell them apart is left out (`conflicts`).
 */
export function decideMemberCounts(facts: readonly MemberCountFact[]): {
  readonly kept: readonly MemberCountFact[];
  readonly conflicts: readonly MemberGroup[];
} {
  const kept: MemberCountFact[] = [];
  const conflicts: MemberGroup[] = [];
  for (const group of MEMBER_GROUPS) {
    const own = facts.filter((fact) => fact.group === group);
    if (own.length === 0) continue;
    const values = new Set(own.map((fact) => fact.count));
    const first = own[0];
    if (values.size === 1 && first !== undefined) {
      kept.push(own.find((fact) => fact.as_of !== null) ?? first);
      continue;
    }
    const dated = own.filter((fact) => fact.as_of !== null);
    const newest = dated.reduce<string | null>(
      (max, fact) => (max === null || (fact.as_of ?? '') > max ? fact.as_of : max),
      null,
    );
    const atNewest = dated.filter((fact) => fact.as_of === newest);
    const newestValues = new Set(atNewest.map((fact) => fact.count));
    const pick = atNewest[0];
    if (newest !== null && newestValues.size === 1 && pick !== undefined) kept.push(pick);
    else conflicts.push(group);
  }
  return { kept, conflicts };
}

// ---------------------------------------------------------------------------------------------
// What a row gives an office

/** The group of members a trustee office's template title says elects it, or null. */
export function electorateGroup(title: string): MemberGroup | null {
  const value = title.toLowerCase().replace(/[’]/g, "'");
  if (
    /\belected\s+by\s+all\s+members\b/.test(value) ||
    /\belected\s+by\s+the\s+(?:members|membership)\s+of\s+the\s+(?:system|association|fund)$/.test(
      value,
    )
  ) {
    return 'total';
  }
  if (
    /\belected\s+by\s+the\s+(?:retired\s+members|retirees)(?:\s+of\s+the\s+(?:system|association|fund))?$/.test(
      value,
    )
  ) {
    return 'retired';
  }
  if (
    /\belected\s+by\s+the\s+active\s+members(?:\s+of\s+the\s+(?:system|association|fund))?$/.test(
      value,
    )
  ) {
    return 'active';
  }
  return null;
}

/** A value read from a page, as medium-confidence field metadata (PIPE-confidence). */
export function pageFieldMeta(fact: {
  readonly source_url: string;
  readonly quote: string;
  readonly checked_at: string;
}): FieldMetaRow {
  return FieldMetaRowSchema.parse({
    source_url: fact.source_url,
    quote: fact.quote,
    confidence: 'medium',
    checked_at: fact.checked_at,
  });
}

export type ElectorateResult =
  | { readonly kind: 'value'; readonly electorate: number; readonly meta: FieldMetaRow }
  | {
      readonly kind: 'none';
      readonly reason: 'not_this_system' | 'group_unstated' | 'count_unstated';
    };

/**
 * A pension trustee office's `electorate` (R-037): the system's count of the group of members its
 * title says elect it, from the system's annual report. Nothing when the title names a narrower
 * group (one division, one plan) or the report states no exact count of that group.
 */
export function pensionElectorate(
  entry: Pick<PensionEntry, 'key' | 'title'>,
  row: CoopElectionRow,
): ElectorateResult {
  if (row.kind !== 'pension' || !row.target_key.startsWith('pension:')) {
    return { kind: 'none', reason: 'not_this_system' };
  }
  const group = electorateGroup(entry.title);
  if (group === null) return { kind: 'none', reason: 'group_unstated' };
  const fact = row.member_counts.find((count) => count.group === group);
  if (fact === undefined) return { kind: 'none', reason: 'count_unstated' };
  return { kind: 'value', electorate: fact.count, meta: pageFieldMeta(fact) };
}

export type NextEvent =
  | { readonly kind: 'date'; readonly fact: ElectionEventFact }
  | { readonly kind: 'none'; readonly reason: 'none_stated' | 'conflict' };

/**
 * The next date of an event on or after `today`. Two different dates for the event in the same
 * calendar year leave it unknown (`conflict`): one of them is stale or about another meeting.
 */
export function nextEvent(row: CoopElectionRow, event: ElectionEvent, today: string): NextEvent {
  const upcoming = row.events
    .filter((fact) => fact.event === event && fact.date >= today)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const first = upcoming[0];
  if (first === undefined) return { kind: 'none', reason: 'none_stated' };
  const sameYear = upcoming.filter((fact) => fact.date.slice(0, 4) === first.date.slice(0, 4));
  if (new Set(sameYear.map((fact) => fact.date)).size > 1)
    return { kind: 'none', reason: 'conflict' };
  return { kind: 'date', fact: first };
}

// ---------------------------------------------------------------------------------------------
// Links

const ELECTION_LINK =
  /\b(?:(?:board|director|trustee)s?\s+elections?|elections?|vot(?:e|ing)|ballots?|nominat\w*|candidates?)\b/iu;
const ANNUAL_MEETING_LINK = /\bannual\s+(?:membership\s+|members\s+)?meetings?\b/iu;
const ANNUAL_REPORT_LINK =
  /\b(?:annual\s+(?:comprehensive\s+)?financial\s+reports?|comprehensive\s+annual\s+financial\s+reports?|popular\s+annual\s+financial\s+reports?|annual\s+reports?|acfr|cafr|pafr)\b/iu;
const COOP_HUB =
  /\b(?:about(?:\s+us)?|my\s+coop|our\s+coop|membership|member\s+services|governance|board\s+of\s+directors|board|leadership|news|events)\b/iu;
const PENSION_HUB =
  /\b(?:about(?:\s+us)?|governance|board\s+of\s+trustees|board|trustees|leadership|reports?|publications|financial\s+reports?|investments?\s+reports?)\b/iu;
/** Campaigns about public elections, and pages that are no board's. */
const NOT_ELECTION_LINK =
  /\b(?:co\s?ops?\s+vote|voter\s+registration|register\s+to\s+vote|polling\s+place|candidate\s+forum)\b/iu;
const HUBS_MAX = 2;

/** The path of a URL as words: decoded, separators as spaces, lower case. */
function pathWords(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return '';
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    // the encoded form is kept
  }
  return path
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\.(?:aspx?|php|html?|jsp|cfm|pdf)$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export type ClassifiedLink = {
  readonly url: string;
  readonly role: PageRole | 'hub';
  readonly score: number;
  /** For an annual report, the newest year its anchor or path names; 0 when none. */
  readonly year: number;
};

/** A link's role for a target kind, from its anchor and path; null when it is none of them. */
export function classifyLink(link: Link, kind: TargetKind): ClassifiedLink | null {
  const words = `${nameText(link.anchor)} ${pathWords(link.url)}`;
  if (NOT_ELECTION_LINK.test(words) || NOT_BOARD_ELECTION.test(words)) return null;
  if (ANNUAL_MEETING_LINK.test(words)) {
    return { url: link.url, role: 'annual_meeting', score: 4, year: 0 };
  }
  if (ELECTION_LINK.test(words)) return { url: link.url, role: 'election', score: 4, year: 0 };
  if (kind === 'pension' && ANNUAL_REPORT_LINK.test(words)) {
    const years = [...words.matchAll(/\b(?:fy\s?)?((?:20)[0-9]{2})\b/g)].map((m) => Number(m[1]));
    return { url: link.url, role: 'annual_report', score: 3, year: Math.max(0, ...years) };
  }
  if (/\bboard\s+of\s+(?:directors|trustees)\b/iu.test(words)) {
    return { url: link.url, role: 'board', score: 2, year: 0 };
  }
  if ((kind === 'coop' ? COOP_HUB : PENSION_HUB).test(words)) {
    return { url: link.url, role: 'hub', score: 1, year: 0 };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Naming

/** Texts that name a site's owner: title, site name, headings, header, footer and logo text. */
export function namingTexts(html: string): readonly string[] {
  const $ = load(html);
  const texts: string[] = [];
  const push = (value: string | undefined) => {
    const clean = (value ?? '').replace(/\s+/g, ' ').trim();
    if (clean !== '') texts.push(clean.slice(0, 2000));
  };
  push($('title').first().text());
  push($('meta[property="og:site_name"]').attr('content'));
  push($('meta[name="application-name"]').attr('content'));
  push($('meta[property="og:title"]').attr('content'));
  $('h1').each((_, el) => {
    push($(el).text());
  });
  $('header, footer, [role=banner], [role=contentinfo]').each((_, el) => {
    push($(el).text());
  });
  $('img[alt]').each((_, el) => {
    const alt = $(el).attr('alt') ?? '';
    if (/\blogo\b/i.test(alt) || $(el).closest('header, footer, [class*=logo]').length > 0)
      push(alt);
  });
  return texts;
}

/** True when a home page names the target: a name as a phrase, or every word of a co-op's name. */
export function namesTarget(
  html: string,
  target: Pick<ElectionTarget, 'names' | 'nameWords' | 'fromReturn'>,
): boolean {
  if (target.fromReturn) {
    const expected = normaliseOrgName(target.names[0] ?? '');
    // A distinctive word alone (e.g. a place) cannot corroborate an IRS lead.
    return (
      expected.length >= 3 &&
      namingTexts(html).some((text) =>
        text.split(/(?:[|©–—]|\s-\s)/u).some((part) => normaliseOrgName(part) === expected),
      )
    );
  }
  const texts = namingTexts(html).map((value) => ` ${nameText(value)} `);
  if (target.nameWords !== null && target.nameWords.length > 0) {
    const words = target.nameWords;
    if (texts.some((value) => words.every((word) => value.includes(` ${word} `)))) return true;
  }
  return target.names.some((name) => {
    const phrase = nameText(name);
    return phrase.length >= 3 && texts.some((value) => value.includes(` ${phrase} `));
  });
}

// ---------------------------------------------------------------------------------------------
// Requests

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;

type Answer =
  | {
      readonly kind: 'page';
      readonly finalUrl: string;
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
      readonly html: string | null;
    }
  | { readonly kind: 'refused'; readonly outcome: TargetOutcome; readonly hostWide: boolean };

function refusal(result: Exclude<FetchResult, { kind: 'ok' }>): {
  outcome: TargetOutcome;
  hostWide: boolean;
} {
  switch (result.kind) {
    case 'challenge':
      return { outcome: 'challenged', hostWide: true };
    case 'not_modified':
    case 'error':
      return { outcome: 'unreachable', hostWide: false };
    case 'disallowed':
      switch (result.reason) {
        case 'blocked_host':
        case 'needs_browser':
        case 'local_only':
        case 'terms_unread':
          return { outcome: 'blocked', hostWide: true };
        case 'daily_cap':
        case 'retry_later':
        case 'host_cap':
          return { outcome: 'deferred', hostWide: true };
        case 'election_night':
        case 'election_night_pace':
        case 'not_https':
          return { outcome: 'unreachable', hostWide: false };
      }
  }
}

/** Whether the walk may ask for `url`: a host read only in another fetch class is never walked. */
function crawlable(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const cls = RECORD_HOST_CLASSES[host];
  return cls === undefined || cls === 'crawl';
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

async function request(
  ctx: RunContext,
  state: string,
  url: string,
  follow: (url: string) => boolean,
  transient = false,
): Promise<Answer> {
  let result: FetchResult;
  try {
    if (transient) {
      const refused = { kind: 'refused', outcome: 'excluded', hostWide: true } as const;
      if (!follow(url)) return refused;
      const chunks: Uint8Array[] = [];
      const headers: { contentType: string | null } = { contentType: null };
      const streamed = await ctx.fetcher.stream(
        {
          url,
          class: 'crawl',
          state,
          followRedirect: follow,
          transientStream: true,
          maxBytes: 3_000_000,
        },
        async (body, meta) => {
          headers.contentType = meta.contentType;
          for await (const chunk of body) {
            if (!(chunk instanceof Uint8Array)) return 'abort';
            chunks.push(chunk);
          }
          return 'done';
        },
      );
      if (streamed.kind !== 'streamed') return { kind: 'refused', ...refusal(streamed) };
      if (!follow(streamed.finalUrl)) return refused;
      if (streamed.status !== 200 || streamed.aborted)
        return { kind: 'refused', outcome: 'unreachable', hostWide: false };
      const bytes = Buffer.concat(chunks);
      const { contentType } = headers;
      const html = HTML_TYPE.test(contentType ?? '') ? decodeHtml(bytes, contentType) : null;
      return { kind: 'page', finalUrl: streamed.finalUrl, bytes, contentType, html };
    }
    result = await ctx.fetcher.fetch({ url, class: 'crawl', state, followRedirect: follow });
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      return { kind: 'refused', outcome: 'excluded', hostWide: true };
    }
    if (error instanceof BucketKeyError) {
      return { kind: 'refused', outcome: 'unreachable', hostWide: false };
    }
    throw error;
  }
  if (result.kind !== 'ok') return { kind: 'refused', ...refusal(result) };
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'refused', outcome: 'unreachable', hostWide: false };
  const html = HTML_TYPE.test(result.contentType?.trim() ?? '')
    ? decodeHtml(bytes, result.contentType)
    : null;
  return { kind: 'page', finalUrl: result.finalUrl, bytes, contentType: result.contentType, html };
}

/** The registers the walk reads: terms decisions by host and the hosts no request may reach. */
export type ElectionRegisters = Pick<BodiesRegisters, 'termsDecisions' | 'excludedHosts'>;

/** A site's bounds: its domain for a site at its root; its exact hosts for a page on a portal. */
function boundsOf(site: string, finalUrl: string): SiteBounds {
  const hosts = new Set([hostOf(site), hostOf(finalUrl)]);
  const atRoot = new URL(site).pathname === '/';
  return {
    hosts,
    domains: atRoot ? new Set([...hosts].map((host) => registrableDomain(host))) : new Set(),
  };
}

function emptyRow(target: ElectionTarget, outcome: TargetOutcome, today: string): CoopElectionRow {
  return {
    target_key: target.key,
    kind: target.kind,
    state: target.state,
    site: target.site,
    outcome,
    pages: [],
    events: [],
    member_counts: [],
    read_on: today,
  };
}

export type TargetResult = {
  readonly row: CoopElectionRow;
  /** Member-count groups whose reports disagreed. */
  readonly conflicts: readonly MemberGroup[];
};

function byRank(a: ClassifiedLink, b: ClassifiedLink): number {
  return (
    b.score - a.score || b.year - a.year || a.url.length - b.url.length || (a.url < b.url ? -1 : 1)
  );
}

/**
 * One target: its home page (which must name it), its terms (D-331 rule 6), then its election,
 * annual meeting, board and (for a pension system) annual report pages, opened in rank order on
 * its own site, one hub level deep, within its request budget. A refusal about the host ends the
 * walk; what was read before it is kept.
 */
export async function readTarget(
  ctx: RunContext,
  target: ElectionTarget,
  registers: ElectionRegisters,
): Promise<TargetResult> {
  const fail = (outcome: TargetOutcome): TargetResult => ({
    row: CoopElectionRowSchema.parse(emptyRow(target, outcome, ctx.today)),
    conflicts: [],
  });
  if (target.site === null) return fail('no_site');
  if (
    target.fromReturn &&
    !target.nameWords?.some((word) => /[a-z]/.test(word) && !GENERIC_COOP_WORDS.has(word))
  )
    return fail('not_named');
  const host = hostOf(target.site);
  if (forbiddenPlatformOf(host) !== null) return fail('forbidden_platform');
  if (registers.excludedHosts.has(host)) return fail('excluded');
  if (registers.termsDecisions.get(host) === 'refuse') return fail('terms_refused');
  let budget = target.kind === 'coop' ? COOP_REQUESTS_MAX : PENSION_REQUESTS_MAX;
  const allowed = (url: string): boolean => {
    if (!target.fromReturn) return true;
    if (safeHttpsUrl(url) !== url || isSignInUrl(url)) return false;
    const { hostname, port, search } = new URL(url);
    const apex = host.replace(/^www\./, '');
    return (
      !port &&
      !search &&
      (hostname === apex || hostname === 'www.' + apex) &&
      ![apex, 'www.' + apex].some(
        (h) => registers.excludedHosts.has(h) || registers.termsDecisions.get(h) === 'refuse',
      )
    );
  };
  const homeFollow = (url: string): boolean =>
    allowed(url) &&
    !isSignInUrl(url) &&
    crawlable(url) &&
    forbiddenPlatformOf(hostOf(url)) === null;
  budget -= 1;
  const home = await request(ctx, target.state, target.site, homeFollow, target.fromReturn);
  if (home.kind === 'refused') return fail(home.outcome);
  if (home.html === null) return fail('not_html');
  const homeUrl = safeHttpsUrl(home.finalUrl) ?? target.site;
  const finalHost = hostOf(homeUrl);
  if (registers.excludedHosts.has(finalHost)) return fail('excluded');
  const decision = registers.termsDecisions.get(finalHost);
  if (decision === 'refuse') return fail('terms_refused');
  if (!namesTarget(home.html, target)) return fail('not_named');
  const bounds = boundsOf(target.site, homeUrl);
  const follow = (url: string): boolean =>
    allowed(url) &&
    inBounds(url, bounds) &&
    crawlable(url) &&
    forbiddenPlatformOf(hostOf(url)) === null;

  if (decision !== 'allow') {
    // The ordinary terms finder considers same-domain links only. A terms link outside
    // a return lead's approved bounds cannot be taken as an absent terms notice.
    if (
      target.fromReturn &&
      pageLinks(home.html, homeUrl).some(
        ({ url, anchor }) =>
          !follow(url) &&
          (TERMS_LINK_RULE.test(anchor) || TERMS_LINK_RULE.test(new URL(url).pathname)),
      )
    )
      return fail('terms_unread');
    const link = findTermsLink(home.html, homeUrl);
    const termsUrl = link === null ? null : safeHttpsUrl(link);
    if (target.fromReturn && link !== null && (termsUrl === null || !follow(termsUrl)))
      return fail('terms_unread');
    if (termsUrl !== null) {
      if (budget < 1) return fail('terms_unread');
      budget -= 1;
      const terms = await request(ctx, target.state, termsUrl, follow, target.fromReturn);
      if (terms.kind !== 'page')
        return fail(target.fromReturn && terms.hostWide ? terms.outcome : 'terms_unread');
      const termsText = await mainText(terms.contentType, termsUrl, terms.bytes);
      if (termsText === null) return fail('terms_unread');
      if (screenTerms(termsText).held) return fail('terms_held');
    }
  }

  const checkedAt = ctx.now.toISOString();
  const pages: ElectionPage[] = [{ url: homeUrl, role: 'home' }];
  const events: ElectionEventFact[] = [];
  const counts: MemberCountFact[] = [];
  const read = async (url: string, role: PageRole, bytes: Uint8Array, type: string | null) => {
    const body = await mainText(type, url, bytes);
    if (body === null) return;
    events.push(
      ...eventsIn({
        text: body,
        url,
        electionPage: role === 'election' || role === 'annual_meeting',
        today: ctx.today,
        checkedAt,
      }),
    );
    if (role === 'annual_report') counts.push(...memberCountsIn({ text: body, url, checkedAt }));
  };
  await read(homeUrl, 'home', home.bytes, home.contentType);

  const seen = new Set<string>([homeUrl, target.site]);
  const minYear = Number(ctx.today.slice(0, 4)) - ANNUAL_REPORT_MAX_AGE_YEARS;
  const candidates = (html: string, from: string, hubs: boolean): ClassifiedLink[] => {
    const out: ClassifiedLink[] = [];
    for (const link of pageLinks(html, from)) {
      if (seen.has(link.url) || !follow(link.url)) continue;
      const classified = classifyLink(link, target.kind);
      if (classified === null || (!hubs && classified.role === 'hub')) continue;
      if (classified.role === 'annual_report' && classified.year < minYear) continue;
      if (classified.role === 'hub' && looksLikePdf(link.url)) continue;
      seen.add(link.url);
      out.push(classified);
    }
    return out.sort(byRank);
  };
  const named: ClassifiedLink[] = target.pages
    .filter((url) => !seen.has(url) && follow(url))
    .map((url) => ({ url, role: 'board' as const, score: 5, year: 0 }));
  for (const link of named) seen.add(link.url);
  const queue: ClassifiedLink[] = [...named, ...candidates(home.html, homeUrl, true)];
  let hubsOpened = 0;
  let reportsOpened = 0;
  let stopped = false;
  while (queue.length > 0 && budget > 0 && !stopped && pages.length < PAGES_MAX) {
    queue.sort(byRank);
    const link = queue.shift();
    if (link === undefined) break;
    if (link.role === 'hub' && hubsOpened >= HUBS_MAX) continue;
    if (link.role === 'annual_report' && reportsOpened >= ANNUAL_REPORTS_MAX) continue;
    budget -= 1;
    const answer = await request(ctx, target.state, link.url, follow, target.fromReturn);
    if (answer.kind === 'refused') {
      if (target.fromReturn && answer.hostWide && answer.outcome !== 'deferred')
        return fail(answer.outcome);
      if (answer.hostWide) stopped = true;
      continue;
    }
    const url = safeHttpsUrl(answer.finalUrl) ?? link.url;
    if (link.role === 'hub') hubsOpened += 1;
    if (link.role === 'annual_report') reportsOpened += 1;
    const role: PageRole = link.role === 'hub' ? 'board' : link.role;
    pages.push({ url, role });
    await read(url, role, answer.bytes, answer.contentType);
    if (answer.html !== null && (link.role === 'hub' || link.role === 'board')) {
      queue.push(...candidates(answer.html, url, false));
    }
  }

  const unique = new Map<string, ElectionEventFact>();
  for (const fact of events) {
    const key = `${fact.event}|${fact.date}`;
    if (!unique.has(key)) unique.set(key, fact);
  }
  const decided = decideMemberCounts(counts);
  const row = CoopElectionRowSchema.parse({
    ...emptyRow(target, 'read', ctx.today),
    site: target.site,
    pages,
    events: [...unique.values()]
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.event < b.event ? -1 : 1))
      .slice(0, EVENTS_MAX),
    member_counts: decided.kept,
  });
  return { row, conflicts: decided.conflicts };
}

export type ElectionCounts = Readonly<Record<string, number>>;

/**
 * Every target of the states in scope, TARGETS_IN_FLIGHT at a time, in key order. Counts are by
 * kind and outcome, by event, and by member-count group; the log carries counts only.
 */
export async function readElectionTargets(
  ctx: RunContext,
  targets: readonly ElectionTarget[],
  registers: ElectionRegisters,
  states: ReadonlySet<string> | 'all',
): Promise<{ readonly rows: readonly CoopElectionRow[]; readonly counts: ElectionCounts }> {
  const scoped = targets
    .filter((target) => states === 'all' || states.has(target.state))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const results: TargetResult[] = new Array<TargetResult>(scoped.length);
  let next = 0;
  const worker = async () => {
    while (next < scoped.length) {
      const index = next;
      next += 1;
      const target = scoped[index];
      if (target !== undefined) results[index] = await readTarget(ctx, target, registers);
    }
  };
  await Promise.all(Array.from({ length: Math.min(TARGETS_IN_FLIGHT, scoped.length) }, worker));
  const counts: Record<string, number> = {};
  const add = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const rows: CoopElectionRow[] = [];
  for (const result of results) {
    rows.push(result.row);
    add(`${result.row.kind}_${result.row.outcome}`);
    for (const fact of result.row.events) add(`${result.row.kind}_event_${fact.event}`);
    for (const fact of result.row.member_counts) add(`pension_count_${fact.group}`);
    for (const group of result.conflicts) add(`pension_count_conflict_${group}`);
  }
  ctx.log.info('coop_elections.read', counts);
  return { rows, counts };
}
