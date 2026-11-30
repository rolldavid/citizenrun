// L-record-keys: the body, measure, measure-version, roll-call and family keys. Keys are compared
// byte for byte; a parser returns null for anything that is not exactly the form, and a builder
// throws RangeError on an invalid part.
import { STATE_CODES } from '../constants/geo.ts';
import { ISSUE_IDS } from '../design/issues.ts';
import type { MeasureType } from './vocab.ts';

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
const STATES: ReadonlySet<string> = new Set(STATE_CODES);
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
  if (!STATES.has(p.scope)) {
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
  return STATES.has(upper) ? { scope: upper, chamber } : null;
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
