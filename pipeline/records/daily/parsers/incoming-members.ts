// Incoming legislative member rosters for the roll-call name index. When a new session convenes
// (such as January 2027), newly sworn-in members have no prior linked vote rows in the monthly
// Open States dump. These helpers turn official legislature member files or incoming member lists
// into `RosterMember` entries for `NameIndex` while discarding personal contact fields (street
// addresses, phones, emails) and failing closed without dropping existing members on read errors.
import { load } from 'cheerio';
import { novemberElectionDay } from '@citizenrun/rules';
import type { StateCode } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import { appendAll } from '../../../lib/arrays.ts';
import type { RunContext } from '../../../lib/runner.ts';
import {
  OK_FILINGS_SOURCE_ID,
  OK_FILINGS_STATE,
  extractOkSenateUnopposed,
} from '../../../filings/adapters/ok-filings/adapter.ts';
import { newestArchivedSnapshot } from '../../../filings/raw-snapshot.ts';
import { NameIndex } from './common.ts';
import type { AliasEntry, DumpNameLink, RosterMember } from './common.ts';
import type { RawMembership } from '../../openstates-build.ts';
import { csvFields, squash, textLines } from './native/common.ts';

/** One legislator row read from an official state member list, with all contact PII discarded. */
export type IncomingMemberRecord = {
  readonly chamber: 'lower' | 'upper';
  readonly sourceId: string | null;
  readonly name: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
  readonly district: string | null;
  readonly party: string | null;
  readonly start: string | null;
  readonly end: string | null;
};

/** An existing person record keyed by chamber and district (or name) used to attach person ids. */
export type KnownSeatPerson = {
  readonly personId: string;
  readonly orgId: string;
  readonly name: string;
  readonly district?: string | null;
  readonly party?: string | null;
  readonly start?: string | null;
  readonly end?: string | null;
};

function stripBom(text: string): string {
  return text.startsWith('\ufeff') ? text.slice(1) : text;
}

function normaliseDistrict(value: string | null | undefined): string | null {
  const clean = squash(value ?? '').replace(/^district\s+/iu, '');
  return clean === '' ? null : clean;
}

function normaliseParty(value: string | null | undefined): string | null {
  const clean = squash(value ?? '');
  if (clean === '') return null;
  const upper = clean.toUpperCase();
  if (upper === 'D' || upper === 'DEM' || upper.startsWith('DEMOC')) return 'Democratic';
  if (upper === 'R' || upper === 'REP' || upper.startsWith('REPUB')) return 'Republican';
  if (upper === 'I' || upper === 'IND' || upper.startsWith('INDEP')) return 'Independent';
  return clean;
}

function foldForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .trim();
}

/**
 * Parses New Hampshire General Court's pipe-delimited `legislators.txt` into zero-PII incoming
 * member records. Columns in `legislators.txt`:
 * `0: id | 1: lastName | 2: firstName | 3: middleName | 4: chamber (h/s) | 5: employeeNo | ...`
 * Optional county/district and party columns are read when present; home addresses, phones, and
 * emails are never read or stored.
 */
export function parseNhIncomingLegislators(
  body: string,
  termStart: string,
): IncomingMemberRecord[] {
  const out: IncomingMemberRecord[] = [];
  for (const rawLine of textLines(stripBom(body))) {
    const parts = rawLine.split('|').map((part) => squash(part));
    if (parts.length < 6) continue;
    const id = parts[0] ?? '';
    const last = parts[1] ?? '';
    const first = parts[2] ?? '';
    const middle = parts[3] ?? '';
    const chamberCode = (parts[4] ?? '').toLowerCase();
    if (id === '' || last === '' || first === '' || /^legislator/iu.test(id)) continue;
    if (
      chamberCode !== 'h' &&
      chamberCode !== 's' &&
      chamberCode !== 'house' &&
      chamberCode !== 'senate'
    ) {
      continue;
    }
    const chamber: 'lower' | 'upper' = chamberCode.startsWith('s') ? 'upper' : 'lower';
    // Look for county/district (e.g. "Hillsborough 12" or "12") and party ("R"/"D"/"I") without
    // touching street address, city, zip, phone, or email columns.
    let district: string | null = null;
    let party: string | null = null;
    for (const field of parts.slice(6)) {
      if (field === '' || field.includes('@') || /\d{3}[-.)\s]\d{3}/.test(field)) continue;
      if (party === null && /^(?:R|D|I|U|Republican|Democratic|Independent)$/iu.test(field)) {
        party = normaliseParty(field);
        continue;
      }
      if (
        district === null &&
        (/^[A-Za-z]+(?:\s+[A-Za-z]+)?\s+\d{1,3}$/u.test(field) || /^\d{1,2}$/u.test(field))
      ) {
        district = normaliseDistrict(field);
      }
    }
    const fullName = middle !== '' ? `${first} ${middle} ${last}` : `${first} ${last}`;
    out.push({
      chamber,
      sourceId: id,
      name: squash(fullName),
      givenName: first,
      familyName: last,
      district,
      party,
      start: termStart,
      end: null,
    });
  }
  return out;
}

/**
 * Parses Virginia LIS `Members.csv` (`MBR_HOU`, `MBR_MBRNO`, `MBR_NAME`, optional `MBR_DISTNO`
 * and `MBR_PARTY`) into zero-PII incoming member records.
 */
export function parseVaIncomingMembers(body: string, termStart: string): IncomingMemberRecord[] {
  const lines = textLines(stripBom(body));
  if (lines.length < 2) return [];
  const header = csvFields(lines[0] ?? '').map((field) => field.trim().toUpperCase());
  const houseIdx = header.indexOf('MBR_HOU');
  const codeIdx = header.indexOf('MBR_MBRNO');
  const nameIdx = header.indexOf('MBR_NAME');
  if (houseIdx < 0 || codeIdx < 0 || nameIdx < 0) return [];
  const distIdx = header.findIndex((h) => h === 'MBR_DISTNO' || h === 'DISTRICT');
  const partyIdx = header.findIndex((h) => h === 'MBR_PARTY' || h === 'PARTY');
  const out: IncomingMemberRecord[] = [];
  for (const line of lines.slice(1)) {
    const fields = csvFields(line);
    const house = squash(fields[houseIdx] ?? '').toUpperCase();
    const code = squash(fields[codeIdx] ?? '');
    const rawName = squash(fields[nameIdx] ?? '');
    if (code === '' || rawName === '' || (house !== 'H' && house !== 'S')) continue;
    let givenName: string | null = null;
    let familyName: string | null = null;
    let displayName = rawName;
    if (rawName.includes(',')) {
      const [fam = '', rest = ''] = rawName.split(',', 2);
      familyName = squash(fam) || null;
      const firstTokens = squash(rest).split(/\s+/u).filter(Boolean);
      givenName = firstTokens[0] ?? null;
      displayName = squash(`${rest} ${fam}`);
    } else {
      const tokens = rawName.split(/\s+/u).filter(Boolean);
      givenName = tokens[0] ?? null;
      familyName = tokens.at(-1) ?? null;
    }
    out.push({
      chamber: house === 'S' ? 'upper' : 'lower',
      sourceId: code,
      name: displayName,
      givenName,
      familyName,
      district: distIdx >= 0 ? normaliseDistrict(fields[distIdx]) : null,
      party: partyIdx >= 0 ? normaliseParty(fields[partyIdx]) : null,
      start: termStart,
      end: null,
    });
  }
  return out;
}

export type BuildIncomingRosterInput = {
  /** Existing roster members that must never be dropped if the incoming read fails or is empty. */
  readonly existingRoster?: readonly RosterMember[];
  /** Known people (e.g. from Open States people files or state seat rosters) with person ids. */
  readonly knownPeople: readonly KnownSeatPerson[];
  /** Newly read incoming members; when null or empty, existing members are kept unchanged. */
  readonly incoming: readonly IncomingMemberRecord[] | null;
  /** Mapping from `'lower' | 'upper'` to the chamber organization id (`ocd-organization/...`). */
  readonly chamberOrgIds: Readonly<Partial<Record<'lower' | 'upper', string>>>;
  /**
   * When true, ends open-ended existing roster members whose `(orgId, district)` is replaced by a
   * different matched incoming person on `record.start` (setting `end` to the day before
   * `record.start`). Holdover members whose districts are absent from `incoming` and re-elected
   * incumbents (same `personId`) are never modified.
   */
  readonly replaceOutgoingByDistrict?: boolean;
};

export type BuildIncomingRosterResult = {
  readonly roster: readonly RosterMember[];
  readonly added: number;
  readonly replaced: number;
  readonly unmatchedIncoming: number;
};

function dayBeforeIso(isoDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate.trim());
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day) - 86_400_000;
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function normaliseDistrictKey(value: string | null | undefined): string | null {
  const clean = normaliseDistrict(value);
  if (clean === null) return null;
  const digits = /^0*(\d+)([A-Za-z]*)$/u.exec(clean);
  if (digits !== null) {
    return `${String(Number(digits[1]))}${(digits[2] ?? '').toLowerCase()}`;
  }
  return clean.toLowerCase();
}

/**
 * Merges newly read incoming legislative members with existing roster members and known person
 * ids. Never removes any existing member: if `incoming` is null or empty (e.g. a fetch failed),
 * returns `existingRoster` unchanged. When `replaceOutgoingByDistrict` is set, ends outgoing
 * members in replaced districts on the day before the incoming term starts while leaving holdover
 * seats and re-elected incumbents untouched.
 */
export function buildIncomingRoster(input: BuildIncomingRosterInput): BuildIncomingRosterResult {
  const existing = [...(input.existingRoster ?? [])];
  if (input.incoming === null || input.incoming.length === 0) {
    return { roster: existing, added: 0, replaced: 0, unmatchedIncoming: 0 };
  }

  const knownByOrgAndName = new Map<string, KnownSeatPerson[]>();
  const knownByOrgAndDistrict = new Map<string, KnownSeatPerson[]>();
  for (const person of input.knownPeople) {
    const nameKey = `${person.orgId}\u0000${foldForMatch(person.name)}`;
    const byName = knownByOrgAndName.get(nameKey) ?? [];
    byName.push(person);
    knownByOrgAndName.set(nameKey, byName);

    const distKeyPart = normaliseDistrictKey(person.district);
    if (distKeyPart !== null) {
      const distKey = `${person.orgId}\u0000${distKeyPart}`;
      const byDist = knownByOrgAndDistrict.get(distKey) ?? [];
      byDist.push(person);
      knownByOrgAndDistrict.set(distKey, byDist);
    }
  }

  const seenKeys = new Set(
    existing.map(
      (m) =>
        `${m.orgId ?? ''}\u0000${m.personId}\u0000${m.start ?? ''}\u0000${foldForMatch(m.name)}`,
    ),
  );
  const out = [...existing];
  let added = 0;
  let unmatchedIncoming = 0;
  const replacementsByOrgDistrict = new Map<
    string,
    { readonly incomingPersonId: string; readonly start: string }
  >();

  for (const record of input.incoming) {
    const orgId = input.chamberOrgIds[record.chamber];
    if (orgId === undefined || orgId === '') {
      unmatchedIncoming += 1;
      continue;
    }

    const recordDistKey = normaliseDistrictKey(record.district);
    let matched: KnownSeatPerson | null = null;
    const byName = knownByOrgAndName.get(`${orgId}\u0000${foldForMatch(record.name)}`) ?? [];
    if (byName.length === 1) {
      matched = byName[0] ?? null;
    } else if (byName.length > 1 && recordDistKey !== null) {
      const narrowed = byName.filter((p) => normaliseDistrictKey(p.district) === recordDistKey);
      if (narrowed.length === 1) matched = narrowed[0] ?? null;
    }

    if (matched === null && recordDistKey !== null) {
      const byDist = knownByOrgAndDistrict.get(`${orgId}\u0000${recordDistKey}`) ?? [];
      if (byDist.length === 1) {
        const candidate = byDist[0];
        const fam = foldForMatch(record.familyName ?? '');
        if (candidate !== undefined && (fam === '' || foldForMatch(candidate.name).includes(fam))) {
          matched = candidate;
        }
      }
    }

    if (matched === null) {
      unmatchedIncoming += 1;
      continue;
    }

    const start = record.start ?? matched.start ?? null;
    const end = record.end ?? matched.end ?? null;
    if (input.replaceOutgoingByDistrict === true && recordDistKey !== null && start !== null) {
      replacementsByOrgDistrict.set(`${orgId}\u0000${recordDistKey}`, {
        incomingPersonId: matched.personId,
        start,
      });
    }

    const dedupeKey = `${orgId}\u0000${matched.personId}\u0000${start ?? ''}\u0000${foldForMatch(record.name)}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    out.push({
      personId: matched.personId,
      orgId,
      name: record.name,
      givenName: record.givenName,
      familyName: record.familyName,
      otherNames: record.name === matched.name ? [] : [matched.name],
      district: record.district ?? matched.district ?? null,
      party: record.party ?? matched.party ?? null,
      start,
      end,
    });
    added += 1;
  }

  let replaced = 0;
  if (input.replaceOutgoingByDistrict === true && replacementsByOrgDistrict.size > 0) {
    for (let i = 0; i < existing.length; i += 1) {
      const member = out[i];
      if (member === undefined || member.orgId === undefined || member.orgId === null) continue;
      const distKeyPart = normaliseDistrictKey(member.district);
      if (distKeyPart === null) continue;
      const replacement = replacementsByOrgDistrict.get(`${member.orgId}\u0000${distKeyPart}`);
      if (replacement === undefined) continue;
      if (replacement.incomingPersonId === member.personId) continue;
      if (member.end !== null && member.end !== undefined && member.end < replacement.start) {
        continue;
      }
      const endDate = dayBeforeIso(replacement.start);
      if (endDate === null) continue;
      out[i] = { ...member, end: endDate };
      replaced += 1;
    }
  }

  return { roster: out, added, replaced, unmatchedIncoming };
}

/** Builds a `NameIndex` populated with dump links, aliases, memberships, and incoming roster members. */
export function createNameIndexWithIncoming(input: {
  readonly dumpLinks: readonly DumpNameLink[];
  readonly aliases: readonly AliasEntry[];
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  readonly roster: readonly RosterMember[];
}): NameIndex {
  return new NameIndex(input);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function stripLeadingZeros(value: string): string {
  const match = /^0*(\d+)([A-Za-z]*)$/u.exec(value.trim());
  if (match === null) return value.trim();
  return `${String(Number(match[1]))}${match[2] ?? ''}`;
}

/**
 * Normalizes Vermont legislative district spellings (including Chittenden Senate hyphenation
 * variants such as `Chittenden-Southeast` vs `Chittenden South East`) for reliable matching.
 */
export function foldVtDistrictName(raw: string): string {
  return squash(raw)
    .replace(/\s+district$/iu, '')
    .toLowerCase()
    .replace(/-/gu, ' ')
    .replace(/\b(north|south)\s+(east|west)\b/gu, '$1$2')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Parses South Dakota Legislature `/api/SessionMembers/Session/<id>` JSON into zero-PII incoming
 * member records. Discards home addresses, phones, emails, and photo fields on read.
 */
export function parseSdIncomingMembers(
  body: string,
  termStart = '2027-01-12',
): IncomingMemberRecord[] {
  let json: unknown;
  try {
    json = JSON.parse(stripBom(body)) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(json)) return [];
  const out: IncomingMemberRecord[] = [];
  for (const row of json) {
    if (!isObjectRecord(row)) continue;
    const inactive = squash(asText(row['InactiveDate']));
    if (inactive !== '') continue;
    const typeCode = squash(asText(row['MemberType'])).toUpperCase();
    const typeLong = squash(asText(row['MemberTypeLong'])).toLowerCase();
    let chamber: 'lower' | 'upper' | null = null;
    if (typeCode === 'H' || typeLong === 'representative') chamber = 'lower';
    else if (typeCode === 'S' || typeLong === 'senator') chamber = 'upper';
    if (chamber === null) continue;

    const first = squash(asText(row['FirstName']));
    const last = squash(asText(row['LastName']));
    const rawName = squash(asText(row['Name']));
    let displayName = '';
    if (first !== '' && last !== '') {
      displayName = `${first} ${last}`;
    } else if (rawName.includes(',')) {
      const [fam = '', rest = ''] = rawName.split(',', 2);
      displayName = squash(`${rest} ${fam}`);
    } else {
      displayName = rawName;
    }
    if (displayName === '') continue;

    const rawDistrict = normaliseDistrict(asText(row['District']));
    const district = rawDistrict !== null ? stripLeadingZeros(rawDistrict) : null;
    const partyRaw = squash(asText(row['PartyName'])) || squash(asText(row['Politics']));
    const personId = row['PersonId'];
    out.push({
      chamber,
      sourceId:
        typeof personId === 'number' || typeof personId === 'string' ? String(personId) : null,
      name: displayName,
      givenName: first || null,
      familyName: last || null,
      district,
      party: normaliseParty(partyRaw),
      start: termStart,
      end: null,
    });
  }
  return out;
}

/**
 * Parses Montana Legislature `/legislators/v1/legislators` JSON, keeping only terms belonging to
 * `legislatureOrdinal` (default `'70'` for the 2027-2028 session) whose end date has not already
 * passed on or before `termStart`. Discards email, phone, address, and room fields on read.
 */
export function parseMtIncomingMembers(
  body: string,
  legislatureOrdinal = '70',
  termStart = '2027-01-04',
): IncomingMemberRecord[] {
  let json: unknown;
  try {
    json = JSON.parse(stripBom(body)) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(json)) return [];
  const out: IncomingMemberRecord[] = [];
  for (const row of json) {
    if (!isObjectRecord(row)) continue;
    const terms = Array.isArray(row['legislativeTerms']) ? row['legislativeTerms'] : [];
    const matchedTerm = terms.find((t): t is Record<string, unknown> => {
      if (!isObjectRecord(t)) return false;
      const leg = isObjectRecord(t['legislature']) ? t['legislature'] : null;
      const ordinal = leg !== null ? squash(asText(leg['ordinals'] ?? leg['ordinal'])) : '';
      if (ordinal !== legislatureOrdinal) return false;
      const endDate = squash(asText(t['endDate']));
      if (endDate !== '' && endDate <= termStart) return false;
      return true;
    });
    if (matchedTerm === undefined) continue;

    const chamberRaw = squash(asText(matchedTerm['chamber'])).toUpperCase();
    const chamber: 'lower' | 'upper' | null =
      chamberRaw === 'HOUSE' ? 'lower' : chamberRaw === 'SENATE' ? 'upper' : null;
    if (chamber === null) continue;

    const first = squash(asText(row['firstName']));
    const middle = squash(asText(row['middleName']));
    const last = squash(asText(row['lastName']));
    const suffix = squash(asText(row['nameSuffix']));
    const display = squash(asText(row['displayName']));
    const built = [first, middle, last, suffix].filter((p) => p !== '').join(' ');
    const name = display !== '' ? display : squash(built);
    if (name === '') continue;

    const districtObj = isObjectRecord(matchedTerm['district']) ? matchedTerm['district'] : null;
    const rawDistNum = districtObj !== null ? asText(districtObj['number']) : '';
    const distNum = rawDistNum !== '' ? stripLeadingZeros(rawDistNum) : null;
    const partyObj = isObjectRecord(matchedTerm['politicalParty'])
      ? matchedTerm['politicalParty']
      : null;
    const partyRaw = partyObj !== null ? squash(asText(partyObj['name'] ?? partyObj['code'])) : '';
    const legObj = isObjectRecord(matchedTerm['legislature']) ? matchedTerm['legislature'] : null;
    const startRaw =
      legObj !== null && typeof legObj['startDate'] === 'string' && legObj['startDate'] !== ''
        ? legObj['startDate'].slice(0, 10)
        : termStart;
    const endRaw =
      typeof matchedTerm['endDate'] === 'string' && matchedTerm['endDate'] !== ''
        ? matchedTerm['endDate'].slice(0, 10)
        : null;
    const id = row['id'];

    out.push({
      chamber,
      sourceId: typeof id === 'number' || typeof id === 'string' ? String(id) : null,
      name,
      givenName: first !== '' ? first : null,
      familyName: last !== '' ? last : null,
      district: distNum,
      party: normaliseParty(partyRaw),
      start: startRaw,
      end: endRaw,
    });
  }
  return out;
}

/**
 * Parses Missouri House of Representatives `MemberGridCluster.aspx` HTML table (`#theTable`) into
 * zero-PII incoming member records. Discards home town, phone, and room columns on read.
 */
export function parseMoHouseIncomingMembers(
  html: string,
  termStart = '2027-01-06',
): IncomingMemberRecord[] {
  const $ = load(html);
  const out: IncomingMemberRecord[] = [];
  $('table#theTable tr').each((_, tr) => {
    const cells = $(tr).children('td');
    if (cells.length < 5) return;
    const last = squash($(cells[1]).text());
    const first = squash($(cells[2]).text());
    const districtRaw = squash($(cells[3]).text());
    const partyRaw = squash($(cells[4]).text());
    if (last === '' || first === '' || /^vacant$/iu.test(last) || /^vacant$/iu.test(first)) return;
    const district = districtRaw !== '' ? stripLeadingZeros(districtRaw) : null;
    if (district === null || !/^\d{1,3}$/u.test(district)) return;
    out.push({
      chamber: 'lower',
      sourceId: `mo-h-${district}`,
      name: squash(`${first} ${last}`),
      givenName: first,
      familyName: last,
      district,
      party: normaliseParty(partyRaw),
      start: termStart,
      end: null,
    });
  });
  return out;
}

/**
 * Parses Vermont General Assembly `/people/loadAll/<year>` JSON (`{ data: [...] }`) into zero-PII
 * incoming member records. Discards home/work/mailing addresses, phones, and emails on read.
 */
export function parseVtIncomingMembers(
  body: string,
  termStart = '2027-01-06',
): IncomingMemberRecord[] {
  let json: unknown;
  try {
    json = JSON.parse(stripBom(body)) as unknown;
  } catch {
    return [];
  }
  const rows = isObjectRecord(json) && Array.isArray(json['data']) ? json['data'] : null;
  if (rows === null) return [];
  const out: IncomingMemberRecord[] = [];
  for (const row of rows) {
    if (!isObjectRecord(row)) continue;
    const termReason = squash(asText(row['TerminationReason']));
    if (termReason !== '') continue;

    const title = squash(asText(row['Title'])).toLowerCase();
    const typeId = squash(asText(row['PersonTypeID'])).toUpperCase();
    let chamber: 'lower' | 'upper' | null = null;
    if (title === 'representative' || typeId === 'R' || typeId === 'H') chamber = 'lower';
    else if (title === 'senator' || typeId === 'S') chamber = 'upper';
    if (chamber === null) continue;

    const first = squash(asText(row['FirstName']));
    const mi = squash(asText(row['MI']));
    const last = squash(asText(row['LastName']));
    const suffix = squash(asText(row['NameSuffix']));
    const name = squash([first, mi, last, suffix].filter((part) => part !== '').join(' '));
    if (name === '' || last === '') continue;

    const rawDistrict = squash(asText(row['District'])).replace(/\s+district$/iu, '');
    const partyRaw = squash(asText(row['Party'])) || squash(asText(row['PartyID']));
    const personId = row['PersonID'];
    out.push({
      chamber,
      sourceId:
        typeof personId === 'number' || typeof personId === 'string'
          ? squash(String(personId)) || null
          : null,
      name,
      givenName: first || null,
      familyName: last,
      district: rawDistrict !== '' ? rawDistrict : null,
      party: normaliseParty(partyRaw),
      start: termStart,
      end: null,
    });
  }
  return out;
}

/**
 * Parses Washington State Legislature `SponsorService.asmx/GetSponsors` XML into zero-PII
 * incoming member records. Discards phone and email elements on read. House Position (1 vs 2) is
 * not printed by this endpoint, so House rows carry district only (suitable for roll-call matching
 * and never used alone to assign a numbered House position).
 */
export function parseWaIncomingSponsors(
  xml: string,
  termStart = '2027-01-11',
): IncomingMemberRecord[] {
  const $ = load(xml, { xmlMode: true });
  const out: IncomingMemberRecord[] = [];
  $('Member').each((_, el) => {
    const node = $(el);
    const agency = squash(node.children('Agency').first().text()).toLowerCase();
    let chamber: 'lower' | 'upper' | null = null;
    if (agency === 'house') chamber = 'lower';
    else if (agency === 'senate') chamber = 'upper';
    if (chamber === null) return;

    const id = squash(node.children('Id').first().text());
    const name = squash(node.children('Name').first().text());
    const first = squash(node.children('FirstName').first().text());
    const last = squash(node.children('LastName').first().text());
    const fullName = name !== '' ? name : squash(`${first} ${last}`);
    if (fullName === '') return;

    const rawDist = squash(node.children('District').first().text());
    const district = rawDist !== '' ? stripLeadingZeros(rawDist) : null;
    const partyRaw = squash(node.children('Party').first().text());

    out.push({
      chamber,
      sourceId: id !== '' ? id : null,
      name: fullName,
      givenName: first !== '' ? first : null,
      familyName: last !== '' ? last : null,
      district,
      party: normaliseParty(partyRaw),
      start: termStart,
      end: null,
    });
  });
  return out;
}

/**
 * Parses Wyoming Legislature `/LsoService/api/legislator/<year>/<H|S>` JSON into zero-PII
 * incoming member records. Discards addresses, phones, emails, photos, DOB, and family fields.
 */
export function parseWyIncomingLegislators(
  body: string,
  defaultChamber: 'lower' | 'upper',
  termStart = '2027-01-12',
): IncomingMemberRecord[] {
  let json: unknown;
  try {
    json = JSON.parse(stripBom(body)) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(json)) return [];
  const out: IncomingMemberRecord[] = [];
  for (const row of json) {
    if (!isObjectRecord(row)) continue;
    const deceased = squash(asText(row['deceased'])).toLowerCase();
    if (deceased === 'true' || deceased === 'y' || deceased === 'yes') continue;
    const status = squash(asText(row['legStatus'])).toUpperCase();
    if (status !== '' && status !== 'C') continue;

    const rawDist = squash(asText(row['district'] ?? row['currentDistrict']));
    let chamber: 'lower' | 'upper' = defaultChamber;
    let district: string | null = null;
    const distMatch = /^([HS])?0*(\d{1,3})$/iu.exec(rawDist);
    if (distMatch !== null) {
      if (distMatch[1]?.toUpperCase() === 'H') chamber = 'lower';
      else if (distMatch[1]?.toUpperCase() === 'S') chamber = 'upper';
      district = String(Number(distMatch[2]));
    } else if (rawDist !== '') {
      district = normaliseDistrict(rawDist);
    }

    const first = squash(asText(row['firstName']));
    const last = squash(asText(row['lastName']));
    const rawName = squash(asText(row['name']));
    const name = rawName !== '' ? rawName : squash(`${first} ${last}`);
    if (name === '') continue;

    const legId = row['legID'];
    out.push({
      chamber,
      sourceId: typeof legId === 'number' || typeof legId === 'string' ? String(legId) : null,
      name,
      givenName: first !== '' ? first : null,
      familyName: last !== '' ? last : null,
      district,
      party: normaliseParty(asText(row['party'])),
      start: termStart,
      end: null,
    });
  }
  return out;
}

const NV_MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseNvTermEnd(raw: string): string | null {
  const clean = squash(raw);
  if (clean === '') return null;
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(clean);
  if (iso !== null) return `${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`;
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(clean);
  if (slash !== null) {
    const mm = String(Number(slash[1])).padStart(2, '0');
    const dd = String(Number(slash[2])).padStart(2, '0');
    return `${slash[3] ?? ''}-${mm}-${dd}`;
  }
  const monthDayYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      clean,
    );
  if (monthDayYear !== null) {
    const month = NV_MONTHS[(monthDayYear[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      const mm = String(month).padStart(2, '0');
      const dd = String(Number(monthDayYear[2])).padStart(2, '0');
      return `${monthDayYear[3] ?? ''}-${mm}-${dd}`;
    }
  }
  // Nev. Const. art. 4, §§ 3-4: legislative terms run from the day next after the general election
  // through the general election day two or four years later.
  const novYear = /\b(?:nov(?:ember)?\.?\s+)?(20\d{2})\b/iu.exec(clean);
  if (novYear !== null) {
    const year = Number(novYear[1]);
    if (Number.isInteger(year) && year >= 2024 && year <= 2040) {
      return novemberElectionDay(year);
    }
  }
  return null;
}

function parseNvDisplayName(raw: string): {
  readonly name: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
} | null {
  const clean = squash(raw).replace(/^(?:assembly(?:woman|man|member)|senator)\s+/iu, '');
  if (clean === '' || /\bvacant\b/iu.test(clean)) return null;
  if (clean.includes(',')) {
    const [fam = '', rest = ''] = clean.split(',', 2);
    const family = squash(fam);
    const restClean = squash(rest);
    if (family === '' || restClean === '') return null;
    const first = restClean.split(/\s+/u)[0] ?? null;
    return {
      name: squash(`${restClean} ${family}`),
      givenName: first,
      familyName: family,
    };
  }
  const tokens = clean.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2) return null;
  return {
    name: clean,
    givenName: tokens[0] ?? null,
    familyName: tokens.at(-1) ?? null,
  };
}

/**
 * Parses Nevada Legislature `/App/Legislator/A/(Assembly|Senate)/84th2027` HTML pages into
 * zero-PII incoming member records with `district`, `name`, `party`, and `Term Ends` (`end`).
 * Discards email addresses, phone numbers, and street/mailing addresses on read.
 */
export function parseNvIncomingMembers(
  html: string,
  chamber: 'lower' | 'upper',
  termStart = '2026-11-04',
): IncomingMemberRecord[] {
  const $ = load(html);
  const out: IncomingMemberRecord[] = [];
  const seenDistricts = new Set<string>();
  const maxDistrict = chamber === 'upper' ? 21 : 42;

  const pushRecord = (input: {
    readonly rawName: string;
    readonly rawDistrict: string;
    readonly rawParty: string;
    readonly rawTermEnd: string;
    readonly sourceId: string | null;
  }): void => {
    const parsedName = parseNvDisplayName(input.rawName);
    if (parsedName === null) return;
    const distMatch = /(?:district\s*(?:no\.?|#)?\s*)?0*(\d{1,2})\b/iu.exec(input.rawDistrict);
    if (distMatch === null) return;
    const distNum = Number(distMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > maxDistrict) return;
    const district = String(distNum);
    if (seenDistricts.has(district)) return;
    seenDistricts.add(district);

    out.push({
      chamber,
      sourceId: input.sourceId ?? `nv-${chamber === 'upper' ? 's' : 'a'}-${district}`,
      name: parsedName.name,
      givenName: parsedName.givenName,
      familyName: parsedName.familyName,
      district,
      party: normaliseParty(input.rawParty),
      start: termStart,
      end: parseNvTermEnd(input.rawTermEnd),
    });
  };

  // Layout 1: member cards/blocks linking to /App/Legislator/A/(Assembly|Senate)/<session>/<id>
  $('a[href*="/App/Legislator/A/"]').each((_, anchor) => {
    const $anchor = $(anchor);
    const href = $anchor.attr('href') ?? '';
    const idMatch = /\/App\/Legislator\/A\/(?:Assembly|Senate)\/[^/]+\/(\d+)/iu.exec(href);
    const rawName = squash($anchor.text());
    if (rawName === '') return;

    // Walk up to the smallest container that holds District info (and Term Ends when present).
    let container = $anchor.parent();
    for (let depth = 0; depth < 5; depth += 1) {
      const text = squash(container.text());
      if (
        /\bdistrict\b/iu.test(text) &&
        container.find('a[href*="/App/Legislator/A/"]').length <= 2
      ) {
        break;
      }
      const next = container.parent();
      if (next.length === 0) break;
      container = next;
    }
    const blockText = squash(container.text());
    const distMatch = /\bdistrict\s*(?:no\.?|#)?\s*0*(\d{1,2})\b/iu.exec(blockText);
    if (distMatch === null) return;
    const partyMatch =
      /\bparty\s*[:-]?\s*(democrat(?:ic)?|republican|nonpartisan|independent)\b/iu.exec(
        blockText,
      ) ??
      /\b(democrat(?:ic)?|republican|nonpartisan|independent)\b/iu.exec(blockText) ??
      /\(([DRI])\)/u.exec(blockText);
    const termEndMatch =
      /\bterm\s+ends?\s*[:-]?\s*([A-Za-z0-9,/\s-]{4,24}?)(?=\s+(?:email|phone|telephone|address|office|room|county|district|party|biography|committee|$))/iu.exec(
        blockText,
      ) ?? /\bterm\s+ends?\s*[:-]?\s*([A-Za-z0-9,/\s-]{4,24})/iu.exec(blockText);

    pushRecord({
      rawName,
      rawDistrict: distMatch[1] ?? '',
      rawParty: partyMatch?.[1] ?? '',
      rawTermEnd: termEndMatch?.[1] ?? '',
      sourceId: idMatch?.[1] ?? null,
    });
  });

  if (out.length > 0) return out;

  // Layout 2: tabular directory listing (header row with Name, District, Party, Term Ends).
  $('table').each((_, table) => {
    const rows = $(table).find('tr');
    if (rows.length < 2) return;
    const headers = $(rows[0])
      .find('th, td')
      .toArray()
      .map((cell) => squash($(cell).text()).toLowerCase());
    const nameIdx = headers.findIndex((h) => h.includes('name') || h.includes('member'));
    const distIdx = headers.findIndex((h) => h.includes('district'));
    if (nameIdx < 0 || distIdx < 0) return;
    const partyIdx = headers.findIndex((h) => h.includes('party'));
    const termEndIdx = headers.findIndex((h) => h.includes('term end'));
    rows.slice(1).each((__, tr) => {
      const cells = $(tr).find('td');
      if (cells.length <= Math.max(nameIdx, distIdx)) return;
      const href = $(cells[nameIdx]).find('a').first().attr('href') ?? '';
      const idMatch = /\/(\d+)(?:\/)?$/u.exec(href);
      pushRecord({
        rawName: squash($(cells[nameIdx]).text()),
        rawDistrict: squash($(cells[distIdx]).text()),
        rawParty: partyIdx >= 0 ? squash($(cells[partyIdx]).text()) : '',
        rawTermEnd: termEndIdx >= 0 ? squash($(cells[termEndIdx]).text()) : '',
        sourceId: idMatch?.[1] ?? null,
      });
    });
  });

  return out;
}

export type SessionMemberEndpoint = {
  readonly url: string;
  readonly parse: (body: string) => IncomingMemberRecord[];
};

export type SessionMemberSourceSpec = {
  readonly state: StateCode;
  readonly termStart: string;
  /** Chambers whose incoming list omits numbered seat position (never placed onto numbered seats alone). */
  readonly positionUnknownChambers: readonly ('lower' | 'upper')[];
  readonly endpoints: readonly SessionMemberEndpoint[];
};

/** Official January 2027 incoming session member lists for legislatures opening 4–13 January. */
export const JAN_2027_SESSION_SOURCES: Readonly<
  Partial<Record<StateCode, SessionMemberSourceSpec>>
> = Object.freeze({
  NV: {
    state: 'NV',
    termStart: '2026-11-04',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://www.leg.state.nv.us/App/Legislator/A/Assembly/84th2027',
        parse: (body) => parseNvIncomingMembers(body, 'lower', '2026-11-04'),
      },
      {
        url: 'https://www.leg.state.nv.us/App/Legislator/A/Senate/84th2027',
        parse: (body) => parseNvIncomingMembers(body, 'upper', '2026-11-04'),
      },
    ],
  },
  OK: {
    state: 'OK',
    termStart: '2026-11-18',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://www.okhouse.gov/representatives',
        parse: (body) => parseOkHouseIncomingMembers(body, '2026-11-18'),
      },
    ],
  },
  SD: {
    state: 'SD',
    termStart: '2027-01-12',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://sdlegislature.gov/api/SessionMembers/Session/174',
        parse: (body) => parseSdIncomingMembers(body, '2027-01-12'),
      },
    ],
  },
  MT: {
    state: 'MT',
    termStart: '2027-01-04',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://api.legmt.gov/legislators/v1/legislators',
        parse: (body) => parseMtIncomingMembers(body, '70', '2027-01-04'),
      },
    ],
  },
  MO: {
    state: 'MO',
    termStart: '2027-01-06',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://house.mo.gov/MemberGridCluster.aspx?year=2027&code=R',
        parse: (body) => parseMoHouseIncomingMembers(body, '2027-01-06'),
      },
    ],
  },
  VT: {
    state: 'VT',
    termStart: '2027-01-06',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://legislature.vermont.gov/people/loadAll/2028',
        parse: (body) => parseVtIncomingMembers(body, '2027-01-06'),
      },
    ],
  },
  WA: {
    state: 'WA',
    termStart: '2027-01-11',
    // WA SponsorService omits House Position (1 vs 2) and can include departed members.
    positionUnknownChambers: ['lower'],
    endpoints: [
      {
        url: 'https://wslwebservices.leg.wa.gov/SponsorService.asmx/GetSponsors?biennium=2027-28',
        parse: (body) => parseWaIncomingSponsors(body, '2027-01-11'),
      },
    ],
  },
  WY: {
    state: 'WY',
    termStart: '2027-01-12',
    positionUnknownChambers: [],
    endpoints: [
      {
        url: 'https://web.wyoleg.gov/LsoService/api/legislator/2027/H',
        parse: (body) => parseWyIncomingLegislators(body, 'lower', '2027-01-12'),
      },
      {
        url: 'https://web.wyoleg.gov/LsoService/api/legislator/2027/S',
        parse: (body) => parseWyIncomingLegislators(body, 'upper', '2027-01-12'),
      },
    ],
  },
});

export type SeatPlacementGuardResult = {
  readonly placeable: readonly IncomingMemberRecord[];
  readonly skippedPositionUnknown: number;
  readonly skippedOverfullDistrict: number;
};

/**
 * Filters incoming session member records for safe seat placement: refuses chambers whose list
 * omits numbered seat positions (e.g. Washington House Position 1/2) and refuses any district
 * where the incoming list names more people than the district has seats (e.g. Washington
 * transition overlap districts).
 */
export function selectIncomingSeatHolders(
  state: StateCode,
  records: readonly IncomingMemberRecord[],
  seatsByChamberDistrict: ReadonlyMap<string, number>,
): SeatPlacementGuardResult {
  const spec = JAN_2027_SESSION_SOURCES[state];
  const positionUnknown = new Set<'lower' | 'upper'>(spec?.positionUnknownChambers ?? []);
  const keyOf = (chamber: 'lower' | 'upper', district: string): string =>
    state === 'VT'
      ? `${chamber}\u0000${foldVtDistrictName(district)}`
      : `${chamber}\u0000${stripLeadingZeros(district).toLowerCase()}`;

  const byKey = new Map<string, IncomingMemberRecord[]>();
  let skippedPositionUnknown = 0;
  for (const record of records) {
    if (positionUnknown.has(record.chamber)) {
      skippedPositionUnknown += 1;
      continue;
    }
    if (record.district === null || record.district === '') continue;
    const key = keyOf(record.chamber, record.district);
    const list = byKey.get(key) ?? [];
    list.push(record);
    byKey.set(key, list);
  }

  const placeable: IncomingMemberRecord[] = [];
  let skippedOverfullDistrict = 0;
  for (const [key, group] of byKey.entries()) {
    const seats = seatsByChamberDistrict.get(key);
    if (seats !== undefined && group.length > seats) {
      skippedOverfullDistrict += group.length;
      continue;
    }
    appendAll(placeable, group);
  }
  return { placeable, skippedPositionUnknown, skippedOverfullDistrict };
}

/** All states with an official January 2027 incoming session member loader. */
export const INCOMING_MEMBER_STATES: readonly StateCode[] = Object.freeze([
  'MO',
  'MT',
  'NV',
  'OK',
  'SD',
  'VT',
  'WA',
  'WI',
  'WY',
]);

/** True when `state` has an official incoming session member loader. */
export function hasIncomingSessionSource(state: string): boolean {
  return (INCOMING_MEMBER_STATES as readonly string[]).includes(state);
}

/**
 * Fetches and parses the official incoming session member list(s) for `state` via `ctx.fetcher`.
 * Fails closed: returns `null` when the state has no configured session source or any endpoint
 * fails or returns zero parsed members, so existing rosters are never cleared on error.
 */
export async function loadIncomingSessionMembers(
  ctx: Pick<RunContext, 'fetcher' | 'bucket' | 'log'> & { readonly today?: string },
  state: StateCode,
): Promise<readonly IncomingMemberRecord[] | null> {
  if (state === 'OK') {
    const today = ctx.today ?? new Date().toISOString().slice(0, 10);
    return loadOkIncomingMembers({ ...ctx, today });
  }
  if (state === 'WI') {
    const today = ctx.today ?? new Date().toISOString().slice(0, 10);
    return loadWiIncomingMembers({ ...ctx, today });
  }
  const spec = JAN_2027_SESSION_SOURCES[state];
  if (spec === undefined) return null;
  const collected: IncomingMemberRecord[] = [];
  for (let i = 0; i < spec.endpoints.length; i += 1) {
    const endpoint = spec.endpoints[i];
    if (endpoint === undefined) continue;
    try {
      const response = await ctx.fetcher.fetch({
        url: endpoint.url,
        class: 'api',
        state,
      });
      if (response.kind !== 'ok') {
        ctx.log.warn('records.incoming_session_fetch_failed', {
          state,
          endpointIndex: i,
          kind: response.kind,
        });
        return null;
      }
      const bytes = await ctx.bucket.getBytes(response.cacheKey);
      if (bytes === null) {
        ctx.log.warn('records.incoming_session_cache_missing', { state, endpointIndex: i });
        return null;
      }
      const body = new TextDecoder('utf-8').decode(bytes);
      const parsed = endpoint.parse(body);
      if (parsed.length === 0) {
        ctx.log.warn('records.incoming_session_empty', { state, endpointIndex: i });
        return null;
      }
      appendAll(collected, parsed);
    } catch (error) {
      ctx.log.warn('records.incoming_session_error', {
        state,
        endpointIndex: i,
        error: error instanceof Error ? error.name : String(error),
      });
      return null;
    }
  }
  return collected;
}

// --- Wisconsin Legislature incoming session members (January 4, 2027) ---------------------------

/** Statutory start date of the 2027–2028 Wisconsin legislative session (Wis. Stat. § 13.02(1)). */
export const WI_TERM_START_2027 = '2027-01-04';
export const WI_ASSEMBLY_SEATS = 99;
export const WI_SENATE_SEATS = 33;
export const WI_SENATE_ODD_SEATS = 17;
export const WI_SENATE_EVEN_SEATS = 16;

export const WI_ASSEMBLY_MEMBERS_URL_2027 =
  'https://docs.legis.wisconsin.gov/2027/legislators/assembly';
export const WI_SENATE_MEMBERS_URL_2027 =
  'https://docs.legis.wisconsin.gov/2027/legislators/senate';
export const WI_ASSEMBLY_JOURNAL_URL_2027 =
  'https://docs.legis.wisconsin.gov/2027/related/journals/assembly/20270104';
export const WI_SENATE_JOURNAL_URL_2027 =
  'https://docs.legis.wisconsin.gov/2027/related/journals/senate/20270104';

const WI_MIN_ASSEMBLY_COMPLETE = 85;
const WI_MIN_SENATE_COMPLETE = 14;
const WI_NAME_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;
const WI_VACANT_RE = /^(?:vacant|seat\s+vacant|open\s+seat)$/iu;

/** Official `docs.legis.wisconsin.gov` member directory URL for a legislative session and chamber. */
export function wiMembersUrl(sessionYear: number, chamber: 'lower' | 'upper'): string {
  const slug = chamber === 'upper' ? 'senate' : 'assembly';
  return `https://docs.legis.wisconsin.gov/${String(sessionYear)}/legislators/${slug}`;
}

/** Official `docs.legis.wisconsin.gov` first-day journal URL (HTML or PDF) for a session opening. */
export function wiFirstDayJournalUrl(
  sessionYear: number,
  chamber: 'lower' | 'upper',
  isoDate: string,
  format: 'html' | 'pdf' = 'html',
): string {
  const slug = chamber === 'upper' ? 'senate' : 'assembly';
  const yyyymmdd = isoDate.replace(/-/gu, '');
  const ext = format === 'pdf' ? '.pdf' : '';
  return `https://docs.legis.wisconsin.gov/${String(sessionYear)}/related/journals/${slug}/${yyyymmdd}${ext}`;
}

/**
 * Parity of Wisconsin Senate districts starting a new 4-year term in `sessionYear`
 * (Wis. Const. art. IV, § 5):
 * - Odd districts (1, 3, ..., 33; 17 seats) are elected in 2022, 2026, 2030 -> sessions 2023, 2027, 2031.
 * - Even districts (2, 4, ..., 32; 16 seats) are elected in 2024, 2028 -> sessions 2025, 2029.
 */
export function wiSenateNewTermParity(sessionYear: number): 'odd' | 'even' {
  return sessionYear % 4 === 3 ? 'odd' : 'even';
}

/**
 * True when `district` starts a new legislative term in `sessionYear`.
 * All 99 Assembly districts turn over every odd-numbered session; in the Senate, only the 17 odd
 * districts (2027, 2031) or 16 even districts (2025, 2029) turn over while the other half hold over.
 */
export function isWiNewTermDistrict(
  chamber: 'lower' | 'upper',
  district: number,
  sessionYear: number,
): boolean {
  if (!Number.isInteger(district) || district < 1) return false;
  if (chamber === 'lower') return district <= WI_ASSEMBLY_SEATS;
  if (district > WI_SENATE_SEATS) return false;
  const parity = wiSenateNewTermParity(sessionYear);
  return parity === 'odd' ? district % 2 === 1 : district % 2 === 0;
}

function parseWiFiledName(raw: string): {
  readonly name: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
} | null {
  const clean = squash(raw);
  if (clean === '' || WI_VACANT_RE.test(clean)) return null;
  if (!clean.includes(',')) {
    const tokens = clean.split(/\s+/u).filter(Boolean);
    return {
      name: clean,
      givenName: tokens[0] ?? null,
      familyName: tokens.at(-1) ?? null,
    };
  }
  const parts = clean
    .split(',')
    .map((p) => squash(p))
    .filter((p) => p !== '');
  if (parts.length < 2) return null;
  const family = parts[0] ?? '';
  let givenRest = '';
  let suffix = '';
  if (parts.length === 2) {
    givenRest = parts[1] ?? '';
  } else if (WI_NAME_SUFFIX_RE.test(parts[1] ?? '')) {
    suffix = parts[1] ?? '';
    givenRest = parts.slice(2).join(' ');
  } else if (WI_NAME_SUFFIX_RE.test(parts[parts.length - 1] ?? '')) {
    suffix = parts[parts.length - 1] ?? '';
    givenRest = parts.slice(1, -1).join(' ');
  } else {
    givenRest = parts.slice(1).join(' ');
  }
  const givenTokens = givenRest.split(/\s+/u).filter(Boolean);
  if (suffix === '' && givenTokens.length > 1 && WI_NAME_SUFFIX_RE.test(givenTokens.at(-1) ?? '')) {
    suffix = givenTokens.pop() ?? '';
  }
  const givenCore = givenTokens.join(' ');
  const fullName = squash([givenCore, family, suffix].filter(Boolean).join(' '));
  if (fullName === '' || WI_VACANT_RE.test(fullName)) return null;
  return {
    name: fullName,
    givenName: givenTokens[0] ?? null,
    familyName: family !== '' ? family : null,
  };
}

function parseWiDirectName(raw: string): {
  readonly name: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
} | null {
  const clean = squash(raw);
  if (clean === '' || WI_VACANT_RE.test(clean)) return null;
  const withoutSuffix = squash(clean.replace(/,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu, ''));
  const tokens = withoutSuffix.split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return null;
  return {
    name: clean,
    givenName: tokens[0] ?? null,
    familyName: tokens.at(-1) ?? null,
  };
}

export type ParseWiIncomingOptions = {
  /** Session year used to determine Wisconsin Senate odd/even term parity; defaults to year of `termStart`. */
  readonly sessionYear?: number;
  /**
   * When true (default), Senate parsing keeps only districts beginning a new 4-year term in
   * `sessionYear` (the 17 odd districts in 2027) so holdover Senators are not disturbed.
   * Set false to return all 33 Senate cards from the directory page.
   */
  readonly newTermsOnly?: boolean;
};

/**
 * Parses a Wisconsin Legislature HTML member directory page
 * (`docs.legis.wisconsin.gov/<year>/legislators/assembly` or `.../senate`) into zero-PII
 * `IncomingMemberRecord` rows.
 *
 * Reads ONLY the primary member identity span (name, party code, district number, and Details
 * numeric id). Never reads Capitol office, telephone, fax, email, voting_address, staff, or town
 * fields. By default (`newTermsOnly: true`), Senate parsing filters to the 17 odd districts (2027)
 * or 16 even districts (2025) turning over in that session so holdover Senators stay untouched.
 */
export function parseWiIncomingMembers(
  body: string,
  chamber: 'lower' | 'upper',
  termStart = WI_TERM_START_2027,
  opts?: ParseWiIncomingOptions,
): IncomingMemberRecord[] {
  const sessionYear = opts?.sessionYear ?? Number(termStart.slice(0, 4));
  const newTermsOnly = opts?.newTermsOnly ?? true;
  const maxDistrict = chamber === 'upper' ? WI_SENATE_SEATS : WI_ASSEMBLY_SEATS;
  const $ = load(stripBom(body));
  const byDistrict = new Map<number, IncomingMemberRecord>();

  $('div.rounded[id^="district"]').each((_, el) => {
    const card = $(el);
    const idAttr = card.attr('id') ?? '';
    const idMatch = /^district0*(\d+)$/iu.exec(idAttr.trim());
    if (idMatch === null) return;
    const districtNum = Number(idMatch[1]);
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > maxDistrict) return;
    if (newTermsOnly && !isWiNewTermDistrict(chamber, districtNum, sessionYear)) return;

    // Inspect ONLY the first direct `span.info` block (never .office/.telephone/.fax/.email/.voting_address/.staff).
    const firstInfo = card.children('span.info').first();
    if (firstInfo.length === 0) return;
    const headerSpan = firstInfo.children('span').first();
    if (headerSpan.length === 0) return;

    // The page places `<a id="A" />` before the first member of each letter; HTML5 parsing splits
    // that into an empty `<strong></strong>` before the real `<strong><a>Last, First</a></strong>`,
    // while leadership titles appear in a nested `<span><strong>Speaker</strong></span>`. Taking
    // the first non-empty direct child `strong` captures only the member's name cleanly.
    const rawName = headerSpan
      .children('strong')
      .map((__, node) => squash($(node).text()))
      .get()
      .find((text) => text !== '');
    if (rawName === undefined) return;
    const parsedName = parseWiFiledName(rawName);
    if (parsedName === null) return;

    // Extract only the party code before `-` inside `(R - City)`; never keep the city/town.
    const partyRaw = squash(headerSpan.children('small').first().text());
    const partyMatch = /^\(\s*([A-Za-z]+)(?:\s*[–—-]|(?:\s*\)))/u.exec(partyRaw);
    const party = partyMatch !== null ? normaliseParty(partyMatch[1]) : null;

    // Optional numeric member id from the `Details` link `/<year>/legislators/(assembly|senate)/<id>`.
    let sourceId: string | null = null;
    firstInfo.find('a[href]').each((__, a) => {
      if (sourceId !== null) return;
      const href = $(a).attr('href') ?? '';
      const m = /\/\d{4}\/legislators\/(?:assembly|senate)\/(\d+)\b/iu.exec(href);
      if (m?.[1] !== undefined) sourceId = m[1];
    });

    if (!byDistrict.has(districtNum)) {
      byDistrict.set(districtNum, {
        chamber,
        sourceId,
        name: parsedName.name,
        givenName: parsedName.givenName,
        familyName: parsedName.familyName,
        district: String(districtNum),
        party,
        start: termStart,
        end: null,
      });
    }
  });

  return [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, record]) => record);
}

/**
 * Extracts lines from a two-column Wisconsin Legislature first-day journal PDF (left column then
 * right column per page) with gap-aware spacing and baseline tolerance for ordinal superscripts.
 */
export async function extractWiJournalPdfText(bytes: Uint8Array, maxPages = 8): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const lines: string[] = [];
  const limit = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= limit; p += 1) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const midX = viewport.width / 2;
    const content = await page.getTextContent();
    for (const side of ['left', 'right'] as const) {
      const items: { x: number; y: number; w: number; s: string }[] = [];
      for (const item of content.items) {
        if (!('str' in item) || item.str.trim() === '') continue;
        const transform = item.transform as readonly number[];
        const x = transform[4] ?? 0;
        const y = transform[5] ?? 0;
        const w = 'width' in item && typeof item.width === 'number' ? item.width : 0;
        if ((side === 'left' && x < midX) || (side === 'right' && x >= midX)) {
          items.push({ x, y, w, s: item.str });
        }
      }
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const groups: { x: number; y: number; w: number; s: string }[][] = [];
      for (const item of items) {
        const last = groups.at(-1);
        const first = last?.[0];
        if (last !== undefined && first !== undefined && Math.abs(first.y - item.y) <= 5) {
          last.push(item);
        } else {
          groups.push([item]);
        }
      }
      for (const group of groups) {
        group.sort((a, b) => a.x - b.x);
        let text = '';
        for (let i = 0; i < group.length; i += 1) {
          const current = group[i];
          if (current === undefined) continue;
          if (i > 0) {
            const prev = group[i - 1];
            const gap = prev === undefined ? 0 : current.x - (prev.x + prev.w);
            if (gap > 1.5 && !text.endsWith(' ') && !current.s.startsWith(' ')) {
              text += ' ';
            }
          }
          text += current.s;
        }
        const clean = squash(text);
        if (clean !== '') lines.push(clean);
      }
    }
  }
  return lines.join('\n');
}

function journalBodyLines(body: string): string[] {
  const clean = stripBom(body);
  if (/<div\b[^>]*data-path=/iu.test(clean) || /<html\b|<body\b/iu.test(clean)) {
    const $ = load(clean);
    const pathDivs = $('div[data-path]');
    if (pathDivs.length > 0) {
      return pathDivs
        .map((_, el) => squash($(el).text()))
        .get()
        .filter((line) => line !== '');
    }
    return textLines($.text());
  }
  return textLines(clean);
}

/**
 * Parses a Wisconsin Legislature first-day opening journal (either HTML or text extracted from the
 * two-column PDF) into zero-PII `IncomingMemberRecord` rows as a fallback when the member directory
 * page is unavailable.
 *
 * - Assembly: reads `District Representative` rows (`1 Joel Kitchens – (R – Sturgeon Bay)`),
 *   stripping hometowns and `LEAVE OF ABSENCE` annotations.
 * - Senate: reads the `Statement of Canvass` certified rows (`1st District ...` / `2nd District ...`),
 *   stopping before senator introduction remarks and filtering by session parity when `newTermsOnly`
 *   is enabled.
 */
export function parseWiFirstDayJournal(
  body: string,
  chamber: 'lower' | 'upper',
  termStart = WI_TERM_START_2027,
  opts?: ParseWiIncomingOptions,
): IncomingMemberRecord[] {
  const sessionYear = opts?.sessionYear ?? Number(termStart.slice(0, 4));
  const newTermsOnly = opts?.newTermsOnly ?? true;
  const lines = journalBodyLines(body);
  const byDistrict = new Map<number, IncomingMemberRecord>();

  if (chamber === 'lower') {
    const rowRe =
      /^(\d{1,2})\s+(.+?)\s*[–—-]\s*\(\s*([DRI]|Dem\w*|Rep\w*|Ind\w*)\s*[–—-]\s*[^)]+\)/iu;
    for (const rawLine of lines) {
      const line = squash(rawLine);
      const match = rowRe.exec(line);
      if (match === null) continue;
      const districtNum = Number(match[1]);
      if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > WI_ASSEMBLY_SEATS) {
        continue;
      }
      const parsedName = parseWiDirectName(match[2] ?? '');
      if (parsedName === null) continue;
      if (!byDistrict.has(districtNum)) {
        byDistrict.set(districtNum, {
          chamber: 'lower',
          sourceId: null,
          name: parsedName.name,
          givenName: parsedName.givenName,
          familyName: parsedName.familyName,
          district: String(districtNum),
          party: normaliseParty(match[3]),
          start: termStart,
          end: null,
        });
      }
    }
  } else {
    let inCanvass = false;
    let sawHeader = false;
    const rowRe =
      /^(\d{1,2})(?:st|nd|rd|th)\s+District\s+(.+?)(?:\s*[–—-]\s*\(\s*([DRI]|Dem\w*|Rep\w*|Ind\w*)\s*(?:[–—-][^)]*)?\))?$/iu;
    for (const rawLine of lines) {
      const line = squash(rawLine);
      if (
        /^Statement\s+of\s+Canvass\b/iu.test(line) ||
        /^Senate\s+District\s+Elected\b/iu.test(line)
      ) {
        inCanvass = true;
        if (/^Senate\s+District\s+Elected\b/iu.test(line)) sawHeader = true;
        continue;
      }
      if (
        inCanvass &&
        (/^Done\s+in\s+the\s+City\s+of\b/iu.test(line) ||
          /^With\s+unanimous\s+consent\b/iu.test(line) ||
          /^_{5,}$/u.test(line))
      ) {
        if (byDistrict.size > 0 || sawHeader) break;
      }
      const match = rowRe.exec(line);
      if (match === null) continue;
      if (
        !inCanvass &&
        byDistrict.size === 0 &&
        !/^\d{1,2}(?:st|nd|rd|th)\s+District\s+[A-Z]/u.test(line)
      ) {
        continue;
      }
      const districtNum = Number(match[1]);
      if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > WI_SENATE_SEATS) {
        continue;
      }
      if (newTermsOnly && !isWiNewTermDistrict('upper', districtNum, sessionYear)) continue;
      const parsedName = parseWiDirectName(match[2] ?? '');
      if (parsedName === null) continue;
      if (!byDistrict.has(districtNum)) {
        byDistrict.set(districtNum, {
          chamber: 'upper',
          sourceId: null,
          name: parsedName.name,
          givenName: parsedName.givenName,
          familyName: parsedName.familyName,
          district: String(districtNum),
          party: match[3] !== undefined ? normaliseParty(match[3]) : null,
          start: termStart,
          end: null,
        });
      }
    }
  }

  return [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, record]) => record);
}

export type LoadWiIncomingOptions = {
  readonly sessionYear?: number;
  readonly termStart?: string;
  readonly today?: string;
  readonly allowBeforeTermStart?: boolean;
  readonly newTermsOnly?: boolean;
};

async function fetchWiBytes(
  ctx: Pick<RunContext, 'fetcher' | 'bucket' | 'log'>,
  url: string,
  source: string,
): Promise<Uint8Array | null> {
  try {
    const response = await ctx.fetcher.fetch({
      url,
      class: 'adapter',
      state: 'WI',
    });
    if (response.kind !== 'ok') {
      ctx.log.warn('records.wi_incoming_fetch_failed', { source, kind: response.kind });
      return null;
    }
    const bytes = await ctx.bucket.getBytes(response.cacheKey);
    if (bytes === null) {
      ctx.log.warn('records.wi_incoming_cache_missing', { source });
      return null;
    }
    return bytes;
  } catch (error) {
    ctx.log.warn('records.wi_incoming_fetch_error', {
      source,
      error: error instanceof Error ? error.name : String(error),
    });
    return null;
  }
}

/**
 * Loads incoming Wisconsin Legislature members on or after `termStart` (`2027-01-04`):
 * 99 Assembly seats + 17 odd-district Senate seats starting new terms (leaving the 16 even-district
 * holdover Senators untouched).
 *
 * Strategy:
 * 1. Before `termStart`, returns `null` without fetching (the 2027 pages answer 404 until opening day).
 * 2. Reads the official member directory pages first (`/2027/legislators/assembly` and `.../senate`).
 * 3. Falls back per chamber to the first-day opening journal (Assembly two-column PDF for all 99
 *    districts; Senate HTML Statement of Canvass, then PDF) if a member directory page fails or is
 *    incomplete.
 * 4. Fails closed to `null` if either chamber cannot reach its completeness floor so outgoing
 *    members are never replaced on a failed or truncated read.
 */
export async function loadWiIncomingMembers(
  ctx: Pick<RunContext, 'fetcher' | 'bucket' | 'log' | 'today'>,
  opts?: LoadWiIncomingOptions,
): Promise<readonly IncomingMemberRecord[] | null> {
  const termStart = opts?.termStart ?? WI_TERM_START_2027;
  const sessionYear = opts?.sessionYear ?? Number(termStart.slice(0, 4));
  const today = opts?.today ?? ctx.today;
  const newTermsOnly = opts?.newTermsOnly ?? true;
  if (opts?.allowBeforeTermStart !== true && today < termStart) {
    return null;
  }

  const decoder = new TextDecoder('utf-8');

  // Assembly: member list first, then two-column first-day journal PDF fallback.
  let assembly: IncomingMemberRecord[] = [];
  const asmHtmlBytes = await fetchWiBytes(
    ctx,
    wiMembersUrl(sessionYear, 'lower'),
    'assembly_members',
  );
  if (asmHtmlBytes !== null) {
    assembly = parseWiIncomingMembers(decoder.decode(asmHtmlBytes), 'lower', termStart, {
      sessionYear,
      newTermsOnly,
    });
  }
  if (assembly.length < WI_MIN_ASSEMBLY_COMPLETE) {
    const asmPdfBytes = await fetchWiBytes(
      ctx,
      wiFirstDayJournalUrl(sessionYear, 'lower', termStart, 'pdf'),
      'assembly_journal_pdf',
    );
    if (asmPdfBytes !== null) {
      try {
        const pdfText = await extractWiJournalPdfText(asmPdfBytes);
        const fromJournal = parseWiFirstDayJournal(pdfText, 'lower', termStart, {
          sessionYear,
          newTermsOnly,
        });
        if (fromJournal.length > assembly.length) assembly = fromJournal;
      } catch (error) {
        ctx.log.warn('records.wi_incoming_journal_pdf_error', {
          chamber: 'lower',
          error: error instanceof Error ? error.name : String(error),
        });
      }
    }
  }
  if (assembly.length < WI_MIN_ASSEMBLY_COMPLETE) {
    ctx.log.warn('records.wi_incoming_incomplete', {
      chamber: 'lower',
      count: assembly.length,
      minExpected: WI_MIN_ASSEMBLY_COMPLETE,
    });
    return null;
  }

  // Senate: member list first (filtered to new-term parity), then first-day journal HTML / PDF fallback.
  let senate: IncomingMemberRecord[] = [];
  const senHtmlBytes = await fetchWiBytes(
    ctx,
    wiMembersUrl(sessionYear, 'upper'),
    'senate_members',
  );
  if (senHtmlBytes !== null) {
    senate = parseWiIncomingMembers(decoder.decode(senHtmlBytes), 'upper', termStart, {
      sessionYear,
      newTermsOnly,
    });
  }
  if (senate.length < WI_MIN_SENATE_COMPLETE) {
    const senJournalHtmlBytes = await fetchWiBytes(
      ctx,
      wiFirstDayJournalUrl(sessionYear, 'upper', termStart, 'html'),
      'senate_journal_html',
    );
    if (senJournalHtmlBytes !== null) {
      const fromHtml = parseWiFirstDayJournal(
        decoder.decode(senJournalHtmlBytes),
        'upper',
        termStart,
        { sessionYear, newTermsOnly },
      );
      if (fromHtml.length > senate.length) senate = fromHtml;
    }
  }
  if (senate.length < WI_MIN_SENATE_COMPLETE) {
    const senJournalPdfBytes = await fetchWiBytes(
      ctx,
      wiFirstDayJournalUrl(sessionYear, 'upper', termStart, 'pdf'),
      'senate_journal_pdf',
    );
    if (senJournalPdfBytes !== null) {
      try {
        const pdfText = await extractWiJournalPdfText(senJournalPdfBytes);
        const fromPdf = parseWiFirstDayJournal(pdfText, 'upper', termStart, {
          sessionYear,
          newTermsOnly,
        });
        if (fromPdf.length > senate.length) senate = fromPdf;
      } catch (error) {
        ctx.log.warn('records.wi_incoming_journal_pdf_error', {
          chamber: 'upper',
          error: error instanceof Error ? error.name : String(error),
        });
      }
    }
  }
  if (senate.length < WI_MIN_SENATE_COMPLETE) {
    ctx.log.warn('records.wi_incoming_incomplete', {
      chamber: 'upper',
      count: senate.length,
      minExpected: WI_MIN_SENATE_COMPLETE,
    });
    return null;
  }

  return [...assembly, ...senate];
}

// --- Oklahoma Legislature incoming members (House roster + Senate sole filers) ----------------

/** Statutory start date for Oklahoma legislators elected in November 2026 (15th day after general election; Okla. Const. art. V, §§ 9A, 10A). */
export const OK_TERM_START_2026 = '2026-11-18';
export const OK_HOUSE_SEATS = 101;
export const OK_SENATE_SEATS = 48;
export const OK_HOUSE_MEMBERS_URL = 'https://www.okhouse.gov/representatives';

const OK_MIN_HOUSE_COMPLETE = 95;
const OK_SENATE_DISTRICT_RE = /(?:district|dist\.?)\s*(?:no\.?\s*|#\s*)?0?([1-9]\d?)\b/iu;

export type OkHouseIncomingMember = IncomingMemberRecord & {
  readonly portraitUrl: string | null;
};

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Parses the Oklahoma House of Representatives `/representatives` Next.js `__NEXT_DATA__` payload
 * (`props.pageProps.members.legislatureMembers`) into zero-PII incoming member records sorted by
 * district (`1..101`), keeping only id, name, district, party, and optional HTTPS portrait URL.
 */
export function parseOkHouseIncomingMembers(
  html: string,
  termStart = OK_TERM_START_2026,
): OkHouseIncomingMember[] {
  const $ = load(stripBom(html));
  const rawJson = $('script#__NEXT_DATA__').first().text().trim();
  if (rawJson === '') return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    return [];
  }
  if (!isObjectRecord(parsed)) return [];
  const props = isObjectRecord(parsed['props']) ? parsed['props'] : null;
  const pageProps =
    props !== null && isObjectRecord(props['pageProps']) ? props['pageProps'] : null;
  const membersWrap =
    pageProps !== null && isObjectRecord(pageProps['members']) ? pageProps['members'] : null;
  const list =
    membersWrap !== null && Array.isArray(membersWrap['legislatureMembers'])
      ? membersWrap['legislatureMembers']
      : null;
  if (list === null) return [];

  const byDistrict = new Map<number, OkHouseIncomingMember>();
  for (const item of list) {
    if (!isObjectRecord(item)) continue;
    const attrs = isObjectRecord(item['attributes']) ? item['attributes'] : item;

    const first = squash(asText(attrs['firstName']));
    const last = squash(asText(attrs['lastName']));
    const suffix = squash(asText(attrs['suffix']));
    if (first === '' || last === '') continue;
    if (/^vacant$/iu.test(first) || /^vacant$/iu.test(last)) continue;

    let districtNum: number | null = null;
    const distField = attrs['district'];
    if (typeof distField === 'number' || typeof distField === 'string') {
      const n = Number(String(distField).trim());
      if (Number.isInteger(n)) districtNum = n;
    } else if (isObjectRecord(distField)) {
      const distData = isObjectRecord(distField['data']) ? distField['data'] : null;
      const distAttrs =
        distData !== null && isObjectRecord(distData['attributes']) ? distData['attributes'] : null;
      const rawNum = distAttrs?.['number'];
      const n = typeof rawNum === 'number' ? rawNum : Number(asText(rawNum));
      if (Number.isInteger(n)) districtNum = n;
    }
    if (districtNum === null || districtNum < 1 || districtNum > OK_HOUSE_SEATS) continue;

    let partyRaw = '';
    const partyField = attrs['party'];
    if (typeof partyField === 'string') {
      partyRaw = squash(partyField);
    } else if (isObjectRecord(partyField)) {
      const partyData = isObjectRecord(partyField['data']) ? partyField['data'] : null;
      const partyAttrs =
        partyData !== null && isObjectRecord(partyData['attributes'])
          ? partyData['attributes']
          : null;
      partyRaw = squash(asText(partyAttrs?.['name']));
    }

    let portraitUrl: string | null = null;
    const portraitField = attrs['portrait'];
    if (typeof portraitField === 'string') {
      portraitUrl = safeHttpsUrl(portraitField);
    } else if (isObjectRecord(portraitField)) {
      const pData = isObjectRecord(portraitField['data']) ? portraitField['data'] : null;
      const pAttrs =
        pData !== null && isObjectRecord(pData['attributes']) ? pData['attributes'] : null;
      portraitUrl = safeHttpsUrl(pAttrs?.['url']);
    }

    const fullName = squash([first, last, suffix].filter((p) => p !== '').join(' '));
    const givenToken = first.split(/\s+/u)[0] ?? first;
    const rawId = item['id'];
    const sourceId =
      typeof rawId === 'number' || typeof rawId === 'string' ? squash(String(rawId)) || null : null;

    if (!byDistrict.has(districtNum)) {
      byDistrict.set(districtNum, {
        chamber: 'lower',
        sourceId,
        name: fullName,
        givenName: givenToken,
        familyName: last,
        district: String(districtNum),
        party: normaliseParty(partyRaw),
        start: termStart,
        end: null,
        portraitUrl,
      });
    }
  }

  return [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, record]) => record);
}

/**
 * Extracts sitting Oklahoma State Senate members settled as sole filers (`office_type = SEN`)
 * from the state candidate filing extract (including unexpired terms such as Senate District 17),
 * without requesting any blocked Senate website host.
 */
export function parseOkSenateSoleFilers(
  filingsRaw: Uint8Array,
  options: { readonly asOf: string; readonly termStart?: string },
): IncomingMemberRecord[] {
  const officials = extractOkSenateUnopposed(filingsRaw, { asOf: options.asOf });
  const byDistrict = new Map<number, IncomingMemberRecord>();

  for (const official of officials) {
    const descMatch = OK_SENATE_DISTRICT_RE.exec(official.officeDescription);
    const codeMatch = /^0?([1-9]\d?)$/u.exec(official.officeCode.trim());
    const rawDistrict = descMatch?.[1] ?? codeMatch?.[1];
    if (rawDistrict === undefined) continue;
    const districtNum = Number(rawDistrict);
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > OK_SENATE_SEATS) {
      continue;
    }

    const parsedName = parseWiFiledName(official.candidateName);
    if (parsedName === null) continue;

    if (!byDistrict.has(districtNum)) {
      byDistrict.set(districtNum, {
        chamber: 'upper',
        sourceId: `ok-sen-${String(districtNum)}`,
        name: parsedName.name,
        givenName: parsedName.givenName,
        familyName: parsedName.familyName,
        district: String(districtNum),
        party: null,
        start: options.termStart ?? official.expectedSeatingDate,
        end: null,
      });
    }
  }

  return [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, record]) => record);
}

/**
 * Loads Oklahoma incoming legislators: reads all 101 House members from `okhouse.gov/representatives`
 * (failing closed if the response is unavailable or incomplete) and appends any unopposed Senate
 * (`SEN`) sole filers from the newest archived `ok-filings` snapshot in `ctx.bucket`.
 * Never requests blocked Senate hosts.
 */
export async function loadOkIncomingMembers(
  ctx: Pick<RunContext, 'fetcher' | 'bucket' | 'log' | 'today'>,
  options?: { readonly termStart?: string; readonly filingsRaw?: Uint8Array },
): Promise<readonly IncomingMemberRecord[] | null> {
  const termStart = options?.termStart ?? OK_TERM_START_2026;
  let houseMembers: OkHouseIncomingMember[] = [];
  try {
    const response = await ctx.fetcher.fetch({
      url: OK_HOUSE_MEMBERS_URL,
      class: 'adapter',
      state: 'OK',
    });
    if (response.kind !== 'ok') {
      ctx.log.warn('records.ok_house_fetch_failed', { kind: response.kind });
      return null;
    }
    const bytes = await ctx.bucket.getBytes(response.cacheKey);
    if (bytes === null) {
      ctx.log.warn('records.ok_house_cache_missing', {});
      return null;
    }
    houseMembers = parseOkHouseIncomingMembers(new TextDecoder('utf-8').decode(bytes), termStart);
  } catch (error) {
    ctx.log.warn('records.ok_house_fetch_error', {
      error: error instanceof Error ? error.name : String(error),
    });
    return null;
  }

  if (houseMembers.length < OK_MIN_HOUSE_COMPLETE) {
    ctx.log.warn('records.ok_house_incomplete', {
      count: houseMembers.length,
      minExpected: OK_MIN_HOUSE_COMPLETE,
    });
    return null;
  }

  let senateMembers: IncomingMemberRecord[] = [];
  let filingsBytes = options?.filingsRaw ?? null;
  if (filingsBytes === null && typeof ctx.bucket.list === 'function') {
    const snapshot = await newestArchivedSnapshot(
      ctx.bucket,
      OK_FILINGS_STATE,
      OK_FILINGS_SOURCE_ID,
    );
    if (snapshot !== null) {
      filingsBytes = await ctx.bucket.getBytes(snapshot.bodyKey);
    }
  }
  if (filingsBytes !== null) {
    senateMembers = parseOkSenateSoleFilers(filingsBytes, { asOf: ctx.today, termStart });
  }

  return [...houseMembers, ...senateMembers];
}

const DAY_MS = 86_400_000;

function isoDayBefore(isoDate: string): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return isoDate;
  return new Date(ms - DAY_MS).toISOString().slice(0, 10);
}

export type SessionHandoverInput = {
  /** Existing memberships from the monthly dump, keyed by `ocd-person/...`. */
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  /** Existing roster profiles from the monthly dump. */
  readonly dumpRoster: readonly RosterMember[];
  /** Newly seated (and optionally departed-with-end) legislative members for the state. */
  readonly incomingRoster: readonly RosterMember[];
  /**
   * Chambers for which `incomingRoster` represents the complete active sitting cohort at
   * turnover: any dump-only member absent from `incomingRoster` gets open-ended memberships
   * capped the day before the chamber's turnover date.
   */
  readonly completeChambers?: ReadonlySet<string>;
  /** Turnover start date (`YYYY-MM-DD`) per chamber orgId (e.g. WA 2027-01-11, NC 2027-01-13). */
  readonly turnoverStartByOrg?: ReadonlyMap<string, string>;
};

export type SessionHandoverResult = {
  readonly memberships: Map<string, RawMembership[]>;
  readonly roster: RosterMember[];
  readonly handedOver: number;
  readonly cappedDeparted: number;
};

/**
 * Hands newly seated legislators to the own-site vote reader while capping open-ended dump
 * memberships of departed legislators at the day before turnover so new-session roll calls
 * link to incoming legislators rather than departed ones (even when surnames collide).
 */
export function applySessionHandover(input: SessionHandoverInput): SessionHandoverResult {
  const memberships = new Map<string, RawMembership[]>();
  for (const [personId, list] of input.memberships.entries()) {
    memberships.set(
      personId,
      list.map((m) => ({ ...m })),
    );
  }
  const dumpRoster = [...input.dumpRoster];
  if (input.incomingRoster.length === 0) {
    return { memberships, roster: dumpRoster, handedOver: 0, cappedDeparted: 0 };
  }

  // Track active incoming members, per-chamber turnover start, and district replacements.
  // A passed end date alone (e.g. during a 60-day turnover hold) never cuts a member off:
  // only cut a member off when another person holds the district or the member is absent from
  // a complete active chamber cohort.
  const activeByOrg = new Map<string, Set<string>>();
  const activeDistrictHolders = new Map<string, Set<string>>();
  const explicitEndByOrgPerson = new Map<string, string>();
  const turnoverByOrg = new Map<string, string>(input.turnoverStartByOrg ?? []);
  const incomingDistrictStart = new Map<string, { start: string; personIds: Set<string> }>();
  const dumpDistrictByPerson = new Map<string, string>();
  for (const member of dumpRoster) {
    const dist = normaliseDistrict(member.district);
    if (dist !== null) dumpDistrictByPerson.set(member.personId, dist.toLowerCase());
  }

  const membersWithEnd: RosterMember[] = [];
  for (const member of input.incomingRoster) {
    const orgId = member.orgId ?? '';
    if (orgId === '') continue;
    if (member.end !== undefined && member.end !== null && member.end !== '') {
      membersWithEnd.push(member);
      continue;
    }
    const active = activeByOrg.get(orgId) ?? new Set<string>();
    active.add(member.personId);
    activeByOrg.set(orgId, active);

    const dist = normaliseDistrict(member.district);
    if (dist !== null) {
      const distKey = `${orgId}\u0000${dist.toLowerCase()}`;
      const holders = activeDistrictHolders.get(distKey) ?? new Set<string>();
      holders.add(member.personId);
      activeDistrictHolders.set(distKey, holders);
    }

    const start = member.start ?? null;
    if (start !== null && /^\d{4}-\d{2}-\d{2}$/u.test(start)) {
      const existingStart = turnoverByOrg.get(orgId);
      if (existingStart === undefined || start > existingStart) {
        turnoverByOrg.set(orgId, start);
      }
      if (dist !== null) {
        const key = `${orgId}\u0000${dist.toLowerCase()}`;
        const slot = incomingDistrictStart.get(key) ?? { start, personIds: new Set<string>() };
        if (start < slot.start) slot.start = start;
        slot.personIds.add(member.personId);
        incomingDistrictStart.set(key, slot);
      }
    }
  }

  // Members carrying a passed end date are cut off only when another person actively holds their
  // district; otherwise they remain active holders (turnover hold).
  const retainedHeldMembers: RosterMember[] = [];
  for (const member of membersWithEnd) {
    const orgId = member.orgId ?? '';
    if (orgId === '') continue;
    const dist = normaliseDistrict(member.district);
    const activeInDistrict =
      dist === null ? undefined : activeDistrictHolders.get(`${orgId}\u0000${dist.toLowerCase()}`);
    const anotherHoldsDistrict =
      activeInDistrict !== undefined &&
      [...activeInDistrict].some((otherId) => otherId !== member.personId);
    if (
      anotherHoldsDistrict &&
      member.end !== undefined &&
      member.end !== null &&
      member.end !== ''
    ) {
      explicitEndByOrgPerson.set(`${orgId}\u0000${member.personId}`, member.end);
    } else {
      const active = activeByOrg.get(orgId) ?? new Set<string>();
      active.add(member.personId);
      activeByOrg.set(orgId, active);
      retainedHeldMembers.push({ ...member, end: null });
    }
  }

  let cappedDeparted = 0;
  for (const [personId, list] of memberships.entries()) {
    const dumpDist = dumpDistrictByPerson.get(personId);
    for (let i = 0; i < list.length; i += 1) {
      const m = list[i];
      if (m === undefined) continue;
      const orgId = m.orgId;
      // 1. Departed member explicitly replaced by another active holder of the district.
      const explicitEnd = explicitEndByOrgPerson.get(`${orgId}\u0000${personId}`);
      if (explicitEnd !== undefined && (m.end === null || m.end === '' || m.end > explicitEnd)) {
        list[i] = { ...m, end: explicitEnd };
        cappedDeparted += 1;
        continue;
      }
      if (m.end !== null && m.end !== '') continue;
      if (activeByOrg.get(orgId)?.has(personId) === true) continue;

      // 2. Complete chamber handover: dump-only member absent from active incoming chamber cohort.
      const turnoverStart = turnoverByOrg.get(orgId);
      if (input.completeChambers?.has(orgId) === true && turnoverStart !== undefined) {
        const cap = isoDayBefore(turnoverStart);
        if (m.start === null || m.start === '' || m.start <= cap) {
          list[i] = { ...m, end: cap };
          cappedDeparted += 1;
          continue;
        }
      }

      // 3. District-level replacement: a new legislator takes this chamber+district on `slot.start`.
      if (dumpDist !== undefined) {
        const slot = incomingDistrictStart.get(`${orgId}\u0000${dumpDist}`);
        if (slot !== undefined && !slot.personIds.has(personId)) {
          const cap = isoDayBefore(slot.start);
          if (m.start === null || m.start === '' || m.start <= cap) {
            list[i] = { ...m, end: cap };
            cappedDeparted += 1;
          }
        }
      }
    }
  }

  // Merge active incoming members (and held members not replaced by another person) into the roster.
  const roster = [...dumpRoster];
  let handedOver = 0;
  for (const member of input.incomingRoster) {
    if (member.end !== undefined && member.end !== null && member.end !== '') continue;
    roster.push(member);
    handedOver += 1;
  }
  for (const member of retainedHeldMembers) {
    roster.push(member);
    handedOver += 1;
  }

  return { memberships, roster, handedOver, cappedDeparted };
}
