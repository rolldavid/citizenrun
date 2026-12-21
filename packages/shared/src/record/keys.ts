// L-record-keys: the body, measure, measure-version, roll-call, family and committee keys, the
// keys built from them and the measure slug. Keys are compared byte for byte; a parser returns null for
// anything that is not exactly the form, and a builder throws RangeError on an invalid part or a
// key longer than SourceKeySchema allows. A person key may hold `|`, so a key that holds one is
// parsed from its fixed parts.
import { sha256Hex } from '../bundle/sha256.ts';
import { kebab } from '../bundle/slug.ts';
import {
  EXECUTIVE_ACTION_KEY_MAX,
  EXECUTIVE_ACTION_KINDS,
} from '../bundle/records-executive-schemas.ts';
import type { ExecutiveActionKind } from '../bundle/records-executive-schemas.ts';
import { STATE_CODES } from '../constants/geo.ts';
import { ISSUE_IDS } from '../design/issues.ts';
import { CLAIM_KINDS } from './vocab.ts';
import type { ClaimKind, MeasureType } from './vocab.ts';

const CONGRESS_MAX = 200; // L-record-keys
const SESSION_MAX = 3; // L-record-keys
const FAMILY_NAME_MAX = 60; // L-record-keys

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OCD_BILL = new RegExp(`^ocd-bill/${UUID}$`);
const OCD_VOTE = new RegExp(`^ocd-vote/${UUID}$`);
/** A positive integer written without leading zeros. */
const POSITIVE = /^[1-9][0-9]*$/;
const CONGRESS_VERSION = /^[a-z]{2,5}$/;
const TEXT_VERSION = /^t[0-9a-f]{12}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const FAMILY_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

type Chamber = 'house' | 'senate' | 'assembly' | 'legislature';
const CHAMBERS: readonly Chamber[] = ['house', 'senate', 'assembly', 'legislature'];
/** The state codes a body key may carry: the state list and the fixture state `ZZ`. */
const BODY_STATES: ReadonlySet<string> = new Set([...STATE_CODES, 'ZZ']);
const ISSUES: ReadonlySet<string> = new Set(ISSUE_IDS);

function isChamber(value: string): value is Chamber {
  return (CHAMBERS as readonly string[]).includes(value);
}

function parsePositive(text: string, max: number = Number.MAX_SAFE_INTEGER): number | null {
  if (!POSITIVE.test(text)) {
    return null;
  }
  const value = Number(text);
  return value <= max ? value : null;
}

function isPositive(value: number, max: number = Number.MAX_SAFE_INTEGER): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= max;
}

// Body ---------------------------------------------------------------------------------------

export type BodyKey =
  | 'us-house'
  | 'us-senate'
  | `${Lowercase<string>}-${'house' | 'senate' | 'assembly' | 'legislature'}`;

/** `us-house`, `us-senate` or `<st>-<chamber>` with a lower-case state code. */
export function bodyKey(
  p: { scope: 'US'; chamber: 'house' | 'senate' } | { scope: string; chamber: Chamber },
): BodyKey {
  if (!isChamber(p.chamber)) {
    throw new RangeError('unknown chamber');
  }
  if (p.scope === 'US') {
    if (p.chamber === 'house' || p.chamber === 'senate') {
      return `us-${p.chamber}`;
    }
    throw new RangeError('Congress has a House and a Senate only');
  }
  if (!BODY_STATES.has(p.scope)) {
    throw new RangeError('unknown state code');
  }
  const scope = p.scope.toLowerCase() as Lowercase<string>;
  return `${scope}-${p.chamber}`;
}

export function parseBodyKey(key: string): { scope: string; chamber: Chamber } | null {
  const match = /^([a-z]{2})-([a-z]+)$/.exec(key);
  if (match === null) {
    return null;
  }
  const [, scope = '', chamber = ''] = match;
  if (!isChamber(chamber)) {
    return null;
  }
  if (scope === 'us') {
    return chamber === 'house' || chamber === 'senate' ? { scope: 'US', chamber } : null;
  }
  const upper = scope.toUpperCase();
  return BODY_STATES.has(upper) ? { scope: upper, chamber } : null;
}

// Measure ------------------------------------------------------------------------------------

export type CongressMeasureType =
  'hr' | 's' | 'hres' | 'sres' | 'hjres' | 'sjres' | 'hconres' | 'sconres';

const MEASURE_TYPE_OF: Readonly<Record<CongressMeasureType, MeasureType>> = {
  hr: 'bill',
  s: 'bill',
  hjres: 'joint_resolution',
  sjres: 'joint_resolution',
  hconres: 'concurrent_resolution',
  sconres: 'concurrent_resolution',
  hres: 'resolution',
  sres: 'resolution',
};

function isCongressMeasureType(value: string): value is CongressMeasureType {
  return Object.hasOwn(MEASURE_TYPE_OF, value);
}

/** `congress:<congress>:<type>:<number>`. */
export function congressMeasureKey(
  congress: number,
  type: CongressMeasureType,
  number: number,
): string {
  if (!isPositive(congress, CONGRESS_MAX)) {
    throw new RangeError('congress must be an integer from 1 to 200');
  }
  if (!isCongressMeasureType(type)) {
    throw new RangeError('unknown Congress measure type');
  }
  if (!isPositive(number)) {
    throw new RangeError('measure number must be a positive integer');
  }
  return `congress:${String(congress)}:${type}:${String(number)}`;
}

/** `openstates:ocd-bill/<uuid>`. */
export function openStatesMeasureKey(billId: string): string {
  if (!OCD_BILL.test(billId)) {
    throw new RangeError('not an Open States bill id');
  }
  return `openstates:${billId}`;
}

export type ParsedMeasureKey =
  | { source: 'congress'; congress: number; type: CongressMeasureType; number: number }
  | { source: 'openstates'; billId: string };

export function parseMeasureKey(key: string): ParsedMeasureKey | null {
  if (key.startsWith('openstates:')) {
    const billId = key.slice('openstates:'.length);
    return OCD_BILL.test(billId) ? { source: 'openstates', billId } : null;
  }
  const parts = key.split(':');
  if (parts.length !== 4 || parts[0] !== 'congress') {
    return null;
  }
  const [, congressText = '', type = '', numberText = ''] = parts;
  const congress = parsePositive(congressText, CONGRESS_MAX);
  const number = parsePositive(numberText);
  if (congress === null || number === null || !isCongressMeasureType(type)) {
    return null;
  }
  return { source: 'congress', congress, type, number };
}

export function congressMeasureTypeOf(type: CongressMeasureType): MeasureType {
  return MEASURE_TYPE_OF[type];
}

// Measure version ----------------------------------------------------------------------------

type ParsedVersion =
  { kind: 'congress'; code: string } | { kind: 'text'; hash12: string } | { kind: 'title' };

function parseVersion(source: ParsedMeasureKey['source'], version: string): ParsedVersion | null {
  if (version === 'title') {
    return { kind: 'title' };
  }
  if (TEXT_VERSION.test(version)) {
    return { kind: 'text', hash12: version.slice(1) };
  }
  if (source === 'congress' && CONGRESS_VERSION.test(version)) {
    return { kind: 'congress', code: version };
  }
  return null;
}

/** `<measure key>@<version>`: a GovInfo code (Congress only), `t<12 hex>` or `title`. */
export function measureVersionKey(measureKey: string, version: string): string {
  const measure = parseMeasureKey(measureKey);
  if (measure === null) {
    throw new RangeError('not a measure key');
  }
  if (parseVersion(measure.source, version) === null) {
    throw new RangeError('not a version code for this measure');
  }
  return `${measureKey}@${version}`;
}

/** The version code of a text with no source version code: `t` and the first 12 hex characters. */
export function textVersionCode(textSha256: string): string {
  if (!SHA256_HEX.test(textSha256)) {
    throw new RangeError('not a lower-case SHA-256 in hex');
  }
  return `t${textSha256.slice(0, 12)}`;
}

export function parseMeasureVersionKey(
  key: string,
): { measureKey: string; version: ParsedVersion } | null {
  const at = key.indexOf('@');
  if (at < 0 || key.indexOf('@', at + 1) >= 0) {
    return null;
  }
  const measureKey = key.slice(0, at);
  const measure = parseMeasureKey(measureKey);
  if (measure === null) {
    return null;
  }
  const version = parseVersion(measure.source, key.slice(at + 1));
  return version === null ? null : { measureKey, version };
}

// Roll call ----------------------------------------------------------------------------------

/** `house|senate:<congress>:<session>:<number>` or `openstates:ocd-vote/<uuid>`. */
export function rollCallKey(
  p:
    | { chamber: 'house' | 'senate'; congress: number; session: number; number: number }
    | { source: 'openstates'; voteId: string },
): string {
  if ('source' in p) {
    if (!OCD_VOTE.test(p.voteId)) {
      throw new RangeError('not an Open States vote id');
    }
    return `openstates:${p.voteId}`;
  }
  if (!isPositive(p.congress) || !isPositive(p.session, SESSION_MAX) || !isPositive(p.number)) {
    throw new RangeError('congress, session and number must be positive integers');
  }
  return `${p.chamber}:${String(p.congress)}:${String(p.session)}:${String(p.number)}`;
}

export function parseRollCallKey(key: string):
  | {
      source: 'congress';
      chamber: 'house' | 'senate';
      congress: number;
      session: number;
      number: number;
    }
  | { source: 'openstates'; voteId: string }
  | null {
  if (key.startsWith('openstates:')) {
    const voteId = key.slice('openstates:'.length);
    return OCD_VOTE.test(voteId) ? { source: 'openstates', voteId } : null;
  }
  const parts = key.split(':');
  if (parts.length !== 4) {
    return null;
  }
  const [chamber = '', congressText = '', sessionText = '', numberText = ''] = parts;
  if (chamber !== 'house' && chamber !== 'senate') {
    return null;
  }
  const congress = parsePositive(congressText);
  const session = parsePositive(sessionText, SESSION_MAX);
  const number = parsePositive(numberText);
  if (congress === null || session === null || number === null) {
    return null;
  }
  return { source: 'congress', chamber, congress, session, number };
}

// Family -------------------------------------------------------------------------------------

function isFamilyName(name: string): boolean {
  return name.length >= 1 && name.length <= FAMILY_NAME_MAX && FAMILY_NAME.test(name);
}

/** `<issue id>.<kebab name>`; a family with a country carries it in its name. */
export function familyKey(issueId: string, name: string): string {
  if (!ISSUES.has(issueId)) {
    throw new RangeError('unknown issue id');
  }
  if (!isFamilyName(name)) {
    throw new RangeError(
      'a family name is 1 to 60 lower-case letters and digits joined by hyphens',
    );
  }
  return `${issueId}.${name}`;
}

export function parseFamilyKey(key: string): { issueId: string; name: string } | null {
  const dot = key.indexOf('.');
  if (dot < 0) {
    return null;
  }
  const issueId = key.slice(0, dot);
  const name = key.slice(dot + 1);
  return ISSUES.has(issueId) && isFamilyName(name) ? { issueId, name } : null;
}

// Keys built from the keys above -------------------------------------------------------------

const KEY_MAX = 600; // SourceKeySchema
const QUOTE_HASH_CHARS = 16; // L-record-keys
const SLUG_HEAD_MAX = 111; // L-record-keys: the kebab part of a measure slug
const SLUG_HASH_CHARS = 8; // L-record-keys
const QUOTE_HASH = /^[0-9a-f]{16}$/;

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}
/** A people key or a `filing:` key: any text with no control character, copied whole. */
function isPersonKey(s: string): boolean {
  return s.length > 0 && s.length <= KEY_MAX && !hasControl(s);
}
function isIssueId(s: string): boolean {
  return ISSUES.has(s);
}
function isClaimKind(s: string): s is ClaimKind {
  return (CLAIM_KINDS as readonly string[]).includes(s);
}
function done(key: string): string {
  if (key.length > KEY_MAX) {
    throw new RangeError('a key is at most 600 characters');
  }
  return key;
}
function fail(message: string): never {
  throw new RangeError(message);
}
/** `key` split at its first `|`; null when it has none. */
function splitFirst(key: string): [string, string] | null {
  const bar = key.indexOf('|');
  return bar < 0 ? null : [key.slice(0, bar), key.slice(bar + 1)];
}
/** `key` split at its last `count` `|`: the head, which may hold `|`, and the tail parts. */
function splitRight(key: string, count: number): { head: string; tail: string[] } | null {
  const tail: string[] = [];
  let end = key.length;
  for (let i = 0; i < count; i += 1) {
    const bar = key.lastIndexOf('|', end - 1);
    if (bar < 0) {
      return null;
    }
    tail.unshift(key.slice(bar + 1, end));
    end = bar;
  }
  return { head: key.slice(0, end), tail };
}
function familyOfIssue(familyId: string, issueId: string): boolean {
  return parseFamilyKey(familyId)?.issueId === issueId;
}

/** `<version key>|<issue id>|<family id, or empty>`. */
export function measureLabelKey(p: {
  versionKey: string;
  issueId: string;
  familyId: string | null;
}): string {
  if (parseMeasureVersionKey(p.versionKey) === null) {
    fail('not a measure version key');
  }
  if (!isIssueId(p.issueId)) {
    fail('unknown issue id');
  }
  if (p.familyId !== null && !familyOfIssue(p.familyId, p.issueId)) {
    fail('not a family of the issue');
  }
  return done(`${p.versionKey}|${p.issueId}|${p.familyId ?? ''}`);
}

export function parseMeasureLabelKey(
  key: string,
): { versionKey: string; issueId: string; familyId: string | null } | null {
  const parts = key.split('|');
  if (key.length > KEY_MAX || parts.length !== 3) {
    return null;
  }
  const [versionKey = '', issueId = '', family = ''] = parts;
  const familyId = family === '' ? null : family;
  if (parseMeasureVersionKey(versionKey) === null || !isIssueId(issueId)) {
    return null;
  }
  return familyId === null || familyOfIssue(familyId, issueId)
    ? { versionKey, issueId, familyId }
    : null;
}

/** `<measure key>|<person key>`, the key of a sponsor row. */
export function measureSponsorKey(p: { measureKey: string; personKey: string }): string {
  if (parseMeasureKey(p.measureKey) === null) {
    fail('not a measure key');
  }
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  return done(`${p.measureKey}|${p.personKey}`);
}

export function parseMeasureSponsorKey(
  key: string,
): { measureKey: string; personKey: string } | null {
  const split = key.length <= KEY_MAX ? splitFirst(key) : null;
  if (split === null) {
    return null;
  }
  const [measureKey, personKey] = split;
  return parseMeasureKey(measureKey) !== null && isPersonKey(personKey)
    ? { measureKey, personKey }
    : null;
}

/** `<roll call key>|<person key>`, the key of a member's vote. */
export function memberVoteKey(p: { rollCallKey: string; personKey: string }): string {
  if (parseRollCallKey(p.rollCallKey) === null) {
    fail('not a roll-call key');
  }
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  return done(`${p.rollCallKey}|${p.personKey}`);
}

export function parseMemberVoteKey(key: string): { rollCallKey: string; personKey: string } | null {
  const split = key.length <= KEY_MAX ? splitFirst(key) : null;
  if (split === null) {
    return null;
  }
  const [rollCallKey, personKey] = split;
  return parseRollCallKey(rollCallKey) !== null && isPersonKey(personKey)
    ? { rollCallKey, personKey }
    : null;
}

/** `<body key>|<person key>`, the key of a body member. */
export function bodyMemberKey(p: { bodyKey: string; personKey: string }): string {
  if (parseBodyKey(p.bodyKey) === null) {
    fail('not a body key');
  }
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  return done(`${p.bodyKey}|${p.personKey}`);
}

export function parseBodyMemberKey(key: string): { bodyKey: string; personKey: string } | null {
  const split = key.length <= KEY_MAX ? splitFirst(key) : null;
  if (split === null) {
    return null;
  }
  const [bodyKey, personKey] = split;
  return parseBodyKey(bodyKey) !== null && isPersonKey(personKey) ? { bodyKey, personKey } : null;
}

/** `<person key>|<body key>|<family id>|<kind>`. */
export function claimKey(p: {
  personKey: string;
  bodyKey: string;
  familyId: string;
  kind: ClaimKind;
}): string {
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  if (parseBodyKey(p.bodyKey) === null) {
    fail('not a body key');
  }
  if (parseFamilyKey(p.familyId) === null) {
    fail('not a family key');
  }
  if (!isClaimKind(p.kind)) {
    fail('unknown claim kind');
  }
  return done(`${p.personKey}|${p.bodyKey}|${p.familyId}|${p.kind}`);
}

export function parseClaimKey(
  key: string,
): { personKey: string; bodyKey: string; familyId: string; kind: ClaimKind } | null {
  const split = key.length <= KEY_MAX ? splitRight(key, 3) : null;
  if (split === null) {
    return null;
  }
  const [bodyKey = '', familyId = '', kind = ''] = split.tail;
  if (
    !isPersonKey(split.head) ||
    parseBodyKey(bodyKey) === null ||
    parseFamilyKey(familyId) === null ||
    !isClaimKind(kind)
  ) {
    return null;
  }
  return { personKey: split.head, bodyKey, familyId, kind };
}

/** `<claim key>#<ordinal>`, the ordinal counting from 1. */
export function claimEvidenceKey(p: { claimKey: string; ordinal: number }): string {
  if (parseClaimKey(p.claimKey) === null) {
    fail('not a claim key');
  }
  if (!isPositive(p.ordinal)) {
    fail('an ordinal is a positive integer');
  }
  return done(`${p.claimKey}#${String(p.ordinal)}`);
}

export function parseClaimEvidenceKey(key: string): { claimKey: string; ordinal: number } | null {
  const hash = key.lastIndexOf('#');
  if (key.length > KEY_MAX || hash < 0) {
    return null;
  }
  const claim = key.slice(0, hash);
  const ordinal = parsePositive(key.slice(hash + 1));
  return ordinal !== null && parseClaimKey(claim) !== null ? { claimKey: claim, ordinal } : null;
}

/** The first 16 hex characters of the SHA-256 of the quote's UTF-8 bytes, after NFC. */
export function quoteHash16(quote: string): string {
  return sha256Hex(quote.normalize('NFC')).slice(0, QUOTE_HASH_CHARS);
}

/** `<person key>|<issue id>|<quoteHash16 of the quote>`. */
export function personQuoteKey(p: { personKey: string; issueId: string; quote: string }): string {
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  if (!isIssueId(p.issueId)) {
    fail('unknown issue id');
  }
  if (p.quote.length === 0) {
    fail('a quote is not empty');
  }
  return done(`${p.personKey}|${p.issueId}|${quoteHash16(p.quote)}`);
}

export function parsePersonQuoteKey(
  key: string,
): { personKey: string; issueId: string; quoteHash: string } | null {
  const split = key.length <= KEY_MAX ? splitRight(key, 2) : null;
  if (split === null) {
    return null;
  }
  const [issueId = '', quoteHash = ''] = split.tail;
  return isPersonKey(split.head) && isIssueId(issueId) && QUOTE_HASH.test(quoteHash)
    ? { personKey: split.head, issueId, quoteHash }
    : null;
}

/** `<person key>|*`, the target key of the hold a split places on every claim of a person. */
export function splitClaimsTargetKey(personKey: string): string {
  if (!isPersonKey(personKey)) {
    fail('not a person key');
  }
  return done(`${personKey}|*`);
}

export function parseSplitClaimsTargetKey(key: string): { personKey: string } | null {
  if (key.length > KEY_MAX || !key.endsWith('|*')) {
    return null;
  }
  const personKey = key.slice(0, -2);
  return isPersonKey(personKey) ? { personKey } : null;
}

// Committees and attendance ------------------------------------------------------------------

const THOMAS_ID = /^[A-Z]{4}([0-9]{2})?$/; // record_committees_source_key_check
const OCD_ORGANIZATION = new RegExp(`^ocd-organization/${UUID}$`);
const CONGRESS_PERIOD = /^c[1-9][0-9]{0,2}$/; // member_attendance_key_check
const SESSION_PERIOD = /^s[A-Za-z0-9._-]{1,60}$/; // member_attendance_key_check
const SESSION_PERIOD_MAX = 60; // member_attendance_key_check

export type ParsedCommitteeKey =
  | { source: 'congress'; thomasId: string; parentThomasId: string | null }
  | { source: 'openstates'; organizationId: string };

/**
 * `congress-committee:<thomas id>` (a subcommittee's id is its parent's four letters and two
 * digits) or `openstates:<organization id>` with the Open States id as given
 * (`ocd-organization/<uuid>`).
 */
export function committeeKey(
  input: { congressThomasId: string } | { openstatesOrgId: string },
): string {
  if ('congressThomasId' in input) {
    if (!THOMAS_ID.test(input.congressThomasId)) {
      fail('not a thomas id');
    }
    return `congress-committee:${input.congressThomasId}`;
  }
  if (!OCD_ORGANIZATION.test(input.openstatesOrgId)) {
    fail('not an Open States organization id');
  }
  return `openstates:${input.openstatesOrgId}`;
}

export function parseCommitteeKey(key: string): ParsedCommitteeKey | null {
  if (key.startsWith('congress-committee:')) {
    const thomasId = key.slice('congress-committee:'.length);
    return THOMAS_ID.test(thomasId)
      ? {
          source: 'congress',
          thomasId,
          parentThomasId: thomasId.length === 6 ? thomasId.slice(0, 4) : null,
        }
      : null;
  }
  if (key.startsWith('openstates:')) {
    const organizationId = key.slice('openstates:'.length);
    return OCD_ORGANIZATION.test(organizationId) ? { source: 'openstates', organizationId } : null;
  }
  return null;
}

/** `<committee key>|<person key>`, the key of a committee seat. */
export function committeeSeatKey(committee: string, personKey: string): string {
  if (parseCommitteeKey(committee) === null) {
    fail('not a committee key');
  }
  if (!isPersonKey(personKey)) {
    fail('not a person key');
  }
  return done(`${committee}|${personKey}`);
}

export function parseCommitteeSeatKey(
  key: string,
): { committeeKey: string; personKey: string } | null {
  const split = key.length <= KEY_MAX ? splitFirst(key) : null;
  if (split === null) {
    return null;
  }
  const [committee, personKey] = split;
  return parseCommitteeKey(committee) !== null && isPersonKey(personKey)
    ? { committeeKey: committee, personKey }
    : null;
}

/**
 * `s` and the Open States session identifier with every run of characters outside
 * `A-Za-z0-9._-` replaced by `-`, cut to 60 characters after the `s`.
 */
export function sessionPeriodKey(identifier: string): string {
  const body = identifier.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, SESSION_PERIOD_MAX);
  if (body === '') {
    fail('a session identifier is not empty');
  }
  return `s${body}`;
}

export type AttendancePeriodKind = 'congress' | 'session' | 'term';

/** The kind of a period key (`c<congress>`, `s<session>` or `term`), or null for anything else. */
function periodKindOf(periodKey: string): AttendancePeriodKind | null {
  if (periodKey === 'term') {
    return 'term';
  }
  if (CONGRESS_PERIOD.test(periodKey)) {
    return 'congress';
  }
  return SESSION_PERIOD.test(periodKey) ? 'session' : null;
}

/** `<body key>|<person key>|<period key>`, the key of a member's attendance in one period. */
export function attendanceKey(body: string, personKey: string, periodKey: string): string {
  if (parseBodyKey(body) === null) {
    fail('not a body key');
  }
  if (!isPersonKey(personKey)) {
    fail('not a person key');
  }
  if (periodKindOf(periodKey) === null) {
    fail('not a period key');
  }
  return done(`${body}|${personKey}|${periodKey}`);
}

export function parseAttendanceKey(key: string): {
  bodyKey: string;
  personKey: string;
  periodKey: string;
  periodKind: AttendancePeriodKind;
} | null {
  const head = key.length <= KEY_MAX ? splitFirst(key) : null;
  if (head === null) {
    return null;
  }
  const [body, rest] = head;
  const bar = rest.lastIndexOf('|');
  if (bar < 0) {
    return null;
  }
  const personKey = rest.slice(0, bar);
  const periodKey = rest.slice(bar + 1);
  const periodKind = periodKindOf(periodKey);
  return parseBodyKey(body) !== null && isPersonKey(personKey) && periodKind !== null
    ? { bodyKey: body, personKey, periodKey, periodKind }
    : null;
}

// Executive action ---------------------------------------------------------------------------

const EXECUTIVE_SCOPE = /^(US|[A-Z]{2})$/;
const EXECUTIVE_KEY = /^exec:(US|[A-Z]{2}):([a-z_0-9]+):(.+)$/;
/** A measure key of any source (measures_source_key_check), local matters included. */
const ANY_MEASURE_KEY =
  /^(congress:[0-9]{1,3}:[a-z]+:[0-9]+|openstates:ocd-bill\/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$/;
const OFFICE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/; // offices_slug_check
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isExecutiveKind(value: string): value is ExecutiveActionKind {
  return (EXECUTIVE_ACTION_KINDS as readonly string[]).includes(value);
}
/** A calendar date written YYYY-MM-DD that exists. */
function isIsoDate(text: string): boolean {
  const match = ISO_DATE.exec(text);
  if (match === null) {
    return false;
  }
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}
/** `<head>@<YYYY-MM-DD>` whose head passes `head`. */
function isDated(ref: string, head: (text: string) => boolean): boolean {
  const at = ref.lastIndexOf('@');
  return at > 0 && head(ref.slice(0, at)) && isIsoDate(ref.slice(at + 1));
}
/** True when `ref` has the form L-record-keys gives the reference of `kind`. */
function isExecutiveRef(kind: ExecutiveActionKind, ref: string): boolean {
  if (ref.length === 0 || hasControl(ref)) {
    return false;
  }
  switch (kind) {
    case 'bill_signed':
    case 'bill_vetoed':
    case 'bill_line_item_veto':
    case 'bill_pocket_veto':
    case 'bill_became_law_unsigned':
      return ANY_MEASURE_KEY.test(ref);
    case 'veto_overridden':
    case 'matter_vetoed':
      return isDated(ref, (head) => ANY_MEASURE_KEY.test(head));
    case 'agreement_287g':
      return isDated(ref, (head) => head.length <= 120 && OFFICE_SLUG.test(head));
    case 'tie_breaking_vote':
      return parseRollCallKey(ref) !== null;
    case 'executive_order':
      // The order number as the source writes it.
      return !/\s/.test(ref);
  }
}

/**
 * `exec:<scope>:<kind>:<ref>`: `<ref>` is the measure key for a bill action, `<measure key>@<date>`
 * for `veto_overridden` and `matter_vetoed`, the order number for `executive_order`,
 * `<office key>@<signed date>` for `agreement_287g` and the roll-call key for `tie_breaking_vote`.
 * At most 300 characters (executive_actions_source_key_check).
 */
export function executiveActionKey(p: {
  scope: string;
  kind: ExecutiveActionKind;
  ref: string;
}): string {
  if (!EXECUTIVE_SCOPE.test(p.scope)) {
    fail('a scope is US or a state code');
  }
  if (!isExecutiveKind(p.kind)) {
    fail('unknown executive action kind');
  }
  if (!isExecutiveRef(p.kind, p.ref)) {
    fail('not a reference of this executive action kind');
  }
  const key = `exec:${p.scope}:${p.kind}:${p.ref}`;
  if (key.length > EXECUTIVE_ACTION_KEY_MAX) {
    fail('an executive action key is at most 300 characters');
  }
  return key;
}

export function parseExecutiveActionKey(
  key: string,
): { scope: string; kind: ExecutiveActionKind; ref: string } | null {
  if (key.length > EXECUTIVE_ACTION_KEY_MAX) {
    return null;
  }
  const match = EXECUTIVE_KEY.exec(key);
  if (match === null) {
    return null;
  }
  const [, scope = '', kind = '', ref = ''] = match;
  return isExecutiveKind(kind) && isExecutiveRef(kind, ref) ? { scope, kind, ref } : null;
}

/**
 * `<executive action key>|<issue id>|<family id, or empty>`, the key of an executive action label.
 * The action key may hold `|` (an order number as written), so the parser reads the last two parts.
 */
export function executiveActionLabelKey(
  actionKey: string,
  issueId: string,
  familyId: string | null,
): string {
  if (parseExecutiveActionKey(actionKey) === null) {
    fail('not an executive action key');
  }
  if (!isIssueId(issueId)) {
    fail('unknown issue id');
  }
  if (familyId !== null && !familyOfIssue(familyId, issueId)) {
    fail('not a family of the issue');
  }
  return done(`${actionKey}|${issueId}|${familyId ?? ''}`);
}

export function parseExecutiveActionLabelKey(
  key: string,
): { actionKey: string; issueId: string; familyId: string | null } | null {
  const split = key.length <= KEY_MAX ? splitRight(key, 2) : null;
  if (split === null) {
    return null;
  }
  const [issueId = '', family = ''] = split.tail;
  const actionKey = split.head;
  const familyId = family === '' ? null : family;
  if (parseExecutiveActionKey(actionKey) === null || !isIssueId(issueId)) {
    return null;
  }
  return familyId === null || familyOfIssue(familyId, issueId)
    ? { actionKey, issueId, familyId }
    : null;
}

// Measure slug -------------------------------------------------------------------------------

/**
 * The kebab of scope, session and identifier, cut at its last hyphen at or before 111 characters,
 * then `-` and the first 8 hex characters of the SHA-256 of the measure key: at most 120.
 */
export function measureSlug(
  scope: string,
  session: string,
  identifier: string,
  sourceKey: string,
): string {
  const k = kebab(`${scope} ${session} ${identifier}`);
  if (k === '') {
    fail('a measure slug needs letters or digits');
  }
  let head = k;
  if (k.length > SLUG_HEAD_MAX) {
    const cut = k.slice(0, SLUG_HEAD_MAX + 1);
    const hyphen = cut.lastIndexOf('-');
    head = hyphen > 0 ? cut.slice(0, hyphen) : cut.slice(0, SLUG_HEAD_MAX);
  }
  return `${head}-${sha256Hex(sourceKey).slice(0, SLUG_HASH_CHARS)}`;
}

// Local forms --------------------------------------------------------------------------------

// The local keys of the key table: a local body `legistar:<client>`, whatever source reads it,
// its matters `legistar:<client>:<matter id>` and event items `legistar:<client>:<event item id>`
// with the id as 1 to 15 decimal digits ("Local ids"), and a matter's version with a text hash or
// `title`, a local source having no version code. The parsers above read the Congress and state
// forms only and stay so; a caller that takes a local key reads it with these as well.

const LOCAL_CLIENT = '[a-z0-9]+(?:-[a-z0-9]+)*';
const LOCAL_BODY_KEY = new RegExp(`^legistar:${LOCAL_CLIENT}$`);
const LOCAL_ITEM_KEY = new RegExp(`^legistar:${LOCAL_CLIENT}:[0-9]{1,15}$`);
const LOCAL_VERSION_CODE = /^(?:t[0-9a-f]{12}|title)$/;

/** `legistar:<client>`: a local body's key. */
export function isLocalBodyKey(key: string): boolean {
  return LOCAL_BODY_KEY.test(key);
}

/** `legistar:<client>:<id>`: a local matter's or event item's key, the two having one form. */
export function isLocalItemKey(key: string): boolean {
  return LOCAL_ITEM_KEY.test(key);
}

/** A local matter's version code: `t` and 12 hex characters of its text's SHA-256, or `title`. */
export function isLocalVersionCode(code: string): boolean {
  return LOCAL_VERSION_CODE.test(code);
}

/** `<local matter key>@<version code>`. */
export function isLocalVersionKey(key: string): boolean {
  const at = key.indexOf('@');
  return at > 0 && isLocalItemKey(key.slice(0, at)) && isLocalVersionCode(key.slice(at + 1));
}

/** `<local event item key>|<person key>`, the key of a member's vote in a local body. */
export function localMemberVoteKey(p: { rollCallKey: string; personKey: string }): string {
  if (!isLocalItemKey(p.rollCallKey)) {
    fail('not a local roll-call key');
  }
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  return done(`${p.rollCallKey}|${p.personKey}`);
}

export function parseLocalMemberVoteKey(
  key: string,
): { rollCallKey: string; personKey: string } | null {
  const split = key.length <= KEY_MAX ? splitFirst(key) : null;
  if (split === null) {
    return null;
  }
  const [rollCallKey, personKey] = split;
  return isLocalItemKey(rollCallKey) && isPersonKey(personKey) ? { rollCallKey, personKey } : null;
}
