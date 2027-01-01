// The shared row of the state-published directories of local officials, and the helpers every
// directory reader uses: name splitting, official links, the personal-data guard (D-084) and the
// fetch outcome. A row holds only what its directory states, with the line it came from as the
// quote; anything the directory leaves out is null (never a guess). No contact field exists in the
// type: phones, emails and street addresses are dropped at parse, and a row whose text still
// carries one is dropped whole by `cleanRows`.
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  SOURCE_URL_MAX,
  assertNever,
  looksPersonal,
  nameKey,
  parseName,
  parseSafeUrl,
} from '@citizenrun/shared';
import type { Suffix } from '@citizenrun/shared';
import type { FetchClass, FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { isSuspiciousDomain } from '../../crawlers/domain-guard.ts';

type DirectoryFetchByteCounter = {
  bytes: number;
  readonly viaFetcher: boolean;
};

const directoryFetchByteStorage = new AsyncLocalStorage<DirectoryFetchByteCounter>();

/** Records fetched response bytes into the active directory-reader byte accumulator, if any. */
export function recordDirectoryFetchedBytes(bytes: number): void {
  const store = directoryFetchByteStorage.getStore();
  if (store !== undefined && !store.viaFetcher && bytes > 0) {
    store.bytes += bytes;
  }
}

/**
 * Runs a directory reader while measuring total fetched response bytes across `fetchBody` calls
 * (concurrency-safe via `AsyncLocalStorage`).
 */
export async function withDirectoryFetchBytes<T>(
  fn: () => Promise<T>,
): Promise<{ readonly result: T; readonly fetchedBytes: number }> {
  const store: DirectoryFetchByteCounter = { bytes: 0, viaFetcher: false };
  const result = await directoryFetchByteStorage.run(store, fn);
  return { result, fetchedBytes: store.bytes };
}

/**
 * Runs a directory reader with a byte-counting `ctx.fetcher` wrapper (and `AsyncLocalStorage`
 * fallback) so every reader automatically populates `fetchedBytes` on `kind === 'ok'` results
 * without modifying individual reader files.
 */
export async function attachMeasuredDirectoryBytes(
  ctx: RunContext,
  fn: (trackedCtx: RunContext) => Promise<DirectoryRead>,
): Promise<DirectoryRead> {
  const store: DirectoryFetchByteCounter = { bytes: 0, viaFetcher: true };
  const baseFetcher = ctx.fetcher;
  const wrappedFetcher: RunContext['fetcher'] = {
    ...baseFetcher,
    async fetch(req) {
      const res = await baseFetcher.fetch(req);
      if (res.kind === 'ok' && res.bytes > 0) {
        store.bytes += res.bytes;
      }
      return res;
    },
    async download(req, destKey) {
      const res = await baseFetcher.download(req, destKey);
      if (res.kind === 'ok' && res.bytes > 0) {
        store.bytes += res.bytes;
      }
      return res;
    },
    stream(req, consume) {
      return baseFetcher.stream(req, consume);
    },
  };
  const trackedCtx: RunContext = { ...ctx, fetcher: wrappedFetcher };
  const read = await directoryFetchByteStorage.run(store, () => fn(trackedCtx));
  if (read.kind === 'ok' && read.fetchedBytes === undefined && store.bytes > 0) {
    return { ...read, fetchedBytes: store.bytes };
  }
  return read;
}

/** The kind of local unit a directory row is about, as the directory names it. */
export type DirectoryUnitKind =
  | 'county'
  | 'city'
  | 'town'
  | 'village'
  | 'township'
  | 'borough'
  | 'municipality'
  | 'school_district'
  | 'special_district';

export type DirectoryUnit = {
  /** Postal code of the state. */
  readonly state: string;
  /** The unit's name as the directory writes it, without the kind (`Adelanto`, `Allegany`). */
  readonly name: string;
  readonly kind: DirectoryUnitKind | null;
  /** The county the unit lies in, as written; null when the directory does not say. */
  readonly county: string | null;
  /** Optional stable jurisdiction key when the source carries a unique unit identifier (e.g. `ut-school:1234`). */
  readonly key?: string | null;
};

/** A person's name as written and its parts from the shared name parser. */
export type HolderName = {
  readonly full: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: Suffix | null;
  readonly nickname: string | null;
};

export type SelectionMethod = 'elected' | 'appointed';

/**
 * One office, holder or unit fact of a directory, as the directory states it. A row about a unit as
 * a whole (its form of government, its body's size) has `officeTitle` null; a row about an office
 * with no holder named has `holder` null.
 */
export type DirectoryRow = {
  /** The directory's key (`DirectorySource.key`). */
  readonly directory: string;
  readonly unit: DirectoryUnit;
  /** The office's title as written (`Board of Supervisors`, `Mayor`, `Assessor`). */
  readonly officeTitle: string | null;
  /** The governing body's name as written (`City Council`, `Board of County Commissioners`). */
  readonly bodyName: string | null;
  /** The seat, district, ward or position label as written (`District 2`, `At Large`). */
  readonly seat: string | null;
  readonly holder: HolderName | null;
  /** The holder's role on the body as written (`President`, `Vice Mayor`, `Acting`). */
  readonly role: string | null;
  /** The party letter or name the directory prints beside the holder. */
  readonly party: string | null;
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as precise as written. */
  readonly termStart: string | null;
  readonly termEnd: string | null;
  /** The length of the office's term in years, when stated. */
  readonly termYears: number | null;
  /** True when the directory says the body's terms are staggered. */
  readonly staggered: boolean | null;
  readonly selection: SelectionMethod | null;
  /** The month (1 to 12) the unit's or seat's election is held in, when stated. */
  readonly electionMonth: number | null;
  /** The years the directory lists an election for this office or seat, ascending. */
  readonly electionYears: readonly number[];
  /** How many seats the directory lists for this office or seat in each of `electionYears`. */
  readonly seatsByYear: Readonly<Record<string, number>> | null;
  /** The election method as written (`Plurality`, `Nonpartisan primary`). */
  readonly electionMethod: string | null;
  /** How the body's members are elected, as written (`AL/D`, `At large`). */
  readonly electedFrom: string | null;
  /** The form of government as written (`Council Manager`, `Code Home Rule`). */
  readonly formOfGovernment: string | null;
  /** The number of members of the body, when stated. */
  readonly bodySize: number | null;
  /** The body's regular meeting schedule as written. */
  readonly meetingSchedule: string | null;
  /** The unit's official site (https). */
  readonly unitSite: string | null;
  /** The governing body's official page (https). */
  readonly bodyPage: string | null;
  /** The office's own page (https), such as a county auditor's page. */
  readonly officePage: string | null;
  /** A single person's own verified non-social contact/profile page (https), when unique. */
  readonly personWebsite?: string | null;
  /** True when the directory intentionally lists only a subset of a multi-seat board (e.g. president only), so it must never close or size an unsized board. */
  readonly partial?: boolean;
  /** True when the source prints no date/term and acts strictly as corroborating evidence that must never publish a holder alone without a second source. */
  readonly requiresSecondProof?: boolean;
  /** The page or file the row was read from (https). */
  readonly sourceUrl: string;
  /** The exact text the row's values came from. */
  readonly quote: string;
  /** The date the source was read, `YYYY-MM-DD`. */
  readonly readOn: string;
  /** Original save time of a verified hand save, retained across later replays. */
  readonly savedAt?: string;
  /** The date the directory states its contents are as of, when older than the read. */
  readonly asOf: string | null;
  /**
   * True ONLY when the official source explicitly states this seat is vacant (`holder: null`).
   * Never inferred from silence, missing cards, or unparseable text.
   */
  readonly vacant?: boolean;
  /**
   * Explicit restricted-electorate tag when a board is elected by a statutory non-universal
   * electorate (for example public-school parents, landowners, or taxpaying electors).
   */
  readonly restrictedElectorate?: 'parent_elected' | 'landowner' | 'taxpaying_elector' | null;
};

type RowRequired = 'directory' | 'unit' | 'sourceUrl' | 'quote' | 'readOn';

/** A row with every field the caller leaves out set to null (or empty, for the year list). */
export function directoryRow(
  fields: Pick<DirectoryRow, RowRequired> & Partial<Omit<DirectoryRow, RowRequired>>,
): DirectoryRow {
  return {
    officeTitle: null,
    bodyName: null,
    seat: null,
    holder: null,
    role: null,
    party: null,
    termStart: null,
    termEnd: null,
    termYears: null,
    staggered: null,
    selection: null,
    electionMonth: null,
    electionYears: [],
    seatsByYear: null,
    electionMethod: null,
    electedFrom: null,
    formOfGovernment: null,
    bodySize: null,
    meetingSchedule: null,
    unitSite: null,
    bodyPage: null,
    officePage: null,
    asOf: null,
    ...fields,
  };
}

/** Whitespace (including no-break spaces) collapsed to single spaces, trimmed. */
export function words(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

const ROTATION_DAY_MS = 86_400_000;

/** Whole UTC epoch day number for an ISO date (`YYYY-MM-DD`). */
export function utcEpochDay(isoDate: string): number {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  return Number.isFinite(ms) ? Math.floor(ms / ROTATION_DAY_MS) : 0;
}

/**
 * Selects a deterministic daily rotating window of up to `maxItems` from `items`
 * (`offset = (epochDay * maxItems) % items.length`), wrapping cleanly around the end of `items`.
 * Returns `items` unchanged when `items.length <= maxItems`.
 */
export function selectRotatingSlice<T>(
  items: readonly T[],
  maxItems: number,
  today: string,
): readonly T[] {
  const limit = Math.max(0, Math.floor(maxItems));
  if (limit === 0 || items.length === 0) return [];
  if (items.length <= limit) return items;
  const total = items.length;
  const epochDay = utcEpochDay(today);
  const offset = (((epochDay * limit) % total) + total) % total;
  const end = offset + limit;
  if (end <= total) {
    return items.slice(offset, end);
  }
  return [...items.slice(offset), ...items.slice(0, end - total)];
}

/**
 * Returns the ISO date one calendar year before `readOn` (`YYYY-MM-DD`), clamping Feb 29 to Feb 28.
 */
export function readerTermFloorDate(readOn: string): string {
  const year = Number(readOn.slice(0, 4)) - 1;
  const month = Number(readOn.slice(5, 7));
  const day = Number(readOn.slice(8, 10));
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
}

const NAME_WORD =
  /^(?:[\p{Lu}][\p{L}'’.-]*|[\p{Lu}]\.|(?:de|del|della|der|di|du|da|das|dos|el|la|las|le|los|van|von|st\.?|ter|ten|y|bin|ibn|al|mac)|(?:d|l)['’][\p{Lu}][\p{L}'’.-]*|(?:al|el)-[\p{Lu}][\p{L}'’.-]*|\(?["“][\p{L}'’.-]+["”]\)?|\(?['‘][\p{L}'’.-]+['’]\)?|\([\p{L}'’.-]+\))$/u;

/**
 * True ONLY when a name/holder cell explicitly states that the seat is vacant on the official
 * page. Never matches empty strings, missing rows, or generic non-name words.
 */
export function isExplicitVacancyText(raw: string): boolean {
  const cleaned = words(raw).replace(/^[-–—:()[\]\s]+|[-–—:()[\]\s]+$/gu, '');
  if (cleaned === '') return false;
  return /^(?:vacant(?:\s+(?:seat|position|office|district|ward))?|vacancy|(?:seat|position|office)\s+(?:is\s+)?(?:currently\s+)?vacant|currently\s+vacant|unfilled(?:\s+(?:seat|position|office))?)$/iu.test(
    cleaned,
  );
}

const NON_PERSON_EXACT_PLACEHOLDER_RE =
  /^(?:tbd|tba|unknown|pending|none|n\/a|administration|webmaster)$/iu;

const NON_PERSON_DIRECTORY_PHRASE_RE =
  /\b(?:not\s+(?:listed|available|applicable|filled|specified|assigned)|to\s+be\s+(?:determined|appointed|filled|announced)|open\s+(?:seat|position)|position\s+open|seat\s+open|city\s+hall|town\s+hall|village\s+hall|municipal\s+(?:building|office|center|hall)|county\s+(?:courthouse|building|office|commission|council|board)|school\s+(?:district|board|committee|office)|board\s+of\s+(?:education|directors|trustees|commissioners|selectmen|supervisors|aldermen)|select\s*board|city\s+council|town\s+council|village\s+council|water\s+district|utility\s+district|special\s+district|office\s+of\s+the|general\s+(?:mailbox|inquiry|inquiries|information|office)|customer\s+service|public\s+works|human\s+resources|contact\s+us|click\s+here|learn\s+more|read\s+more|view\s+(?:bio|profile|all|directory)|more\s+info(?:rmation)?|elected\s+officials?|appointed\s+officials?|staff\s+directory|board\s+members?|no\s+(?:name|record|listing)|coming\s+soon)\b/iu;

const PURE_OFFICE_TITLE_PHRASE_RE =
  /^(?:mayor|vice\s+mayor|mayor\s+pro\s+tem|city\s+council|town\s+council|council\s*member|alder(?:man|woman|person)|select(?:man|woman|person)|trustee|commissioner|director|president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|clerk|treasurer|recorder|auditor|assessor|sheriff|attorney|superintendent|secretary|member|at[- ]large|(?:district|ward|position|seat)\s+(?:no\.?\s*)?(?:\d+[a-z]?|[a-z]|i{1,3}|iv|vi{0,3}|ix|xi{0,3}))$/iu;

const NON_PERSON_EXACT_PHRASES: ReadonlySet<string> = new Set([
  'about us',
  'accessibility statement',
  'agendas and minutes',
  'all rights reserved',
  'animal control',
  'animal control officer',
  'appointed officials',
  'back to top',
  'bill pay',
  'board meetings',
  'board members',
  'budget information',
  'building department',
  'building inspector',
  'business hours',
  'business resources',
  'calendar of events',
  'campaign finance',
  'candidate information',
  'career opportunities',
  'cemetery districts',
  'charter and code',
  'city clerk',
  'city council',
  'city directory',
  'city government',
  'city hall',
  'city manager',
  'city treasurer',
  'click here',
  'code enforcement',
  'code of ordinances',
  'coming soon',
  'common council',
  'community services',
  'conservation districts',
  'contact info',
  'contact information',
  'contact us',
  'council meetings',
  'council members',
  'county clerk',
  'county courthouse',
  'county directory',
  'county government',
  'county treasurer',
  'customer service',
  'date updated',
  'department directory',
  'dog control',
  'dog control officer',
  'downloads and forms',
  'economic development',
  'effective date',
  'elected officials',
  'election information',
  'election results',
  'email address',
  'employee directory',
  'employment opportunities',
  'even year law',
  'fax number',
  'financial reports',
  'fire chief',
  'fire department',
  'fire districts',
  'forms and applications',
  'forms and documents',
  'frequently asked',
  'general election',
  'general information',
  'governing body',
  'government transparency',
  'health department',
  'highway department',
  'home page',
  'hospital districts',
  'how do i',
  'human resources',
  'human services',
  'job openings',
  'last updated',
  'learn more',
  'library districts',
  'local officials',
  'log in',
  'mailing address',
  'main content',
  'main menu',
  'meeting agendas',
  'meeting minutes',
  'minutes and agendas',
  'more info',
  'more information',
  'municipal code',
  'municipal directory',
  'municipal hall',
  'my account',
  'news and events',
  'next election',
  'no data',
  'none listed',
  'not applicable',
  'not available',
  'office hours',
  'official website',
  'online payments',
  'open government',
  'open seat',
  'page updated',
  'parks and recreation',
  'pay online',
  'pending appointment',
  'phone number',
  'physical address',
  'planning board',
  'planning commission',
  'police chief',
  'police department',
  'polling locations',
  'polling place',
  'primary election',
  'print page',
  'privacy policy',
  'public meetings',
  'public notices',
  'public records',
  'public safety',
  'public works',
  'quick links',
  'read more',
  'recreation department',
  'report a problem',
  'resident resources',
  'same as above',
  'sample ballot',
  'sanitary districts',
  'school districts',
  'search site',
  'see above',
  'select board',
  'sewer department',
  'share page',
  'sign in',
  'sign up',
  'site map',
  'skip to content',
  'skip to main',
  'social services',
  'special districts',
  'special election',
  'staff directory',
  'street address',
  'street department',
  'submit a request',
  'table of contents',
  'tax assessor',
  'tax collector',
  'terms of service',
  'terms of use',
  'to be announced',
  'to be determined',
  'town clerk',
  'town directory',
  'town government',
  'town hall',
  'town manager',
  'town treasurer',
  'under construction',
  'utility billing',
  'vacant seat',
  'view all',
  'village clerk',
  'village hall',
  'village treasurer',
  'visitor information',
  'vital statistics',
  'voter registration',
  'water department',
  'water districts',
  'web site',
  'zoning administrator',
  'zoning board',
]);

const NON_PERSON_PHRASE_RE =
  /\b(?:next\s+election|(?:general|primary|special|municipal|local|regular|upcoming|last)\s+election|election\s+(?:day|date|year|results?|board|commission|office|information|notice|schedule|cycle)|even\s+year\s+law|(?:general|local|state|municipal|town|village|city|county|election)\s+law|law\s+(?:office|firm|department|enforcement|director)|term\s+(?:ends?|expires?|exp\.?|length|limits?|starts?|begins?|of\s+office)|dog\s+(?:control|warden)(?:\s+officer)?|animal\s+(?:control|warden|shelter|services)(?:\s+officer)?|(?:weed|flood|vector|pest|mosquito|traffic|erosion|noise)\s+control|code\s+enforcement|building\s+(?:inspector|department)|zoning\s+(?:administrator|officer|board|commission|inspector)|planning\s+(?:board|commission|department|director)|(?:police|fire)\s+(?:chief|department)|chief\s+of\s+(?:police|fire)|public\s+(?:works|safety|records?|notices?|meetings?|hearings?|utilities|information)|emergency\s+(?:management|services)|highway\s+(?:department|garage|superintendent)|(?:street|water|sewer|health|parks?|recreation)\s+department|parks?\s+(?:and|&)\s+recreation|human\s+(?:resources|services)|economic\s+development|vital\s+statistics|(?:city|town|village|borough|township|county|municipal|community|fire)\s+hall|hall\s+of\s+(?:records|justice)|(?:city|town|village|borough|township|county|municipal|deputy|assistant)\s+(?:clerk|treasurer|attorney|engineer|manager|administrator|assessor|auditor|comptroller|controller|collector|historian|registrar|court|judge|justice|offices?|government|directory|officials?|officers?|board|council|commission|supervisors?|trustees?|staff|services|departments?|meetings?|records?)|tax\s+(?:collector|assessor|receiver)|receiver\s+of\s+taxes|board\s+of\s+(?:elections?|assessors?|assessment|review|appeals?|trustees?|directors?|supervisors?|commissioners?|education|health|aldermen|selectmen)|(?:common|city|town)\s+council|select\s+board|governing\s+body|(?:elected|appointed|local)\s+officials?|(?:board|council)\s+members?|polling\s+(?:place|location)|voting\s+location|sample\s+ballot|voter\s+registration|campaign\s+finance|candidate\s+information|agendas?\s+(?:&|and)\s+minutes|minutes?\s+(?:&|and)\s+agendas?|meeting\s+(?:schedule|dates?|times?|minutes?|agendas?|notices?)|(?:office|business)\s+hours|(?:mailing|physical|street|email)\s+address|(?:phone|fax)\s+number|contact\s+(?:us|info|information)|about\s+us|quick\s+links?|site\s+map|how\s+do\s+i|click\s+here|read\s+more|learn\s+more|view\s+all|skip\s+to|back\s+to\s+top|privacy\s+policy|terms\s+of\s+(?:use|service)|all\s+rights\s+reserved|frequently\s+asked|staff\s+directory|online\s+(?:payments?|services?|forms?)|pay\s+(?:online|bill|bills|taxes|utility)|report\s+a\s+(?:problem|issue|concern)|submit\s+a\s+request|code\s+of\s+ordinances|municipal\s+code|last\s+updated|table\s+of\s+contents|to\s+be\s+(?:determined|announced)|not\s+(?:available|applicable)|same\s+as\s+above|see\s+above|none\s+listed|under\s+construction|coming\s+soon|pending\s+appointment|open\s+seat|vacant\s+seat)\b/iu;

// Leading page/title/address labels prepended onto a name (e.g. `Road Jane Doe`, `At Large Jane Doe`,
// `Police Chief Jane Doe`, `Administrator Jane Doe`) without blocking real surnames like `John Street`.
const NON_PERSON_LEADING_PREFIX_RE =
  /^(?:at[- ]large|police\s+chief|fire\s+chief|building\s+inspector|code\s+enforcement|zoning\s+administrator|administrator|superintendent|supervisor|clerk|treasurer|mayor|trustee|commissioner|council(?:member|man|woman|person)?|alder(?:man|woman|person)|director|president|chairman|chairperson|chairwoman|secretary|attorney|engineer|assessor|auditor|coroner|sheriff|constable|justice|judge|senator|representative|congress(?:man|woman)|road|street|avenue|highway|route)\s+\S+/iu;

// Trailing post-office-box artifact (`Jane Doe PO`, `Jane Doe P.O.`) without blocking surname `Po`.
const TRAILING_PO_BOX_ARTIFACT_RE = /(?:\bP\.O\.?$|(?<=[\p{Ll}])\s+PO$|\bP\s+O$)/u;

/**
 * Shared whole-name guard rejecting page boilerplate, menu links, office/desk titles, and
 * leading/trailing address artifacts across all directory readers and placement stages while
 * preserving real family names such as Lake, Place, Law, Hall, Street, and Po.
 */
export function isNonPersonDirectoryPhrase(raw: string): boolean {
  const cleaned = words(raw).replace(/^[-–—:()[\],;.\s]+|[-–—:()[\],;\s]+$/gu, '');
  if (cleaned === '') return false;
  if (isExplicitVacancyText(cleaned)) return true;
  if (NON_PERSON_EXACT_PLACEHOLDER_RE.test(cleaned)) return true;
  const lower = cleaned
    .toLowerCase()
    .replace(/[&/]+/gu, ' and ')
    .replace(/['’.,:;!?()-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (NON_PERSON_EXACT_PHRASES.has(lower)) return true;
  if (NON_PERSON_PHRASE_RE.test(cleaned)) return true;
  if (NON_PERSON_DIRECTORY_PHRASE_RE.test(cleaned)) return true;
  if (PURE_OFFICE_TITLE_PHRASE_RE.test(cleaned)) return true;
  if (NON_PERSON_LEADING_PREFIX_RE.test(cleaned)) return true;
  if (TRAILING_PO_BOX_ARTIFACT_RE.test(cleaned)) return true;
  return false;
}

/** Comma in a directory name is allowed only for an unambiguous generational suffix. */
export function hasUnsafeComma(name: string, holder: Pick<HolderName, 'suffix'>): boolean {
  return (
    name.includes(',') &&
    (!/^[^,]+, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/u.test(name) || holder.suffix === null)
  );
}

const LEADING_ROLE_PREFIX_RE =
  /^(?:Deputy\s+Speaker|Majority\s+Leader|At[- ]Large)(?:(?:\s*[,:–—-]\s*)|\s+)/iu;
const LEADING_SPEAKER_PREFIX_RE = /^Speaker(?:(?:\s*[,:–—-]\s*)|\s+)/iu;
const TRAILING_AT_LARGE_SUFFIX_RE = /(?:(?:\s*[,–—-]\s*)|\s+)(?:\(?\s*At[- ]Large\s*\)?)$/iu;

/**
 * Strips known leading legislative title or seat-place prefixes (`Deputy Speaker`,
 * `Majority Leader`, `At Large`, and `Speaker` ONLY when two or more words follow so `Speaker`
 * remains valid as a surname) when a multi-word person name remains.
 */
function stripHolderTitleOrPlace(raw: string): string {
  let text = raw;
  let changed = true;
  while (changed) {
    changed = false;
    const roleMatch = LEADING_ROLE_PREFIX_RE.exec(text);
    if (roleMatch !== null) {
      const rest = words(text.slice(roleMatch[0].length)).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
      if (rest.split(' ').filter(Boolean).length >= 2) {
        text = rest;
        changed = true;
        continue;
      }
    }
    const speakerMatch = LEADING_SPEAKER_PREFIX_RE.exec(text);
    if (speakerMatch !== null) {
      const rest = words(text.slice(speakerMatch[0].length)).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
      if (rest.split(' ').filter(Boolean).length >= 2) {
        text = rest;
        changed = true;
        continue;
      }
    }
    const trailingAtLarge = TRAILING_AT_LARGE_SUFFIX_RE.exec(text);
    if (trailingAtLarge !== null) {
      const rest = words(text.slice(0, trailingAtLarge.index)).replace(
        /^[,;.\s-]+|[,;\s-]+$/gu,
        '',
      );
      if (rest.split(' ').filter(Boolean).length >= 2) {
        text = rest;
        changed = true;
      }
    }
  }
  return text;
}

/**
 * A person's name as written, split by the shared name parser (first-last order: a comma in a
 * directory line separates a credential or a role, never a surname). Strips leading legislative
 * titles (`Deputy Speaker`, `Majority Leader`, `Speaker` before 2+ words) and `At Large` place
 * markers when a valid multi-word person name remains. Null when the text does not read as a name:
 * no letters, a digit, a lower-case word outside the surname particles, or more than seven words.
 */
export function holderName(raw: string): HolderName | null {
  const cleaned = words(raw).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (
    cleaned === '' ||
    /\d/u.test(cleaned) ||
    looksPersonal(cleaned) ||
    isNonPersonDirectoryPhrase(cleaned)
  ) {
    return null;
  }
  const full = stripHolderTitleOrPlace(cleaned);
  if (isNonPersonDirectoryPhrase(full)) return null;
  const tokens = full.split(' ');
  if (tokens.length < 2 || tokens.length > 7) return null;
  if (!tokens.every((token) => NAME_WORD.test(token.replace(/,$/u, '')))) return null;
  const parts = parseName(full, 'first_last');
  if (parts.last === null) return null;
  return { full, ...parts };
}

/**
 * An official link as written in a directory, as an https URL: a bare host gets `https://`, an
 * `http` link is read as `https` (every stored link is https). Null when it is not a safe URL or
 * looks like contact data.
 */
export function officialUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let text = words(raw).replace(/[),.;]+$/u, '');
  if (text === '' || text.includes('@') || /\s/u.test(text)) return null;
  if (/^http:\/\//iu.test(text)) text = `https://${text.slice('http://'.length)}`;
  else if (!/^https:\/\//iu.test(text)) {
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#]|$)/iu.test(text)) return null;
    text = `https://${text}`;
  }
  const parsed = parseSafeUrl(text, SOURCE_URL_MAX);
  if (parsed === null || isSuspiciousDomain(parsed.url)) return null;
  return parsed.url;
}

const STRING_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'role',
  'party',
  'electionMethod',
  'electedFrom',
  'formOfGovernment',
  'meetingSchedule',
  'quote',
] as const satisfies readonly (keyof DirectoryRow)[];

/** True when any text of the row holds a phone, an email, a street address or a post office box. */
export function rowCarriesContact(row: DirectoryRow): boolean {
  if (
    STRING_FIELDS.some((field) => {
      const value = row[field];
      return value !== null && looksPersonal(value);
    })
  ) {
    return true;
  }
  if (row.holder !== null && looksPersonal(row.holder.full)) return true;
  if (row.personWebsite != null && looksPersonal(row.personWebsite)) return true;
  return [row.unit.name, row.unit.county].some((v) => v !== null && looksPersonal(v));
}

/**
 * True when a row belongs to a landowner-only or taxpaying-only electorate held under the
 * owner's temporary landowner electorate hold. Such rows are withheld from publication and
 * never added or activated while on hold.
 */
export function rowIsLandownerElectorateHeld(row: DirectoryRow): boolean {
  if (
    row.restrictedElectorate === 'landowner' ||
    row.restrictedElectorate === 'taxpaying_elector'
  ) {
    return true;
  }
  if (URL.canParse(row.sourceUrl)) {
    const host = new URL(row.sourceUrl).hostname.toLowerCase().replace(/^www\./u, '');
    if (host === 'verdeglendwid.com' || host === 'brdwid.org') return true;
  }
  return false;
}

/**
 * The rows with no contact data (D-084) and not held under the landowner-only electorate hold,
 * plus how many were dropped for carrying contact data.
 */
export function cleanRows(rows: readonly DirectoryRow[]): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly heldLandowner?: number;
} {
  let droppedContact = 0;
  let heldLandowner = 0;
  const kept: DirectoryRow[] = [];
  for (const row of rows) {
    if (rowCarriesContact(row)) {
      droppedContact += 1;
      continue;
    }
    if (rowIsLandownerElectorateHeld(row)) {
      heldLandowner += 1;
      continue;
    }
    kept.push(row);
  }
  return heldLandowner > 0
    ? { rows: kept, droppedContact, heldLandowner }
    : { rows: kept, droppedContact };
}

/** The lines with no contact data in them, for a report of what could not be read. */
export function withoutContact(lines: readonly string[]): string[] {
  return lines.filter((line) => !looksPersonal(line));
}

/** How a directory's published terms were read (D-331 rule 6). */
export type DirectoryTerms = {
  readonly decision: 'allow' | 'refuse' | 'no_terms_found';
  /** The page the terms were read on; null when no terms page was found. */
  readonly url: string | null;
  /** The sentence that decided it; null when none was found. */
  readonly sentence: string | null;
  readonly readOn: string;
};

/** The DirectoryRow fields a directory states, for the sources register. */
export type DirectoryField = Exclude<
  keyof DirectoryRow,
  'directory' | 'unit' | 'sourceUrl' | 'quote' | 'readOn' | 'savedAt'
>;

/** Whether a directory prints a body's whole board (`full`) or only newly elected, appointed, or noticed seats (`partial`). */
export type DirectoryCoverage = 'full' | 'partial';

/** What the sources register records for one directory. */
export type DirectorySource = {
  readonly key: string;
  readonly state: string;
  readonly name: string;
  readonly publisher: string;
  /** The page or file each read starts from. */
  readonly url: string;
  readonly hosts: readonly string[];
  readonly form: 'html' | 'pdf' | 'csv' | 'xls' | 'xlsx' | 'json' | 'xml';
  readonly cadence: 'daily' | 'weekly' | 'monthly' | 'on_publication';
  /** Absent defaults to `'full'`; `'partial'` lists merge onto a chosen full board and never replace it. */
  readonly coverage?: DirectoryCoverage;
  readonly terms: DirectoryTerms;
  readonly fields: readonly DirectoryField[];
  /** Why the directory is read the way it is, in one or two sentences. */
  readonly notes: string;
};

/** Counts every read reports. */
export type DirectoryCounts = {
  /** Pages or files read. */
  readonly documents: number;
  readonly rows: number;
  readonly holders: number;
  /** Rows dropped because they still carried contact data. */
  readonly droppedContact: number;
  /** Lines that named something the reader could not read as a holder or a fact. */
  readonly unread: number;
};

/** Old-to-new normalized name-key transition recorded when a reader turns surname-first names. */
export type PersonKeyChange = {
  readonly personId: string;
  readonly oldName: string;
  readonly newName: string;
  readonly oldNameKey: string;
  readonly newNameKey: string;
};

/** Optional read-level audit counters emitted by county directory readers. */
export type DirectoryReadAudit = {
  /** Distinct local places printed in the source file. */
  readonly placesPrinted: number;
  /** Rows held or filtered out during reading (turnover holds, expired terms, over-seat drops). */
  readonly rowsHeld: number;
};

/** What one read of a directory came to. */
export type DirectoryRead =
  | {
      readonly kind: 'ok';
      readonly directory: string;
      readonly rows: readonly DirectoryRow[];
      readonly counts: DirectoryCounts;
      /** Pages the host refused or challenged, which need a fetch from another network, and pages that failed. */
      readonly refused: readonly string[];
      readonly failed: readonly string[];
      /** The lines that could not be read, for the coverage report (no contact data). */
      readonly unreadLines: readonly string[];
      /** Old-to-new name-key transitions so renamed people keep a single roster key and page. */
      readonly personKeyChanges?: readonly PersonKeyChange[];
      /** Optional read-level audit numbers for per-list coverage reporting. */
      readonly audit?: DirectoryReadAudit;
      /** Total fetched response bytes of the primary document(s) when known. */
      readonly fetchedBytes?: number;
    }
  /** The directory's terms forbid automated collection: no request is made (D-331 rule 6). */
  | { readonly kind: 'terms_refused'; readonly directory: string; readonly sentence: string }
  /** The host refused the first request (a challenge or a 403): it needs a fetch from another network. */
  | {
      readonly kind: 'refused';
      readonly directory: string;
      readonly url: string;
      readonly status: number | null;
    }
  /** The host's count for the day is spent; read again on the next run. */
  | { readonly kind: 'deferred'; readonly directory: string }
  | { readonly kind: 'fetch_error'; readonly directory: string; readonly url: string }
  /** The start page no longer links what the reader reads. */
  | { readonly kind: 'not_found'; readonly directory: string; readonly url: string }
  /** The file the reader fetched is not laid out as the reader reads it. */
  | { readonly kind: 'format'; readonly directory: string; readonly url: string }
  /** The reader stopped on an error it does not name; the state's other readers still run. */
  | { readonly kind: 'failed'; readonly directory: string };

export type FetchFailure =
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

/** A fetch result that is not a body, as a directory read outcome. */
export function failureOf(url: string, result: Exclude<FetchResult, { kind: 'ok' }>): FetchFailure {
  if (result.kind === 'disallowed') {
    if (result.reason === 'daily_cap' || result.reason === 'retry_later')
      return { kind: 'deferred' };
    if (result.reason === 'blocked_host' || result.reason === 'local_only') {
      return { kind: 'refused', url, status: null };
    }
    return { kind: 'fetch_error', url };
  }
  if (result.kind === 'challenge') return { kind: 'refused', url, status: result.status };
  if (result.kind === 'error' && result.status === 403)
    return { kind: 'refused', url, status: 403 };
  return { kind: 'fetch_error', url };
}

/** A body read through the fetcher (robots.txt recorded, the host's pace and daily count). */
export type FetchedBody =
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly finalUrl: string;
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
    }
  | FetchFailure;

/** Fetches `url` and reads its stored body back from the bucket. */
export async function fetchBody(
  ctx: RunContext,
  url: string,
  opts: { readonly class: FetchClass; readonly maxBytes: number; readonly state: string },
): Promise<FetchedBody> {
  const request: FetchRequest = {
    url,
    class: opts.class,
    maxBytes: opts.maxBytes,
    state: opts.state,
  };
  const result = await ctx.fetcher.fetch(request);
  if (result.kind === 'not_modified') return { kind: 'fetch_error', url };
  if (result.kind !== 'ok') return failureOf(url, result);
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', url };
  recordDirectoryFetchedBytes(bytes.byteLength);
  return { kind: 'ok', url, finalUrl: result.finalUrl, bytes, contentType: result.contentType };
}

/** The counts of a finished read. */
export function countsOf(
  rows: readonly DirectoryRow[],
  documents: number,
  droppedContact: number,
  unread: number,
): DirectoryCounts {
  return {
    documents,
    rows: rows.length,
    holders: rows.filter((row) => row.holder !== null).length,
    droppedContact,
    unread,
  };
}

/** Minimum share of prior-year filers required before switching an annual filing reader to the new year. */
export const FILING_YEAR_ROLLOVER_MIN_SHARE = 0.8;

/** Returns true when the prior filing year should be retained because the new year has fewer than 80% as many filers. */
export function shouldKeepPriorFilingYear(currentCount: number, priorCount: number): boolean {
  return priorCount > 0 && currentCount < priorCount * FILING_YEAR_ROLLOVER_MIN_SHARE;
}

/** The outcome of a read whose start page or file could not be had. */
export function readFailure(directory: string, failure: FetchFailure): DirectoryRead {
  switch (failure.kind) {
    case 'refused':
      return { kind: 'refused', directory, url: failure.url, status: failure.status };
    case 'deferred':
      return { kind: 'deferred', directory };
    case 'fetch_error':
      return { kind: 'fetch_error', directory, url: failure.url };
    default:
      return assertNever(failure);
  }
}

const ENGLISH_MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

function validCalendarDate(year: number, monthIndex: number, day: number): string | null {
  if (
    !Number.isSafeInteger(year) ||
    !Number.isSafeInteger(monthIndex) ||
    !Number.isSafeInteger(day) ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const check = new Date(Date.UTC(year, monthIndex, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthIndex ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Validates an ISO `YYYY-MM-DD` calendar date string. */
export function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!m?.[1] || !m[2] || !m[3]) return false;
  return validCalendarDate(Number(m[1]), Number(m[2]) - 1, Number(m[3])) === value;
}

/**
 * Computes the 1-year reader term-end floor (`readOn` minus one calendar year, clamping leap day
 * to Feb 28). Returns `true` ONLY when `termEnd` (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) ended
 * strictly more than one year before `readOn` — readers must use this floor instead of comparing
 * `termEnd` directly against `readOn` so downstream turnover/hold logic handles recent term ends.
 */
export function isTermEndBeyondReaderFloor(
  termEnd: string | null | undefined,
  readOn: string,
): boolean {
  if (termEnd === null || termEnd === undefined || !isIsoDate(readOn)) return false;
  const trimmed = termEnd.trim();
  if (trimmed === '') return false;

  const readYear = Number(readOn.slice(0, 4));
  const readMonth = Number(readOn.slice(5, 7));
  const readDay = Number(readOn.slice(8, 10));
  const floorYear = readYear - 1;
  const maxFloorDay = new Date(Date.UTC(floorYear, readMonth, 0)).getUTCDate();
  const floorIso = `${String(floorYear).padStart(4, '0')}-${String(readMonth).padStart(2, '0')}-${String(Math.min(readDay, maxFloorDay)).padStart(2, '0')}`;

  if (isIsoDate(trimmed)) {
    return trimmed < floorIso;
  }
  const ym = /^(\d{4})-(0[1-9]|1[0-2])$/u.exec(trimmed);
  if (ym?.[1] !== undefined && ym[2] !== undefined) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const endIso = `${ym[1]}-${ym[2]}-${String(lastDay).padStart(2, '0')}`;
    return endIso < floorIso;
  }
  if (/^\d{4}$/u.test(trimmed)) {
    return `${trimmed}-12-31` < floorIso;
  }
  return false;
}

/** Parses `Month D, YYYY` (e.g. `June 12, 2026`) into ISO `YYYY-MM-DD`. */
export function parseMonthDayYear(raw: string): string | null {
  const m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(20\d{2})$/u.exec(words(raw));
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const monthIdx = ENGLISH_MONTHS.indexOf(m[1].toLowerCase() as (typeof ENGLISH_MONTHS)[number]);
  if (monthIdx < 0) return null;
  return validCalendarDate(Number(m[3]), monthIdx, Number(m[2]));
}

/** Parses `M/D/YYYY` (e.g. `12/4/2025` or `08/28/2026`) into ISO `YYYY-MM-DD`. */
export function parseSlashDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(words(raw));
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return validCalendarDate(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
}

export type EditionRejectionReason =
  | 'invalid_edition_date'
  | 'stale_edition'
  | 'future_edition'
  | 'row_count_out_of_range'
  | 'missing_units'
  | 'unknown_unit'
  | 'unknown_office_title'
  | 'duplicate_bench_name'
  | 'awaiting_second_read';

export type EditionCheck = {
  /** Current run date (`YYYY-MM-DD`). */
  readonly today: string;
  /** Printed edition or publication date (`YYYY-MM-DD`), when present on the file. */
  readonly editionDate?: string | null;
  /** Earliest accepted edition date (`YYYY-MM-DD`); older editions are refused. */
  readonly minEditionDate?: string | null;
  /** Require a valid `editionDate` instead of allowing undated inputs. */
  readonly requireEditionDate?: boolean;
  /** Parsed rows for title, bench-duplicate, unit and turnover checks. */
  readonly rows?: readonly DirectoryRow[];
  /** Explicit row/record count to validate against `expectedRowCount` (defaults to `rows.length`). */
  readonly rowCount?: number;
  /** Baseline row count from the last good edition. */
  readonly expectedRowCount?: number;
  /** Allowed fractional deviation from `expectedRowCount` (defaults to `0.1`, i.e. ±10%). */
  readonly maxRowDeltaRatio?: number;
  /** Absolute minimum accepted row count. */
  readonly minRowCount?: number;
  /** Parsed unit names (defaults to unique `rows.map((r) => r.unit.name)`). */
  readonly units?: ReadonlySet<string> | readonly string[];
  /** Unit names that must appear in the edition. */
  readonly requiredUnits?: readonly string[];
  /** Complete set of permitted unit names, when known. */
  readonly knownUnits?: ReadonlySet<string>;
  /** Expected number of distinct units in the edition. */
  readonly expectedUnitCount?: number;
  /** Allowed fractional deviation from `expectedUnitCount` (defaults to `0`, exact match). */
  readonly unitCountDeltaRatio?: number;
  /** Permitted office titles for every non-null `row.officeTitle`. */
  readonly knownOfficeTitles?: ReadonlySet<string>;
  /** Reject duplicate normalized person names on the same `(unit, officeTitle)` bench (defaults to `true`). */
  readonly checkBenchDuplicates?: boolean;
  /** Normalized holder keys from the last good edition for large-change guard outside turnover months. */
  readonly previousHolders?: ReadonlySet<string>;
  /** True when `today` falls inside a regular statutory turnover month for this roster. */
  readonly inTurnoverMonth?: boolean;
  /** Maximum fraction of new holder names allowed in one read outside a turnover month (defaults to `0.4`). */
  readonly maxNewNameRatio?: number;
  /** True when a second consecutive read has already confirmed the large change. */
  readonly confirmedSecondRead?: boolean;
};

export type EditionAcceptance =
  | { readonly ok: true; readonly editionDate: string | null; readonly rowCount: number }
  | { readonly ok: false; readonly reason: EditionRejectionReason; readonly detail: string };

/**
 * Shared shape-and-date gate for state-published roster editions.
 * Accepts a newer or revised edition when its date moves forward (never older than the last
 * baseline and never in the future), its unit coverage and row count stay within bounds, office
 * titles are known, no person appears twice on one bench, and large non-turnover name swings wait
 * for a confirming second read.
 */
export function acceptEdition(input: EditionCheck): EditionAcceptance {
  if (!isIsoDate(input.today)) {
    return { ok: false, reason: 'invalid_edition_date', detail: `invalid today: ${input.today}` };
  }

  const editionDate = input.editionDate ?? null;
  if (input.requireEditionDate && editionDate === null) {
    return { ok: false, reason: 'invalid_edition_date', detail: 'missing edition date' };
  }
  if (editionDate !== null) {
    if (!isIsoDate(editionDate)) {
      return {
        ok: false,
        reason: 'invalid_edition_date',
        detail: `invalid edition date: ${editionDate}`,
      };
    }
    if (input.minEditionDate !== undefined && input.minEditionDate !== null) {
      if (!isIsoDate(input.minEditionDate)) {
        return {
          ok: false,
          reason: 'invalid_edition_date',
          detail: `invalid minEditionDate: ${input.minEditionDate}`,
        };
      }
      if (editionDate < input.minEditionDate) {
        return {
          ok: false,
          reason: 'stale_edition',
          detail: `edition ${editionDate} is older than baseline ${input.minEditionDate}`,
        };
      }
    }
    if (editionDate > input.today) {
      return {
        ok: false,
        reason: 'future_edition',
        detail: `edition ${editionDate} is after ${input.today}`,
      };
    }
  }

  const rowCount = input.rowCount ?? input.rows?.length ?? 0;
  if (input.minRowCount !== undefined && rowCount < input.minRowCount) {
    return {
      ok: false,
      reason: 'row_count_out_of_range',
      detail: `row count ${String(rowCount)} below minimum ${String(input.minRowCount)}`,
    };
  }
  if (input.expectedRowCount !== undefined) {
    const ratio = input.maxRowDeltaRatio ?? 0.1;
    const min = Math.floor(input.expectedRowCount * (1 - ratio));
    const max = Math.ceil(input.expectedRowCount * (1 + ratio));
    if (rowCount < min || rowCount > max) {
      return {
        ok: false,
        reason: 'row_count_out_of_range',
        detail: `row count ${String(rowCount)} outside [${String(min)}, ${String(max)}] for baseline ${String(input.expectedRowCount)}`,
      };
    }
  }

  const unitSet: ReadonlySet<string> | null =
    input.units !== undefined
      ? input.units instanceof Set
        ? input.units
        : new Set(input.units)
      : input.rows !== undefined
        ? new Set(input.rows.map((r) => r.unit.name))
        : null;

  if (input.knownUnits !== undefined && unitSet !== null) {
    for (const unit of unitSet) {
      if (!input.knownUnits.has(unit)) {
        return { ok: false, reason: 'unknown_unit', detail: `unknown unit: ${unit}` };
      }
    }
  }
  if (input.requiredUnits !== undefined) {
    if (unitSet === null) {
      return { ok: false, reason: 'missing_units', detail: 'no units provided' };
    }
    for (const req of input.requiredUnits) {
      if (!unitSet.has(req)) {
        return { ok: false, reason: 'missing_units', detail: `missing required unit: ${req}` };
      }
    }
  }
  if (input.expectedUnitCount !== undefined) {
    const count = unitSet?.size ?? 0;
    const ratio = input.unitCountDeltaRatio ?? 0;
    const min = Math.floor(input.expectedUnitCount * (1 - ratio));
    const max = Math.ceil(input.expectedUnitCount * (1 + ratio));
    if (count < min || count > max) {
      return {
        ok: false,
        reason: 'missing_units',
        detail: `unit count ${String(count)} outside [${String(min)}, ${String(max)}]`,
      };
    }
  }

  if (input.rows !== undefined) {
    if (input.knownOfficeTitles !== undefined) {
      for (const row of input.rows) {
        if (row.officeTitle !== null && !input.knownOfficeTitles.has(row.officeTitle)) {
          return {
            ok: false,
            reason: 'unknown_office_title',
            detail: `unknown office title: ${row.officeTitle}`,
          };
        }
      }
    }
    if (input.checkBenchDuplicates !== false) {
      const benches = new Map<string, Set<string>>();
      for (const row of input.rows) {
        if (!row.holder) continue;
        const person = nameKey(row.holder.first, row.holder.last);
        if (!person) continue;
        const benchKey = `${row.unit.state}|${row.unit.county ?? ''}|${row.unit.name}|${row.officeTitle ?? ''}`;
        let seen = benches.get(benchKey);
        if (!seen) {
          seen = new Set<string>();
          benches.set(benchKey, seen);
        }
        if (seen.has(person)) {
          return {
            ok: false,
            reason: 'duplicate_bench_name',
            detail: `duplicate holder on bench ${benchKey}`,
          };
        }
        seen.add(person);
      }
    }
    if (
      input.previousHolders !== undefined &&
      input.previousHolders.size > 0 &&
      !input.inTurnoverMonth &&
      !input.confirmedSecondRead
    ) {
      const currentHolders = new Set<string>();
      for (const row of input.rows) {
        if (!row.holder) continue;
        const person = nameKey(row.holder.first, row.holder.last);
        if (person) currentHolders.add(`${row.unit.name}|${row.officeTitle ?? ''}|${person}`);
      }
      if (currentHolders.size > 0) {
        let added = 0;
        for (const key of currentHolders) {
          if (!input.previousHolders.has(key)) added++;
        }
        const ratio = added / currentHolders.size;
        const limit = input.maxNewNameRatio ?? 0.4;
        if (ratio > limit) {
          return {
            ok: false,
            reason: 'awaiting_second_read',
            detail: `changed holder share ${ratio.toFixed(2)} exceeds ${limit.toFixed(2)} outside turnover month`,
          };
        }
      }
    }
  }

  return { ok: true, editionDate, rowCount };
}
