// Roster name and vacancy diffing between previous and current versions of a changed page.
// Distinguishes genuine officer/roster name or vacancy changes from footer, timestamp, and
// formatting edits, and treats a total loss of names with no vacancy words as a layout read fault.
import { nameKey, parseName } from '@citizenrun/shared';

export type PageNameDiffKind =
  'no_previous_text' | 'unchanged_names' | 'names_changed' | 'vacancy_changed' | 'layout_loss';

export type PageNameDiff = {
  readonly kind: PageNameDiffKind;
  /** Whether the changed page warrants model re-extraction for roster/holder changes. */
  readonly shouldExtract: boolean;
  /** True when vacancy mentions near office words increased; never true on layout_loss. */
  readonly vacancySignal: boolean;
  /** True when at least half of prior names disappeared (`oldCount >= 2 && removed / oldCount >= 0.5`). */
  readonly halfNamesGone?: boolean;
  /** Structured alarm token emitted on >=50% name disappearance. */
  readonly alarm?: 'half_names_gone';
  readonly oldNames: readonly string[];
  readonly newNames: readonly string[];
  readonly addedNames: readonly string[];
  readonly removedNames: readonly string[];
  readonly oldVacancyMentions: number;
  readonly newVacancyMentions: number;
};

/** Unambiguous institutional, office-title, calendar, address, and UI stopwords never part of a person's name. */
const NON_NAME_WORDS: ReadonlySet<string> = new Set([
  'about',
  'accessibility',
  'acting',
  'address',
  'administrator',
  'advisory',
  'agency',
  'agenda',
  'agendas',
  'alderman',
  'aldermen',
  'alderperson',
  'alderwoman',
  'all',
  'and',
  'annual',
  'appointed',
  'assessor',
  'assistant',
  'attorney',
  'auditor',
  'authority',
  'avenue',
  'back',
  'ballot',
  'board',
  'borough',
  'boulevard',
  'budget',
  'building',
  'bureau',
  'calendar',
  'candidate',
  'candidates',
  'center',
  'chair',
  'chairman',
  'chairperson',
  'chairwoman',
  'chief',
  'city',
  'clerk',
  'click',
  'close',
  'collector',
  'commission',
  'commissioner',
  'commissioners',
  'committee',
  'comptroller',
  'constable',
  'contact',
  'content',
  'controller',
  'cookie',
  'cookies',
  'copyright',
  'coroner',
  'council',
  'councilman',
  'councilmember',
  'councilmembers',
  'councilwoman',
  'county',
  'court',
  'courthouse',
  'current',
  'december',
  'department',
  'deputy',
  'director',
  'directors',
  'directory',
  'disclaimer',
  'district',
  'division',
  'download',
  'drive',
  'education',
  'effective',
  'elected',
  'election',
  'elections',
  'email',
  'emergency',
  'enable',
  'equal',
  'events',
  'executive',
  'expires',
  'fax',
  'february',
  'federal',
  'filing',
  'finance',
  'fire',
  'fiscal',
  'floor',
  'follow',
  'for',
  'former',
  'friday',
  'from',
  'general',
  'government',
  'governor',
  'health',
  'here',
  'highway',
  'home',
  'hours',
  'housing',
  'human',
  'information',
  'interim',
  'january',
  'javascript',
  'judge',
  'judicial',
  'july',
  'justice',
  'legislative',
  'library',
  'links',
  'loading',
  'local',
  'login',
  'mailing',
  'main',
  'manager',
  'march',
  'marshal',
  'mayor',
  'meeting',
  'meetings',
  'member',
  'members',
  'menu',
  'minutes',
  'modified',
  'monday',
  'more',
  'municipal',
  'municipality',
  'national',
  'navigation',
  'news',
  'next',
  'notice',
  'notices',
  'november',
  'october',
  'office',
  'officer',
  'officers',
  'offices',
  'official',
  'officials',
  'open',
  'opportunity',
  'our',
  'parish',
  'pending',
  'phone',
  'planning',
  'plaza',
  'please',
  'police',
  'policy',
  'portal',
  'position',
  'posted',
  'powered',
  'precinct',
  'preferences',
  'president',
  'press',
  'previous',
  'primary',
  'print',
  'privacy',
  'prosecutor',
  'public',
  'published',
  'quick',
  'read',
  'recorder',
  'regional',
  'register',
  'registration',
  'regular',
  'release',
  'report',
  'reports',
  'representative',
  'reserved',
  'reset',
  'resources',
  'results',
  'rights',
  'road',
  'saturday',
  'school',
  'search',
  'seat',
  'seats',
  'secretary',
  'selectboard',
  'selectman',
  'selectmen',
  'selectperson',
  'selectwoman',
  'senator',
  'september',
  'services',
  'sewer',
  'share',
  'sheriff',
  'sign',
  'site',
  'sitemap',
  'skip',
  'solicitor',
  'special',
  'staff',
  'state',
  'statement',
  'street',
  'submit',
  'subscribe',
  'suite',
  'sunday',
  'superintendent',
  'supervisor',
  'supervisors',
  'surveyor',
  'tax',
  'taxes',
  'term',
  'terms',
  'that',
  'the',
  'their',
  'there',
  'this',
  'thursday',
  'top',
  'town',
  'township',
  'traffic',
  'transit',
  'treasurer',
  'trustee',
  'trustees',
  'tuesday',
  'unfilled',
  'united',
  'upcoming',
  'updated',
  'vacancies',
  'vacancy',
  'vacant',
  'vice',
  'view',
  'village',
  'voter',
  'voting',
  'water',
  'website',
  'wednesday',
  'welcome',
  'with',
  'works',
  'your',
  'zoning',
]);

/** Multi-word phrases that are never personal names (US states, boilerplate labels, titles). */
const NON_NAME_PHRASES: ReadonlySet<string> = new Set([
  'at large',
  'city hall',
  'district columbia',
  'home page',
  'new hampshire',
  'new jersey',
  'new mexico',
  'new york',
  'north carolina',
  'north dakota',
  'pro tem',
  'pro tempore',
  'rhode island',
  'south carolina',
  'south dakota',
  'town hall',
  'united states',
  'village hall',
  'web page',
  'west virginia',
]);

const DATE_PHRASE_RE =
  /\b(?:(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\.?\s+\d{4})\b/giu;

const SEAT_LABEL_RE =
  /\b(?:ward|district|dist\.?|seat|position|pos\.?|place|division|div\.?|precinct|pct\.?)\s+(?:#?\d+[a-z]?|[a-z]\b|one|two|three|four|five|six|seven|eight|nine|ten)\b/giu;

const LEADING_TITLE_RE =
  /^(?:(?:hon\.?|honorable|dr\.?|mr\.?|mrs\.?|ms\.?|rev\.?|vice|deputy|assistant|acting|interim|mayor|pro\s+tem(?:pore)?|council\s*member|councilman|councilwoman|commissioner|alder(?:man|person|woman)|supervisor|trustee|select(?:man|woman|person)|director|sheriff|clerk(?:\s*[-/]\s*treasurer)?|treasurer|assessor|auditor|coroner|recorder|register|judge|justice|attorney|chair(?:man|woman|person)?|president|secretary|member|representative|senator)\b[\s.:,-]*)+/iu;

const TRAILING_TITLE_RE =
  /(?:[\s,-]+(?:vice|deputy|assistant|acting|interim|mayor|pro\s+tem(?:pore)?|council\s*member|councilman|councilwoman|commissioner|alder(?:man|person|woman)|supervisor|trustee|select(?:man|woman|person)|director|sheriff|clerk(?:\s*[-/]\s*treasurer)?|treasurer|assessor|auditor|coroner|recorder|register|judge|justice|attorney|chair(?:man|woman|person)?|president|secretary|member|at\s+large)\b)+$/iu;

const SUFFIX_TOKEN_RE = /^(?:jr|sr|ii|iii|iv|v)\.?$/iu;

const TITLE_WORD_RE = /^[A-Z][A-Za-z'’-]*[a-z](?:-[A-Z][A-Za-z'’-]*[a-z])*$/u;
const INITIAL_WORD_RE = /^[A-Z]\.?$/u;
const QUOTED_NICK_RE = /^["'“‘][A-Z][a-z'’-]+["'”’]$/u;
const ALL_CAPS_WORD_RE = /^(?:[A-Z]{2,}|[A-Z]['’-][A-Z]{2,})(?:['’-][A-Z]+)*$/u;

const LAST_FIRST_RE =
  /^([A-Za-z][A-Za-z'’-]+),\s+([A-Za-z][A-Za-z'’-]+(?:\s+[A-Za-z]\.?)?)(?:\s+(Jr\.?|Sr\.?|II|III|IV|V))?$/u;

const OFFICE_WORD_PATTERN =
  '(?:mayor|council(?:\\s*member|man|woman)?|commission(?:er)?|supervisor|trustee|alder(?:man|person|woman)|select(?:man|woman|person|board)|director|board|member|clerk|treasurer|assessor|auditor|sheriff|judge|justice|attorney|coroner|recorder|register|seat|district|ward|precinct|position|place|division|office|chair(?:man|woman|person)?|president|representative|senator)';

const VACANCY_WORD_PATTERN =
  '(?:vacant|vacancy|vacancies|unfilled|open\\s+seat|seat\\s+open|currently\\s+open|to\\s+be\\s+(?:appointed|filled))';

const VACANCY_NEAR_OFFICE_RE = new RegExp(
  `(?:\\b${OFFICE_WORD_PATTERN}\\b[^.\\n]{0,80}?\\b${VACANCY_WORD_PATTERN}\\b|\\b${VACANCY_WORD_PATTERN}\\b[^.\\n]{0,80}?\\b${OFFICE_WORD_PATTERN}\\b)`,
  'giu',
);

function toTitleWord(word: string): string {
  return word.toLowerCase().replace(/(^|['’-])[a-z]/gu, (match) => match.toUpperCase());
}

function normalizeCandidateName(raw: string): string | null {
  const cleaned = raw
    .replace(LEADING_TITLE_RE, '')
    .replace(TRAILING_TITLE_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || /\d|@|https?:\/\//iu.test(cleaned)) return null;

  const words = cleaned.split(' ');
  if (words.length < 2 || words.length > 5) return null;

  // Reject if any non-suffix, non-initial word is an institutional/UI stopword.
  const significant: string[] = [];
  for (const word of words) {
    const bare = word.replace(/^["'“‘.,]+|["'”’.,]+$/gu, '');
    if (bare === '') return null;
    if (SUFFIX_TOKEN_RE.test(bare)) continue;
    if (/^[A-Za-z]\.?$/u.test(bare)) continue;
    const lower = bare.toLowerCase();
    if (NON_NAME_WORDS.has(lower)) return null;
    significant.push(lower);
  }
  if (significant.length < 2) return null;
  if (NON_NAME_PHRASES.has(significant.join(' '))) return null;

  const parts = parseName(cleaned, 'auto');
  if (parts.first === null || parts.last === null) return null;
  if (parts.first.length < 2 || parts.last.length < 2) return null;
  const key = nameKey(parts.first, parts.last);
  if (key === null || NON_NAME_PHRASES.has(key)) return null;
  const keyWords = key.split(' ');
  if (keyWords.length < 2 || keyWords.some((word) => NON_NAME_WORDS.has(word))) return null;
  return parts.suffix !== null ? `${key} ${parts.suffix.toLowerCase()}` : key;
}

function isNameRunToken(token: string): boolean {
  return (
    TITLE_WORD_RE.test(token) ||
    INITIAL_WORD_RE.test(token) ||
    QUOTED_NICK_RE.test(token) ||
    SUFFIX_TOKEN_RE.test(token)
  );
}

function extractNamesFromSegment(segment: string, out: Set<string>): void {
  const trimmed = segment
    .replace(DATE_PHRASE_RE, ' ')
    .replace(SEAT_LABEL_RE, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '') return;

  const stripped = trimmed.replace(LEADING_TITLE_RE, '').replace(TRAILING_TITLE_RE, '').trim();

  // Handle "Last, First [M.] [Suffix]" cells directly.
  const lastFirst = LAST_FIRST_RE.exec(stripped);
  if (lastFirst !== null) {
    const last = lastFirst[1] ?? '';
    const first = lastFirst[2] ?? '';
    const suffix = lastFirst[3] ?? '';
    const isProperOrCaps =
      (TITLE_WORD_RE.test(last) && TITLE_WORD_RE.test(first.split(' ')[0] ?? '')) ||
      (ALL_CAPS_WORD_RE.test(last) && ALL_CAPS_WORD_RE.test(first.split(' ')[0] ?? ''));
    if (isProperOrCaps) {
      const normalized = normalizeCandidateName(
        `${toTitleWord(first)} ${toTitleWord(last)}${suffix ? ` ${suffix}` : ''}`,
      );
      if (normalized !== null) {
        out.add(normalized);
        return;
      }
    }
  }

  // Handle all-caps cells (e.g. "JANE DOE" or "JOHN A SMITH").
  const rawTokens = stripped.split(/\s+/u).filter((t) => t !== '');
  if (
    rawTokens.length >= 2 &&
    rawTokens.length <= 4 &&
    rawTokens.every(
      (t) => ALL_CAPS_WORD_RE.test(t) || INITIAL_WORD_RE.test(t) || SUFFIX_TOKEN_RE.test(t),
    )
  ) {
    const titled = rawTokens.map((t) => (SUFFIX_TOKEN_RE.test(t) ? t : toTitleWord(t))).join(' ');
    const normalized = normalizeCandidateName(titled);
    if (normalized !== null) {
      out.add(normalized);
      return;
    }
  }

  // Scan contiguous runs of Title-Case name tokens within the segment.
  const tokens = stripped.split(/\s+/u);
  let run: string[] = [];
  const flush = () => {
    if (run.length >= 2) {
      // Remove any leading/trailing stopword tokens (like title words inside a sentence) and retry.
      let start = 0;
      let end = run.length;
      while (start < end) {
        const bare = (run[start] ?? '').replace(/^["'“‘.,]+|["'”’.,]+$/gu, '').toLowerCase();
        if (NON_NAME_WORDS.has(bare)) start += 1;
        else break;
      }
      while (end > start) {
        const bare = (run[end - 1] ?? '').replace(/^["'“‘.,]+|["'”’.,]+$/gu, '').toLowerCase();
        if (NON_NAME_WORDS.has(bare)) end -= 1;
        else break;
      }
      const slice = run.slice(start, end);
      if (slice.length >= 2 && slice.length <= 5) {
        const normalized = normalizeCandidateName(slice.join(' '));
        if (normalized !== null) out.add(normalized);
      }
    }
    run = [];
  };

  for (const rawToken of tokens) {
    const cleanTrailing = rawToken.replace(/[,;:.!?)]+$/u, '');
    const hadBreakAfter = cleanTrailing !== rawToken && !/^[A-Z]\.$|^Jr\.$|^Sr\.$/u.test(rawToken);
    const token = cleanTrailing.replace(/^[(]+/u, '');
    if (token !== '' && isNameRunToken(token)) {
      run.push(token);
      if (hadBreakAfter) flush();
    } else {
      flush();
    }
  }
  flush();
}

/**
 * Extracts normalized personal names (`first last [suffix]`, sorted) from cleaned page text,
 * ignoring dates, seat numbers, office titles, and common government/footer boilerplate.
 */
export function extractRosterNames(text: string): readonly string[] {
  const names = new Set<string>();
  const lines = text.split(/\r?\n/u);
  for (const line of lines) {
    const segments = line.split(/\t|\s*\|\s*|\s+[-–—]\s+|;\s+|:\s+|\s*[()]\s*/u);
    for (const segment of segments) {
      extractNamesFromSegment(segment, names);
    }
  }
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Counts occurrences of vacancy language appearing near an office or seat term. */
export function countOfficeVacancyMentions(text: string): number {
  let count = 0;
  for (const line of text.split(/\r?\n/u)) {
    const matches = line.match(VACANCY_NEAR_OFFICE_RE);
    if (matches !== null) count += matches.length;
  }
  return count;
}

/**
 * Compares the extracted names and vacancy mentions of a page's previous and current text.
 * - When `oldText` is null (no previous text available), returns `no_previous_text` (`shouldExtract: true`).
 * - When all names vanish with zero vacancy mentions, returns `layout_loss` (`shouldExtract: false`, `vacancySignal: false`).
 * - When neither names nor vacancy mentions changed, returns `unchanged_names` (`shouldExtract: false`).
 * - Otherwise returns `vacancy_changed` or `names_changed` (`shouldExtract: true`).
 */
export function comparePageTextNames(oldText: string | null, newText: string): PageNameDiff {
  const newNames = extractRosterNames(newText);
  const newVacancyMentions = countOfficeVacancyMentions(newText);
  if (oldText === null) {
    return {
      kind: 'no_previous_text',
      shouldExtract: true,
      vacancySignal: newVacancyMentions > 0,
      oldNames: [],
      newNames,
      addedNames: newNames,
      removedNames: [],
      oldVacancyMentions: 0,
      newVacancyMentions,
    };
  }

  const oldNames = extractRosterNames(oldText);
  const oldVacancyMentions = countOfficeVacancyMentions(oldText);
  const oldSet = new Set(oldNames);
  const newSet = new Set(newNames);
  const addedNames = newNames.filter((name) => !oldSet.has(name));
  const removedNames = oldNames.filter((name) => !newSet.has(name));

  // A layout break or JS shell that drops half or more of prior names (with oldCount >= 2) or
  // drops every name without any vacancy language is a read fault / half_names_gone alarm, never a
  // vacancy. Genuine full turnovers that replace removed names with at least as many new names are
  // not flagged as layout loss.
  const halfNamesGone =
    oldNames.length >= 2 &&
    removedNames.length / oldNames.length >= 0.5 &&
    newVacancyMentions === 0 &&
    (newNames.length === 0 || addedNames.length < removedNames.length);
  if (halfNamesGone || (oldNames.length > 0 && newNames.length === 0 && newVacancyMentions === 0)) {
    return {
      kind: 'layout_loss',
      shouldExtract: false,
      vacancySignal: false,
      ...(halfNamesGone ? { halfNamesGone: true, alarm: 'half_names_gone' as const } : {}),
      oldNames,
      newNames,
      addedNames,
      removedNames,
      oldVacancyMentions,
      newVacancyMentions,
    };
  }

  if (oldVacancyMentions !== newVacancyMentions) {
    return {
      kind: 'vacancy_changed',
      shouldExtract: true,
      vacancySignal: newVacancyMentions > oldVacancyMentions,
      oldNames,
      newNames,
      addedNames,
      removedNames,
      oldVacancyMentions,
      newVacancyMentions,
    };
  }

  if (addedNames.length > 0 || removedNames.length > 0) {
    return {
      kind: 'names_changed',
      shouldExtract: true,
      vacancySignal: false,
      oldNames,
      newNames,
      addedNames,
      removedNames,
      oldVacancyMentions,
      newVacancyMentions,
    };
  }

  return {
    kind: 'unchanged_names',
    shouldExtract: false,
    vacancySignal: false,
    oldNames,
    newNames,
    addedNames: [],
    removedNames: [],
    oldVacancyMentions,
    newVacancyMentions,
  };
}

/** Alias for `comparePageTextNames`: diffs extracted roster names and flags >=50% disappearance as `half_names_gone`. */
export const diffPageNames = comparePageTextNames;

// ---------------------------------------------------------------------------------------------
// Vanished-name rule on live board pages

/** Minimum distinct ISO days of good reads omitting a sitting name before marking it unconfirmed. */
export const VANISHED_NAME_MIN_DAYS = 2;

/** Minimum share of known sitting board names that must remain on the page to rule out a layout fault. */
export const VANISHED_NAME_MIN_BOARD_SHARE = 0.5;

/** Ordered follow-up channels checked when a sitting name vanishes from its live board page. */
export const VANISHED_NAME_FOLLOW_UP_CHANNELS = [
  'minutes',
  'vacancy_notices',
  'county_list',
] as const;
export type VanishedNameFollowUpChannel = (typeof VANISHED_NAME_FOLLOW_UP_CHANNELS)[number];

export type SittingBoardMember = {
  readonly personKey: string;
  readonly name: string;
  readonly lastSeenOn: string;
  readonly termEnd?: string | null;
};

export type BoardPageRead = {
  /** UTC ISO day (`YYYY-MM-DD`) of the read. */
  readonly day: string;
  /** True only for a clean HTTP 200 read with extracted page text. */
  readonly ok: boolean;
  readonly pageText: string;
};

export type VanishedNameQuestion = {
  readonly officeKey: string;
  readonly personKey: string;
  readonly normalizedName: string;
  readonly status: 'unconfirmed';
  /** Day of the second distinct good read that omitted the sitting name while the rest stayed. */
  readonly unconfirmedSince: string;
  /** Last day the sitting member was seen on an official source (kept visible). */
  readonly lastSeenOn: string;
  /** Distinct ISO days of qualifying good reads omitting the sitting name. */
  readonly omittedDays: readonly string[];
  /** Share of known sitting members still present on the latest qualifying read (0..1). */
  readonly remainingKnownRatio: number;
  readonly followUpChannels: readonly VanishedNameFollowUpChannel[];
};

export type VanishedBoardEvaluation = {
  readonly officeKey: string;
  /** Every sitting member remains visible; vanishing from a page never drops a holder alone. */
  readonly keptHolders: readonly SittingBoardMember[];
  /** Open unconfirmed questions requiring follow-up via minutes, vacancy notices, and county lists. */
  readonly openQuestions: readonly VanishedNameQuestion[];
  /** Count of good reads rejected as layout faults (fewer than half of known names remained). */
  readonly layoutFaultReads: number;
};

/**
 * Evaluates a board page's chronological reads against known sitting members:
 * - A read must be a good read (`ok === true`) and still hold at least half (`>= 50%`) of the
 *   known sitting names; a page that turns empty or drops more than half of the board is treated
 *   as a layout/reader fault and creates no open questions.
 * - When a sitting member is omitted on at least two good reads on two distinct days while at
 *   least half of the board remains present (and has not reappeared on a later qualifying read),
 *   returns an open `unconfirmed` question since that second distinct day with `lastSeenOn`
 *   preserved and follow-up channels (`minutes`, `vacancy_notices`, `county_list`).
 * - Never drops a sitting holder from `keptHolders`; the name stays visible with its last-seen
 *   date until a source names a replacement, states vacant, or the term ends.
 */
export function evaluateVanishedBoardNames(input: {
  readonly officeKey: string;
  readonly sittingHolders: readonly SittingBoardMember[];
  readonly reads: readonly BoardPageRead[];
  readonly minDistinctDays?: number;
  readonly minRemainingBoardShare?: number;
}): VanishedBoardEvaluation {
  const minDays = Math.max(1, Math.floor(input.minDistinctDays ?? VANISHED_NAME_MIN_DAYS));
  const minShare = input.minRemainingBoardShare ?? VANISHED_NAME_MIN_BOARD_SHARE;

  const indexed = input.sittingHolders
    .map((member) => {
      const normalized = extractRosterNames(member.name)[0] ?? normalizeCandidateName(member.name);
      return normalized === null ? null : { member, normalized };
    })
    .filter((entry): entry is { member: SittingBoardMember; normalized: string } => entry !== null);

  if (indexed.length === 0) {
    return {
      officeKey: input.officeKey,
      keptHolders: [...input.sittingHolders],
      openQuestions: [],
      layoutFaultReads: 0,
    };
  }

  const orderedGoodReads = [...input.reads]
    .filter((read) => read.ok)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  const omittedDaysByPerson = new Map<string, Set<string>>();
  const lastRatioByPerson = new Map<string, number>();
  let layoutFaultReads = 0;

  for (const read of orderedGoodReads) {
    const pageNames = new Set(extractRosterNames(read.pageText));
    let presentCount = 0;
    for (const entry of indexed) {
      if (pageNames.has(entry.normalized)) presentCount += 1;
    }
    const remainingRatio = presentCount / indexed.length;
    if (presentCount === 0 || remainingRatio < minShare) {
      layoutFaultReads += 1;
      continue;
    }
    for (const entry of indexed) {
      if (pageNames.has(entry.normalized)) {
        // Member reappeared on a later qualifying read: clear prior omission streak.
        omittedDaysByPerson.delete(entry.member.personKey);
        lastRatioByPerson.delete(entry.member.personKey);
      } else {
        const days = omittedDaysByPerson.get(entry.member.personKey) ?? new Set<string>();
        days.add(read.day);
        omittedDaysByPerson.set(entry.member.personKey, days);
        lastRatioByPerson.set(entry.member.personKey, Math.round(remainingRatio * 10_000) / 10_000);
      }
    }
  }

  const openQuestions: VanishedNameQuestion[] = [];
  for (const entry of indexed) {
    const daysSet = omittedDaysByPerson.get(entry.member.personKey);
    if (daysSet === undefined || daysSet.size < minDays) continue;
    const omittedDays = [...daysSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const unconfirmedSince = omittedDays[minDays - 1] ?? omittedDays[0] ?? entry.member.lastSeenOn;
    openQuestions.push({
      officeKey: input.officeKey,
      personKey: entry.member.personKey,
      normalizedName: entry.normalized,
      status: 'unconfirmed',
      unconfirmedSince,
      lastSeenOn: entry.member.lastSeenOn,
      omittedDays,
      remainingKnownRatio: lastRatioByPerson.get(entry.member.personKey) ?? minShare,
      followUpChannels: VANISHED_NAME_FOLLOW_UP_CHANNELS,
    });
  }

  openQuestions.sort(
    (a, b) =>
      a.unconfirmedSince.localeCompare(b.unconfirmedSince) ||
      a.personKey.localeCompare(b.personKey),
  );

  return {
    officeKey: input.officeKey,
    keptHolders: [...input.sittingHolders],
    openQuestions,
    layoutFaultReads,
  };
}
