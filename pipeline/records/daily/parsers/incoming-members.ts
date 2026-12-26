// Incoming legislative member rosters for the roll-call name index. When a new session convenes
// (such as January 2027), newly sworn-in members have no prior linked vote rows in the monthly
// Open States dump. These helpers turn official legislature member files or incoming member lists
// into `RosterMember` entries for `NameIndex` while discarding personal contact fields (street
// addresses, phones, emails) and failing closed without dropping existing members on read errors.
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
