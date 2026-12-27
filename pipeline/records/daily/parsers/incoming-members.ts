// Incoming legislative member rosters for the roll-call name index. When a new session convenes
// (such as January 2027), newly sworn-in members have no prior linked vote rows in the monthly
// Open States dump. These helpers turn official legislature member files or incoming member lists
// into `RosterMember` entries for `NameIndex` while discarding personal contact fields (street
// addresses, phones, emails) and failing closed without dropping existing members on read errors.
import { load } from 'cheerio';
import type { StateCode } from '@citizenrun/shared';
import { appendAll } from '../../../lib/arrays.ts';
import type { RunContext } from '../../../lib/runner.ts';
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
};

export type BuildIncomingRosterResult = {
  readonly roster: readonly RosterMember[];
  readonly added: number;
  readonly unmatchedIncoming: number;
};

/**
 * Merges newly read incoming legislative members with existing roster members and known person
 * ids. Never removes or ends any existing member: if `incoming` is null or empty (e.g. a fetch
 * failed), returns `existingRoster` unchanged.
 */
export function buildIncomingRoster(input: BuildIncomingRosterInput): BuildIncomingRosterResult {
  const existing = [...(input.existingRoster ?? [])];
  if (input.incoming === null || input.incoming.length === 0) {
    return { roster: existing, added: 0, unmatchedIncoming: 0 };
  }

  const knownByOrgAndName = new Map<string, KnownSeatPerson[]>();
  const knownByOrgAndDistrict = new Map<string, KnownSeatPerson[]>();
  for (const person of input.knownPeople) {
    const nameKey = `${person.orgId}\u0000${foldForMatch(person.name)}`;
    const byName = knownByOrgAndName.get(nameKey) ?? [];
    byName.push(person);
    knownByOrgAndName.set(nameKey, byName);

    const dist = normaliseDistrict(person.district);
    if (dist !== null) {
      const distKey = `${person.orgId}\u0000${dist.toLowerCase()}`;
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

  for (const record of input.incoming) {
    const orgId = input.chamberOrgIds[record.chamber];
    if (orgId === undefined || orgId === '') {
      unmatchedIncoming += 1;
      continue;
    }

    let matched: KnownSeatPerson | null = null;
    const byName = knownByOrgAndName.get(`${orgId}\u0000${foldForMatch(record.name)}`) ?? [];
    if (byName.length === 1) {
      matched = byName[0] ?? null;
    } else if (byName.length > 1 && record.district !== null) {
      const dist = record.district.toLowerCase();
      const narrowed = byName.filter(
        (p) => (normaliseDistrict(p.district) ?? '').toLowerCase() === dist,
      );
      if (narrowed.length === 1) matched = narrowed[0] ?? null;
    }

    if (matched === null && record.district !== null) {
      const byDist =
        knownByOrgAndDistrict.get(`${orgId}\u0000${record.district.toLowerCase()}`) ?? [];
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

  return { roster: out, added, unmatchedIncoming };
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

/**
 * Fetches and parses the official incoming session member list(s) for `state` via `ctx.fetcher`.
 * Fails closed: returns `null` when the state has no configured session source or any endpoint
 * fails or returns zero parsed members, so existing rosters are never cleared on error.
 */
export async function loadIncomingSessionMembers(
  ctx: Pick<RunContext, 'fetcher' | 'bucket' | 'log'>,
  state: StateCode,
): Promise<readonly IncomingMemberRecord[] | null> {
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
