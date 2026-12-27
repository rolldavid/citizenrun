// Sentence readers for governing-body pages (T:1031, code first): the regular meeting schedule as
// `meeting_times` classes, stated pay as `pay_amount`, `pay_period` and, for a stated annual figure,
// `pay_annual`, regular hours, benefits and the next pay change. Each reading is the value in its
// findings format (7.2) with the sentence, or the part of it, that states it as its quote; the page
// parser grounds every one (PIPE-grounding). A sentence that could be read two ways is not read.
// Never a computed or converted value: a monthly amount gives no annual pay. Pure.
import { STREET_ADDRESS, looksPersonal } from '@citizenrun/shared';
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

/** Canonical recurrence week descriptor parsed from a printed meeting rule. */
export type MeetingWeek = '1st' | '2nd' | '3rd' | '4th' | '5th' | 'last' | 'every' | 'biweekly';

/** Canonical day-of-week name parsed from a printed meeting rule. */
export type MeetingDay =
  'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

/**
 * Structured recurrence parsed from a printed meeting rule sentence.
 * Preserves the exact printed text (`raw`) and splits week, day, 24-hour time, and place.
 * Never computes synthetic calendar dates; unparseable or ambiguous text stays as raw text with
 * empty/null structured fields.
 */
export type ParsedMeetingRule = {
  readonly raw: string;
  readonly weeks: readonly MeetingWeek[];
  readonly days: readonly MeetingDay[];
  readonly hours: readonly string[];
  readonly week: string | null;
  readonly day: string | null;
  readonly hour: string | null;
  readonly place: string | null;
};

/** The comma-separated `meeting_times` classes of a meeting sentence, or why it is not read. */
export type MeetingClasses =
  | { readonly classes: string; readonly rule: ParsedMeetingRule }
  | { readonly skip: 'meeting_ambiguous' | 'meeting_no_time' };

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

const WEEK_ORDER: readonly MeetingWeek[] = [
  '1st',
  '2nd',
  '3rd',
  '4th',
  '5th',
  'last',
  'every',
  'biweekly',
];
const DAY_ORDER: readonly MeetingDay[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];
const WEEKEND_DAYS: ReadonlySet<MeetingDay> = new Set(['saturday', 'sunday']);

const ORDINAL_MAP: Readonly<Record<string, MeetingWeek>> = {
  '1st': '1st',
  first: '1st',
  '2nd': '2nd',
  second: '2nd',
  '3rd': '3rd',
  third: '3rd',
  '4th': '4th',
  fourth: '4th',
  '5th': '5th',
  fifth: '5th',
  last: 'last',
};

const DAY_MAP: Readonly<Record<string, MeetingDay>> = {
  monday: 'monday',
  mondays: 'monday',
  mon: 'monday',
  mons: 'monday',
  mo: 'monday',
  m: 'monday',
  tuesday: 'tuesday',
  tuesdays: 'tuesday',
  tue: 'tuesday',
  tues: 'tuesday',
  tu: 'tuesday',
  t: 'tuesday',
  wednesday: 'wednesday',
  wednesdays: 'wednesday',
  wed: 'wednesday',
  weds: 'wednesday',
  we: 'wednesday',
  w: 'wednesday',
  thursday: 'thursday',
  thursdays: 'thursday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  th: 'thursday',
  friday: 'friday',
  fridays: 'friday',
  fri: 'friday',
  fris: 'friday',
  fr: 'friday',
  f: 'friday',
  saturday: 'saturday',
  saturdays: 'saturday',
  sat: 'saturday',
  sats: 'saturday',
  sa: 'saturday',
  sunday: 'sunday',
  sundays: 'sunday',
  sun: 'sunday',
  suns: 'sunday',
  su: 'sunday',
};

const STD_DAY_TOKEN = String.raw`(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:mon|tues?|weds?|thu(?:rs?)?|fri|sat|sun)s?\.?)(?![a-z])`;
const TWO_LETTER_DAY_TOKEN = String.raw`(?:mo|tu|we|th|fr|sa|su)\.?(?![a-z])`;
const SINGLE_LETTER_DAY_TOKEN = String.raw`(?:[MTWF])(?=(?:\s*(?:,|;|\/|\band\b|&|\d|$)))`;
const LIST_SEP = String.raw`(?:\s*(?:,\s*(?:and|&)|,|\/|\band\b|&)\s*)`;
const ORD_LIST_RE_SRC = String.raw`(${ORDINAL}(?:${LIST_SEP}${ORDINAL})*)`;
const STD_DAY_LIST_SRC = String.raw`(${STD_DAY_TOKEN}(?:${LIST_SEP}${STD_DAY_TOKEN})*)`;
const AFTER_ORD_DAY_TOKEN = String.raw`(?:${STD_DAY_TOKEN}|${TWO_LETTER_DAY_TOKEN})`;
const AFTER_ORD_DAY_LIST_SRC = String.raw`(${AFTER_ORD_DAY_TOKEN}(?:${LIST_SEP}${AFTER_ORD_DAY_TOKEN})*)`;

const ORD_THEN_DAY_RE = new RegExp(
  String.raw`\b(?:(?:every|each)\s+)?(?:the\s+)?${ORD_LIST_RE_SRC}\s+${AFTER_ORD_DAY_LIST_SRC}`,
  'giu',
);
const ORD_THEN_SINGLE_DAY_RE = new RegExp(
  String.raw`\b(?:(?:every|each)\s+)?(?:the\s+)?(${ORDINAL}(?:${LIST_SEP}${ORDINAL})*)\s+(${SINGLE_LETTER_DAY_TOKEN}(?:\s*(?:,|\/|&)\s*${SINGLE_LETTER_DAY_TOKEN})*)`,
  'gu',
);
const DAY_THEN_ORD_RE = new RegExp(
  String.raw`\b${STD_DAY_LIST_SRC}\s*(?:,|\()\s*(?:the\s+)?${ORD_LIST_RE_SRC}(?:\s+weeks?)?\)?`,
  'giu',
);
const ORD_WEEK_THEN_DAY_RE = new RegExp(
  String.raw`\b(?:the\s+)?${ORD_LIST_RE_SRC}\s+weeks?\s+(?:of\s+(?:each|every|the)\s+month\s+)?(?:on\s+)?${STD_DAY_LIST_SRC}`,
  'giu',
);
const BIWEEKLY_BEFORE_DAY_RE = new RegExp(
  String.raw`\b(?:every\s+other|alternat(?:e|ing)|(?:bi-?weekly|every\s+(?:two|2)\s+weeks?|every\s+other\s+week)\s*(?:,\s*|\s+on\s+(?:the\s+)?)?)\s*${STD_DAY_LIST_SRC}`,
  'giu',
);
const DAY_THEN_BIWEEKLY_RE = new RegExp(
  String.raw`\b${STD_DAY_LIST_SRC}\s*(?:,\s*|\s+)(?:bi-?weekly|every\s+(?:two|2)\s+weeks?|every\s+other\s+week)\b`,
  'giu',
);
const BIWEEKLY_MARKER_RE = /\b(?:bi-?weekly|every\s+(?:two|2)\s+weeks?|every\s+other\s+week)\b/iu;
const EVERY_DAY_RE = new RegExp(
  String.raw`\b(?<!other\s)(?:every|each)\s+${STD_DAY_LIST_SRC}`,
  'giu',
);
const WEEKLY_BEFORE_DAY_RE = new RegExp(
  String.raw`\bweekly\s*(?:,\s*|\s+on\s+(?:the\s+)?)?${STD_DAY_LIST_SRC}`,
  'giu',
);
const DAY_THEN_WEEKLY_RE = new RegExp(String.raw`\b${STD_DAY_LIST_SRC}\s*,?\s*weekly\b`, 'giu');
const WEEKLY_MARKER_RE = /\bweekly\b/iu;
const BARE_DAY_LIST_RE = new RegExp(String.raw`\b${STD_DAY_LIST_SRC}`, 'giu');
const MONTHLY_NON_WEEKLY_RE =
  /\b(?:once\s+(?:a|each|per)\s+month|one\s+time\s+(?:a|each|per)\s+month|twice\s+(?:a|each|per)\s+month|two\s+times\s+(?:a|each|per)\s+month|twice\s+monthly|monthly|bi-?monthly|semi-?monthly|quarterly)\b/iu;

const NO_RULE_PLACEHOLDER_RE =
  /\b(?:tbd|tba|to\s+be\s+(?:determined|announced)|no\s+regular\s+meetings?|none\s+scheduled|by\s+appointment|on\s+call|as\s+needed|at\s+the\s+call\s+of|upon\s+call\s+of|subject\s+to\s+call|varies(?:\s+by\s+month)?|variable|schedules?\s+vary)\b/iu;
const LEADING_CALL_OR_SEE_RE = /^\s*(?:please\s+)?(?:call|contact|see|check|visit)\b/iu;
const OFFICE_HOURS_OR_DAY_RANGE_RE =
  /\b(?:office\s+hours|hours\s+of\s+operation|business\s+hours|open\s+(?:mon(?:day)?|tues?(?:day)?)\b|(?:mon(?:day)?|tues?(?:day)?)\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*(?:fri(?:day)?|sat(?:urday)?))\b/iu;
const SPECIFIC_CALENDAR_DATE_RE =
  /\b(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/iu;
const LEADING_EFFECTIVE_DATE_RE =
  /^\s*(?:effective|beginning|starting)\s+(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\s*,?\s*/iu;
const PAREN_SIDE_SESSION_RE =
  /\([^)]*\b(?:executive|closed|public\s+comment|doors\s+open|work|study)\b[^)]*\)/giu;
const TRAILING_NON_REGULAR_CLAUSE_RE =
  /\s*;\s*(?:special|emergency|work\s+sessions?|study\s+sessions?|executive\s+sessions?|closed\s+sessions?|holidays?|see\s+website|check\s+website|call\s+(?:the\s+)?clerk|subject\s+to).*$/iu;
const WORK_VS_REGULAR_RE =
  /\b(?:work\s+sessions?|study\s+sessions?|workshops?)\b[^;]*\band\s+regular\s+(?:meetings?|sessions?)\b|\bregular\s+(?:meetings?|sessions?)\b[^;]*\band\s+(?:work\s+sessions?|study\s+sessions?|workshops?)\b/iu;
const AMBIGUOUS_TIME_OR_RE = new RegExp(
  String.raw`(?<![\d:])${HOUR_12}(?::[0-5]\d)?(?:\s*${MERIDIEM})?\s+or\s+${HOUR_12}(?::[0-5]\d)?\s*${MERIDIEM}|\bbetween\s+${HOUR_12}(?::[0-5]\d)?(?:\s*${MERIDIEM})?\s+and\s+${HOUR_12}(?::[0-5]\d)?\s*${MERIDIEM}`,
  'iu',
);
const SEASONAL_SPLIT_RE =
  /\b(?:summer|winter|spring|fall|autumn|daylight\s+saving|standard\s+time)\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\b/iu;

const TIME_RANGE_12_RE = new RegExp(
  String.raw`(?<![\d:])(?:from\s+)?${HOUR_12}(?::([0-5]\d))?${OCLOCK}(?:\s*${MERIDIEM})?\s*(?:-|–|—|\bto\b|\buntil\b|\bthrough\b|\bthru\b)\s*${HOUR_12}(?::([0-5]\d))?${OCLOCK}\s*${MERIDIEM}`,
  'giu',
);
const TIME_RANGE_24_RE =
  /(?<![\d:])(?:from\s+)?([01]\d|2[0-3]):([0-5]\d)\s*(?:-|–|—|\bto\b|\buntil\b)\s*([01]\d|2[0-3]):([0-5]\d)(?![\d:])/giu;
const TIME_RANGE_NOON_RE = new RegExp(
  String.raw`\b(?:from\s+)?(?:12(?::00)?\s+)?noon\s*(?:-|–|—|\bto\b|\buntil\b)\s*${HOUR_12}(?::[0-5]\d)?\s*${MERIDIEM}`,
  'giu',
);
const TIME_NOON_EXPLICIT_RE = /\b(?:12(?::00)?\s+)?noon\b/giu;
const TIME_MIDNIGHT_EXPLICIT_RE = /\b(?:12(?::00)?\s+)?midnight\b/giu;
const TIME_MILITARY_RE = /(?<!\d)([01]\d|2[0-3])([0-5]\d)\s*(?:hours|hrs\.?)\b/giu;

const TIMEZONE_SUFFIX_RE =
  /^(?:(?:e|c|m|p|a|h)[sd]?t\b|(?:eastern|central|mountain|pacific|alaska|hawaii|local)\s+(?:standard\s+|daylight\s+)?time\b|\(local\s+time\))/iu;
const PLACE_LABEL_RE =
  /\b(?:location|place|venue|where|held\s+at|meeting\s+place|meeting\s+location)\s*:\s*([^;|\n]+)/iu;
const PLACE_LABEL_STOP_RE =
  /\s+\b(?:time|start\s+time|date|dates|day|days|schedule|agenda|agendas|phone|website|email)\s*[:|-].*$/iu;
const PLACE_PREP_START_RE = /\b(?:(?:held|located|conducted)\s+)?(?:in|at|inside|via)\s+/giu;
const PLACE_TRAILING_QUALIFIER_RE =
  /(?:,\s*|\s+)(?:unless\s+otherwise\b|except\b|excluding\b|subject\s+to\b|when\s+a\s+holiday\b|if\s+a\s+holiday\b|per\s+approved\b|open\s+to\s+the\s+public\b|and\s+(?:is|are)\s+open\b|which\s+is\b|for\s+more\s+information\b|see\s+website\b|check\s+website\b|unless\s+a\s+holiday\b|on\s+(?:the\s+)?(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last|every|each|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b|at\s+(?:1[0-2]|0?[1-9]|noon\b|midnight\b|[01]\d:|2[0-3]:)|every\s+(?:other\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|beginning\s+at\b|starting\s+at\b).*$/iu;
const PLACE_NON_VENUE_START_RE =
  /^(?:(?:the\s+)?(?:morning|afternoon|evening|night|daytime|summer|winter|spring|fall|autumn)s?\b|(?:regular|open|public|closed|executive|general|monthly|weekly|annual|special)\s+(?:session|meeting|business)s?\b|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|(?:the\s+)?(?:month|year|week|day|time|call\s+of|least|most|approximately|about|same\s+time)\b|(?:accordance|compliance|person|general|advance|order|addition|fact|effect)\b|(?:e|c|m|p)[sd]?t\b|(?:eastern|central|mountain|pacific|alaska|hawaii|local)\s+(?:standard\s+|daylight\s+)?time\b|(?:the\s+)?(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)|(?:1[0-2]|0?[1-9])(?::[0-5]\d)?(?:\s+o['’]clock)?\s*[ap](?:\.\s?m\.?|m)(?![a-z])|([01]\d|2[0-3]):[0-5]\d\b|noon\b|midnight\b|\d{1,2}:\d{2}\b|\d{4}\s*(?:hours|hrs\.?)\b)/iu;
const PLACE_FLOOR_OR_ROOM_START_RE =
  /^(?:(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth)\s+floor\b|room\b|rm\.?\b|suite\b|ste\.?\b|building\b|bldg\.?\b|station\b)/iu;
const VENUE_KEYWORD_RE =
  /\b(?:hall|chambers?|rooms?|rm\.?|boardroom|offices?|buildings?|bldg\.?|centers?|centres?|stations?|courthouse|annex|library|auditorium|school|firehouse|headquarters|hq|complex|plaza|pavilion|house|clubhouse|gymnasium|cafeteria|suite|ste\.?|floor|municipal|civic|county\s+admin\w*|district\s+office|town\s+office|city\s+office|village\s+office|borough\s+office|township\s+office|zoom|virtual|online)\b/iu;
const KEEP_TRAILING_PERIOD_RE = /\b(?:bldg|rm|ste|ctr|dept|hq|admin)\.$/iu;
const DATE_OR_TIME_ONLY_RE =
  /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}|(?:regular|board|council|monthly|weekly)\s+meetings?)$/iu;

function format24(hour24: number, minutes: number): string {
  return `${String(hour24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function to24Hour(hour12: number, meridiem: string): number {
  return (hour12 % 12) + (meridiem.toLowerCase() === 'p' ? 12 : 0);
}

function maskSpan(text: string, start: number, length: number): string {
  return `${text.slice(0, start)}${' '.repeat(length)}${text.slice(start + length)}`;
}

function parseOrdinalTokens(listText: string): MeetingWeek[] {
  const out: MeetingWeek[] = [];
  for (const token of listText.split(/\s*(?:,\s*(?:and|&)|,|\/|\band\b|&)\s*/iu)) {
    const mapped = ORDINAL_MAP[token.trim().toLowerCase()];
    if (mapped !== undefined && !out.includes(mapped)) out.push(mapped);
  }
  return out;
}

function parseDayTokens(listText: string): { days: MeetingDay[]; allPlural: boolean } {
  const days: MeetingDay[] = [];
  let allPlural = true;
  const parts = listText
    .split(/\s*(?:,\s*(?:and|&)|,|\/|\band\b|&)\s*/iu)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  if (parts.length === 0) return { days: [], allPlural: false };
  for (const rawPart of parts) {
    const cleaned = rawPart.replace(/\.$/, '').toLowerCase();
    const mapped = DAY_MAP[cleaned];
    if (mapped === undefined) {
      allPlural = false;
      continue;
    }
    if (!days.includes(mapped)) days.push(mapped);
    if (!/days$|^mons$|^tues$|^weds$|^thurs$|^fris$|^sats$|^suns$/i.test(cleaned)) {
      allPlural = false;
    } else if (/^(?:tues|thurs|weds)$/i.test(cleaned)) {
      // Standard singular abbreviations (`Tues`, `Weds`, `Thurs`) are not unambiguously plural.
      allPlural = false;
    }
  }
  return { days, allPlural: days.length > 0 && allPlural };
}

function extractRuleHours(work: string): { hours: string[]; ambiguous: boolean } {
  if (AMBIGUOUS_TIME_OR_RE.test(work)) return { hours: [], ambiguous: true };

  // When a sentence explicitly contrasts a work/study session with the regular meeting time,
  // extract from the regular-meeting clause so the work-session start is not mixed in.
  let source = work;
  if (WORK_VS_REGULAR_RE.test(work)) {
    const regOnly = /\bregular\s+(?:meetings?|sessions?)[^;]*/iu.exec(work);
    if (regOnly !== null && timesOf(regOnly[0]).length > 0) {
      source = regOnly[0];
    }
  }

  const hits: { index: number; hhmm: string }[] = [];
  let masked = source;

  // 1. 12-hour time ranges (`6:00 p.m. to 8:00 p.m.`, `6:00 - 8:00 PM`, `9:00 to 11:00 a.m.`).
  for (const m of [...masked.matchAll(TIME_RANGE_12_RE)]) {
    const startH = Number(m[1]);
    const startMin = Number(m[2] ?? '0');
    const startMer = m[3];
    const endH = Number(m[4]);
    const endMer = (m[6] ?? 'a').toLowerCase();
    let inferredMer = startMer?.toLowerCase();
    if (inferredMer === undefined) {
      if (endMer === 'a') {
        if (startH > endH && startH !== 12) return { hours: [], ambiguous: true };
        inferredMer = 'a';
      } else if (endH === 12) {
        inferredMer = startH === 12 ? 'p' : 'a';
      } else if (startH === 12 || startH < endH) {
        inferredMer = 'p';
      } else {
        inferredMer = 'a';
      }
    }
    hits.push({ index: m.index, hhmm: format24(to24Hour(startH, inferredMer), startMin) });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 2. 24-hour time ranges (`18:00 - 20:00`, `09:00 to 11:00`).
  for (const m of [...masked.matchAll(TIME_RANGE_24_RE)]) {
    hits.push({ index: m.index, hhmm: format24(Number(m[1]), Number(m[2])) });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 3. Noon range (`noon to 2:00 p.m.`).
  for (const m of [...masked.matchAll(TIME_RANGE_NOON_RE)]) {
    hits.push({ index: m.index, hhmm: '12:00' });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 4. Explicit noon and midnight (`12:00 noon`, `12 noon`, `noon`, `12:00 midnight`, `midnight`).
  for (const m of [...masked.matchAll(TIME_NOON_EXPLICIT_RE)]) {
    hits.push({ index: m.index, hhmm: '12:00' });
    masked = maskSpan(masked, m.index, m[0].length);
  }
  for (const m of [...masked.matchAll(TIME_MIDNIGHT_EXPLICIT_RE)]) {
    hits.push({ index: m.index, hhmm: '00:00' });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 5. 12-hour with minutes (`7:00 p.m.`, `06:30 PM`, `7:00 o'clock PM`).
  for (const m of [...masked.matchAll(TIME_12_MINUTES)]) {
    hits.push({
      index: m.index,
      hhmm: format24(to24Hour(Number(m[1]), m[3] ?? 'a'), Number(m[2])),
    });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 6. 12-hour bare hour (`7 pm`, `3 p.m.`, `7 o'clock p.m.`).
  for (const m of [...masked.matchAll(TIME_12_HOUR)]) {
    hits.push({ index: m.index, hhmm: format24(to24Hour(Number(m[1]), m[2] ?? 'a'), 0) });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 7. 24-hour `HH:MM` (`19:00`, `08:30`, `00:00`).
  for (const m of [...masked.matchAll(TIME_24)]) {
    hits.push({ index: m.index, hhmm: format24(Number(m[1]), Number(m[2])) });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  // 8. Military 4-digit hours with explicit unit (`1900 hours`, `0830 hrs`).
  for (const m of [...masked.matchAll(TIME_MILITARY_RE)]) {
    hits.push({ index: m.index, hhmm: format24(Number(m[1]), Number(m[2])) });
    masked = maskSpan(masked, m.index, m[0].length);
  }

  hits.sort((a, b) => a.index - b.index);
  const hours: string[] = [];
  for (const hit of hits) {
    if (!hours.includes(hit.hhmm)) hours.push(hit.hhmm);
  }
  if (hours.length > 1 && SEASONAL_SPLIT_RE.test(work)) {
    return { hours: [], ambiguous: true };
  }
  return { hours, ambiguous: false };
}

function cleanPlaceCandidate(rawCandidate: string, requireVenueKeyword: boolean): string | null {
  let text = rawCandidate
    .replace(PLACE_LABEL_STOP_RE, '')
    .replace(PLACE_TRAILING_QUALIFIER_RE, '')
    .trim();

  // Strip a trailing sentence that does not belong to the venue (after `. ` when not an abbrev).
  const sentenceBreak =
    /(?<!\b(?:bldg|rm|ste|ctr|dept|st|ave|rd|dr|blvd|n|s|e|w|ne|nw|se|sw|mt|ft))\.\s+[A-Z]/u.exec(
      text,
    );
  if (sentenceBreak !== null) {
    text = text.slice(0, sentenceBreak.index).trim();
  }

  // Strip leading articles or timezone remnants.
  text = text.replace(TIMEZONE_SUFFIX_RE, '').trim();
  text = text.replace(/^[,:\-–—]+\s*/u, '').trim();
  text = text.replace(/^the\s+/iu, '').trim();

  // If a venue is followed by a comma/parenthesized street address (`City Hall, 100 Main St.`),
  // keep the venue name and drop the street address before personal-data checks.
  const addrMatch = STREET_ADDRESS.exec(text);
  if (addrMatch !== null && addrMatch.index > 0) {
    const before = text
      .slice(0, addrMatch.index)
      .replace(/[,(\-\s]+$/u, '')
      .trim();
    if (before.length >= 3) text = before;
  }

  // Trim trailing punctuation while preserving venue abbreviations (`Bldg.`, `Rm.`, `Ste.`).
  text = text.replace(/[,;:\-–—]+$/u, '').trim();
  if (text.endsWith('.') && !KEEP_TRAILING_PERIOD_RE.test(text)) {
    text = text.slice(0, -1).trim();
  }
  // Balance a lone dangling closing or opening paren.
  if (text.endsWith(')') && !text.includes('(')) {
    text = text.slice(0, -1).trim();
  }

  if (text.length < 2 || text.length > 160) return null;
  if (looksPersonal(text)) return null;
  if (PLACE_NON_VENUE_START_RE.test(text) && !PLACE_FLOOR_OR_ROOM_START_RE.test(text)) {
    return null;
  }
  if (/^\d/u.test(text) && !PLACE_FLOOR_OR_ROOM_START_RE.test(text)) return null;
  if (DATE_OR_TIME_ONLY_RE.test(text)) return null;
  if (requireVenueKeyword && !VENUE_KEYWORD_RE.test(text)) return null;
  return text;
}

function extractRulePlace(clause: string): string | null {
  // 1. Pipe-delimited schedule rows (`1st & 3rd Monday | 6:30 PM | Council Chambers`).
  if (clause.includes(' | ')) {
    const segments = clause
      .split(' | ')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const seg = segments[i] ?? '';
      if (
        timesOf(seg).length > 0 ||
        RECURRENCE.test(seg) ||
        WEEKDAY.test(seg) ||
        WEEKEND.test(seg)
      ) {
        continue;
      }
      const cleaned = cleanPlaceCandidate(seg, false);
      if (cleaned !== null) return cleaned;
    }
  }

  // 2. Explicit label (`Location: Borough Hall`, `Place: Municipal Building`).
  const labelMatch = PLACE_LABEL_RE.exec(clause);
  if (labelMatch?.[1] !== undefined) {
    const cleaned = cleanPlaceCandidate(labelMatch[1], false);
    if (cleaned !== null) return cleaned;
  }

  // 3. Prepositional phrases (`in the Council Chambers`, `at Town Hall`, `at Station 1`, `via Zoom`).
  for (const m of clause.matchAll(PLACE_PREP_START_RE)) {
    const start = m.index + m[0].length;
    const rest = clause.slice(start);
    const stopIdx = rest.search(/[;|\n]/u);
    const rawPart = stopIdx === -1 ? rest : rest.slice(0, stopIdx);
    const cleaned = cleanPlaceCandidate(rawPart, false);
    if (cleaned !== null) return cleaned;
  }

  // 4. Comma/dash-delimited venue tail (`2nd Tuesday at 7:00 p.m., Municipal Building, Room 204`).
  const timeMatches = [
    ...clause.matchAll(TIME_12_MINUTES),
    ...clause.matchAll(TIME_12_HOUR),
    ...clause.matchAll(TIME_24),
    ...clause.matchAll(TIME_NOON_EXPLICIT_RE),
    ...clause.matchAll(TIME_MIDNIGHT_EXPLICIT_RE),
    ...clause.matchAll(TIME_MILITARY_RE),
  ];
  let tailStart = -1;
  for (const m of timeMatches) {
    const end = m.index + m[0].length;
    if (end > tailStart) tailStart = end;
  }
  if (tailStart !== -1) {
    const afterTime = clause.slice(tailStart).trim();
    const withoutTz = afterTime.replace(TIMEZONE_SUFFIX_RE, '').trim();
    if (/^[,–—-]/u.test(withoutTz)) {
      const cleaned = cleanPlaceCandidate(withoutTz.replace(/^[,–—-]+\s*/u, ''), true);
      if (cleaned !== null) return cleaned;
    }
  }

  return null;
}

/**
 * Splits a printed meeting rule sentence into structured `week`, `day`, `hour` (24-hour `HH:MM`),
 * and `place` while always preserving the original printed sentence in `raw`.
 *
 * Fail-closed: any sentence that is vague, ambiguous, a one-off calendar date, or not a recurring
 * rule stays as raw text with empty/null structured fields. Never computes synthetic future dates.
 */
export function parseMeetingRule(sentence: string): ParsedMeetingRule {
  const raw = sentence.trim();
  const empty = (): ParsedMeetingRule => ({
    raw,
    weeks: [],
    days: [],
    hours: [],
    week: null,
    day: null,
    hour: null,
    place: null,
  });
  if (raw === '') return empty();

  let work = raw.replace(LEADING_EFFECTIVE_DATE_RE, '').replace(PAREN_SIDE_SESSION_RE, ' ').trim();
  if (REGULAR.test(work)) {
    work = work.replace(TRAILING_NON_REGULAR_CLAUSE_RE, '').trim();
  }

  if (
    work === '' ||
    OFFICE_HOURS_OR_DAY_RANGE_RE.test(work) ||
    NO_RULE_PLACEHOLDER_RE.test(work) ||
    LEADING_CALL_OR_SEE_RE.test(work) ||
    (IRREGULAR.test(work) && !REGULAR.test(work))
  ) {
    return empty();
  }

  // Extract week + day recurrence clauses without reading ordinals inside places (`2nd Floor`).
  type Clause = { readonly weeks: readonly MeetingWeek[]; readonly days: readonly MeetingDay[] };
  const clauses: Clause[] = [];
  let dayWork = work;

  // Mask floor/room/street ordinals before extracting day clauses.
  dayWork = dayWork.replace(
    /\b(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth)\s+(?:floor|fl\.?|street|st\.?|avenue|ave\.?|district|ward)\b/giu,
    (m) => ' '.repeat(m.length),
  );

  // 1a. Ordinal(s) + full/standard/2-letter weekday(s).
  for (const m of [...dayWork.matchAll(ORD_THEN_DAY_RE)]) {
    const weeks = parseOrdinalTokens(m[1] ?? '');
    const { days } = parseDayTokens(m[2] ?? '');
    if (weeks.length > 0 && days.length > 0) {
      clauses.push({ weeks, days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }

  // 1b. Ordinal(s) + uppercase single-letter weekday(s) (e.g. `2nd T, 6:00 PM`, `1st & 3rd M`).
  for (const m of [...dayWork.matchAll(ORD_THEN_SINGLE_DAY_RE)]) {
    const weeks = parseOrdinalTokens(m[1] ?? '');
    const { days } = parseDayTokens(m[2] ?? '');
    if (weeks.length > 0 && days.length > 0) {
      clauses.push({ weeks, days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }

  // 1c. Weekday(s) followed by ordinal(s) (`Tuesdays, 1st and 3rd week`, `Tuesday (2nd and 4th)`).
  for (const m of [...dayWork.matchAll(DAY_THEN_ORD_RE)]) {
    const { days } = parseDayTokens(m[1] ?? '');
    const weeks = parseOrdinalTokens(m[2] ?? '');
    if (weeks.length > 0 && days.length > 0) {
      clauses.push({ weeks, days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }

  // 1d. Ordinal week(s) of each month on weekday(s).
  for (const m of [...dayWork.matchAll(ORD_WEEK_THEN_DAY_RE)]) {
    const weeks = parseOrdinalTokens(m[1] ?? '');
    const { days } = parseDayTokens(m[2] ?? '');
    if (weeks.length > 0 && days.length > 0) {
      clauses.push({ weeks, days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }

  // 2. Biweekly / alternate / every other weekday(s).
  for (const m of [...dayWork.matchAll(BIWEEKLY_BEFORE_DAY_RE)]) {
    const { days } = parseDayTokens(m[1] ?? '');
    if (days.length > 0) {
      clauses.push({ weeks: ['biweekly'], days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }
  for (const m of [...dayWork.matchAll(DAY_THEN_BIWEEKLY_RE)]) {
    const { days } = parseDayTokens(m[1] ?? '');
    if (days.length > 0) {
      clauses.push({ weeks: ['biweekly'], days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }
  const hasBiweeklyMarker = BIWEEKLY_MARKER_RE.test(dayWork);

  // 3. Weekly / every / each weekday(s).
  for (const m of [...dayWork.matchAll(EVERY_DAY_RE)]) {
    const { days } = parseDayTokens(m[1] ?? '');
    if (days.length > 0) {
      clauses.push({ weeks: ['every'], days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }
  for (const m of [...dayWork.matchAll(WEEKLY_BEFORE_DAY_RE)]) {
    const { days } = parseDayTokens(m[1] ?? '');
    if (days.length > 0) {
      clauses.push({ weeks: ['every'], days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }
  for (const m of [...dayWork.matchAll(DAY_THEN_WEEKLY_RE)]) {
    const { days } = parseDayTokens(m[1] ?? '');
    if (days.length > 0) {
      clauses.push({ weeks: ['every'], days });
      dayWork = maskSpan(dayWork, m.index, m[0].length);
    }
  }
  const hasWeeklyMarker = WEEKLY_MARKER_RE.test(dayWork);

  // 4. Bare weekdays (plural => weekly `every` unless modified by monthly/twice-a-month; singular => day only).
  const isMonthlyNonWeekly = MONTHLY_NON_WEEKLY_RE.test(work);
  for (const m of [...dayWork.matchAll(BARE_DAY_LIST_RE)]) {
    const { days, allPlural } = parseDayTokens(m[1] ?? '');
    if (days.length === 0) continue;
    const weeks: MeetingWeek[] = hasBiweeklyMarker
      ? ['biweekly']
      : hasWeeklyMarker
        ? ['every']
        : allPlural && !isMonthlyNonWeekly
          ? ['every']
          : [];
    clauses.push({ weeks, days });
    dayWork = maskSpan(dayWork, m.index, m[0].length);
  }

  // Reject specific single calendar dates when no recurring week rule was stated.
  const hasRecurrence =
    clauses.some((c) => c.weeks.length > 0) || hasBiweeklyMarker || hasWeeklyMarker;
  if (SPECIFIC_CALENDAR_DATE_RE.test(work) && !hasRecurrence) {
    return empty();
  }

  // Check cross-product ambiguity across multiple clauses.
  if (clauses.length > 1) {
    const dayKey = (c: Clause) => [...c.days].sort().join(',');
    const weekKey = (c: Clause) => [...c.weeks].sort().join(',');
    const sameDays = clauses.every((c) => dayKey(c) === dayKey(clauses[0] as Clause));
    const sameWeeks = clauses.every((c) => weekKey(c) === weekKey(clauses[0] as Clause));
    if (!sameDays && !sameWeeks) {
      return empty();
    }
  }

  const weekSet = new Set<MeetingWeek>();
  const daySet = new Set<MeetingDay>();
  for (const clause of clauses) {
    if (clause.weeks.length > 1 && clause.days.length > 1) {
      return empty();
    }
    for (const w of clause.weeks) weekSet.add(w);
    for (const d of clause.days) daySet.add(d);
  }
  if (clauses.length === 0) {
    if (hasBiweeklyMarker) weekSet.add('biweekly');
    else if (hasWeeklyMarker) weekSet.add('every');
  }

  const weeks = WEEK_ORDER.filter((w) => weekSet.has(w));
  const days = DAY_ORDER.filter((d) => daySet.has(d));

  // Mixed weekend + weekday schedule is ambiguous (mirrors `meetingClassesOf`).
  const hasWeekend = days.some((d) => WEEKEND_DAYS.has(d));
  const hasWeekday = days.some((d) => !WEEKEND_DAYS.has(d));
  if (hasWeekend && hasWeekday) {
    return empty();
  }

  const { hours, ambiguous } = extractRuleHours(work);
  if (ambiguous) {
    return empty();
  }

  // If no week and no day parsed, require explicit meeting/recurrence context before keeping an hour.
  if (weeks.length === 0 && days.length === 0) {
    if (hours.length === 0) return empty();
    if (!MEETING.test(work) && !REGULAR.test(work) && !isMonthlyNonWeekly) {
      return empty();
    }
  }

  const place = extractRulePlace(work);
  return {
    raw,
    weeks,
    days,
    hours,
    week: weeks.length > 0 ? weeks.join(',') : null,
    day: days.length > 0 ? days.join(',') : null,
    hour: hours.length > 0 ? hours.join(',') : null,
    place,
  };
}

/**
 * The `meeting_times` classes a meeting sentence states, comma-separated, or a skip: weekend days
 * alone give `weekends`; times from 07:00 to 16:59 give `daytime` and from 17:00 `evenings` (the
 * words morning, afternoon and evening when no time is written). A sentence naming weekend and
 * weekday meetings is not read: which time belongs to which day is not stated plainly.
 * On success, also attaches the structured `rule` parsed by `parseMeetingRule`.
 */
export function meetingClassesOf(sentence: string): MeetingClasses {
  const weekend = WEEKEND.test(sentence);
  const weekday = WEEKDAY.test(sentence);
  if (weekend && weekday) return { skip: 'meeting_ambiguous' };
  if (weekend) return { classes: 'weekends', rule: parseMeetingRule(sentence) };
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
  return {
    classes: ['daytime', 'evenings'].filter((name) => classes.has(name)).join(','),
    rule: parseMeetingRule(sentence),
  };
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
