// The committees of Congress and their members (PIPE-records-committees): `committees-current.yaml`
// and `committee-membership-current.yaml` of the congress-legislators project, cross-checked with
// the House Clerk's `MemberData.xml` and, when www.senate.gov answers, the Senate's committee
// membership XML. Only committee ids, types, names, links, member bioguide ids, sides, ranks and
// titles are read; names of members, addresses, phones, parties and every other key are dropped as
// each file is parsed (D-084), except a Senate member's state and last name, held in memory only
// to match the member to a current senator and dropped once matched.
import { Readable } from 'node:stream';
import type { COMMITTEE_ROLES } from '@citizenrun/shared';
import { z } from 'zod';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseXml } from '../lib/xml.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { loadLegislators } from './congress.ts';
import { DatasetFileMissingError, DatasetUnavailableError, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = [
  'congress-committees',
  'congress-committee-membership',
  'house-clerk-members',
  'senate-committee-membership',
] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const COMMITTEES_FILE = 'committees-current.yaml';
export const COMMITTEES_URL =
  'https://unitedstates.github.io/congress-legislators/committees-current.yaml';
export const MEMBERSHIP_FILE = 'committee-membership-current.yaml';
export const MEMBERSHIP_URL =
  'https://unitedstates.github.io/congress-legislators/committee-membership-current.yaml';
export const CLERK_MEMBERS_FILE = 'MemberData.xml';
export const CLERK_MEMBERS_URL = 'https://clerk.house.gov/xml/lists/MemberData.xml';
export const CLERK_HOST = 'clerk.house.gov';
export const SENATE_HOST = 'www.senate.gov';

/** The Senate's membership file of one committee and its subcommittees. */
export function senateMembershipFile(thomasId: string): string {
  return `committee_memberships_${thomasId}.xml`;
}

export function senateMembershipUrl(thomasId: string): string {
  return `https://${SENATE_HOST}/general/committee_membership/${senateMembershipFile(thomasId)}`;
}

/** MemberData.xml measured 558 KB; a Senate committee's file 13 KB. */
const CLERK_MAX_BYTES = 10_000_000;
const SENATE_MAX_BYTES = 2_000_000;

export type SeatRole = (typeof COMMITTEE_ROLES)[number];

export type CongressCommittee = {
  /** `HSAG`, or a subcommittee's parent id followed by its two digits (`HSAG15`). */
  readonly thomasId: string;
  readonly parentThomasId: string | null;
  readonly type: 'house' | 'senate' | 'joint';
  readonly name: string;
  /** The `url` key as written; null when the file has none. */
  readonly url: string | null;
  /** `house_committee_id` (the Clerk's two letters) of a committee; null for a subcommittee or when absent. */
  readonly houseCommitteeId: string | null;
};

export type CongressSeat = {
  readonly thomasId: string;
  readonly bioguide: string;
  readonly title: string | null;
  readonly side: 'majority' | 'minority' | null;
  readonly rank: number | null;
};

export type ClerkAssignment = {
  readonly thomasId: string;
  readonly bioguide: string;
  readonly rank: number | null;
  readonly leadership: string | null;
};

export type ClerkVacancyCause = 'resignation' | 'death' | 'expulsion' | 'other';

/**
 * One House seat parsed from `MemberData.xml`: district code, seated member bioguide id and
 * sworn-in date, or vacancy state (`vacant: true` only when `bioguideID` is empty and a vacancy
 * footnote or predecessor vacate record is present). Carries no member names, offices, or phones.
 */
export type ClerkHouseSeat = {
  /** Two-letter state plus two-digit district code from `statedistrict` (e.g. `CA34`, `AK00`). */
  readonly stateDistrict: string;
  readonly state: string;
  readonly districtCode: string;
  /** Seated member's bioguide id, or null when the seat is vacant. */
  readonly bioguide: string | null;
  /** ISO date from `member-info/sworn-date`, or null when absent or vacant. */
  readonly swornDate: string | null;
  /** ISO date from `member-info/elected-date`, or null when absent or vacant. */
  readonly electedDate: string | null;
  /** True when `bioguideID` is empty and a vacancy footnote or predecessor vacate record exists. */
  readonly vacant: boolean;
  /** Predecessor's bioguide id from `predecessor-info/pred-memindex`, when present. */
  readonly predecessorBioguide: string | null;
  /** Normalised cause from `predecessor-info/@cause` or vacancy footnote keywords. */
  readonly vacancyCause: ClerkVacancyCause | null;
  /** ISO date the seat became vacant (`pred-vacate-date` or date parsed from vacancy footnote). */
  readonly vacatedOn: string | null;
  /** True when a vacancy footnote is present (raw text is dropped to avoid carrying names). */
  readonly hasVacancyNote: boolean;
};

/** House roster metadata and seat states parsed from `MemberData.xml` (no member names). */
export type ClerkMemberRoster = {
  /** ISO date parsed from `MemberData/@publish-date`, or null when absent. */
  readonly publishDate: string | null;
  /** Congress number from `MemberData/title-info/congress-num`, or null when absent. */
  readonly congressNum: number | null;
  /** Every House seat parsed from `MemberData/members/member`, sorted by `stateDistrict`. */
  readonly seats: readonly ClerkHouseSeat[];
};

export type ClerkAssignments = {
  readonly assignments: readonly ClerkAssignment[];
  /** Every member the file lists by bioguide id, assigned or not, in byte order. */
  readonly members: readonly string[];
  /** Committee and subcommittee codes that map to no committee of the committees file, in byte order. */
  readonly unknownCodes: readonly string[];
  /** ISO date parsed from `MemberData/@publish-date`, when parsed from XML. */
  readonly publishDate?: string | null;
  /** Congress number from `MemberData/title-info/congress-num`, when parsed from XML. */
  readonly congressNum?: number | null;
  /** House seat states (sworn-in dates and vacancies), when parsed from XML. */
  readonly seats?: readonly ClerkHouseSeat[];
};

export type SenateSeat = {
  readonly thomasId: string;
  readonly bioguide: string | null;
  readonly lisId: string | null;
  readonly position: string | null;
};

export type SenateMembership = {
  /** Every committee and subcommittee id whose member list a file held, in byte order. */
  readonly lists: readonly string[];
  /** Senate committees whose file the host does not have (it answers with a page, not XML). */
  readonly missing: readonly string[];
  readonly seats: readonly SenateSeat[];
};

/** A committee file whose shape is not the one this reader was built on; the message names no value. */
export class CongressCommitteesFormatError extends Error {
  override readonly name = 'CongressCommitteesFormatError';
}

const BIOGUIDE = /^[A-Z]\d{6}$/;
const STATE_DISTRICT = /^([A-Z]{2})(\d{2})$/;
const THOMAS = /^[A-Z]{4}$/;
const THOMAS_ANY = /^[A-Z]{4}([0-9]{2})?$/;
const SUB_DIGITS = /^[0-9]{2}$/;
const LIS = /^S\d{3}$/;
const STATE = /^[A-Z]{2}$/;
const NAME_MAX = 300;

const CLERK_MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * The U.S. Congress number in session on `isoDate` (`YYYY-MM-DD`). A new Congress convenes at
 * noon on January 3 of each odd-numbered year (U.S. Const. amend. XX, sec. 2), so January 1–2
 * of an odd year still belongs to the prior Congress.
 */
export function congressNumberOn(isoDate: string): number {
  const year = Number(isoDate.slice(0, 4));
  const monthDay = isoDate.slice(5, 10);
  const sessionYear = year % 2 === 1 && monthDay < '01-03' ? year - 1 : year;
  return Math.floor((sessionYear - 1789) / 2) + 1;
}

function validCalendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseClerkDateValue(raw: unknown): string | null {
  if (typeof raw === 'string') {
    return parseClerkDateString(raw);
  }
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    const fromAttr = parseClerkDateString(str(rec['@_date']));
    if (fromAttr !== null) return fromAttr;
    return parseClerkDateString(str(rec['#text']));
  }
  return null;
}

function parseClerkDateString(raw: string | null): string | null {
  if (raw === null) return null;
  const compact = raw.trim();
  const yyyymmdd = /^(\d{4})(\d{2})(\d{2})$/.exec(compact);
  if (yyyymmdd !== null) {
    return validCalendarDate(Number(yyyymmdd[1]), Number(yyyymmdd[2]), Number(yyyymmdd[3]));
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(compact);
  if (iso !== null) {
    return validCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const named = /\b([A-Za-z]+)\.?\s+(\d{1,2}),\s*(\d{4})\b/.exec(compact);
  if (named !== null) {
    const month = CLERK_MONTHS[(named[1] ?? '').toLowerCase()];
    if (month === undefined) return null;
    return validCalendarDate(Number(named[3]), Number(month), Number(named[2]));
  }
  return null;
}

function parseVacancyCause(
  rawCause: string | null,
  footnote: string | null,
): ClerkVacancyCause | null {
  if (rawCause !== null) {
    const upper = rawCause.trim().toUpperCase();
    if (upper === 'R' || upper === 'RESIGNED' || upper === 'RESIGNATION') return 'resignation';
    if (upper === 'D' || upper === 'DECEASED' || upper === 'DEATH') return 'death';
    if (upper === 'E' || upper === 'EXPELLED' || upper === 'EXPULSION') return 'expulsion';
    if (upper !== '') return 'other';
  }
  if (footnote !== null) {
    const lower = footnote.toLowerCase();
    if (/\bresign/.test(lower)) return 'resignation';
    if (/\b(?:death|died|deceased|passing)\b/.test(lower)) return 'death';
    if (/\bexpel/.test(lower)) return 'expulsion';
    if (/\bvacan/.test(lower)) return 'other';
  }
  return null;
}

function isVacancyFootnote(text: string | null): boolean {
  if (text === null) return false;
  return /\b(?:vacan|resign|death|died|deceased|expel|disqualif)/i.test(text);
}

function textValue(value: unknown): string | null {
  if (typeof value === 'string') return blank(value);
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return str((value as Record<string, unknown>)['#text']);
  }
  return null;
}

function parseClerkSeat(member: Record<string, unknown>): ClerkHouseSeat | null {
  const stateDistrict = str(member['statedistrict']);
  const match = stateDistrict === null ? null : STATE_DISTRICT.exec(stateDistrict);
  if (stateDistrict === null || match === null) return null;
  const state = match[1] ?? '';
  const districtCode = match[2] ?? '';
  const info = record(member['member-info']);
  const rawBioguide = textValue(info['bioguideID']);
  const bioguide = rawBioguide !== null && BIOGUIDE.test(rawBioguide) ? rawBioguide : null;
  const swornDate = bioguide === null ? null : parseClerkDateValue(info['sworn-date']);
  const electedDate = bioguide === null ? null : parseClerkDateValue(info['elected-date']);
  const pred = record(member['predecessor-info']);
  const rawPredBioguide = textValue(pred['pred-memindex']);
  const predecessorBioguide =
    rawPredBioguide !== null && BIOGUIDE.test(rawPredBioguide) ? rawPredBioguide : null;
  const infoFootnote = textValue(info['footnote']);
  const predFootnote = textValue(pred['pred-footnote']);
  const footnote = infoFootnote ?? predFootnote;
  const hasVacancyNote = isVacancyFootnote(infoFootnote) || isVacancyFootnote(predFootnote);
  const rawCause = str(pred['@_cause']);
  const vacatedOn =
    parseClerkDateValue(pred['pred-vacate-date']) ??
    (hasVacancyNote ? parseClerkDateString(footnote) : null);
  const vacancyCause =
    bioguide === null || predecessorBioguide !== null || rawCause !== null
      ? parseVacancyCause(rawCause, hasVacancyNote ? footnote : null)
      : null;
  const vacant =
    bioguide === null && (hasVacancyNote || vacatedOn !== null || predecessorBioguide !== null);
  return {
    stateDistrict,
    state,
    districtCode,
    bioguide,
    swornDate,
    electedDate,
    vacant,
    predecessorBioguide,
    vacancyCause: vacant ? vacancyCause : null,
    vacatedOn: vacant ? vacatedOn : null,
    hasVacancyNote,
  };
}

/**
 * Parses the House seat roster from `MemberData.xml`: publish date, Congress number, seated
 * members' bioguide ids and sworn-in dates, and vacant seats with predecessor bioguide id,
 * vacancy cause, and vacate date. Drops all member names, addresses, phones, and office rooms.
 * Throws CongressCommitteesFormatError when `MemberData/members` is missing.
 */
export function parseClerkMemberRoster(xml: string): ClerkMemberRoster {
  const root = record(record(parseXml(xml))['MemberData']);
  if (!('members' in root)) {
    throw new CongressCommitteesFormatError(`${CLERK_MEMBERS_FILE} has no member list`);
  }
  const publishDate = parseClerkDateString(str(root['@_publish-date']));
  const congressNum = positive(textValue(record(root['title-info'])['congress-num']));
  const seats: ClerkHouseSeat[] = [];
  for (const rawMember of list(record(root['members'])['member'])) {
    const seat = parseClerkSeat(record(rawMember));
    if (seat !== null) {
      seats.push(seat);
    }
  }
  seats.sort((a, b) => byteOrder(a.stateDistrict, b.stateDistrict));
  return { publishDate, congressNum, seats };
}

function blank(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function yamlOf(text: string, label: string): unknown {
  try {
    return parseYaml(text, label);
  } catch (error) {
    if (error instanceof DataFileError) {
      throw new CongressCommitteesFormatError(`${label} does not parse as YAML`);
    }
    throw error;
  }
}

// z.object, not strictObject: the keys this reader does not read are dropped at parse.
const SubIdSchema = z.union([
  z.string().regex(SUB_DIGITS),
  z
    .int()
    .min(0)
    .max(99)
    .transform((n) => String(n).padStart(2, '0')),
]);

const SubcommitteeSchema = z.object({
  name: z.string().trim().min(1).max(NAME_MAX),
  thomas_id: SubIdSchema,
});

const CommitteeSchema = z.object({
  type: z.enum(['house', 'senate', 'joint']),
  name: z.string().trim().min(1).max(NAME_MAX),
  url: z.string().optional(),
  thomas_id: z.string().regex(THOMAS),
  house_committee_id: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  subcommittees: z.array(SubcommitteeSchema).max(100).optional(),
});

/**
 * Every committee of `committees-current.yaml`, each followed by its subcommittees, in the file's
 * order. A document that is not a list, an entry that does not match, or a thomas id given twice
 * throws CongressCommitteesFormatError naming the entry's position.
 */
export function parseCommittees(text: string): CongressCommittee[] {
  const doc = yamlOf(text, COMMITTEES_FILE);
  if (!Array.isArray(doc)) {
    throw new CongressCommitteesFormatError(`${COMMITTEES_FILE} is not a list`);
  }
  const out: CongressCommittee[] = [];
  const seen = new Set<string>();
  const add = (committee: CongressCommittee, at: number): void => {
    if (seen.has(committee.thomasId)) {
      throw new CongressCommitteesFormatError(
        `${COMMITTEES_FILE}: entry ${String(at)} repeats an id`,
      );
    }
    seen.add(committee.thomasId);
    out.push(committee);
  };
  doc.forEach((raw: unknown, at) => {
    const parsed = CommitteeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new CongressCommitteesFormatError(
        `${COMMITTEES_FILE}: entry ${String(at)} does not match`,
      );
    }
    const c = parsed.data;
    add(
      {
        thomasId: c.thomas_id,
        parentThomasId: null,
        type: c.type,
        name: c.name,
        url: blank(c.url),
        houseCommitteeId: c.house_committee_id ?? null,
      },
      at,
    );
    for (const sub of c.subcommittees ?? []) {
      add(
        {
          thomasId: `${c.thomas_id}${sub.thomas_id}`,
          parentThomasId: c.thomas_id,
          type: c.type,
          name: sub.name,
          url: null,
          houseCommitteeId: null,
        },
        at,
      );
    }
  });
  return out;
}

const MemberSchema = z.object({
  bioguide: z.string().regex(BIOGUIDE),
  party: z.enum(['majority', 'minority']).optional(),
  rank: z.int().min(1).max(32767).optional(),
  title: z.string().max(200).optional(),
});

/**
 * Every seat of `committee-membership-current.yaml`, keyed as the file keys it: a committee's or a
 * subcommittee's full thomas id (the file concatenates a subcommittee's digits to its parent's id;
 * the committees file says which ids are subcommittees). File order. A document that is not a map
 * of lists, a key that is not a thomas id, or a member without a bioguide id throws
 * CongressCommitteesFormatError.
 */
export function parseMembership(text: string): CongressSeat[] {
  const doc = yamlOf(text, MEMBERSHIP_FILE);
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new CongressCommitteesFormatError(`${MEMBERSHIP_FILE} is not a map`);
  }
  const out: CongressSeat[] = [];
  for (const [thomasId, members] of Object.entries(doc as Record<string, unknown>)) {
    if (!THOMAS_ANY.test(thomasId)) {
      throw new CongressCommitteesFormatError(`${MEMBERSHIP_FILE}: a key is not a thomas id`);
    }
    if (members === null) continue;
    if (!Array.isArray(members)) {
      throw new CongressCommitteesFormatError(`${MEMBERSHIP_FILE}: ${thomasId} is not a list`);
    }
    members.forEach((raw: unknown, at) => {
      const parsed = MemberSchema.safeParse(raw);
      if (!parsed.success) {
        throw new CongressCommitteesFormatError(
          `${MEMBERSHIP_FILE}: ${thomasId} entry ${String(at)} does not match`,
        );
      }
      out.push({
        thomasId,
        bioguide: parsed.data.bioguide,
        title: blank(parsed.data.title),
        side: parsed.data.party ?? null,
        rank: parsed.data.rank ?? null,
      });
    });
  }
  return out;
}

function list(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? blank(value) : null;
}

function positive(value: unknown): number | null {
  const s = str(value);
  if (s === null || !/^[1-9]\d{0,4}$/.test(s)) return null;
  const n = Number(s);
  return n <= 32767 ? n : null;
}

/**
 * The committee assignments of `MemberData.xml`
 * (`members/member/member-info/bioguideID`, `committee-assignments/committee/@comcode`, `@rank`,
 * `@leadership`, `committee-assignments/subcommittee/@subcomcode`). A committee code `AG00` maps
 * through the committees file's `house_committee_id` (`AG` is HSAG's, `IG` HLIG's, `EC` the joint
 * JSEC's) and a subcommittee code `AG15` to its parent's id followed by the digits (`HSAG15`); a
 * code that maps to no committee of `committees` is left out and listed in `unknownCodes`. A seat
 * left vacant (no bioguide id) gives nothing. A document without `MemberData/members` throws
 * CongressCommitteesFormatError.
 */
export function parseClerkAssignments(
  xml: string,
  committees: readonly CongressCommittee[],
): ClerkAssignments {
  const root = record(record(parseXml(xml))['MemberData']);
  if (!('members' in root)) {
    throw new CongressCommitteesFormatError(`${CLERK_MEMBERS_FILE} has no member list`);
  }
  const byHouseId = new Map<string, string>();
  const known = new Set<string>();
  for (const committee of committees) {
    known.add(committee.thomasId);
    if (committee.parentThomasId === null && committee.houseCommitteeId !== null) {
      byHouseId.set(committee.houseCommitteeId, committee.thomasId);
    }
  }
  const unknown = new Set<string>();
  const resolve = (code: string | null, sub: boolean): string | null => {
    if (code === null) return null;
    const match = (sub ? /^([A-Z]{2})(\d{2})$/ : /^([A-Z]{2})00$/).exec(code);
    const parent = match === null ? undefined : byHouseId.get(match[1] ?? '');
    const thomasId = parent === undefined ? null : sub ? `${parent}${match?.[2] ?? ''}` : parent;
    if (thomasId === null || !known.has(thomasId)) {
      unknown.add(code);
      return null;
    }
    return thomasId;
  };
  const publishDate = parseClerkDateString(str(root['@_publish-date']));
  const congressNum = positive(textValue(record(root['title-info'])['congress-num']));
  const assignments: ClerkAssignment[] = [];
  const members = new Set<string>();
  const seats: ClerkHouseSeat[] = [];
  for (const rawMember of list(record(root['members'])['member'])) {
    const member = record(rawMember);
    const parsedSeat = parseClerkSeat(member);
    if (parsedSeat !== null) {
      seats.push(parsedSeat);
    }
    const bioguide = str(record(member['member-info'])['bioguideID']);
    if (bioguide === null || !BIOGUIDE.test(bioguide)) continue;
    members.add(bioguide);
    const held = record(member['committee-assignments']);
    for (const [element, attribute, sub] of [
      ['committee', '@_comcode', false],
      ['subcommittee', '@_subcomcode', true],
    ] as const) {
      for (const rawSeat of list(held[element])) {
        const seat = record(rawSeat);
        const thomasId = resolve(str(seat[attribute]), sub);
        if (thomasId === null) continue;
        assignments.push({
          thomasId,
          bioguide,
          rank: positive(seat['@_rank']),
          leadership: str(seat['@_leadership']),
        });
      }
    }
  }
  seats.sort((a, b) => byteOrder(a.stateDistrict, b.stateDistrict));
  return {
    assignments,
    members: [...members].sort(byteOrder),
    unknownCodes: [...unknown].sort(byteOrder),
    publishDate,
    congressNum,
    seats,
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** `SSAF00` is SSAF itself; `SSAF13` its subcommittee. */
function senateThomasId(code: string | null): string | null {
  if (code === null) return null;
  const match = /^([A-Z]{4})(\d{2})$/.exec(code);
  if (match === null) return null;
  return match[2] === '00' ? (match[1] ?? null) : code;
}

/**
 * The seats of one Senate committee membership file
 * (`committee_membership/committees/committee_code`, `members/member/position` and each
 * `subcommittee`'s). The Senate's file names members by name and state; a `bioguide_id` or
 * `lis_member_id` element is read when a member carries one, and is otherwise null. A document
 * without `committee_membership/committees` or with a code that is not a thomas id throws
 * CongressCommitteesFormatError.
 */
export function parseSenateMembership(xml: string): SenateSeat[] {
  return readSenateFile(xml).seats.map(seatOnly);
}

function seatOnly(seat: SenateSeatRead): SenateSeat {
  return {
    thomasId: seat.thomasId,
    bioguide: seat.bioguide,
    lisId: seat.lisId,
    position: seat.position,
  };
}

/** A Senate seat as read, with the member's state and last name for the match; never written. */
export type SenateSeatRead = SenateSeat & {
  readonly state: string | null;
  readonly lastName: string | null;
};

function readSenateFile(xml: string): { lists: string[]; seats: SenateSeatRead[] } {
  const root = record(record(parseXml(xml))['committee_membership']);
  if (!('committees' in root)) {
    throw new CongressCommitteesFormatError('a Senate membership file has no committee');
  }
  const lists: string[] = [];
  const seats: SenateSeatRead[] = [];
  const read = (block: Record<string, unknown>): void => {
    const thomasId = senateThomasId(str(block['committee_code']));
    if (thomasId === null) {
      throw new CongressCommitteesFormatError(
        'a Senate membership file has a code that is not a thomas id',
      );
    }
    lists.push(thomasId);
    for (const rawMember of list(record(block['members'])['member'])) {
      const member = record(rawMember);
      const bioguide = str(member['bioguide_id']) ?? str(member['bioguide']);
      const lisId = str(member['lis_member_id']);
      const state = str(member['state']);
      seats.push({
        thomasId,
        bioguide: bioguide !== null && BIOGUIDE.test(bioguide) ? bioguide : null,
        lisId: lisId !== null && LIS.test(lisId) ? lisId : null,
        position: str(member['position']),
        state: state !== null && STATE.test(state) ? state : null,
        lastName: str(record(member['name'])['last']),
      });
    }
  };
  for (const rawCommittee of list(root['committees'])) {
    const committee = record(rawCommittee);
    read(committee);
    for (const sub of list(committee['subcommittee'])) {
      read(record(sub));
    }
  }
  return { lists, seats };
}

const CHAIR = new Set(['chair', 'chairman', 'chairwoman']);
const VICE_CHAIR = new Set(['vice chair', 'vice chairman', 'vice chairwoman']);

/**
 * The seat's role from its title (case-insensitive, trimmed): Chair, Chairman and Chairwoman are
 * `chair`; Vice Chair, Vice Chairman and Vice Chairwoman `vice_chair`; Ranking Member
 * `ranking_member`; Ex Officio `ex_officio`; no title `member`; any other title `other`. The title
 * as written is always kept.
 */
export function normaliseRole(title: string | null): {
  role: SeatRole;
  roleAsWritten: string | null;
} {
  const written = blank(title);
  if (written === null) {
    return { role: 'member', roleAsWritten: null };
  }
  const lower = written.toLowerCase().replace(/\s+/g, ' ');
  const role: SeatRole = CHAIR.has(lower)
    ? 'chair'
    : VICE_CHAIR.has(lower)
      ? 'vice_chair'
      : lower === 'ranking member'
        ? 'ranking_member'
        : lower === 'ex officio'
          ? 'ex_officio'
          : 'other';
  return { role, roleAsWritten: written };
}

export type CongressCommitteesLoad = {
  readonly committees: readonly CongressCommittee[];
  readonly seats: readonly CongressSeat[];
  readonly clerk: ClerkAssignments | { readonly refused: string };
  readonly senate: SenateMembership | { readonly refused: string };
  /** The edition read of each dataset, by dataset id (the source id). */
  readonly editions: Readonly<Partial<Record<SourceId, string>>>;
};

async function datasetText(
  ctx: RunContext,
  dataset: SourceId,
  file: string,
  url: string,
  adapter: boolean,
): Promise<string> {
  const key = await requireDatasetFile(ctx, {
    dataset,
    edition: ctx.today,
    file,
    url,
    ...(adapter
      ? {
          class: 'adapter' as const,
          maxBytes: dataset === 'house-clerk-members' ? CLERK_MAX_BYTES : SENATE_MAX_BYTES,
        }
      : {}),
  });
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null) {
    throw new DatasetFileMissingError(key);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/** The current senators of congress-legislators, by `lis_id` and by state and last name. */
export type SenatorIndex = {
  readonly byLis: ReadonlyMap<string, string>;
  /** `<state>|<last name>` to the bioguide id of every current senator with that key. */
  readonly byStateLast: ReadonlyMap<string, readonly string[]>;
};

function nameKey(state: string, lastName: string): string {
  return `${state}|${lastName.normalize('NFC').trim()}`;
}

/**
 * The index of the legislators file (08's CSV): every member's `lis_id`, and every current
 * senator (`type` `sen`) by state and last name. A column the file lacks leaves its map empty.
 */
export async function senatorIndex(text: string): Promise<SenatorIndex> {
  const byLis = new Map<string, string>();
  const byStateLast = new Map<string, string[]>();
  let columns: { bioguide: number; lis: number; type: number; state: number; last: number } | null =
    null;
  for await (const { record: row } of readDelimited(Readable.from([Buffer.from(text, 'utf8')]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (columns === null) {
      const header = row.map((name) => name.trim());
      columns = {
        bioguide: header.indexOf('bioguide_id'),
        lis: header.indexOf('lis_id'),
        type: header.indexOf('type'),
        state: header.indexOf('state'),
        last: header.indexOf('last_name'),
      };
      if (columns.bioguide < 0) break;
      continue;
    }
    const cell = (index: number): string => (index < 0 ? '' : (row[index] ?? '').trim());
    const bioguide = cell(columns.bioguide);
    if (!BIOGUIDE.test(bioguide)) continue;
    const lis = cell(columns.lis);
    if (LIS.test(lis)) byLis.set(lis, bioguide);
    const state = cell(columns.state);
    const last = cell(columns.last);
    if (cell(columns.type) === 'sen' && STATE.test(state) && last !== '') {
      const key = nameKey(state, last);
      byStateLast.set(key, [...(byStateLast.get(key) ?? []), bioguide]);
    }
  }
  return { byLis, byStateLast };
}

/**
 * The bioguide id of a Senate member the file names by state and last name only: an exact key
 * match against the current senators, given only when exactly one current senator of that state
 * has that last name. Otherwise null, and the seat stays unmatched and counted (D-944: never
 * matched by similarity).
 */
export function matchSenator(
  index: SenatorIndex,
  state: string | null,
  lastName: string | null,
): string | null {
  if (state === null || lastName === null) return null;
  const found = index.byStateLast.get(nameKey(state, lastName)) ?? [];
  return found.length === 1 ? (found[0] ?? null) : null;
}

/**
 * A Senate seat's bioguide id: its own, else the one congress-legislators maps its
 * `lis_member_id` to, else the exact state and last name match of matchSenator.
 */
export function resolveSenateSeat(seat: SenateSeatRead, index: SenatorIndex): SenateSeat {
  if (seat.bioguide !== null) return seatOnly(seat);
  const byLis = seat.lisId === null ? undefined : index.byLis.get(seat.lisId);
  return {
    ...seatOnly(seat),
    bioguide: byLis ?? matchSenator(index, seat.state, seat.lastName),
  };
}

/**
 * The current senators of the run's legislators file; with the file unavailable, an empty index,
 * so the Senate seats stay unmatched and counted and the run goes on.
 */
async function senatorsOf(ctx: RunContext): Promise<SenatorIndex> {
  try {
    return await senatorIndex((await loadLegislators(ctx)).text);
  } catch (error) {
    if (!(error instanceof DatasetUnavailableError)) throw error;
    ctx.log.warn('committees.senators_unavailable', { reason: error.reason });
    return { byLis: new Map(), byStateLast: new Map() };
  }
}

/**
 * The Senate's files of every Senate committee, one request each (class `adapter`). A committee
 * whose file the host answers with a page is `missing`; any other failure is a refusal of the host
 * and the Senate is not used at all in this run. A member who carries no bioguide id is given
 * the one resolveSenateSeat finds; a member it finds none for keeps a null bioguide id.
 */
async function loadSenate(
  ctx: RunContext,
  committees: readonly CongressCommittee[],
): Promise<SenateMembership | { refused: string }> {
  const lists: string[] = [];
  const missing: string[] = [];
  const seats: SenateSeatRead[] = [];
  const senate = committees
    .filter((c) => c.type === 'senate' && c.parentThomasId === null)
    .map((c) => c.thomasId)
    .sort(byteOrder);
  for (const thomasId of senate) {
    let text: string;
    try {
      text = await datasetText(
        ctx,
        'senate-committee-membership',
        senateMembershipFile(thomasId),
        senateMembershipUrl(thomasId),
        true,
      );
    } catch (error) {
      if (error instanceof DatasetUnavailableError && error.reason === 'needs_seed') {
        missing.push(thomasId);
        continue;
      }
      if (error instanceof DatasetUnavailableError) {
        ctx.log.warn('committees.senate_refused', { reason: error.reason });
        return { refused: SENATE_HOST };
      }
      throw error;
    }
    const file = readSenateFile(text);
    lists.push(...file.lists);
    seats.push(...file.seats);
  }
  let index: SenatorIndex | null = null;
  const resolved: SenateSeat[] = [];
  for (const seat of seats) {
    if (seat.bioguide === null) {
      index ??= await senatorsOf(ctx);
      resolved.push(resolveSenateSeat(seat, index));
    } else {
      resolved.push(seatOnly(seat));
    }
  }
  return { lists: [...new Set(lists)].sort(byteOrder), missing, seats: resolved };
}

const clerkRosterMemo = new WeakMap<
  object,
  Map<string, Promise<ClerkMemberRoster | { readonly refused: string }>>
>();

/**
 * Today's House seat roster from `MemberData.xml`, read through the shared `house-clerk-members`
 * dataset cache once per bucket and run id (no extra requests when committees already fetched it).
 * Returns `{ refused: 'clerk.house.gov' }` when the host is unavailable.
 */
export function loadClerkMemberRoster(
  ctx: RunContext,
): Promise<ClerkMemberRoster | { readonly refused: string }> {
  let runs = clerkRosterMemo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    clerkRosterMemo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = datasetText(
      ctx,
      'house-clerk-members',
      CLERK_MEMBERS_FILE,
      CLERK_MEMBERS_URL,
      true,
    )
      .then((xml) => parseClerkMemberRoster(xml))
      .catch((error: unknown): ClerkMemberRoster | { readonly refused: string } => {
        if (error instanceof DatasetUnavailableError) {
          ctx.log.warn('clerk.members_refused', { reason: error.reason });
          return { refused: CLERK_HOST };
        }
        throw error;
      });
    runs.set(ctx.runId, started);
    pending = started;
  }
  return pending;
}

/**
 * Today's committee files through the fetcher: the two congress-legislators files (class
 * `dataset`; either unavailable throws DatasetUnavailableError, so the scope keeps its last good
 * output), the Clerk's member list and the Senate's files (class `adapter`; a refused host is
 * `{ refused: <host> }` and its seats rest on congress-legislators alone).
 */
export async function loadCongressCommittees(ctx: RunContext): Promise<CongressCommitteesLoad> {
  const committees = parseCommittees(
    await datasetText(ctx, 'congress-committees', COMMITTEES_FILE, COMMITTEES_URL, false),
  );
  const seats = parseMembership(
    await datasetText(ctx, 'congress-committee-membership', MEMBERSHIP_FILE, MEMBERSHIP_URL, false),
  );
  const editions: Partial<Record<SourceId, string>> = {
    'congress-committees': ctx.today,
    'congress-committee-membership': ctx.today,
  };
  let clerk: ClerkAssignments | { refused: string };
  try {
    clerk = parseClerkAssignments(
      await datasetText(ctx, 'house-clerk-members', CLERK_MEMBERS_FILE, CLERK_MEMBERS_URL, true),
      committees,
    );
    editions['house-clerk-members'] = ctx.today;
    if (clerk.unknownCodes.length > 0) {
      ctx.log.warn('committees.clerk_unknown_codes', { codes: clerk.unknownCodes });
    }
  } catch (error) {
    if (!(error instanceof DatasetUnavailableError)) throw error;
    ctx.log.warn('committees.clerk_refused', { reason: error.reason });
    clerk = { refused: CLERK_HOST };
  }
  const senate = await loadSenate(ctx, committees);
  if (!('refused' in senate) && senate.lists.length > 0) {
    editions['senate-committee-membership'] = ctx.today;
  }
  return { committees, seats, clerk, senate, editions };
}
