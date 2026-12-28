// Hard-page escalation routing and spend-cap helpers for extraction batches.
// Keeps clean pages on Haiku 5.5 and routes scanned PDFs, dense multi-office/table layouts, and
// post-Haiku failures (truncation, grounding failures, empty likely-roster reads) to Opus 5.6
// within strict rolling daily and monthly ceilings.
import {
  AI_MODEL,
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MONTHLY_BUDGET_USD,
  ESCALATION_ON,
  dayState,
  monthState,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { LedgerObject } from '@citizenrun/ai';
import type { Finding } from './findings-file.ts';
import type { EscalationReason, QueueEntry } from './queue.ts';

/** Office/contest ref count at or above which an entry counts as a dense multi-office layout. */
export const DENSE_LAYOUT_MIN_REFS = 10;
/** Tab-delimited 3+ column row count at or above which page text counts as a dense table layout. */
export const DENSE_LAYOUT_MIN_TABLE_ROWS = 12;

const LIKELY_ROSTER_URL_RE =
  /\b(?:board|boards|council|commission|commissions|committee|committees|officials|members|roster|directory|elected|trustees|supervisors|selectmen|selectboard|aldermen)\b/iu;
const LIKELY_ROSTER_TEXT_RE =
  /\b(?:board\s+of|city\s+council|town\s+council|county\s+commission|board\s+members|elected\s+officials|council\s+members|supervisors|trustees|selectboard|term\s+expires|district\s+\d+|ward\s+\d+)\b/iu;

const OFFICER_ROLE_LEAD_RE =
  /\b(?:mayor|vice\s+mayor|deputy\s+mayor|council\s*member|councilman|councilwoman|alderman|alderwoman|alderperson|supervisor|commissioner|trustee|selectman|selectwoman|selectperson|chair|chairman|chairwoman|chairperson|vice\s+chair|president|vice\s+president|clerk|treasurer|assessor|auditor|recorder|coroner|surveyor|sheriff|judge|justice|magistrate|constable|prosecutor|attorney|comptroller|controller|director|member|representative|senator|hon\.|dr\.|mr\.|mrs\.|ms\.|district\s+\d+|ward\s+\d+|seat\s+\d+|precinct\s+\d+|position\s+\d+)[\s:,\-–—]+([A-Za-z][a-z]{1,20}(?:\s+[A-Z]\.?)?\s+(?:(?:Mc|Mac|O'|De|Van|Von|La|Le)[A-Z]|[A-Z])[a-z]{1,20})\b/giu;

const NAME_FOLLOWED_BY_ROLE_RE =
  /\b([A-Za-z][a-z]{1,20}(?:\s+[A-Z]\.?)?\s+(?:(?:Mc|Mac|O'|De|Van|Von|La|Le)[A-Z]|[A-Z])[a-z]{1,20})\s*(?:,|\(|[-–—])\s*(?:mayor|vice\s+mayor|council\s*member|councilman|councilwoman|alderman|alderwoman|supervisor|commissioner|trustee|selectman|chair|chairman|chairwoman|chairperson|vice\s+chair|president|vice\s+president|clerk|treasurer|assessor|auditor|recorder|coroner|sheriff|judge|justice|director|member|district\s+\d+|ward\s+\d+|seat\s+\d+|precinct\s+\d+|position\s+\d+|at[\s-]large|term\s+(?:expires|ends))\b/giu;

const STANDALONE_PERSON_NAME_RE =
  /^([A-Z][a-z]{1,20}(?:\s+[A-Z]\.?)?\s+(?:(?:Mc|Mac|O'|De|Van|Von|La|Le)[A-Z]|[A-Z])[a-z]{1,20})(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?$/u;

const CAPITALIZED_NAME_WORD_RE = /^(?:(?:Mc|Mac|O'|De|Van|Von|La|Le)[A-Z]|[A-Z])[a-z]{1,20}$/u;

const NON_PERSON_WORDS = new Set([
  'about',
  'access',
  'account',
  'administration',
  'agenda',
  'agendas',
  'alderman',
  'aldermen',
  'all',
  'annual',
  'april',
  'archive',
  'archives',
  'assessor',
  'attorney',
  'auditor',
  'august',
  'back',
  'ballot',
  'board',
  'boards',
  'borough',
  'budget',
  'building',
  'bylaws',
  'calendar',
  'candidate',
  'candidates',
  'center',
  'chair',
  'chairman',
  'chairperson',
  'chairwoman',
  'charter',
  'chief',
  'city',
  'clerk',
  'click',
  'code',
  'commission',
  'commissioner',
  'commissioners',
  'committee',
  'committees',
  'community',
  'contact',
  'content',
  'copyright',
  'coroner',
  'council',
  'councilmember',
  'county',
  'court',
  'courts',
  'current',
  'data',
  'date',
  'day',
  'december',
  'department',
  'departments',
  'deputy',
  'development',
  'director',
  'directory',
  'district',
  'districts',
  'division',
  'document',
  'documents',
  'download',
  'east',
  'economic',
  'elected',
  'election',
  'elections',
  'email',
  'emergency',
  'empty',
  'events',
  'example',
  'expires',
  'faq',
  'february',
  'file',
  'files',
  'filing',
  'finance',
  'financial',
  'fire',
  'first',
  'fixture',
  'form',
  'forms',
  'friday',
  'general',
  'government',
  'hall',
  'health',
  'help',
  'highway',
  'home',
  'hours',
  'housing',
  'human',
  'index',
  'info',
  'information',
  'january',
  'judge',
  'judicial',
  'july',
  'june',
  'justice',
  'learn',
  'legal',
  'library',
  'licenses',
  'link',
  'links',
  'list',
  'local',
  'location',
  'login',
  'main',
  'management',
  'map',
  'march',
  'may',
  'mayor',
  'meeting',
  'meetings',
  'member',
  'members',
  'menu',
  'minutes',
  'monday',
  'monthly',
  'more',
  'municipal',
  'municipality',
  'name',
  'names',
  'navigation',
  'new',
  'news',
  'next',
  'no',
  'none',
  'north',
  'not',
  'notice',
  'notices',
  'november',
  'october',
  'office',
  'offices',
  'official',
  'officials',
  'online',
  'open',
  'ordinance',
  'ordinances',
  'page',
  'pages',
  'parish',
  'park',
  'parks',
  'pay',
  'payment',
  'payments',
  'permits',
  'phone',
  'planning',
  'police',
  'policy',
  'portal',
  'position',
  'positions',
  'precinct',
  'president',
  'previous',
  'primary',
  'privacy',
  'public',
  'quick',
  'rates',
  'read',
  'recorder',
  'records',
  'regular',
  'report',
  'reports',
  'reserved',
  'resolution',
  'resolutions',
  'resources',
  'return',
  'rights',
  'road',
  'roads',
  'roster',
  'salary',
  'saturday',
  'schedule',
  'school',
  'schools',
  'search',
  'seat',
  'seats',
  'second',
  'secretary',
  'section',
  'selectboard',
  'selectman',
  'selectmen',
  'september',
  'service',
  'services',
  'sewer',
  'sheriff',
  'sign',
  'site',
  'skip',
  'south',
  'special',
  'staff',
  'state',
  'street',
  'streets',
  'sunday',
  'superintendent',
  'supervisor',
  'supervisors',
  'surveyor',
  'table',
  'tax',
  'taxes',
  'tbd',
  'term',
  'terms',
  'third',
  'thursday',
  'title',
  'town',
  'township',
  'transit',
  'treasurer',
  'trustee',
  'trustees',
  'tuesday',
  'united',
  'us',
  'utilities',
  'vacancy',
  'vacant',
  'vice',
  'view',
  'village',
  'vote',
  'voter',
  'voters',
  'voting',
  'ward',
  'water',
  'website',
  'wednesday',
  'welcome',
  'west',
  'works',
  'year',
  'zoning',
]);

function looksLikePersonNameCandidate(raw: string): boolean {
  const words = raw
    .trim()
    .split(/\s+/u)
    .filter((w) => w.length > 0);
  if (words.length < 2 || words.length > 4) return false;
  const nonInitials = words.filter((w) => !/^[A-Z]\.?$/u.test(w));
  if (nonInitials.length < 2) return false;
  for (const word of nonInitials) {
    if (!CAPITALIZED_NAME_WORD_RE.test(word)) {
      return false;
    }
    const clean = word.replace(/\.$/u, '').toLowerCase();
    if (NON_PERSON_WORDS.has(clean)) {
      return false;
    }
  }
  return true;
}

/**
 * Lightweight heuristic that detects whether page text likely lists at least one person/officer
 * name, so pages with names sort ahead of empty navigation or placeholder pages before spending
 * model budget.
 */
export function hasOfficerNames(text: string): boolean {
  if (text.trim() === '') return false;
  OFFICER_ROLE_LEAD_RE.lastIndex = 0;
  for (const match of text.matchAll(OFFICER_ROLE_LEAD_RE)) {
    const candidate = match[1];
    if (candidate !== undefined && looksLikePersonNameCandidate(candidate)) {
      return true;
    }
  }
  NAME_FOLLOWED_BY_ROLE_RE.lastIndex = 0;
  for (const match of text.matchAll(NAME_FOLLOWED_BY_ROLE_RE)) {
    const candidate = match[1];
    if (candidate !== undefined && looksLikePersonNameCandidate(candidate)) {
      return true;
    }
  }
  for (const line of text.split('\n')) {
    for (const cell of line.split('\t')) {
      const trimmed = cell.trim();
      if (trimmed.length < 5 || trimmed.length > 50) continue;
      const m = STANDALONE_PERSON_NAME_RE.exec(trimmed);
      if (m?.[1] !== undefined && looksLikePersonNameCandidate(m[1])) {
        return true;
      }
    }
  }
  return false;
}

/** True when text contains at least DENSE_LAYOUT_MIN_TABLE_ROWS lines with 3+ tab-separated cells. */
export function isDenseTableText(text: string): boolean {
  let tabRows = 0;
  for (const line of text.split('\n')) {
    const firstTab = line.indexOf('\t');
    if (firstTab !== -1 && line.indexOf('\t', firstTab + 1) !== -1) {
      tabRows += 1;
      if (tabRows >= DENSE_LAYOUT_MIN_TABLE_ROWS) {
        return true;
      }
    }
  }
  return false;
}

/** True when a pass A entry asks for holder names on a page that looks like a roster. */
export function isLikelyRosterPage(entry: QueueEntry, text: string | null): boolean {
  if (!entry.fields.includes('holder_name')) {
    return false;
  }
  if (entry.page_kind === 'roster') {
    return true;
  }
  if (entry.page_kind === 'notice' || entry.page_kind === 'calendar') {
    return false;
  }
  if (LIKELY_ROSTER_URL_RE.test(entry.url)) {
    return true;
  }
  if (text !== null && LIKELY_ROSTER_TEXT_RE.test(text)) {
    return true;
  }
  return false;
}

/**
 * Decides whether a queue entry routes to the escalation model before submission.
 * Returns the escalation reason, or null to keep the entry on the default model.
 */
export function escalationReasonForEntry(
  entry: QueueEntry,
  opts: {
    readonly escalationOn?: boolean;
    readonly purpose?: 'extract' | 'calibration';
    readonly text?: string | null;
  } = {},
): EscalationReason | null {
  const enabled = opts.escalationOn ?? ESCALATION_ON;
  if (!enabled || opts.purpose === 'calibration') {
    return null;
  }
  if (entry.escalate !== undefined) {
    return entry.escalate;
  }
  if (entry.pass !== 'A') {
    return null;
  }
  if (entry.content === 'pdf') {
    return 'pdf_scan';
  }
  if (entry.refs.length >= DENSE_LAYOUT_MIN_REFS) {
    return 'dense_layout';
  }
  if (opts.text !== undefined && opts.text !== null && isDenseTableText(opts.text)) {
    return 'dense_layout';
  }
  return null;
}

/**
 * After collecting a pass A result from the default model, decides whether to re-queue the entry
 * for the escalation model. Never re-escalates an entry that already ran on a non-default model.
 */
export function escalationReasonAfterHaiku(params: {
  readonly model: string;
  readonly pass: 'A' | 'B';
  readonly entry: QueueEntry;
  readonly outcomeKind: 'end_turn' | 'max_tokens' | 'refusal' | 'other_stop';
  readonly parseInvalid?: boolean;
  readonly keptFindings: readonly Finding[];
  readonly dropped: Readonly<Record<string, number>>;
  readonly text: string | null;
  readonly escalationOn?: boolean;
}): EscalationReason | null {
  const enabled = params.escalationOn ?? ESCALATION_ON;
  if (!enabled || params.pass !== 'A' || params.model !== AI_MODEL) {
    return null;
  }
  if (params.outcomeKind === 'max_tokens') {
    return 'truncated';
  }
  if (params.outcomeKind !== 'end_turn' || params.parseInvalid === true) {
    return null;
  }
  const groundingDrops =
    (params.dropped['not_grounded'] ?? 0) + (params.dropped['value_not_in_quote'] ?? 0);
  if (groundingDrops > 0 && groundingDrops >= params.keptFindings.length) {
    return 'grounding_failed';
  }
  if (params.keptFindings.length === 0 && isLikelyRosterPage(params.entry, params.text)) {
    return 'empty_roster';
  }
  return null;
}

/** Next UTC calendar day (`YYYY-MM-DD`) after `now`. */
export function nextUtcDay(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString().slice(0, 10);
}

/** First UTC calendar day (`YYYY-MM-DD`) of the month after `now`. */
export function firstOfNextMonthUtc(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toISOString().slice(0, 10);
}

export type EscalationBudgetStatus = {
  readonly monthlyCapMicroUsd: number;
  readonly dailyCapMicroUsd: number;
  readonly monthSpentMicroUsd: number;
  readonly daySpentMicroUsd: number;
  readonly monthlyRemainingMicroUsd: number;
  readonly dailyRemainingMicroUsd: number;
  readonly cappedMonthly: boolean;
  readonly cappedDaily: boolean;
};

/** Current month and UTC-day escalation spend and remaining headroom against both ceilings. */
export function escalationBudgetStatus(
  objects: readonly LedgerObject[],
  now: Date,
  opts: {
    readonly monthlyBudgetUsd?: number;
    readonly dailyBudgetUsd?: number;
  } = {},
): EscalationBudgetStatus {
  const monthlyCapMicroUsd = shareMicroUsd(opts.monthlyBudgetUsd ?? ESCALATION_MONTHLY_BUDGET_USD);
  const dailyCapMicroUsd = shareMicroUsd(opts.dailyBudgetUsd ?? ESCALATION_DAILY_BUDGET_USD);
  const month = monthState(objects, 'escalation');
  const day = dayState(objects, now.toISOString().slice(0, 10), 'escalation');
  const monthSpentMicroUsd = month.settledMicroUsd + month.reservedMicroUsd;
  const daySpentMicroUsd = day.settledMicroUsd + day.reservedMicroUsd;
  const monthlyRemainingMicroUsd = Math.max(0, monthlyCapMicroUsd - monthSpentMicroUsd);
  const dailyRemainingMicroUsd = Math.max(0, dailyCapMicroUsd - daySpentMicroUsd);
  return {
    monthlyCapMicroUsd,
    dailyCapMicroUsd,
    monthSpentMicroUsd,
    daySpentMicroUsd,
    monthlyRemainingMicroUsd,
    dailyRemainingMicroUsd,
    cappedMonthly: monthSpentMicroUsd >= monthlyCapMicroUsd,
    cappedDaily: daySpentMicroUsd >= dailyCapMicroUsd,
  };
}
