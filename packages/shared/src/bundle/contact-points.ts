import { z } from 'zod';
import type { ContactDesk } from '../constants/contact-desks.ts';
import {
  CONTACT_CONFIRMATIONS,
  CONTACT_KINDS,
  CONTACT_OWNER_KINDS,
} from '../constants/contact-points.ts';
import { formatUsPhone, normaliseUsPhone } from '../text/us-phone.ts';
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, text as line } from './common.ts';
import {
  addressKeys,
  boxKey,
  addressText,
  buildingBeside,
  contactPlaceKey,
  holdsAddress,
  isPublicStreet,
  readAddress,
} from './contact-address.ts';
import type { AddressParts } from './contact-address.ts';
import { deskNamed, isPost, isPostSlug } from './contact-desks.ts';
import { holdsHours, hoursText } from './contact-hours.ts';
import { plainUrl, sourceOf } from './contact-hosts.ts';
import type { HostUnit } from './contact-hosts.ts';
import {
  accountText,
  isPersonPage,
  linkKey,
  linkTakedownKey,
  mailboxRole,
  pageText,
  sourcePage,
} from './contact-links.ts';
import { namesPerson, proveNumber } from './contact-quote.ts';
import { isPlainLatin, isPrivatePath, privateWord, unitWords, wordsOf } from './contact-text.ts';
import type { UnitWords } from './contact-text.ts';
import { KEY_SEPARATOR } from './keys.ts';
import { EMAIL } from './personal-data.ts';
import { sha256Hex } from './sha256.ts';

// B-contact_points (D-1125): the official phones, addresses, mailboxes, hours, accounts, meeting
// links and contact pages of units, bodies and offices. No text of the file is shown: a label is
// matched to a desk of the catalog, a value is taken apart and written again from its parts, and the
// quote and the source have to prove it. The bundle writer and the loader run the same functions: the
// writer drops a row they refuse, and the loader leaves out and counts one that still comes. No
// reason ever holds a value.

/** A real calendar day. */
const DaySchema = IsoDateSchema.refine((day) => {
  const at = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day);
}, 'not a day');

/** A text without half of a surrogate pair, which no database stores. */
const text = (max: number) =>
  line(max).refine((value) => !/\p{Cs}/u.test(value), 'half a surrogate pair');

/** A quote keeps its line breaks, which stand between the parts of an address as a comma does. */
const QuoteSchema = z
  .string()
  .max(2000)
  .transform((quote) =>
    quote
      .trim()
      .replace(/[ \t]*[\r\n\v\f\u0085\u2028\u2029]+\s*/g, '\n')
      .replace(/\t+/g, ' '),
  )
  .refine((quote) => {
    const parsed = text(2000).safeParse(quote.replaceAll('\n', ' '));
    return parsed.success;
  }, 'not a plain text');

/** No contact was checked before this day: an earlier one is a mistake. */
const FIRST_DAY = '2000-01-01';

/** An address with its escapes read, so that none hides a mailbox. */
function decoded(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/** One contact point as the file states it, before its key is checked. */
const ContactPointFieldsSchema = z.strictObject({
  source_key: SourceKeySchema, // contactPointKey of the row
  owner_kind: z.enum(CONTACT_OWNER_KINDS),
  /** The unit's source key; `<unit's source key>|<office type>` for a body; the office's slug. */
  owner_key: SourceKeySchema,
  /** The official role the contact is for ("Town clerk"). Matched to a desk, never stored or shown. */
  official_role: text(200).nullable().default(null),
  kind: z.enum(CONTACT_KINDS),
  value: text(2000),
  /** What it is: "main office", "water billing". Matched to a desk, never stored or shown. */
  label: text(200),
  source_id: text(100),
  source_url: SafeUrlSchema.refine(
    (url) => plainUrl(url) !== null && !EMAIL.test(decoded(url)),
    'not a plain https address',
  ),
  /** What the source says, with the value in it. Read by the checks, never stored. */
  quote: QuoteSchema,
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

/** A value as its keys compare it, whatever way it is written; an unreadable one as it stands. */
function comparable(kind: KeyFields['kind'], value: string): string {
  const plain = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  switch (kind) {
    case 'phone':
      return normaliseUsPhone(value) ?? value.trim();
    case 'office_mailbox':
      return value.trim().toLowerCase();
    case 'postal_address': {
      const parts = readAddress(value, null, null);
      return plain(parts === null ? value : addressText(parts));
    }
    case 'hours':
      return plain(hoursText(value) ?? value);
    case 'social_account':
    case 'meeting_link':
    case 'contact_page':
      return linkKey(value);
  }
}

/** The page kinds: one page is one, whichever of them a file calls it. */
const PAGE_KINDS = ['meeting_link', 'contact_page'] as const;

/**
 * Starts a key that holds in the value's own unit alone, not in its county or its state: the unit's
 * hours and its streets, which a takedown takes whole because both are written in too many ways to
 * compare, and a box without its town.
 */
export const OWN_UNIT = 'own:';
const ANY_HOURS = `${OWN_UNIT}hours`;
const ANY_STREET = `${OWN_UNIT}street`;

/** The parts of a value that a takedown names, in the one form all their spellings share. */
function takedownParts(
  kind: KeyFields['kind'],
  value: string,
  parts: AddressParts | null,
): string[] {
  switch (kind) {
    case 'phone':
      return [comparable(kind, value)];
    case 'office_mailbox': {
      const [name = '', host = ''] = value.trim().toLowerCase().split('@');
      return [`${name.replace(/[._-]/g, '')}@${host.replace(/^www\d?\./, '')}`];
    }
    case 'postal_address':
      return parts === null
        ? []
        : [
            ...(parts.street === null ? [] : [ANY_STREET]),
            ...(parts.box === null ? [] : [`${OWN_UNIT}${boxKey(parts.box)}`]),
            ...addressKeys(parts),
          ];
    case 'hours':
      return [ANY_HOURS];
    case 'social_account':
    case 'meeting_link':
    case 'contact_page':
      return [linkTakedownKey(value)];
  }
}

const hashOf = (text: string): string => sha256Hex(text).slice(0, 32);
/** A part as it is stored: a hash, which still says when it holds in its own unit alone. */
const partKey = (part: string): string =>
  `${part.startsWith(OWN_UNIT) ? OWN_UNIT : ''}${hashOf(part)}`;

/**
 * The natural key of a contact point: owner, kind and a hash of the value. A new label keeps the
 * key, so a removed contact stays removed however it is named, and no key holds a value.
 */
export function contactPointKey(row: KeyFields): string {
  return [row.owner_kind, row.owner_key, row.kind, hashOf(comparable(row.kind, row.value))].join(
    KEY_SEPARATOR,
  );
}

/**
 * The keys a takedown of a contact point is kept under (T-suppressions): its own key, and its unit
 * and kind with each part of its value (`value_keys`), so that it holds for every owner of the unit
 * and for the street or the box alone.
 */
export function contactTakedownKeys(
  unitKey: string,
  row: {
    readonly source_key: string;
    readonly kind: string;
    readonly value_keys: readonly string[];
  },
): string[] {
  return [
    row.source_key,
    ...row.value_keys.flatMap((hash) =>
      (PAGE_KINDS.some((kind) => kind === row.kind) ? PAGE_KINDS : [row.kind]).map((kind) =>
        [unitKey, kind, hash].join(KEY_SEPARATOR),
      ),
    ),
  ];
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
  | 'row_not_valid'
  | 'owner_not_found'
  | 'office_withheld'
  | 'repeated'
  | 'day_not_past'
  | 'desk_not_known'
  | 'source_not_official'
  | 'quote_not_plain'
  | 'quote_without_value'
  | 'several_numbers'
  | 'words_beside_value'
  | 'person_named'
  | 'office_not_named'
  | 'home_line'
  | 'campaign'
  | 'phone_not_valid'
  | 'address_not_plain'
  | 'no_public_building'
  | 'shared_street'
  | 'mailbox_not_official'
  | 'hours_not_plain'
  | 'link_not_official'
  | 'account_not_official';

/** The unit a contact point belongs to, whatever its owner is. */
export type ContactUnit = {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly website: string | null;
  /** The website of the county the unit lies in; null when it has none on file. */
  readonly countyWebsite: string | null;
  /** The .gov name registered to that county (D-1140); absent or null for none. */
  readonly countyGovSite?: string | null;
  /** The holders and candidates of the unit's offices in the bundle, by name. Only compared with. */
  readonly people: readonly string[];
};

/** What the rules read beside a row and its unit. */
export type ContactRules = {
  /** The last day a row may have been checked on, YYYY-MM-DD. */
  readonly today: string;
  /** contactPlaceKeys of the places on file: the towns an address may name. */
  readonly places: ReadonlySet<string>;
};

/** A contact point as it is stored: nothing of it is a text of the file. */
export type ReadContactPoint = {
  readonly desk: ContactDesk;
  /** The value written from its parts. */
  readonly value: string;
  /** A hash of each part of the value a takedown can name. */
  readonly value_keys: readonly string[];
  /** The source as it is shown: its address when that is made of known words, else its site's first page. */
  readonly source_page: string;
};

type Value = {
  readonly value: string;
  readonly keys: readonly string[];
  /** Set when the number's area code still has to be proven by another row of the unit. */
  readonly areaCode?: string;
};

type Refusal = { readonly problem: ContactPointProblem };
type Outcome<T> = T | Refusal;
const refused = (problem: ContactPointProblem): Refusal => ({ problem });
const isRefused = <T extends object>(outcome: Outcome<T>): outcome is Refusal =>
  'problem' in outcome;

const DESK_KINDS: ReadonlySet<ContactDesk> = new Set(['mailing_address', 'street_address']);

/** The desk of a row: its label's, or its role's when the label only says what kind of value it is. */
function deskOf(row: BContactPoint, unit: UnitWords): ContactDesk | null {
  const label = deskNamed(row.label, unit);
  const role = row.official_role === null ? null : deskNamed(row.official_role, unit);
  if (label === null || (row.official_role !== null && role === null)) {
    return null;
  }
  return role !== null && (label === 'main_office' || DESK_KINDS.has(label)) ? role : label;
}

const POST =
  '(?:(?:town|city|village|borough|township|county|municipal|deputy|tax)\\s+){0,2}(?:clerk|mayor|treasurer|supervisor|assessor|collector|auditor|secretary|trustee|manager|administrator|sheriff|coroner|controller|comptroller|superintendent|recorder|registrar)';

/**
 * "Office: Town clerk", "Office title (Town clerk)", "Office No. 3 Town clerk": the heading of a post,
 * which a list of candidates has too.
 */
const POST_HEADING = new RegExp(
  `\\boffices?\\b(?! of\\b)(?:[^\\p{L}\\p{N}]*(?:name|title|position|number|no|\\d{1,2})\\b)*[^\\p{L}\\p{N}]*(?=${POST}\\b(?!['’]?s?\\s+office\\b))`,
  'giu',
);

/** The quote says that a number is an office's: "Clerk's office". */
const OFFICE_IN_QUOTE = /\b(?:offices?|hall|courthouse|department|dept|switchboard|front desk)\b/i;
/** The same outright: neither "Office of Town clerk" nor a hall, which stand in a list of candidates too. */
const OFFICE_OUTRIGHT = new RegExp(
  `\\b${POST}(?:['’]?s)?['’]?\\s+office\\b(?!\\s+(?:of|in|up|held)\\b)|\\boffice\\s+(?:phone|telephone|tel|number|line|e-?mail|mailbox)\\b|\\bmain office\\b|\\bswitchboard\\b|\\bfront desk\\b`,
  'i',
);

/** A title one person has, whatever desk it belongs to: "Highway superintendent", "Council president". */
const ONE_HOLDER =
  /\b(?:superintendent|commissioner|president|chair(?:man|woman|person)?|foreman|warden|sexton|historian|chief|inspector|surveyor|harbormaster|overseer|constable|officer|director|registrar|engineer|recorder|trustee|member)$/i;

/**
 * True when a contact of a post that one person holds may be that person's own. A page whose address we
 * cannot read must say outright that it is the office's: it could be a list of candidates. So must a
 * government's list of officers, which often gives each one's own number.
 */
function mayBeHolders(quote: string, source: 'own' | 'government', isKnown: boolean): boolean {
  const text = quote.replace(POST_HEADING, ' ');
  return isKnown
    ? source === 'government' && !OFFICE_IN_QUOTE.test(text)
    : !OFFICE_OUTRIGHT.test(text);
}

/** What the source of a row proves, the page it is shown as, and whether that is the page itself. */
type Proof = {
  readonly source: 'own' | 'government';
  readonly page: string;
  readonly isKnown: boolean;
};

const hasOneHolder = (row: BContactPoint): boolean =>
  [row.label, row.official_role].some((text) => text !== null && ONE_HOLDER.test(text.trim()));

/** Reads the value of a row into its parts and writes it again from them. */
function valueOf(
  row: BContactPoint,
  unit: ContactUnit,
  words: UnitWords,
  desk: ContactDesk,
  { source, isKnown }: Proof,
  rules: ContactRules,
): Outcome<Value> {
  const host: HostUnit = unit;
  switch (row.kind) {
    case 'phone': {
      const value = formatUsPhone(row.value);
      const digits = normaliseUsPhone(row.value);
      if (value === null || digits === null || !/^[\d\s().+-]+$/.test(row.value)) {
        return refused('phone_not_valid');
      }
      if (
        (isPost(desk) || (!isKnown && hasOneHolder(row))) &&
        mayBeHolders(row.quote, source, isKnown)
      ) {
        return refused('office_not_named');
      }
      const role = row.official_role === null ? null : deskNamed(row.official_role, words);
      const proof = proveNumber(row.quote, value, role === null ? [desk] : [desk, role], words);
      if ('problem' in proof) {
        return proof;
      }
      return {
        value,
        keys: takedownParts(row.kind, value, null),
        ...(proof.found === 'seven_digits' ? { areaCode: digits.slice(0, 3) } : {}),
      };
    }
    case 'office_mailbox': {
      const value = row.value.toLowerCase();
      const name = mailboxRole(value, host, words);
      // A person's own name can be a role's too ("Marshall"): theirs is not taken for the role's.
      if (name === null || unit.people.some((person) => wordsOf(person).includes(name))) {
        return refused('mailbox_not_official');
      }
      if (
        !isKnown &&
        (isPost(desk) || isPostSlug(name) || hasOneHolder(row)) &&
        mayBeHolders(row.quote, source, false)
      ) {
        return refused('office_not_named');
      }
      const isHeld = new RegExp(
        `(?:^|[^a-z0-9._+-])${value.replace(/[.\\-]/g, '\\$&')}(?![a-z0-9-]|\\.[a-z0-9])`,
      ).test(row.quote.toLowerCase());
      return isHeld
        ? { value, keys: takedownParts(row.kind, value, null) }
        : refused('quote_without_value');
    }
    case 'postal_address':
      return addressOf(row, unit, words, source, rules);
    case 'hours': {
      const value = hoursText(row.value);
      if (value === null) {
        return refused('hours_not_plain');
      }
      return holdsHours(row.quote, row.value)
        ? { value, keys: takedownParts(row.kind, value, null) }
        : refused('quote_without_value');
    }
    case 'social_account': {
      const value = accountText(row.value, words, unit.state);
      // Only the unit's own site can say which account is its own.
      return value === null || source !== 'own'
        ? refused('account_not_official')
        : { value, keys: takedownParts(row.kind, value, null) };
    }
    case 'meeting_link':
    case 'contact_page': {
      const value = pageText(row.value, host, words);
      return value === null
        ? refused('link_not_official')
        : { value, keys: takedownParts(row.kind, value, null) };
    }
  }
}

const partsOf = (value: string, unit: ContactUnit, rules: ContactRules): AddressParts | null =>
  readAddress(value, unit, (town, state) => rules.places.has(contactPlaceKey(town, state)));

function addressOf(
  row: BContactPoint,
  unit: ContactUnit,
  words: UnitWords,
  source: 'own' | 'government',
  rules: ContactRules,
): Outcome<Value> {
  const parts = partsOf(row.value, unit, rules);
  if (parts === null || parts.state !== unit.state?.toUpperCase()) {
    return refused('address_not_plain');
  }
  if (!holdsAddress(row.quote, parts)) {
    return refused('quote_without_value');
  }
  if (parts.street !== null) {
    // "Office" says less than "Town Hall": it counts only where the unit's own site says it.
    const building = isPublicStreet(parts.street)
      ? 'public'
      : buildingBeside(row.quote, parts, words);
    if (building !== 'public' && !(source === 'own' && building === 'office')) {
      return refused('no_public_building');
    }
  }
  return {
    value: addressText(parts),
    keys: takedownParts(row.kind, row.value, parts),
  };
}

/** What is wrong with the quote or the source of a row, whatever its value. */
function proofProblem(
  row: BContactPoint,
  unit: ContactUnit,
  words: UnitWords,
  desk: ContactDesk | null,
): Outcome<Proof> {
  const url = plainUrl(row.source_url);
  const source = url === null ? null : sourceOf(url, unit);
  if (url === null || source === null) {
    return refused('source_not_official');
  }
  const path = decoded(`${url.pathname} ${url.search} ${url.hash}`);
  if (isPrivatePath(path, desk === 'elections')) {
    return refused('campaign');
  }
  if (namesPerson(path, unit.people, words) || isPersonPage(url, words, unit.state)) {
    return refused('person_named');
  }
  const texts = [row.quote, row.label, row.official_role, row.recipient_title].filter(
    (text) => text !== null,
  );
  if (!texts.every((text) => isPlainLatin(text))) {
    return refused('quote_not_plain');
  }
  for (const text of texts) {
    const problem = privateWord(text, words);
    if (problem !== null) {
      return refused(problem);
    }
    if (namesPerson(text, unit.people, words)) {
      return refused('person_named');
    }
  }
  return { source, ...sourcePage(url, unit, words) };
}

type Read = Value & { readonly desk: ContactDesk; readonly page: string };

/** Reads one row by itself: contactPointSet holds the checks that need the others. */
function readPoint(row: BContactPoint, unit: ContactUnit, rules: ContactRules): Outcome<Read> {
  if (row.checked_at > rules.today || row.checked_at < FIRST_DAY) {
    return refused('day_not_past');
  }
  const words = unitWords(unit.name);
  const desk = deskOf(row, words);
  const proof = proofProblem(row, unit, words, desk);
  if (isRefused(proof)) {
    return proof;
  }
  if (
    desk === null ||
    (row.recipient_title !== null && deskNamed(row.recipient_title, words) === null)
  ) {
    return refused('desk_not_known');
  }
  const value = valueOf(row, unit, words, desk, proof, rules);
  return isRefused(value) ? value : { ...value, desk, page: proof.page };
}

/** A stored contact point as the rules read it again: its quote is gone, its parts are not. */
export type StoredContactPoint = {
  readonly kind: BContactPoint['kind'];
  readonly value: string;
  readonly desk: string;
  readonly source_url: string;
};

/**
 * True when the rules of today would refuse a stored contact point for what is left of it: its value
 * and its source. A revert does not bring such a row back.
 */
export function isRefusedContactPoint(
  row: StoredContactPoint,
  unit: ContactUnit,
  rules: ContactRules,
): boolean {
  const words = unitWords(unit.name);
  const url = plainUrl(row.source_url);
  if (
    url === null ||
    sourceOf(url, unit) === null ||
    isPrivatePath(decoded(url.pathname), row.desk === 'elections')
  ) {
    return true;
  }
  switch (row.kind) {
    case 'phone':
      return formatUsPhone(row.value) !== row.value;
    case 'office_mailbox':
      return mailboxRole(row.value, unit, words) === null;
    case 'postal_address': {
      const parts = partsOf(row.value, unit, rules);
      return parts === null || parts.state !== unit.state?.toUpperCase();
    }
    case 'hours':
      return hoursText(row.value) === null;
    case 'social_account':
      return accountText(row.value, words, unit.state) === null;
    case 'meeting_link':
    case 'contact_page':
      return pageText(row.value, unit, words) === null;
  }
}

export type ContactPointSet<Ref> = {
  /** Reads one row with its unit; `ref` names it in the answers. */
  add: (ref: Ref, row: BContactPoint, unit: ContactUnit) => void;
  /**
   * Every row refused, with why. `private_keys` are the `value_keys` of a value the row shows to be
   * somebody's own, which no row of the unit may keep; empty for every other reason.
   */
  problems: () => { ref: Ref; problem: ContactPointProblem; private_keys: string[] }[];
  /** Every other row, as it is stored. */
  points: () => { ref: Ref; point: ReadContactPoint }[];
};

/** The street of an address with its town, as two units are compared; null for a row without one. */
function streetOf(row: BContactPoint, unit: ContactUnit, rules: ContactRules): string | null {
  const parts = row.kind === 'postal_address' ? partsOf(row.value, unit, rules) : null;
  return parts === null || parts.street === null
    ? null
    : `${parts.street} ${parts.town} ${parts.state}`.toLowerCase();
}

/**
 * Reasons that make a value somebody's own in every other row of the unit too. A holder's name beside
 * a number does not: the town hall's own line often stands there.
 */
const TAINTING: ReadonlySet<ContactPointProblem> = new Set(['home_line', 'campaign']);

/** The parts of a value that a refused row shows to be private: never all hours or all streets of a unit. */
function privateParts(row: BContactPoint, unit: ContactUnit, rules: ContactRules): string[] {
  return row.kind === 'hours'
    ? []
    : takedownParts(
        row.kind,
        row.value,
        row.kind === 'postal_address' ? partsOf(row.value, unit, rules) : null,
      ).filter((part) => part !== ANY_STREET);
}

/**
 * The checks of a whole file: each row's own, the second row of one key, a street two units share,
 * which is a manager's or somebody's home, a number of seven digits whose area code no other row of
 * the unit proves, and a value that one row of the unit shows to be private.
 */
export function contactPointSet<Ref>(rules: ContactRules): ContactPointSet<Ref> {
  const found = new Map<Ref, ContactPointProblem>();
  const good = new Map<Ref, { row: BContactPoint; read: Read; owner: ContactUnit }>();
  const keys = new Set<string>();
  const streets = new Map<string, Set<string>>();
  const areas = new Set<string>();
  const tainted = new Map<string, ContactPointProblem>();
  const privateKeys = new Map<Ref, string[]>();
  const taintKey = (unit: string, row: BContactPoint, part: string): string =>
    [unit, row.kind, part].join(KEY_SEPARATOR);
  let settled: Map<Ref, ContactPointProblem> | null = null;

  const settle = (): Map<Ref, ContactPointProblem> => {
    if (settled !== null) {
      return settled;
    }
    settled = new Map(found);
    for (const [ref, { row, read, owner }] of good) {
      const unit = owner.key;
      const own = read.keys
        .map((part) => tainted.get(taintKey(unit, row, part)))
        .find((problem) => problem !== undefined);
      if (own !== undefined) {
        settled.set(ref, own);
      } else if ((streets.get(streetOf(row, owner, rules) ?? '')?.size ?? 0) > 1) {
        settled.set(ref, 'shared_street');
      } else if (read.areaCode !== undefined && !areas.has(`${unit} ${read.areaCode}`)) {
        settled.set(ref, 'quote_without_value');
      }
    }
    return settled;
  };

  return {
    add: (ref, row, unit) => {
      settled = null;
      const read = readPoint(row, unit, rules);
      const street = streetOf(row, unit, rules);
      if (street !== null) {
        // A refused row uses its street too: it is what shows that a street is somebody's home.
        const units = streets.get(street) ?? new Set<string>();
        streets.set(street, units.add(unit.key));
      }
      if (isRefused(read)) {
        found.set(ref, read.problem);
        if (TAINTING.has(read.problem)) {
          const parts = privateParts(row, unit, rules);
          parts.forEach((part) => tainted.set(taintKey(unit.key, row, part), read.problem));
          privateKeys.set(ref, parts.map(partKey));
        }
        return;
      }
      if (keys.has(row.source_key)) {
        found.set(ref, 'repeated');
        return;
      }
      keys.add(row.source_key);
      good.set(ref, { row, read, owner: unit });
      if (row.kind === 'phone' && read.areaCode === undefined) {
        areas.add(`${unit.key} ${(normaliseUsPhone(read.value) ?? '').slice(0, 3)}`);
      }
    },
    problems: () =>
      [...settle()].map(([ref, problem]) => ({
        ref,
        problem,
        private_keys: privateKeys.get(ref) ?? [],
      })),
    points: () => {
      const problems = settle();
      return [...good]
        .filter(([ref]) => !problems.has(ref))
        .map(([ref, { read }]) => ({
          ref,
          point: {
            desk: read.desk,
            value: read.value,
            value_keys: read.keys.map(partKey),
            source_page: read.page,
          },
        }));
    },
  };
}
