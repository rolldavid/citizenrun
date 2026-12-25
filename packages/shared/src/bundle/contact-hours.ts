import { isPlainLatin, plainText } from './contact-text.ts';

// Opening hours of an official contact point (B-contact_points, D-1125), read into days, times and a
// few fixed notes, and written again from what was read. A word that is none of these refuses the
// whole text, so neither a place nor a person can stand in it.

const DAYS: readonly (readonly [pattern: string, day: string])[] = [
  ['mondays?|mon|m', 'Monday'],
  ['tuesdays?|tues?|tu|t', 'Tuesday'],
  ['wednesdays?|weds?|w', 'Wednesday'],
  ['thursdays?|thurs?|thu|th|r', 'Thursday'],
  ['fridays?|fri|f', 'Friday'],
  ['saturdays?|sat|sa', 'Saturday'],
  ['sundays?|sun|su', 'Sunday'],
];

/** The notes and small words hours are written with, each with its own spelling. */
const NOTES: readonly (readonly [pattern: string, text: string])[] = [
  ['by appointment only', 'by appointment only'],
  ['(?:and |or )?by appointment', 'by appointment'],
  ['appointments? only', 'by appointment only'],
  ['24 ?/ ?7', '24 hours a day, 7 days a week'],
  ['24 hours(?: (?:a|per) day)?', '24 hours a day'],
  ['(?:7|seven) days (?:a|per) week', '7 days a week'],
  [
    '(?:except|excluding) (?:on )?(?:(?:legal|federal|state|county|city|town|observed|major) )?holidays',
    'except holidays',
  ],
  [
    '(?:on )?(?:all )?(?:(?:legal|federal|state|county|city|town|observed|major) )?holidays',
    'holidays',
  ],
  ['closed(?: for)? (?:at )?lunch', 'closed for lunch'],
  ['for lunch', 'for lunch'],
  ['closed', 'closed'],
  ['open', 'open'],
  [
    '(?:regular |normal |summer |winter )?(?:office |business |lobby )?hours(?: of operation)?(?: are)?',
    'hours',
  ],
  ['summer', 'summer'],
  ['winter', 'winter'],
  ['office', 'office'],
  ['lobby', 'lobby'],
  ['drive[ -]?(?:thru|through|up)(?: window)?', 'drive-through'],
  ['dispatch', 'dispatch'],
  ['walk[ -]?ins?(?: welcome)?', 'walk-ins'],
  ['weekdays', 'weekdays'],
  ['weekends?', 'weekends'],
  ['daily|every day', 'daily'],
  ['(?:of )?(?:each|every|the) month', 'of the month'],
  ['every other', 'every other'],
  ['every|each', 'every'],
  ['1st|first', '1st'],
  ['2nd|second', '2nd'],
  ['3rd|third', '3rd'],
  ['4th|fourth', '4th'],
  ['last', 'last'],
  ['and|&|\\+', 'and'],
  ['or', 'or'],
  ['except', 'except'],
  ['on|from|the|between', ''],
];

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const monthNamed = (text: string): string =>
  MONTHS.find((month) => month.toLowerCase().startsWith(text.slice(0, 3))) ?? '';

type Token = {
  readonly kind: 'day' | 'time' | 'to' | 'note' | 'break';
  readonly text: string;
  readonly bare?: boolean;
};

const at = (pattern: string): RegExp => new RegExp(`(?:${pattern})(?![a-z0-9])`, 'y');
const DAY_PATTERNS = DAYS.map(([pattern, day]) => [at(`(?:${pattern})\\.?`), day] as const);
const NOTE_PATTERNS = NOTES.map(
  ([pattern, text]) => [new RegExp(`(?:${pattern})(?![a-z0-9])`, 'y'), text] as const,
);
const MONTH_SPAN = at(`(${MONTH})\\.? ?(?:-|to|through|thru) ?(${MONTH})\\.?`);
const TIME = /(\d{1,2})(?::([0-5]\d))?(?: ?([ap])\.?(?: ?m\b\.?)?(?![a-z0-9]))?(?![a-z0-9:])/y;
const LONG_TIME = /(\d{1,2})([0-5]\d) ?([ap])\.? ?m\b\.?/y;
const TO = /-|(?:to|through|thru|until|till)(?![a-z0-9])/y;
const BREAK = /[,;:|/.()\n]+/y;

function timeText(
  hour: string,
  minutes: string | undefined,
  half: string | undefined,
): string | null {
  const number = Number(hour);
  if (
    number > 24 ||
    (number > 12 && half !== undefined) ||
    (number === 0 && minutes === undefined)
  ) {
    return null;
  }
  const clock = `${String(number)}:${minutes ?? '00'}`;
  return half === undefined ? clock : `${clock} ${half.toUpperCase()}M`;
}

function tokensOf(text: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = index;
    const found = pattern.exec(text);
    if (found !== null && found[0] !== '') {
      index += found[0].length;
      return found;
    }
    return null;
  };
  next: while (index < text.length) {
    if (take(/\s+/y) !== null) {
      continue;
    }
    for (const [pattern, note] of NOTE_PATTERNS) {
      if (take(pattern) !== null) {
        tokens.push({ kind: 'note', text: note });
        continue next;
      }
    }
    const months = take(MONTH_SPAN);
    if (months !== null) {
      tokens.push({
        kind: 'note',
        text: `${monthNamed(months[1] ?? '')} to ${monthNamed(months[2] ?? '')}`,
      });
      continue;
    }
    const noon = take(/noon|midnight/y);
    if (noon !== null) {
      tokens.push({ kind: 'time', text: noon[0] });
      continue;
    }
    for (const [pattern, day] of DAY_PATTERNS) {
      if (take(pattern) !== null) {
        tokens.push({ kind: 'day', text: day });
        continue next;
      }
    }
    const time = take(LONG_TIME) ?? take(TIME);
    if (time !== null) {
      const clock = timeText(time[1] ?? '', time[2], time[3]);
      if (clock === null) {
        return null;
      }
      tokens.push({ kind: 'time', text: clock, bare: time[3] === undefined });
      continue;
    }
    if (take(TO) !== null) {
      tokens.push({ kind: 'to', text: 'to' });
      continue;
    }
    const mark = take(BREAK);
    if (mark === null) {
      return null;
    }
    tokens.push({ kind: 'break', text: /[;|\n]/.test(mark[0]) ? ';' : ',' });
  }
  return tokens;
}

/** Hours as they are stored and shown; null when the text holds anything but days, times and notes. */
export function hoursText(value: string): string | null {
  if (!isPlainLatin(value)) {
    return null;
  }
  const tokens = tokensOf(
    plainText(value)
      .replace(/[ \t\r]+/g, ' ')
      .trim(),
  );
  if (tokens === null) {
    return null;
  }
  // A number alone is a time only in a span: "9-5", never "after 5".
  const spans = tokens.every(
    (token, index) =>
      (token.kind !== 'time' ||
        token.bare !== true ||
        tokens[index - 1]?.kind === 'to' ||
        tokens[index + 1]?.kind === 'to') &&
      (token.kind !== 'to' ||
        (tokens[index - 1]?.kind === tokens[index + 1]?.kind &&
          /^(?:day|time)$/.test(tokens[index + 1]?.kind ?? ''))),
  );
  const says =
    tokens.some(({ kind }) => kind === 'time') ||
    tokens.some(
      ({ kind, text }) => kind === 'note' && /closed|appointment|24 hours|7 days|daily/.test(text),
    );
  // Spans of numbers with no day and no half of the day can spell a telephone number.
  const isChained = tokens.some(
    (token, index) =>
      token.kind === 'time' && tokens[index - 1]?.kind === 'to' && tokens[index + 1]?.kind === 'to',
  );
  const isBare =
    tokens.filter(({ kind }) => kind === 'to').length > 2 &&
    tokens.every(({ kind, bare }) => kind !== 'day' && (kind !== 'time' || bare === true));
  if (!spans || !says || isChained || isBare) {
    return null;
  }
  let text = '';
  for (const token of tokens) {
    if (token.text === '') {
      continue;
    }
    if (token.kind === 'break') {
      text = text === '' || /[,;]$/.test(text) ? text : `${text}${token.text}`;
      continue;
    }
    text += `${text === '' ? '' : ' '}${token.kind === 'to' ? '-' : token.text}`;
  }
  text = text.replace(/[,;]+$/, '');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** True when a quote holds the hours, whatever marks stand between them. */
export function holdsHours(quote: string, value: string): boolean {
  const squeezed = (text: string): string => plainText(text).replace(/[^a-z0-9]+/g, '');
  return squeezed(value) !== '' && squeezed(quote).includes(squeezed(value));
}
