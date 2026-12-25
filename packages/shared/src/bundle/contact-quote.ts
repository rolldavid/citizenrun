import { normaliseUsPhone } from '../text/us-phone.ts';
import type { ContactDesk } from '../constants/contact-desks.ts';
import { DESK_WORDS, deskNamed } from './contact-desks.ts';
import { STATE_NAMES, plainText, wordsOf } from './contact-text.ts';
import type { UnitWords } from './contact-text.ts';

// What the quote of a contact point proves (B-contact_points, D-1125): that the source gives this very
// value, and gives it as an office's, not as somebody's.

/** Words beside a number that say nothing of whose it is. */
const PLAIN_WORDS: ReadonlySet<string> = new Set(
  `call calls phone phones telephone telefono tel ph p t o f fax facsimile tty tdd toll free local direct main
  number numbers no line at or for the of to in on and by with our us we you your please contact reach dial office
  offices hall department dept division hours hour open closed residents citizens resident may can more information info
  questions question help assistance alerts hello schedule an a is are ext extension email e mail address street po box
  suite floor room visit web website online report request requests pay bill monday tuesday wednesday thursday friday
  saturday sunday mon tue tues wed thu thur thurs fri sat sun am pm noon through thru until appointment inspection
  city town village borough county township district state government municipal welcome all rights reserved copyright
  menu search skip content site map privacy policy accessibility home_page contact_us from any every new general
  non emergency 911 24 7 st ave rd dr blvd ln hwy usa staff directory title name position departments services`
    .trim()
    .split(/\s+/),
);

/** Office words that are names of people too: beside a title, or beside another of them, they are read as one. */
const ALSO_NAMES: ReadonlySet<string> = new Set(
  `april bridge bridges child church court east fair field flood garage grace grounds hall head house june
  lake land law library light lot major marina marshal may north page park parks parish pool port power
  school shop snow south sports street streets summer victor ward warden water waters weed wells west yard`
    .trim()
    .split(/\s+/),
);
const TITLES: ReadonlySet<string> = new Set(
  `administrator assessor attorney auditor captain chair chief clerk collector commissioner constable controller
  coroner councilman councilwoman deputy director inspector judge manager mayor officer president recorder reeve
  registrar secretary sheriff superintendent supervisor surveyor treasurer trustee mr mrs ms miss`
    .trim()
    .split(/\s+/),
);

/** True when an office word that is a name too stands where a person's name would. */
function readsAsName(words: readonly string[], unit: UnitWords): boolean {
  const own = new Set(unit.names.flat());
  return words.some((word, at) => {
    if (!ALSO_NAMES.has(word) || own.has(word)) {
      return false;
    }
    for (let from = Math.max(0, at - 3); from <= at; from += 1) {
      for (let to = at + 1; to <= Math.min(words.length, from + 4); to += 1) {
        if (to - from > 1 && deskNamed(words.slice(from, to).join(' '), unit) !== null) {
          // "Town clerk hall" is no desk's name, so a title inside the words cannot hide a name.
          return false;
        }
      }
    }
    const near = (step: number): string => {
      let index = at + step;
      while (/^(?:town|city|village|borough|township|county|the|of)$/.test(words[index] ?? '')) {
        index += step;
      }
      return words[index] ?? '';
    };
    const beside = [near(-1), near(1)];
    return (
      deskNamed(word, unit) === null ||
      beside.some((other) => TITLES.has(other) || (ALSO_NAMES.has(other) && !own.has(other)))
    );
  });
}

/** A telephone number wherever it stands, in ten digits or seven. */
const PHONE_LIKE =
  /(?<!\d)1?[2-9]\d{9}(?!\d)|(?<!\d)(?:(?:\+?1|001)[\s./()-]*)?(?:\(?\d{3}\)?[^\da-z]{0,4})?\d{3}[^\da-z]{1,3}\d{4}(?!\d)/g;
const STREETS =
  /\b\d{1,6}[a-z]? (?:[nsew]\.? )?(?:[a-z0-9'.]+ ){1,3}?(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|hwy|highway|way|ct|court|pl|place|sq|square|pkwy|parkway|cir|circle)\b\.?/g;
const DAY_SPANS =
  /\b(?:m|mon|t|tu|w|th|f|sa|su)(?:day)?\.? ?(?:-|to|thru|through|&|and) ?(?:m|t|w|th|r|f|fri|sa|su)(?:day)?\b/g;
const TEXT_ALERTS = /\btext (?:hello|join|start|alerts?|yes) to\b/g;

/** The state and the ZIP code at the end of an address. */
const STATE_AND_ZIP = new RegExp(
  `\\b(?:${Object.entries(STATE_NAMES)
    .flatMap(([code, name]) => [code.toLowerCase(), name])
    .join('|')}),? \\d{5}(?:-\\d{4})?\\b`,
  'g',
);
/** A judge, a prosecutor or a public defender. */
const WITHHELD =
  /\b(?:(?:district|county|city|town|village|borough|township|municipal|circuit|state|states|commonwealth|prosecuting) attorneys?|prosecutors?|public defenders?|solicitors?|(?<!clerk of )judges?|magistrates?|justices? of the peace|corporation counsel)\b/;
const COURT_DESKS: ReadonlySet<ContactDesk> = new Set([
  'court_administration',
  'court_clerk',
  'probate',
  'traffic_violations',
]);

/** What a quote proves of a number: null when all is well, else why not. */
export type NumberProof =
  | { readonly found: 'full' }
  | { readonly found: 'seven_digits' }
  | {
      readonly problem:
        'quote_without_value' | 'several_numbers' | 'words_beside_value' | 'office_withheld';
    };

/** `digits` with `gap` between each two. */
const spaced = (digits: string, gap: string): string => digits.split(/(?=\d)/).join(gap);

/** Reads the quote of a telephone number. */
export function proveNumber(
  quote: string,
  value: string,
  desks: readonly ContactDesk[],
  unit: UnitWords,
): NumberProof {
  const digits = normaliseUsPhone(value) ?? '';
  const plain = plainText(quote).replace(/[•·|]/g, ' | ').replace(/\s+/g, ' ');
  const gap = '[^\\da-z]{0,4}';
  const full = new RegExp(`(?<!\\d)(?:1${gap})?${spaced(digits, gap)}(?!\\d)`, 'g');
  const local = new RegExp(`(?<!\\d)${spaced(digits.slice(3), '[^\\da-z]{0,2}')}(?!\\d)`, 'g');
  let matches = [...plain.matchAll(full)];
  const isFull = matches.length > 0;
  if (!isFull) {
    // Seven digits behind another area code are another number.
    matches = [...plain.matchAll(local)].filter(
      ({ index }) => !/\d{3}[^\da-z]{0,4}$/.test(plain.slice(0, index)),
    );
  }
  if (matches.length === 0) {
    return { problem: 'quote_without_value' };
  }
  const others = [...plain.matchAll(PHONE_LIKE)].filter(
    (number) => !number[0].replace(/\D/g, '').endsWith(digits.slice(3)),
  );
  const offices = others.filter(
    ({ index }) => !/\b(?:fax|facsimile|f)\W*$/.test(plain.slice(0, index)),
  );
  for (const match of matches) {
    const before = plain.slice(0, match.index);
    const after = plain.slice(match.index + match[0].length);
    if (
      /\b(?:fax|facsimile|f|pager|text|sms)\W*$/.test(before) &&
      !/\b(?:phone|tel|telephone|t|p)\W+(?:and\W+)?(?:fax|f)\W*$/.test(before) &&
      !/text \w+ to\W*$/.test(before)
    ) {
      return { problem: 'words_beside_value' };
    }
    if (/^\s*\(?\s*(?:fax|facsimile|text)\s*(?:\)|only|$)/.test(after)) {
      return { problem: 'words_beside_value' };
    }
    // The office named before a number is whose it is, whatever the label says.
    if (
      WITHHELD.test(before.split(/\d{3}\W{0,3}\d{4}/).at(-1) ?? '') &&
      !desks.some((desk) => COURT_DESKS.has(desk))
    ) {
      return { problem: 'office_withheld' };
    }
    if (offices.length > 0 && !isBehindDesk(before, desks, unit)) {
      return { problem: 'several_numbers' };
    }
    if (!isPlainBeside(before, after, unit)) {
      return { problem: 'words_beside_value' };
    }
  }
  return { found: isFull ? 'full' : 'seven_digits' };
}

/** True when the words directly before a number name one of the row's desks. */
function isBehindDesk(before: string, desks: readonly ContactDesk[], unit: UnitWords): boolean {
  const last = before.split(/\d{4}/).at(-1) ?? '';
  const words = wordsOf(last.replace(/\b(?:phone|tel|telephone|ph|p|t)\W*$/, ''));
  return [1, 2, 3, 4, 5].some((length) => {
    const desk = length > words.length ? null : deskNamed(words.slice(-length).join(' '), unit);
    return desk !== null && desks.includes(desk);
  });
}

const BEFORE = 6;
const AFTER = 4;

/** True when every word near a number is an office's or an ordinary one, so that none is a name. */
function isPlainBeside(before: string, after: string, unit: UnitWords): boolean {
  const tidy = (text: string): string[] =>
    wordsOf(
      text
        .replace(TEXT_ALERTS, ' ')
        .replace(/\b(court|fire|state) house\b/g, '$1')
        .replace(/\bmay (?=(?:also )?(?:call|contact|be|reach|dial)\b)/g, ' ')
        .replace(/\b4-?h\b/g, ' ')
        .replace(STATE_AND_ZIP, ' ')
        .replace(STREETS, ' ')
        .replace(DAY_SPANS, ' ')
        .replace(/[\w.-]+@[\w.-]+/g, ' ')
        .replace(/https?:\S+|www\.\S+/g, ' '),
    );
  const near = [...tidy(before).slice(-BEFORE), ...tidy(after).slice(0, AFTER)];
  if (
    readsAsName(tidy(before).slice(-BEFORE), unit) ||
    readsAsName(tidy(after).slice(0, AFTER), unit)
  ) {
    return false;
  }
  const own = new Set(unit.names.flat());
  return near.every(
    (word) =>
      /^\d+(?:st|nd|rd|th|[ap]m?)?$/.test(word) ||
      PLAIN_WORDS.has(word) ||
      DESK_WORDS.has(word) ||
      own.has(word),
  );
}

/** Words that are an office's as well as a family's name: alone in a quote they are read as the office's. */
const isOfficialWord = (word: string): boolean => DESK_WORDS.has(word) || PLAIN_WORDS.has(word);

/** True when a text names one of `people`: their full name, or a family name that is no official word. */
export function namesPerson(text: string, people: readonly string[], unit: UnitWords): boolean {
  if (people.length === 0) {
    return false;
  }
  const words = wordsOf(text);
  const joined = ` ${words.join(' ')} `;
  const own = new Set(unit.core);
  return people.some((person) => {
    const parts = wordsOf(person).filter(
      (word) => !/^(?:jr|sr|ii|iii|iv|dr|mr|mrs|ms|hon)$/.test(word),
    );
    const first = parts[0] ?? '';
    const last = parts.at(-1) ?? '';
    if (parts.length < 2 || last.length < 2) {
      return false;
    }
    return (
      joined.includes(` ${first} ${last} `) ||
      joined.includes(` ${last} ${first} `) ||
      (words.includes(first) && words.includes(last)) ||
      new RegExp(
        ` (?:${first.charAt(0)}|mr|mrs|ms|mayor|clerk|treasurer|sheriff|chief|judge|supervisor|assessor|trustee|commissioner) ${last} `,
      ).test(joined) ||
      (words.includes(last) && !isOfficialWord(last) && !own.has(last))
    );
  });
}
