import { z } from 'zod';
import {
  CONTACT_CONFIRMATIONS,
  CONTACT_KINDS,
  CONTACT_OWNER_KINDS,
} from '../constants/contact-points.ts';
import { formatUsPhone, normaliseUsPhone } from '../text/us-phone.ts';
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, text as line } from './common.ts';
import { readAddress } from './contact-address.ts';
import type { AddressProblem } from './contact-address.ts';
import { isPlainHours } from './contact-hours.ts';
import {
  holdsMailbox,
  isOfficialHost,
  linkProblem,
  mailboxProblem,
  ownHost,
} from './contact-links.ts';
import type { LinkProblem, LinkUnit, MailboxProblem } from './contact-links.ts';
import {
  OWN_WORD,
  STATE_NAMES,
  hasOwnWord,
  isCampaign,
  isOfficialText,
  plainText,
  webUnit,
  withoutOfficialPhrases,
  wordsOf,
} from './contact-words.ts';
import { KEY_SEPARATOR } from './keys.ts';
import { EMAIL } from './personal-data.ts';
import { sha256Hex } from './sha256.ts';

// B-contact_points (D-1125): the official phones, addresses, mailboxes, hours, accounts, meeting
// links and contact pages of units, bodies and offices. Only what is plainly official is taken: a
// text of official words and the unit's own name, at a host that is the unit's or a government's.
// The bundle writer and the loader run the same functions: the writer drops a row they refuse, and
// the loader leaves out and counts one that still comes. No reason ever holds a value.

/** A real calendar day. */
const DaySchema = IsoDateSchema.refine((day) => {
  const at = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day);
}, 'not a day');

/** A text without half of a surrogate pair, which no database stores. */
const text = (max: number) =>
  line(max).refine((value) => !/\p{Cs}/u.test(value), 'half a surrogate pair');

/** No contact was checked before this day: an earlier one is a mistake. */
const FIRST_DAY = '2000-01-01';

/** One contact point as the file states it, before its key is checked. */
const ContactPointFieldsSchema = z.strictObject({
  source_key: SourceKeySchema, // contactPointKey of the row
  owner_kind: z.enum(CONTACT_OWNER_KINDS),
  /** The unit's source key; `<unit's source key>|<office type>` for a body; the office's slug. */
  owner_key: SourceKeySchema,
  /** The official role the contact is for, as text ("Town clerk"); never a person's name. */
  official_role: text(200).nullable().default(null),
  kind: z.enum(CONTACT_KINDS),
  value: text(2000),
  /** What it is: "main office", "water office", "mailing address". */
  label: text(200),
  source_id: text(100),
  source_url: SafeUrlSchema.refine(
    (url) => url.startsWith('https://') && !holdsMailbox(url),
    'not a plain https address',
  ),
  quote: text(2000),
  checked_at: DaySchema,
  confirmation: z.enum(CONTACT_CONFIRMATIONS),
  agreeing_sources: z.array(text(100)).max(50),
  /** For a postal address: the title the source sends the mail to. Read by the checks, never stored. */
  recipient_title: text(200).nullable().default(null),
});

type KeyFields = Pick<
  z.infer<typeof ContactPointFieldsSchema>,
  'owner_kind' | 'owner_key' | 'kind' | 'value'
>;

const BLANKS = /\s+/g;

/** A value as its key compares it, so another way of writing the same one is the same contact point. */
function comparable(kind: KeyFields['kind'], value: string): string {
  switch (kind) {
    case 'phone':
      return normaliseUsPhone(value) ?? value.trim();
    case 'office_mailbox':
      return value.trim().toLowerCase();
    case 'postal_address':
      return value
        .toUpperCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    case 'hours':
      return value.toLowerCase().replace(BLANKS, ' ').trim();
    case 'social_account':
    case 'meeting_link':
    case 'contact_page':
      return value
        .trim()
        .replace(/^https:\/\/[^/?#]+/i, (host) => host.toLowerCase())
        .replace(/\/+$/, '');
  }
}

/**
 * The natural key of a contact point: owner, kind and a hash of the value. A new label keeps the
 * key, so a removed contact stays removed however it is named, and no key holds a value.
 */
export function contactPointKey(row: KeyFields): string {
  const hash = sha256Hex(comparable(row.kind, row.value)).slice(0, 32);
  return [row.owner_kind, row.owner_key, row.kind, hash].join(KEY_SEPARATOR);
}

/**
 * The key a takedown of a contact point is kept under (T-suppressions): its unit, its kind and its
 * value, so that it holds whichever owner in the unit the value is given to.
 */
export function contactTakedownKey(
  unitKey: string,
  row: Pick<BContactPoint, 'source_key' | 'kind'>,
): string {
  return [unitKey, row.kind, row.source_key.split(KEY_SEPARATOR).at(-1) ?? ''].join(KEY_SEPARATOR);
}

/** The owner key of a body: its unit and the type of its offices. */
export function contactBodyKey(unitKey: string, officeTypeId: string): string {
  return `${unitKey}${KEY_SEPARATOR}${officeTypeId}`;
}

const UNIT_KEY = /^[^|]+$/;
const BODY_KEY = /^[^|]+\|[a-z0-9]+(-[a-z0-9]+)*$/;

/** One row of the contact_points file (B-contact_points): a full bundle only. */
export const BContactPointSchema = ContactPointFieldsSchema.refine(
  (row) => row.source_key === contactPointKey(row),
  'source_key is contactPointKey of the row',
)
  .refine(
    (row) => row.owner_kind !== 'body' || BODY_KEY.test(row.owner_key),
    'the owner_key of a body is <unit key>|<office type>',
  )
  .refine(
    (row) => row.owner_kind !== 'unit' || UNIT_KEY.test(row.owner_key),
    'the owner_key of a unit is its source key',
  );
export type BContactPoint = z.infer<typeof BContactPointSchema>;

/** Why a contact point is refused. */
export type ContactPointProblem =
  | AddressProblem
  | LinkProblem
  | MailboxProblem
  | 'row_not_valid'
  | 'owner_not_found'
  | 'repeated'
  | 'day_not_past'
  | 'phone_not_valid'
  | 'hours_not_plain'
  | 'link_not_valid'
  | 'shared_street';

/** The unit a contact point belongs to, whatever its owner is. */
export type ContactUnit = {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly website: string | null;
};

/** What the rules read beside a row and its unit. */
export type ContactRules = {
  /** The last day a row may have been checked on, YYYY-MM-DD. */
  readonly today: string;
  /** contactPlaceKey of the places on file: the towns an address may name. */
  readonly places: ReadonlySet<string>;
};

/** A row as the rules read it; one read back from the table has neither its quote nor its recipient. */
export type ReadContactPoint = Omit<BContactPoint, 'quote' | 'recipient_title'> & {
  readonly quote: string | null;
  readonly recipient_title: string | null;
};

/** What the checks of one row share. */
type Reading = {
  readonly row: ReadContactPoint;
  readonly unit: ContactUnit;
  readonly rules: ContactRules;
  readonly web: LinkUnit;
  /** True when the source is the unit's own site or a government's. */
  readonly officialSource: boolean;
};

function readingOf(row: ReadContactPoint, unit: ContactUnit, rules: ContactRules): Reading {
  const web: LinkUnit = {
    ...webUnit(unit.name, unit.state),
    host: ownHost(unit.website),
    isSchool: unit.kind === 'school_district',
  };
  return {
    row,
    unit,
    rules,
    web,
    officialSource: isOfficialHost(new URL(row.source_url).hostname, web),
  };
}

/** Seven digits that could be a telephone number, or a text that is a street with its number. */
const NUMBER_IN_TEXT = /\d{3}\D{0,3}\d{4}/;
const STREET_IN_TEXT =
  /^\d{1,6}[a-z]? (?:[a-z]+ ){0,4}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|way|circle|boulevard|blvd)$/;

/** What the unit's own site says beside a text; a row read back has no quote left to doubt it by. */
const ownQuoteOf = ({ row, officialSource }: Reading, value: string): string | null =>
  officialSource ? (row.quote ?? value) : null;

/** What is wrong with a label, a role or the title an address is sent to. */
function wordsProblem(value: string, reading: Reading): ContactPointProblem | null {
  const plain = plainText(value);
  if (hasOwnWord(value, reading.web.core)) {
    return 'home_line';
  }
  if (isCampaign(value)) {
    return 'campaign';
  }
  if (EMAIL.test(plain) || NUMBER_IN_TEXT.test(plain) || STREET_IN_TEXT.test(plain)) {
    return 'contact_in_text';
  }
  return isOfficialText(value, reading.web.core, ownQuoteOf(reading, value))
    ? null
    : 'words_not_official';
}

const NUMBERS = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/g;
/** One letter that stands for "home" or "cell" beside a number, and "Res." */
const OWN_LETTER_BEFORE = /(?:^|[^a-z0-9])(?:\(?[hc]\)?|res)\s*[:.]?\s*$/;
const OWN_LETTER_AFTER = /^\s*[([]?\s*[hc]\b\s*[)\]]?/;
/** Words that say whose number the one after them is, so that the words behind it are the next one's. */
const OFFICE_BEFORE = /\b(?:office|hall|department|main)\W*(?:phone|number|ph|line)?\W*$/;
const BEFORE_CHARS = 70;
const AFTER_CHARS = 45;

/**
 * True when one word at the start of a quote is the page's menu or the unit's own name, and what
 * follows the number says so: "Home (…) Fixture Town Hall", "Mobile (…) AL".
 */
function isOwnHeading(before: string, after: string, core: readonly string[]): boolean {
  const heading = before.trim();
  const name = core.join(' ');
  return (
    name !== '' &&
    ((heading === 'home' && new RegExp(`^ ${name} (?:city|town|village) hall\\b`).test(after)) ||
      (heading === name &&
        /^,? [a-z]{2}\b/.test(after) &&
        after.trim().slice(0, 2).toUpperCase() in STATE_NAMES))
  );
}

/** True when the quote sets a word for a private line beside this very number. */
function isHomeNumber(quote: string, value: string, core: readonly string[]): boolean {
  const plain = withoutOfficialPhrases(quote, core);
  const digits = normaliseUsPhone(value);
  const found = [...plain.matchAll(NUMBERS)];
  return found.some((number, index) => {
    if (normaliseUsPhone(number[0]) !== digits) {
      return false;
    }
    const previous = found[index - 1];
    const next = found[index + 1];
    const from = previous === undefined ? 0 : previous.index + previous[0].length;
    const end = number.index + number[0].length;
    const before = plain.slice(Math.max(from, number.index - BEFORE_CHARS), number.index);
    const after = plain.slice(end, Math.min(next?.index ?? plain.length, end + AFTER_CHARS));
    if (next === undefined && isOwnHeading(before, plain.slice(end), core)) {
      return false;
    }
    if (OWN_WORD.test(before) || OWN_LETTER_BEFORE.test(before)) {
      return true;
    }
    return (
      (OWN_WORD.test(after) || OWN_LETTER_AFTER.test(after)) &&
      !(next !== undefined && OFFICE_BEFORE.test(before))
    );
  });
}

const HOME_ADDRESS =
  /\b(?:homes?|houses?|residences?|residential|resides?|lives|farm|casa|domicilio|personal|private)\b/;
const OWN_MAIL = /\b(?:home|personal|private) (?:e-?mail|address|mailbox)/;

/** True when the quote says that what it gives is somebody's own. */
function isHomeQuote({ row, web }: Reading): boolean {
  if (row.quote === null) {
    return false;
  }
  if (row.kind === 'phone') {
    return isHomeNumber(row.quote, row.value, web.core);
  }
  const own = row.kind === 'postal_address' ? HOME_ADDRESS : OWN_MAIL;
  return own.test(withoutOfficialPhrases(row.quote, web.core));
}

const UNIT_KIND = '(?:(?:city|town|village|borough|township|county|district|municipal) )*';
/**
 * The titles whose mail goes to a place of work: a paid post, or an office or hall by its name. The
 * whole title must be one, so "Clerk/Administrator" and "Clerk, County Office" are none.
 */
const STAFF_TITLE = new RegExp(
  `^(?:the )?(?:${[
    `${UNIT_KIND}(?:administrator(?: (?:clerk|treasurer))?|manager|superintendent(?: of schools)?)`,
    `${UNIT_KIND}(?:general|business|office|operations|utility|utilities) manager`,
    `${UNIT_KIND}(?:finance|library|executive|managing|human resources|public works|planning|parks) director`,
    'director of (?:finance|human resources|public works|planning)',
    `${UNIT_KIND}(?:finance officer|chief financial officer|controller|comptroller|accountant)`,
    'accounts payable|payroll|human resources',
    '(?:city|town|village|borough|township|county|municipal|government) (?:hall|building|offices?|center)',
    'courthouse',
    `office of the ${UNIT_KIND}(?:clerk|treasurer|auditor|assessor)`,
    `${UNIT_KIND}(?:clerk|treasurer|auditor|assessor|tax|business|finance|water|main|administrative|utility) offices?`,
    `${UNIT_KIND}(?:fire|water|police|finance|public works|utility|utilities|parks|road|highway|street) department`,
  ].join('|')})$`,
);

/** True for a title whose mail goes to an office; one said in two parts, or with a remark, is none. */
function isStaffTitle(title: string, core: readonly string[]): boolean {
  if (/[,;(]/.test(title)) {
    return false;
  }
  const words = wordsOf(title);
  const named = core.length > 0 && core.every((word, at) => words[at] === word);
  return STAFF_TITLE.test(words.slice(named ? core.length : 0).join(' '));
}

/** One of several who hold the same seat: such a title has no office of its own to send mail to. */
const MEMBER_TITLE =
  /\b(?:council ?(?:member|man|woman|person)|councill?or|member|supervisor|commissioner|trustee|alder(?:man|woman|person)|select(?:man|woman|person)|director|president|chair(?:man|woman|person)?)\b/;

/** What is wrong with a postal address, or the street it names; a plain post office box has neither. */
function readPostal(reading: Reading): {
  problem: ContactPointProblem | null;
  street: string | null;
} {
  const { row, unit, rules, web } = reading;
  const read = readAddress(row.value, {
    core: web.core,
    state: unit.state,
    places: rules.places,
    ownQuote: ownQuoteOf(reading, row.value),
  });
  if (typeof read === 'string') {
    return { problem: read, street: null };
  }
  const { street } = read;
  if (
    street === null ||
    (row.recipient_title !== null && isStaffTitle(row.recipient_title, web.core))
  ) {
    return { problem: null, street };
  }
  // A street of a unit without a website may be the home of whoever answers its mail. A row read
  // back from the table no longer says whom its mail is sent to, so it is not doubted for that.
  const doubted = web.host === null && row.quote !== null;
  const titles = [row.recipient_title, row.official_role, row.label];
  const member =
    !read.publicBuilding &&
    titles.some((title) => title !== null && MEMBER_TITLE.test(plainText(title)));
  return { problem: doubted || member ? 'home_street' : null, street };
}

/** What is wrong with the value of a row that is no address. */
function valueProblem({ row, web }: Reading): ContactPointProblem | null {
  switch (row.kind) {
    case 'phone':
      return formatUsPhone(row.value) === row.value ? null : 'phone_not_valid';
    case 'office_mailbox':
      return mailboxProblem(row.value, web);
    case 'hours':
      return isPlainHours(row.value) ? null : 'hours_not_plain';
    case 'social_account':
    case 'meeting_link':
    case 'contact_page':
      return SafeUrlSchema.safeParse(row.value).success && row.value.startsWith('https://')
        ? linkProblem(row.value, row.kind, web)
        : 'link_not_valid';
    case 'postal_address':
      return null; // readPostal
  }
}

/** Reads one row: what is wrong with it, and the street it names. */
function readPoint(
  row: ReadContactPoint,
  unit: ContactUnit,
  rules: ContactRules,
): { problem: ContactPointProblem | null; street: string | null } {
  if (row.checked_at > rules.today || row.checked_at < FIRST_DAY) {
    return { problem: 'day_not_past', street: null };
  }
  const reading = readingOf(row, unit, rules);
  const { hostname } = new URL(row.source_url);
  if (!hostname.endsWith('.gov') && isCampaign(hostname)) {
    return { problem: 'campaign', street: null };
  }
  const postal =
    row.kind === 'postal_address' ? readPostal(reading) : { problem: null, street: null };
  const words = [row.label, row.official_role, row.recipient_title]
    .filter((value) => value !== null)
    .map((value) => wordsProblem(value, reading))
    .find((problem) => problem !== null);
  return {
    problem:
      words ?? (isHomeQuote(reading) ? 'home_line' : (postal.problem ?? valueProblem(reading))),
    street: postal.street,
  };
}

/**
 * What is wrong with one row, or null. It sees no other row: contactPointSet holds the checks that
 * need them.
 */
export function contactPointProblem(
  row: ReadContactPoint,
  unit: ContactUnit,
  rules: ContactRules,
): ContactPointProblem | null {
  return readPoint(row, unit, rules).problem;
}

export type ContactPointSet<Ref> = {
  /** Reads one row with its unit; `ref` names it in the answer. */
  add: (ref: Ref, row: ReadContactPoint, unit: ContactUnit) => void;
  /** Every row refused, with why. */
  problems: () => { ref: Ref; problem: ContactPointProblem }[];
};

/**
 * The checks of a whole file: each row's own, the second row of one key, and one street used by two
 * units, which is a manager's or somebody's home. A row refused still counts as a use of its street.
 */
export function contactPointSet<Ref>(rules: ContactRules): ContactPointSet<Ref> {
  const found = new Map<Ref, ContactPointProblem>();
  const keys = new Set<string>();
  const streets = new Map<string, { units: Set<string>; refs: Ref[] }>();
  return {
    add: (ref, row, unit) => {
      const { problem, street } = readPoint(row, unit, rules);
      if (problem !== null) {
        found.set(ref, problem);
      } else if (keys.has(row.source_key)) {
        found.set(ref, 'repeated');
      } else {
        keys.add(row.source_key);
      }
      if (street === null) {
        return;
      }
      const shared = streets.get(street) ?? { units: new Set<string>(), refs: [] };
      shared.units.add(unit.key);
      shared.refs.push(ref);
      streets.set(street, shared);
    },
    problems: () => {
      const all = new Map(found);
      for (const { units, refs } of streets.values()) {
        if (units.size > 1) {
          refs.filter((ref) => !all.has(ref)).forEach((ref) => all.set(ref, 'shared_street'));
        }
      }
      return [...all].map(([ref, problem]) => ({ ref, problem }));
    },
  };
}
