// Sentence readers for governing-body pages (T:1031, code first): the regular meeting schedule as
// `meeting_times` classes, stated pay as `pay_amount`, `pay_period` and, for a stated annual figure,
// `pay_annual`, regular hours, benefits and the next pay change. Each reading is the value in its
// findings format (7.2) with the sentence, or the part of it, that states it as its quote; the page
// parser grounds every one (PIPE-grounding). A sentence that could be read two ways is not read.
// Never a computed or converted value: a monthly amount gives no annual pay. Pure.
import { looksPersonal } from '@citizenrun/shared';
import { excludesBodyRate, excludesLocalRate } from '../../../pay/local-rate.ts';
import { writtenDate } from './terms.ts';

/** The fields the readers give, in the findings formats of 7.2. */
export type SentenceField =
  | 'meeting_times'
  | 'pay_amount'
  | 'pay_period'
  | 'pay_annual'
  | 'benefits'
  | 'hours_per_week'
  | 'pay_change_note'
  | 'body_size'
  | 'term_years';

/** Whose fact a sentence states: the body's members, or the mayor alone. */
export type FindingTarget = 'members' | 'mayor';

export type SentenceReading = {
  readonly field: SentenceField;
  /** The value as the findings format writes it (`evenings`, `1250.00`, `month`, `20`). */
  readonly value: string;
  readonly quote: string;
  readonly target: FindingTarget;
  /** Readings of one stated pay share a group: they are kept or dropped together. */
  readonly group: number | null;
};

export type SentenceSkip =
  | 'meeting_ambiguous'
  | 'meeting_no_time'
  | 'pay_ambiguous'
  | 'pay_no_period'
  | 'hours_ambiguous'
  | 'benefits_ambiguous'
  | 'body_size_ambiguous'
  | 'term_years_ambiguous';

/** The comma-separated `meeting_times` classes of a meeting sentence, or why it is not read. */
export type MeetingClasses =
  { readonly classes: string } | { readonly skip: 'meeting_ambiguous' | 'meeting_no_time' };

export type SentenceReadings = {
  readonly readings: readonly SentenceReading[];
  readonly skipped: Readonly<Partial<Record<SentenceSkip, number>>>;
};

// ---------------------------------------------------------------------------------------------
// Sentences

/** A piece ending in one of these is not the end of a sentence. */
const ABBREVIATION =
  /\b(?:no|st|dr|mr|mrs|ms|jr|sr|vs|approx|ave|blvd|rd|ln|ct|pl|sq|cir|ter|pkwy|hwy|rte|rt|bldg|rm|ste|twp|boro|mt|ft|gov|mun|muni|inc|co|corp|dept|hon|n|s|e|w|ne|nw|se|sw|p\.o|e\.g|i\.e|u\.s|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\.$/i;
const MERIDIEM_END = /\b[ap]\.\s?m\.$/i;
const MERIDIEM_CONTINUATION =
  /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last|every|each)\b|(?:e|c|m|p)[sd]?t\b|(?:eastern|central|mountain|pacific|alaska|hawaii|local)\s+(?:standard\s+|daylight\s+)?time\b|on\s+(?:the\s+)?(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b)/i;
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=["“(]?[A-Z0-9$])/u;

/** The sentences of a page text: its lines, each cut after `.`, `!` or `?` before a capital or digit. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const parts = line.split(SENTENCE_BREAK);
    let current = '';
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i] ?? '';
      current = current === '' ? part : `${current} ${part}`;
      const next = parts[i + 1] ?? '';
      const keepTogether =
        ABBREVIATION.test(current) ||
        (MERIDIEM_END.test(current) && MERIDIEM_CONTINUATION.test(next));
      if (!keepTogether) {
        out.push(current.trim());
        current = '';
      }
    }
    if (current.trim() !== '') out.push(current.trim());
  }
  return out.filter((sentence) => sentence !== '');
}

// ---------------------------------------------------------------------------------------------
// Words

const MEMBERS =
  /\b(?:council[- ]?(?:members?|m[ae]n|wom[ae]n|persons?|lors?|ors?|representatives?)|councilmembers?|alder(?:m[ae]n|wom[ae]n|persons?)|commissioners?|supervisors?|trustees?|directors?|board\s+members?|members?(?:\s+of\s+the\s+(?:board|council|commission))?|legislators?|select(?:m[ae]n|wom[ae]n|persons?| ?board)|committee(?:m[ae]n|wom[ae]n|persons?)|freeholders?|police\s+jurors?|assembly\s*(?:members?|m[ae]n|wom[ae]n|persons?)|burgesses?|county\s+representatives?|elected\s+officials)\b/i;
const MAYOR = /\bmayor(?:'s|s)?\b/i;
const NOT_THE_MAYOR = /\b(?:vice|deputy)[- ]mayor\b|\bmayor\s+pro[- ]?tem/i;
/** Officers whose own pay is not a seat's pay. */
const OFFICERS =
  /\b(?:president|vice[- ]president|chair(?:man|woman|person)?|vice[- ]chair(?:man|woman|person)?|pro[- ]?tem(?:pore)?|vice[- ]mayor|deputy\s+mayor|speaker)\b/i;
/** People who work for the body, whose pay or hours are not a seat's. */
const STAFF =
  /\b(?:(?<!council[- ])manager|administrator|clerk|staff|employees?|personnel|director\s+of|superintendent|attorney|counsel|chief|officers?|deputies|assistants?|workers?|interns?|volunteers?\s+(?:needed|wanted)|positions?\s+(?:available|open)|job\s+openings?|hiring|applicants?)\b/i;
const EACH = /\b(?:each|both|all)\b/i;
/** `members of the public`, `staff members`: members of something other than the body. */
const OTHER_MEMBERS =
  /\bmembers?\s+of\s+the\s+(?:public|community|press|audience)\b|\b(?:community|staff|family|team|(?<!township\s)(?<!school\s)committee|club|association|union)\s+members?\b/gi;

/** The target of a sentence part about pay, hours or benefits; null when it names neither or both ways. */
function targetOf(part: string, compensationPage: boolean): readonly FindingTarget[] | null {
  if (STAFF.test(part)) return null;
  const mayor = MAYOR.test(part.replace(NOT_THE_MAYOR, ' '));
  const members = MEMBERS.test(part.replace(OTHER_MEMBERS, ' '));
  if (mayor && members) return EACH.test(part) ? ['members', 'mayor'] : null;
  if (mayor) return ['mayor'];
  if (members) return ['members'];
  if (OFFICERS.test(part)) return null;
  return compensationPage ? ['members'] : null;
}

// ---------------------------------------------------------------------------------------------
// Meetings

const MEETING = /\b(?:meets?|meetings?|sessions?|convenes?)\b/i;
const REGULAR = /\bregular(?:ly)?\b/i;
const IRREGULAR =
  /\b(?:special|emergency|cancel+ed|rescheduled|postponed|retreat|budget\s+hearings?|public\s+hearings?|executive\s+sessions?|closed\s+sessions?)\b/i;
/** Another body's or group's meetings, not the governing body's own. */
const OTHER_BODY =
  /\b(?:planning|zoning|library|parks?|recreation|historic|preservation|appeals?|adjustment|ethics|advisory|arts?|tree|airport|personnel|civil\s+service|human\s+relations|youth|seniors?|beautification|design|tourism|economic|redevelopment|cemetery|housing|(?<!township\s)(?<!school\s)committees?|subcommittees?|task\s+force|foundation|club|association|chamber|league|neighborhood|support\s+group)\b/i;
const WEEKDAY_NAME = String.raw`(?:mon|tues|wednes|thurs|fri|satur|sun)day`;
const ABBREV_WEEKDAY = String.raw`(?:mon|tues?|wed|thurs?|fri|sat|sun)\.?(?![a-z])`;
const ORDINAL = String.raw`(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last)`;
const RECURRENCE = new RegExp(
  String.raw`\b(?:${WEEKDAY_NAME}s\b|every\b|alternate\s+${WEEKDAY_NAME}s?\b|each\s+(?:month|week|${WEEKDAY_NAME})\b|monthly\b|bi-?monthly\b|semi-?monthly\b|twice\s+monthly\b|weekly\b|bi-?weekly\b|quarterly\b|(?:once|one\s+time|twice|two\s+times)\s+(?:a|each|per)\s+month\b|${ORDINAL}(?:\s*(?:,|\/|\band\b|&)\s*${ORDINAL})*\s+(?:${WEEKDAY_NAME}s?|${ABBREV_WEEKDAY}))`,
  'iu',
);
const WEEKEND = /\b(?:saturdays?|sundays?|weekends?)\b|\b(?:sat|sun)\.(?![a-z])/i;
const WEEKDAY =
  /\b(?:(?:mon|tues|wednes|thurs|fri)days?|(?:mon|tues?|wed|thurs?|fri)\.?)(?![a-z])/i;

// The same time forms the value check of grounding reads for meeting_times.
const MERIDIEM = String.raw`([ap])(?:\.\s?m\.?|m)(?![a-z])`;
const OCLOCK = String.raw`(?:\s+o['’]clock)?`;
const HOUR_12 = String.raw`(1[0-2]|0?[1-9])`;
const TIME_12_MINUTES = new RegExp(
  String.raw`(?<![\d:])${HOUR_12}:([0-5]\d)${OCLOCK}\s*${MERIDIEM}`,
  'giu',
);
const TIME_12_HOUR = new RegExp(String.raw`(?<![\d:])${HOUR_12}${OCLOCK}\s*${MERIDIEM}`, 'giu');
const TIME_24 = new RegExp(
  String.raw`(?<![\d:])([01]\d|2[0-3]):([0-5]\d)(?![\d:])(?!${OCLOCK}\s*${MERIDIEM})`,
  'giu',
);
const NOON = /\bnoon\b/iu;

/** Minutes after midnight of every time the text writes. */
export function timesOf(text: string): number[] {
  const out: number[] = [];
  const to24 = (hour: number, minutes: number, meridiem: string): number =>
    ((hour % 12) + (meridiem.toLowerCase() === 'p' ? 12 : 0)) * 60 + minutes;
  for (const m of text.matchAll(TIME_12_MINUTES)) {
    out.push(to24(Number(m[1]), Number(m[2]), m[3] ?? 'a'));
  }
  for (const m of text.matchAll(TIME_12_HOUR)) out.push(to24(Number(m[1]), 0, m[2] ?? 'a'));
  for (const m of text.matchAll(TIME_24)) out.push(Number(m[1]) * 60 + Number(m[2]));
  if (NOON.test(text)) out.push(12 * 60);
  return out;
}

const DAY_FROM = 7 * 60;
const EVENING_FROM = 17 * 60;

/**
 * The `meeting_times` classes a meeting sentence states, comma-separated, or a skip: weekend days
 * alone give `weekends`; times from 07:00 to 16:59 give `daytime` and from 17:00 `evenings` (the
 * words morning, afternoon and evening when no time is written). A sentence naming weekend and
 * weekday meetings is not read: which time belongs to which day is not stated plainly.
 */
export function meetingClassesOf(sentence: string): MeetingClasses {
  const weekend = WEEKEND.test(sentence);
  const weekday = WEEKDAY.test(sentence);
  if (weekend && weekday) return { skip: 'meeting_ambiguous' };
  if (weekend) return { classes: 'weekends' };
  const classes = new Set<string>();
  const times = timesOf(sentence);
  for (const minutes of times) {
    if (minutes >= EVENING_FROM) classes.add('evenings');
    else if (minutes >= DAY_FROM) classes.add('daytime');
  }
  if (times.length === 0) {
    if (/\b(?:morning|afternoon|daytime)s?\b/i.test(sentence)) classes.add('daytime');
    if (/\bevenings?\b/i.test(sentence)) classes.add('evenings');
  }
  if (classes.size === 0) return { skip: 'meeting_no_time' };
  return { classes: ['daytime', 'evenings'].filter((name) => classes.has(name)).join(',') };
}

const NON_SCHEDULE_BOILERPLATE =
  /\b(?:agendas?|minutes|packets?|recordings?|videos?|livestreams?|public\s+comment|archives?)\b/i;
const SCHEDULE_VERB = /\b(?:meets?|convenes?|are\s+held|is\s+held|take\s+place|holds?)\b/i;

/** True when a sentence states the body's recurring meetings. */
export function isMeetingSentence(sentence: string): boolean {
  if (!MEETING.test(sentence) || !RECURRENCE.test(sentence)) return false;
  if (OTHER_BODY.test(sentence)) return false;
  if (
    NON_SCHEDULE_BOILERPLATE.test(sentence) &&
    !SCHEDULE_VERB.test(sentence) &&
    timesOf(sentence).length === 0
  ) {
    return false;
  }
  return REGULAR.test(sentence) || !IRREGULAR.test(sentence);
}

// ---------------------------------------------------------------------------------------------
// Pay

const PAY_WORDS =
  /\b(?:salary|salaries|compensation|compensated|stipends?|paid|pay|receives?|earns?|honorari(?:um|a)|remuneration|retainer)\b/i;
const LABELLED_PAY =
  /^(?:the\s+)?(?:mayor|council[- ]?(?:members?|m[ae]n|wom[ae]n|persons?|lors?|ors?)|councilmembers?|alder(?:m[ae]n|wom[ae]n|persons?)|commissioners?|supervisors?|trustees?|directors?|board\s+members?|select(?:m[ae]n|wom[ae]n|persons?)|legislators?|freeholders?)\s*(?::|\||[–—-])\s*\$\s?\d/i;
const NOT_PAY =
  /\b(?:fees?|budget|tax(?:es)?|bonds?|grants?|fines?|million|billion|levy|reimburs\w*|mileage|expenses?|travel|allowance|per\s+diem|deposit|cost|costs|donations?|contributions?|revenue|appropriat\w*|percent(?:age)?)\b|%/i;
/** A percentage-based figure such as "1% of salary ($90)" is a fee or share, never the salary itself. */
const PERCENT_OF_PAY = /\b\d+(?:\.\d+)?\s*(?:%|percent\b)/i;
const AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\d,]\d)/g;
const YEAR_WORDS =
  /\b(?:annual(?:ly)?|(?:per|a|each|every)\s+year|yearly|per\s+annum)\b|\/\s*(?:year|yr\.?)(?![a-z])/i;
const MONTH_WORDS = /\bmonth(?:ly)?\b|\/\s*mo\.?(?![a-z])/i;
const MEETING_WORDS = /\bmeeting\b/i;
/** A pay statement about what will be, not what is. */
const FUTURE =
  /\b(?:will\s+(?:increase|rise|change|decrease|be(?:come)?)|scheduled\s+to|is\s+set\s+to|are\s+set\s+to|next\s+(?:pay|salary)\s+(?:increase|adjustment|change)|effective|beginning|starting)\b/i;
const CLAUSE_SUBJECT = String.raw`(?:the\s+)?(?:mayor|chair(?:man|woman|person)?|president|vice|deputy|council(?:members?|ors?|lors?|m[ae]n|wom[ae]n|persons?)?|alder(?:m[ae]n|wom[ae]n|persons?)|board|commission(?:ers?)?|members?|each|supervisors?|trustees?|directors?|legislators?|select(?:m[ae]n|wom[ae]n|persons?| ?board)|committee(?:m[ae]n|wom[ae]n|persons?)|police\s+jurors?|assembly\s*(?:members?|m[ae]n|wom[ae]n|persons?)|burgesses?|county\s+(?:executive|judge))`;
const CLAUSE_BREAK = new RegExp(
  String.raw`\s*;\s*|,?\s+(?:while|whereas)\s+|,\s+with\s+(?=${CLAUSE_SUBJECT}\b)|(?:,?\s+and|,\s*)\s+(?=${CLAUSE_SUBJECT}\b)`,
  'i',
);

/**
 * The parts of a pay sentence that each state one pay: cut at `;`, `while`, `whereas` and an `and`
 * before a new subject, but only when every part then states an amount (`The Mayor and Council
 * members each receive ...` stays whole).
 */
export function payClauses(sentence: string): string[] {
  const parts = sentence
    .split(CLAUSE_BREAK)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return parts.length > 1 && parts.every((part) => /\$\s?\d/.test(part)) ? parts : [sentence];
}

function periodOf(part: string): 'year' | 'month' | 'meeting' | null | 'several' {
  const found = [
    YEAR_WORDS.test(part) ? 'year' : null,
    MONTH_WORDS.test(part) ? 'month' : null,
    MEETING_WORDS.test(part) ? 'meeting' : null,
  ].filter((p): p is 'year' | 'month' | 'meeting' => p !== null);
  if (found.length > 1) return 'several';
  return found[0] ?? null;
}

/** The dates a sentence writes, as precise as written. */
function datesIn(sentence: string): string[] {
  const out: string[] = [];
  const pattern =
    /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+\d{4})\b/gi;
  for (const match of sentence.matchAll(pattern)) {
    const date = writtenDate(match[0]);
    if (date !== null) out.push(date);
  }
  return out;
}

/** True when a pay sentence speaks of a change still to come on `today`. */
export function isFuturePay(sentence: string, today: string): boolean {
  if (!FUTURE.test(sentence)) return false;
  if (/\bwill\b|scheduled\s+to|set\s+to|\bnext\b/i.test(sentence)) return true;
  // `Effective January 1, 2025, members receive ...`: future only while that date is ahead.
  const dates = datesIn(sentence);
  return dates.length > 0 && dates.every((date) => date > today.slice(0, date.length));
}

// ---------------------------------------------------------------------------------------------
// Body size and term length

const NUMBER_WORDS = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
] as const;

const TENS_WORDS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const UNIT_WORDS = NUMBER_WORDS.slice(0, 9);
const COMPOUND_NUMBER = `(?:(?:${Object.keys(TENS_WORDS).join('|')})(?:[-\\s]+(?:${UNIT_WORDS.join('|')}))?)`;
const COUNT = String.raw`(?<![a-z-])(\d{1,3}|${COMPOUND_NUMBER}|${NUMBER_WORDS.join('|')})(?![a-z])(?:\s*\((\d{1,3})\))?`;

function countOf(token: string, paren?: string): number | null {
  let primary: number | null = null;
  if (/^\d+$/u.test(token)) {
    primary = Number(token);
  } else {
    const lower = token.toLowerCase();
    const direct = (NUMBER_WORDS as readonly string[]).indexOf(lower);
    if (direct !== -1) {
      primary = direct + 1;
    } else {
      const parts = lower.split(/[-\s]+/u);
      const tens = TENS_WORDS[parts[0] ?? ''];
      if (tens !== undefined) {
        if (parts.length === 1) {
          primary = tens;
        } else if (parts.length === 2) {
          const ones = (UNIT_WORDS as readonly string[]).indexOf(parts[1] ?? '');
          if (ones !== -1) primary = tens + ones + 1;
        }
      }
    }
  }
  if (primary === null) return null;
  if (paren !== undefined && paren !== '') {
    const parenthetical = Number(paren);
    if (!Number.isInteger(parenthetical) || parenthetical !== primary) return null;
  }
  return primary;
}

const APPOINTED_WORD = /\bappoint(?:ed|ment|s)?\b/i;
const CALENDAR_YEAR = /\b(?:18|19|20)\d{2}\b/;
const QUORUM_OR_VOTE =
  /\b(?:quorum|majority\s+vote|affirmative\s+vote|concurring\s+vote|two[- ]thirds|three[- ]fourths)\b/i;
const MAYOR_INCLUDED =
  /\b(?:including|inclusive\s+of)\s+(?:the\s+|a\s+)?mayor\b|\bone\s+of\s+whom\s+(?:is|shall\s+be|serves?\s+as)\s+(?:the\s+)?mayor\b|\bof\s+whom\s+one\s+(?:is|shall\s+be)\s+(?:the\s+)?mayor\b/i;
const VACANCY_OR_RESIDENCY =
  /\b(?:vacanc(?:y|ies)|unexpired|resided|resident|residency|domicile|inhabitant|qualified\s+elector\s+for|citizen\s+for|initial\s+terms?|first\s+election|draw\s+lots|by\s+lot)\b/i;

const BODY_NAME = String.raw`(?:(?:city|town|village|borough|township|county|common|municipal|metropolitan|metro|consolidated|charter)\s+)?(?:council|board\s+of\s+(?:(?:county|city|town|village|township|district|fire|water|park|school|hospital|sanitation|conservation|irrigation|transit|chosen)\s+)?(?:commissioners|supervisors|alder(?:m[ae]n|wom[ae]n|persons?)|trustees|education|directors|select(?:m[ae]n|wom[ae]n|persons?)|freeholders|legislators|representatives|burgesses|governors)|school\s+(?:board|committee)|select\s*board|township\s+(?:board|committee|commission)|city\s+commission|village\s+commission|county\s+commission|county\s+legislature|county\s+board|town\s+board|village\s+board|commissioners'?\s+court|fiscal\s+court|parish\s+council|police\s+jury|quorum\s+court|borough\s+assembly|governing\s+body|legislative\s+body|board)`;
const BODY_NAME_RE = new RegExp(String.raw`\b${BODY_NAME}\b`, 'iu');
const MEMBER_NOUN = String.raw`(?:board\s+members|members|council[- ]?members|councilmembers|council(?:l)?ors|council(?:m[ae]n|wom[ae]n|persons)|commissioners|supervisors|alder(?:m[ae]n|wom[ae]n|persons)|legislators|trustees|select(?:m[ae]n|wom[ae]n|persons)|committee(?:m[ae]n|wom[ae]n|persons)|directors|freeholders|police\s+jurors|burgesses|magistrates|justices\s+of\s+the\s+peace|elected\s+officials|seats)`;
const MEMBER_MOD = String.raw`(?:[a-z-]+,?\s+){0,3}?`;
const MAYOR_AND = String.raw`(?:(?:a|the)\s+(?:mayor|(?:town\s+)?supervisor|(?:village\s+)?president|county\s+judge(?:/executive)?),?\s+(?:and|&)\s+)?`;
const SPLIT_COUNT_TAIL = new RegExp(
  String.raw`^\s*,?\s*(?:and|plus)\s+${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
  'iu',
);

const BODY_SIZE_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?:the\s+)?${BODY_NAME}\b[^.;]{0,80}?\b(?:shall\s+(?:consist|be\s+composed|be\s+comprised|be\s+made\s+up|comprise)|consists|is\s+composed|is\s+comprised|is\s+made\s+up|comprises)\s+(?:(?:solely|entirely|exclusively)\s+)?of\s+${MAYOR_AND}${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:the\s+)?${BODY_NAME}\b[^.;]{0,60}?\b(?:shall\s+have|has)\s+${MAYOR_AND}${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:governed\s+by|there\s+(?:shall\s+be|is)|vested\s+in)\s+(?:a|the)\s+${BODY_NAME}\s+(?:(?:consisting|composed|comprised|made\s+up)\s+of|of)\s+${MAYOR_AND}${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:the\s+)?${BODY_NAME},\s*(?:consisting|composed|comprised|made\s+up)\s+of\s+${MAYOR_AND}${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\bthere\s+are\s+${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\s+(?:on|serving\s+on)\s+(?:the\s+)?${BODY_NAME}\b`,
    'iu',
  ),
  new RegExp(String.raw`\b(?:a|the)\s+${COUNT}[- ]member\s+${BODY_NAME}\b`, 'iu'),
];

const TERM_MOD = String.raw`(?:(?:regular|full|staggered|overlapping|concurrent|non[- ]?partisan|elected|at[- ]large),?\s+){0,2}`;
const TERM_LIMIT_BEFORE =
  /(?:limit(?:ed)?\s+to|maximum\s+of|no\s+more\s+than|at\s+most|not\s+exceed(?:ing)?)\s*$/i;
const TERM_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?:regular\s+)?terms?\s+(?:of\s+office\s+)?(?:of\s+[^.;]{0,80}?)?(?:shall\s+be|is|are)\s+(?:for\s+)?${COUNT}\s+years?\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:regular\s+)?terms?(?:\s+(?:of\s+office|length))?\s*:\s*${COUNT}\s+years?\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:for|to|serv(?:e|es|ing)|elected\s+(?:for|to)|hold\s+office\s+for)\s+(?:an?\s+)?${TERM_MOD}terms?\s+of\s+${COUNT}\s+years?\b`,
    'iu',
  ),
  new RegExp(String.raw`\b${COUNT}[- ]year,?\s+${TERM_MOD}terms?\b`, 'iu'),
  new RegExp(
    String.raw`\b(?:shall\s+)?(?:serve|serves|hold\s+office|be\s+elected)\s+for\s+(?:a\s+period\s+of\s+)?${COUNT}\s+years?\b`,
    'iu',
  ),
];

function bodySizeOf(sentence: string): number | null {
  if (
    OTHER_BODY.test(sentence) ||
    STAFF.test(sentence) ||
    APPOINTED_WORD.test(sentence) ||
    QUORUM_OR_VOTE.test(sentence) ||
    MAYOR_INCLUDED.test(sentence)
  ) {
    return null;
  }
  for (let i = 0; i < BODY_SIZE_PATTERNS.length; i += 1) {
    const pattern = BODY_SIZE_PATTERNS[i];
    if (pattern === undefined) continue;
    const match = pattern.exec(sentence);
    if (match === null) continue;
    if (i < BODY_SIZE_PATTERNS.length - 1) {
      const tail = sentence.slice(match.index + match[0].length);
      if (SPLIT_COUNT_TAIL.test(tail)) return null;
    }
    const size = countOf(match[1] ?? '', match[2]);
    if (size !== null && size >= 1 && size <= 200) return size;
  }
  return null;
}

function termYearsOf(part: string): number | null {
  if (
    OTHER_BODY.test(part) ||
    STAFF.test(part) ||
    APPOINTED_WORD.test(part) ||
    CALENDAR_YEAR.test(part) ||
    VACANCY_OR_RESIDENCY.test(part) ||
    /\bconsecutive\s+years\b/i.test(part)
  ) {
    return null;
  }
  for (const pattern of TERM_PATTERNS) {
    const match = pattern.exec(part);
    if (match === null) continue;
    if (TERM_LIMIT_BEFORE.test(part.slice(0, match.index))) continue;
    const years = countOf(match[1] ?? '', match[2]);
    if (years !== null && years >= 1 && years <= 10) return years;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Hours and benefits

const HOURS =
  /(?<![\d.])(\d{1,2}(?:\.\d)?)\s*(?:hours?|hrs\.?)\s*(?:(?:per|a|each|every)\s+week|weekly)\b/gi;
const HOURS_RANGE_BEFORE = /\d\s*(?:-|–|to|or|and)\s*$/i;
const BENEFIT_WORDS = /\bbenefits?\b|\b(?:health|medical|dental|vision|retirement|pension)\b/i;
const BENEFIT_VERBS =
  /\b(?:eligible|receives?|offered|provided|entitled|participate|enroll(?:ed)?|covered|qualify|qualifies)\b/i;
const NO_BENEFITS = /\bno\s+benefits\b|\bnot\s+eligible\s+for\s+benefits\b/i;
const NEGATION = /\b(?:not|no|neither|nor|without|none)\b/i;

function benefitsOf(sentence: string): string | null {
  if (NO_BENEFITS.test(sentence)) return 'none';
  if (NEGATION.test(sentence)) return null;
  const out: string[] = [];
  if (/\b(?:health|medical|dental|vision|insurance)\b/i.test(sentence)) out.push('health');
  if (/\b(?:retirement|pension)\b/i.test(sentence)) out.push('retirement');
  if (out.length === 0 && /\bbenefits?\b/i.test(sentence)) out.push('other');
  return out.length === 0 ? null : out.join(',');
}

// ---------------------------------------------------------------------------------------------
// One page

const PAY_CHANGE_MAX = 300;

const MEETING_TIME_FOLLOWUP =
  /^(?:(?:(?:all|the|regular|board|council|commission|trustee|supervisor|borough|township|town|city|village|district|public|open)\s+){0,3}(?:meetings?|sessions?|business)\s+(?:begin|start|convene|commence|open|are\s+held|is\s+held|are\s+scheduled\s+(?:for|at)|is\s+scheduled\s+(?:for|at)|take\s+place|are\s+at|is\s+at)|(?:the\s+)?(?:(?:city|town|village|borough|township|county|school|district)\s+)?(?:council|board(?:\s+of\s+(?:directors|trustees|commissioners|supervisors|education))?|commission|select\s?board)\s+(?:meets?|convenes?|begins?|starts?|commences?|opens?)\s+at\b|(?:they|it)\s+(?:begin|start|convene|commence|meet)\s+at\b|(?:(?:meeting|start|starting|call\s+to\s+order)\s+)?time\s*(?::|\||[-–—]|is\b|at\b)|(?:(?:regular|board|council|commission|business|general|open|public)\s+)?(?:meeting|session)\s*(?::|\||[-–—])\s*(?:at\s+)?(?:(?:1[0-2]|0?[1-9])(?::[0-5]\d)?(?:\s+o['’]clock)?\s*[ap](?:\.\s?m\.?|m)(?![a-z])|noon\b|(?:[01]\d|2[0-3]):[0-5]\d\b)|(?:beginning|starting|convening|commencing|call\s+to\s+order)\s+(?:is\s+)?at\b|(?:at\s+)?(?:1[0-2]|0?[1-9])(?::[0-5]\d)?(?:\s+o['’]clock)?\s*[ap](?:\.\s?m\.?|m)(?![a-z])|(?:at\s+)?noon\b|(?:at\s+)?(?:[01]\d|2[0-3]):[0-5]\d\b)/i;
const PRECEDING_TIME_LINE =
  /^(?:(?:(?:meeting|start|starting)\s+)?time\s*(?::|\||[-–—])|(?:(?:all|the|regular|board|council|commission|trustee|supervisor|borough|township|town|city|village|district|public|open)\s+){0,3}(?:meetings?|sessions?)\s+(?:begin|start|convene|commence|open|are\s+held|are\s+scheduled\s+(?:for|at)|are\s+at)|(?:(?:regular|board|council|commission)\s+)?(?:meeting|session)\s*(?::|\||[-–—])|(?:1[0-2]|0?[1-9])(?::[0-5]\d)?(?:\s+o['’]clock)?\s*[ap](?:\.\s?m\.?|m)(?![a-z])|(?:[01]\d|2[0-3]):[0-5]\d\b|noon\b)/i;
const NOT_MEETING_TIME_LINE = /\b(?:office\s+hours|hours\s+of\s+operation|open\s+monday|closed)\b/i;
const MEETING_SECTION_HEADER =
  /^(?:(?:20\d{2}\s+)?(?:regular\s+)?(?:(?:city|town|village|borough|township|county|school|district|governing|public)\s+)?(?:(?:council|board(?:\s+of\s+(?:(?:county|township)\s+)?(?:directors|trustees|commissioners|supervisors|education))?|commission|trustee|supervisor|select\s?board)\s+)?(?:meetings?(?:\s+schedule)?|meeting\s+(?:schedule|dates?|times?|info(?:rmation)?|details?|calendar)(?:\s*(?:&|and)\s*(?:times?|locations?|place))?|schedule\s+of\s+meetings?)|when\s+we\s+meet|(?:meeting|schedule)\s*\|\s*(?:days?|dates?|schedule|times?|location)(?:\s*\|\s*(?:times?|location|place|room|notes?)){0,3}):?$/i;
const TABLE_HEADER_ROW =
  /^(?:days?|dates?|meeting(?:\s+dates?)?|body|schedule|month)\s*\|\s*(?:days?|dates?|schedule|(?:meeting\s+|start\s+)?times?)(?:\s*\|\s*(?:days?|dates?|(?:meeting\s+|start\s+)?times?|location|place|room|notes?|agendas?|minutes)){0,3}$/i;
const DATED_ROW_DATE =
  /\b(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/i;

function isScheduleContextHeader(line: string | undefined): boolean {
  if (line === undefined || line.length > 120) return false;
  if (OTHER_BODY.test(line) || (IRREGULAR.test(line) && !REGULAR.test(line))) return false;
  if (NON_SCHEDULE_BOILERPLATE.test(line) || NOT_MEETING_TIME_LINE.test(line)) return false;
  return MEETING_SECTION_HEADER.test(line);
}

/**
 * Recovers table-formatted or heading-scoped meeting schedules where the word "Meeting" sits in
 * the preceding heading/header row (`Regular Meeting Schedule` -> `Day | Time` ->
 * `1st & 3rd Monday | 7:00 PM`, or a consistent multi-row dated `Date | Time` table).
 */
function tableOrSectionMeeting(
  sentences: readonly string[],
): { readonly classes: string; readonly quote: string } | null {
  for (let i = 0; i < sentences.length; i += 1) {
    const header = sentences[i];
    if (!isScheduleContextHeader(header)) continue;
    // Pattern 1: Recurring schedule row within 1-3 lines of the meeting heading/table header.
    for (let offset = 1; offset <= 3 && i + offset < sentences.length; offset += 1) {
      const candidate = sentences[i + offset] ?? '';
      if (offset === 1 && TABLE_HEADER_ROW.test(candidate)) continue;
      if (
        candidate.length > 180 ||
        looksPersonal(candidate) ||
        OTHER_BODY.test(candidate) ||
        NOT_MEETING_TIME_LINE.test(candidate) ||
        (IRREGULAR.test(candidate) && !REGULAR.test(candidate))
      ) {
        break;
      }
      if (RECURRENCE.test(candidate)) {
        const direct = meetingClassesOf(candidate);
        if (!('skip' in direct)) {
          return { classes: direct.classes, quote: candidate };
        }
        if (direct.skip === 'meeting_no_time') {
          const combined = meetingFollowup(
            candidate,
            undefined,
            sentences[i + offset + 1],
            sentences[i + offset + 2],
          );
          if (combined !== null) {
            const nextFound = meetingClassesOf(combined);
            if (!('skip' in nextFound)) {
              return { classes: nextFound.classes, quote: combined };
            }
          }
        }
      }
    }
    // Pattern 2: Consistent multi-row dated schedule table or list (`Date | Time` or `Date - Time`)
    // under a meeting heading.
    let start = i + 1;
    if (start < sentences.length && TABLE_HEADER_ROW.test(sentences[start] ?? '')) {
      start += 1;
    }
    const datedClasses = new Set<string>();
    let firstDatedQuote: string | null = null;
    let datedRows = 0;
    for (let j = start; j < Math.min(sentences.length, start + 15); j += 1) {
      const row = sentences[j] ?? '';
      if (!DATED_ROW_DATE.test(row) || (!row.includes(' | ') && timesOf(row).length === 0)) break;
      if (
        row.length > 180 ||
        looksPersonal(row) ||
        OTHER_BODY.test(row) ||
        NOT_MEETING_TIME_LINE.test(row) ||
        (IRREGULAR.test(row) && !REGULAR.test(row))
      ) {
        datedRows = 0;
        break;
      }
      const found = meetingClassesOf(row);
      if ('skip' in found) {
        datedRows = 0;
        break;
      }
      datedClasses.add(found.classes);
      firstDatedQuote ??= row;
      datedRows += 1;
    }
    if (datedRows >= 2 && datedClasses.size === 1 && firstDatedQuote !== null) {
      const [onlyClass] = datedClasses;
      if (onlyClass !== undefined) {
        return { classes: onlyClass, quote: firstDatedQuote };
      }
    }
  }
  return null;
}

function isSafeMeetingAdjacent(line: string | undefined, maxLen = 160): line is string {
  if (line === undefined || line.length > maxLen) return false;
  if (OTHER_BODY.test(line) || (IRREGULAR.test(line) && !REGULAR.test(line))) return false;
  if (NOT_MEETING_TIME_LINE.test(line)) return false;
  return true;
}

function meetingFollowup(
  sentence: string,
  prev: string | undefined,
  next: string | undefined,
  afterNext: string | undefined,
): string | null {
  if (isSafeMeetingAdjacent(next)) {
    const directFollowup = MEETING_TIME_FOLLOWUP.test(next);
    const brokenLine = !/[.!?]$/.test(sentence) && timesOf(next).length > 0;
    if (directFollowup || brokenLine) return `${sentence} ${next}`;
    // Bridge a short non-contact location/place line between the schedule and an explicit time line.
    if (
      next.length <= 100 &&
      !looksPersonal(next) &&
      timesOf(next).length === 0 &&
      isSafeMeetingAdjacent(afterNext) &&
      MEETING_TIME_FOLLOWUP.test(afterNext)
    ) {
      return `${sentence} ${next} ${afterNext}`;
    }
  }
  if (
    isSafeMeetingAdjacent(prev, 120) &&
    !looksPersonal(prev) &&
    PRECEDING_TIME_LINE.test(prev) &&
    timesOf(prev).length > 0
  ) {
    return `${prev} ${sentence}`;
  }
  return null;
}

/**
 * Every reading the page's sentences give. `compensationPage` lets a pay sentence that names no one
 * stand for the members (the page is the body's compensation page); `today` (`YYYY-MM-DD`) tells a
 * pay change still to come from pay already in force. The first regular-meeting sentence gives the
 * meeting times, else the first other meeting sentence.
 */
export function readSentences(
  text: string,
  opts: { readonly compensationPage: boolean; readonly today: string },
): SentenceReadings {
  const readings: SentenceReading[] = [];
  const skipped: Partial<Record<SentenceSkip, number>> = {};
  const skip = (reason: SentenceSkip) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };
  let group = 0;
  const sentences = sentencesOf(text);

  const meetings = sentences
    .map((sentence, index) => ({ sentence, index }))
    .filter(({ sentence }) => isMeetingSentence(sentence));
  const chosen = [
    ...meetings.filter(({ sentence }) => REGULAR.test(sentence)),
    ...meetings.filter(({ sentence }) => !REGULAR.test(sentence)),
  ];
  const meetingSkips: ('meeting_ambiguous' | 'meeting_no_time')[] = [];
  let meetingFound = false;
  for (const { sentence, index } of chosen) {
    let found = meetingClassesOf(sentence);
    let quote = sentence;
    if ('skip' in found && found.skip === 'meeting_no_time') {
      const combined = meetingFollowup(
        sentence,
        sentences[index - 1],
        sentences[index + 1],
        sentences[index + 2],
      );
      if (combined !== null) {
        const nextFound = meetingClassesOf(combined);
        if (!('skip' in nextFound)) {
          found = nextFound;
          quote = combined;
        }
      }
    }
    if ('skip' in found) {
      meetingSkips.push(found.skip);
      continue;
    }
    readings.push({
      field: 'meeting_times',
      value: found.classes,
      quote,
      target: 'members',
      group: null,
    });
    meetingFound = true;
    break;
  }
  if (!meetingFound) {
    const tableMeeting = tableOrSectionMeeting(sentences);
    if (tableMeeting !== null) {
      readings.push({
        field: 'meeting_times',
        value: tableMeeting.classes,
        quote: tableMeeting.quote,
        target: 'members',
        group: null,
      });
      meetingFound = true;
    }
  }
  if (!meetingFound) {
    for (const reason of meetingSkips) skip(reason);
  }

  const bodySizes: { value: number; quote: string }[] = [];
  const termYearsByTarget = new Map<FindingTarget, { value: number; quote: string }[]>();

  for (const sentence of sentences) {
    const size = bodySizeOf(sentence);
    if (size !== null) {
      bodySizes.push({ value: size, quote: sentence });
    }

    const termParts = MAYOR.test(sentence.replace(NOT_THE_MAYOR, ' '))
      ? (() => {
          const parts = sentence
            .split(CLAUSE_BREAK)
            .map((part) => part.trim())
            .filter((part) => part !== '');
          return parts.length > 1 && parts.filter((part) => termYearsOf(part) !== null).length >= 2
            ? parts
            : [sentence];
        })()
      : [sentence];
    for (const part of termParts) {
      const years = termYearsOf(part);
      if (years === null) continue;
      const targets =
        targetOf(part, false) ??
        (part === sentence && size !== null
          ? (['members'] as const)
          : !STAFF.test(part) &&
              !OFFICERS.test(part) &&
              !MAYOR.test(part.replace(NOT_THE_MAYOR, ' ')) &&
              !OTHER_BODY.test(part) &&
              BODY_NAME_RE.test(part)
            ? (['members'] as const)
            : null);
      if (targets === null) continue;
      for (const target of targets) {
        const list = termYearsByTarget.get(target) ?? [];
        list.push({ value: years, quote: part });
        termYearsByTarget.set(target, list);
      }
    }

    const amounts = [...sentence.matchAll(AMOUNT)];
    const payLike =
      amounts.length > 0 &&
      (PAY_WORDS.test(sentence) || LABELLED_PAY.test(sentence)) &&
      !NOT_PAY.test(sentence);
    if (payLike && isFuturePay(sentence, opts.today)) {
      const targets = targetOf(sentence, opts.compensationPage);
      if (targets !== null && sentence.length <= PAY_CHANGE_MAX) {
        for (const target of targets) {
          readings.push({
            field: 'pay_change_note',
            value: sentence,
            quote: sentence,
            target,
            group: null,
          });
        }
      }
    } else if (payLike) {
      for (const clause of payClauses(sentence)) {
        const clauseAmounts = [...clause.matchAll(AMOUNT)];
        if (clauseAmounts.length === 0) continue;
        const targets = targetOf(clause, opts.compensationPage);
        const period = periodOf(clause);
        if (
          clauseAmounts.length > 1 ||
          targets === null ||
          period === 'several' ||
          PERCENT_OF_PAY.test(clause) ||
          excludesLocalRate(clause) ||
          excludesBodyRate(clause)
        ) {
          skip('pay_ambiguous');
          continue;
        }
        if (period === null) {
          skip('pay_no_period');
          continue;
        }
        const [amount] = clauseAmounts;
        const value = `${(amount?.[1] ?? '').replace(/,/g, '')}.${amount?.[2] ?? '00'}`;
        for (const target of targets) {
          group += 1;
          const base = { quote: clause, target, group };
          readings.push({ field: 'pay_amount', value, ...base });
          readings.push({ field: 'pay_period', value: period, ...base });
          if (period === 'year') readings.push({ field: 'pay_annual', value, ...base });
        }
      }
    }

    if (BENEFIT_WORDS.test(sentence) && BENEFIT_VERBS.test(sentence)) {
      const targets = targetOf(sentence, opts.compensationPage);
      const value = benefitsOf(sentence);
      if (targets === null || value === null) {
        if (targets !== null) skip('benefits_ambiguous');
      } else {
        for (const target of targets) {
          readings.push({ field: 'benefits', value, quote: sentence, target, group: null });
        }
      }
    }

    const hours = [...sentence.matchAll(HOURS)];
    if (hours.length > 0) {
      const targets = targetOf(sentence, false);
      const [first] = hours;
      const before = sentence.slice(0, first?.index ?? 0);
      if (targets === null) continue;
      if (hours.length > 1 || HOURS_RANGE_BEFORE.test(before)) {
        skip('hours_ambiguous');
        continue;
      }
      for (const target of targets) {
        readings.push({
          field: 'hours_per_week',
          value: first?.[1] ?? '',
          quote: sentence,
          target,
          group: null,
        });
      }
    }
  }

  if (bodySizes.length > 0) {
    const unique = new Set(bodySizes.map((entry) => entry.value));
    if (unique.size === 1 && bodySizes[0] !== undefined) {
      readings.push({
        field: 'body_size',
        value: String(bodySizes[0].value),
        quote: bodySizes[0].quote,
        target: 'members',
        group: null,
      });
    } else {
      skip('body_size_ambiguous');
    }
  }

  for (const [target, entries] of termYearsByTarget) {
    const unique = new Set(entries.map((entry) => entry.value));
    if (unique.size === 1 && entries[0] !== undefined) {
      readings.push({
        field: 'term_years',
        value: String(entries[0].value),
        quote: entries[0].quote,
        target,
        group: null,
      });
    } else {
      skip('term_years_ambiguous');
    }
  }

  return { readings, skipped };
}
