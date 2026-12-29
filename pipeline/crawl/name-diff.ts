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

  // A layout break or JS shell that drops every name without any vacancy language is a read
  // fault, never a vacancy.
  if (oldNames.length > 0 && newNames.length === 0 && newVacancyMentions === 0) {
    return {
      kind: 'layout_loss',
      shouldExtract: false,
      vacancySignal: false,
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
