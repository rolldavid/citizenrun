// Congress's committees and seats as records rows (PIPE-records-committees): each committee and
// subcommittee of congress-legislators, and each seat whose member is a person of the newest full
// bundle, with the House Clerk's and the Senate's lists as cross-checks. A seat both sources list
// carries both source ids; a seat or a leadership title only one lists is kept with `conflict`
// true and queued with both values; nothing is resolved (D-944). Rows and entries carry keys,
// titles and counts only, never a member's name.
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BCommitteeSeat } from '@citizenrun/shared';
import { committeeKey, committeeSeatKey } from '@citizenrun/shared/record';
import type {
  ClerkAssignment,
  ClerkAssignments,
  ClerkHouseSeat,
  ClerkMemberRoster,
  ClerkVacancyCause,
  CongressCommittee,
  CongressSeat,
  SeatRole,
  SenateMembership,
  SenateSeat,
  SourceId,
} from '../sources/congress-committees.ts';
import {
  CLERK_MEMBERS_URL,
  congressNumberOn,
  loadClerkMemberRoster,
  normaliseRole,
  parseClerkMemberRoster,
} from '../sources/congress-committees.ts';

export { CLERK_MEMBERS_URL, congressNumberOn, loadClerkMemberRoster, parseClerkMemberRoster };
export type { ClerkHouseSeat, ClerkMemberRoster, ClerkVacancyCause };

/** A vacant House seat extracted from the Clerk's `MemberData.xml` (no member names). */
export type ClerkHouseVacancy = {
  readonly stateDistrict: string;
  readonly state: string;
  readonly districtCode: string;
  readonly predecessorBioguide: string | null;
  readonly cause: ClerkVacancyCause | null;
  /** ISO date the seat became vacant (from `pred-vacate-date`, footnote, or publish date fallback). */
  readonly vacatedOn: string | null;
  readonly publishDate: string | null;
  readonly congressNum: number | null;
};

/** A seated House member's sworn-in date extracted from `MemberData.xml` (no member names). */
export type ClerkSwornMember = {
  readonly stateDistrict: string;
  readonly state: string;
  readonly districtCode: string;
  readonly bioguide: string;
  readonly swornDate: string;
  readonly electedDate: string | null;
  readonly publishDate: string | null;
  readonly congressNum: number | null;
};

/**
 * House seat state built from `MemberData.xml` for `today`: gated on matching the active
 * Congress number so a stale prior-Congress file is never applied on or after January 3.
 */
export type ClerkHouseState = {
  readonly accepted: boolean;
  readonly reason: 'ok' | 'missing_congress_num' | 'stale_congress';
  readonly expectedCongress: number;
  readonly fileCongress: number | null;
  readonly publishDate: string | null;
  readonly swornByBioguide: ReadonlyMap<string, ClerkSwornMember>;
  readonly vacanciesByDistrict: ReadonlyMap<string, ClerkHouseVacancy>;
  readonly vacanciesByPredecessor: ReadonlyMap<string, ClerkHouseVacancy>;
};

/**
 * Extracts House sworn-in dates and vacancies from a parsed `MemberData.xml` roster for `today`.
 * Rejects files whose `<congress-num>` does not match `congressNumberOn(today)` (protecting the
 * January 3 handover when all 441 seats roll into the new Congress). An empty `bioguideID` with
 * a vacancy note or vacate date produces a vacancy ending the predecessor on that date.
 */
export function buildClerkHouseState(roster: ClerkMemberRoster, today: string): ClerkHouseState {
  const expectedCongress = congressNumberOn(today);
  const swornByBioguide = new Map<string, ClerkSwornMember>();
  const vacanciesByDistrict = new Map<string, ClerkHouseVacancy>();
  const vacanciesByPredecessor = new Map<string, ClerkHouseVacancy>();

  if (roster.congressNum === null) {
    return {
      accepted: false,
      reason: 'missing_congress_num',
      expectedCongress,
      fileCongress: null,
      publishDate: roster.publishDate,
      swornByBioguide,
      vacanciesByDistrict,
      vacanciesByPredecessor,
    };
  }
  if (roster.congressNum !== expectedCongress) {
    return {
      accepted: false,
      reason: 'stale_congress',
      expectedCongress,
      fileCongress: roster.congressNum,
      publishDate: roster.publishDate,
      swornByBioguide,
      vacanciesByDistrict,
      vacanciesByPredecessor,
    };
  }

  for (const seat of roster.seats) {
    if (seat.vacant) {
      const effectiveVacatedOn =
        seat.vacatedOn ?? (seat.hasVacancyNote ? roster.publishDate : null);
      if (effectiveVacatedOn !== null && effectiveVacatedOn > today) {
        continue;
      }
      const vacancy: ClerkHouseVacancy = {
        stateDistrict: seat.stateDistrict,
        state: seat.state,
        districtCode: seat.districtCode,
        predecessorBioguide: seat.predecessorBioguide,
        cause: seat.vacancyCause,
        vacatedOn: effectiveVacatedOn,
        publishDate: roster.publishDate,
        congressNum: roster.congressNum,
      };
      vacanciesByDistrict.set(seat.stateDistrict, vacancy);
      if (seat.predecessorBioguide !== null) {
        vacanciesByPredecessor.set(seat.predecessorBioguide, vacancy);
      }
      continue;
    }
    if (seat.bioguide !== null && seat.swornDate !== null) {
      swornByBioguide.set(seat.bioguide, {
        stateDistrict: seat.stateDistrict,
        state: seat.state,
        districtCode: seat.districtCode,
        bioguide: seat.bioguide,
        swornDate: seat.swornDate,
        electedDate: seat.electedDate,
        publishDate: roster.publishDate,
        congressNum: roster.congressNum,
      });
    }
  }

  return {
    accepted: true,
    reason: 'ok',
    expectedCongress,
    fileCongress: roster.congressNum,
    publishDate: roster.publishDate,
    swornByBioguide,
    vacanciesByDistrict,
    vacanciesByPredecessor,
  };
}

/** One row of B-record_committees. */
export type CongressCommitteeRow = {
  readonly source_key: string;
  readonly scope: 'US';
  readonly chamber: 'house' | 'senate' | 'joint';
  readonly parent_key: string | null;
  readonly classification: 'committee' | 'subcommittee';
  readonly name: string;
  readonly url: string | null;
  readonly source_url: string;
  readonly checked_at: string;
};

export const COMMITTEE_CONFLICT_KINDS = [
  'clerk_only',
  'clerk_omits',
  'clerk_role',
  'senate_only',
  'senate_omits',
  'senate_role',
] as const;
export type CommitteeConflictKind = (typeof COMMITTEE_CONFLICT_KINDS)[number];

type CrossCheckSource = 'house-clerk-members' | 'senate-committee-membership';

/**
 * One disagreement of a cross-check source with congress-legislators: the field (`seat`: whether
 * the member sits on the committee, as `listed` or `absent`; `role`: the leadership title as each
 * source writes it, null for none) and both values.
 */
export type ConflictEntry = {
  readonly committee_key: string;
  readonly person_key: string;
  readonly kind: CommitteeConflictKind;
  readonly field: 'seat' | 'role';
  readonly source: CrossCheckSource;
  readonly congress_legislators: string | null;
  readonly other: string | null;
};

export type CongressCommitteeReport = {
  readonly committees: number;
  readonly subcommittees: number;
  readonly seats: number;
  /** Seats two sources list with no disagreement. */
  readonly agreed: number;
  readonly conflicts: Readonly<Record<CommitteeConflictKind, number>>;
  /** Seats whose member is not a person of the full bundle; no row is written. */
  readonly people_missing: number;
  /** Seats under a committee id the committees file does not have; no row is written. */
  readonly committee_missing: number;
  /** A member listed twice under one committee id by one source; the first is kept. */
  readonly duplicate_seats: number;
  readonly clerk: {
    readonly answer: 'ok' | 'refused';
    readonly unknown_codes: number;
  };
  readonly senate: {
    readonly answer: 'ok' | 'refused';
    readonly lists: number;
    readonly missing_files: number;
    /** Senate seats whose member no bioguide id, mapped lis id or single state and last name match names. */
    readonly unmatched: number;
  };
};

export type CongressCommitteesInput = {
  readonly committees: readonly CongressCommittee[];
  readonly seats: readonly CongressSeat[];
  readonly clerk: ClerkAssignments | { readonly refused: string };
  readonly senate: SenateMembership | { readonly refused: string };
  /** Every person key of the newest published full bundle. */
  readonly people: ReadonlySet<string>;
  /** The run's instant, `YYYY-MM-DDTHH:MM:SS.sssZ`. */
  readonly now: string;
  readonly sourceUrls: Readonly<Record<SourceId, string>>;
  /** Optional ISO date when `committee-membership-current.yaml` was modified, if known. */
  readonly membershipModifiedOn?: string | null;
};

/** Metadata reported when prior-Congress House committee seats are held back on/after Jan 3. */
export type HeldHouseCommitteeSeats = {
  readonly reason: 'stale_congress' | 'unassigned_congress';
  readonly expectedCongress: number;
  readonly fileCongress: number;
  readonly heldSeats: number;
};

export type CongressCommitteesOutput = {
  readonly committees: CongressCommitteeRow[];
  readonly seats: BCommitteeSeat[];
  readonly conflicts: ConflictEntry[];
  /** Vacant House seats reported in `MemberData.xml`, in `stateDistrict` order (no member names). */
  readonly vacancies: ClerkHouseVacancy[];
  /** Non-null when House committee seats were held back due to a stale prior-Congress Clerk file. */
  readonly houseSeatsHeld: HeldHouseCommitteeSeats | null;
  readonly report: CongressCommitteeReport;
};

const MEMBERSHIP: SourceId = 'congress-committee-membership';
const CLERK: CrossCheckSource = 'house-clerk-members';
const SENATE: CrossCheckSource = 'senate-committee-membership';

/** The roles the Clerk's `leadership` attribute records; it names no ranking member or ex officio seat. */
const CLERK_ROLES: ReadonlySet<SeatRole> = new Set(['chair', 'vice_chair']);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function seatId(thomasId: string, bioguide: string): string {
  return `${thomasId}|${bioguide}`;
}

/**
 * A Senate position as a role, for comparison only: the Senate writes `Ranking` for the ranking
 * member and `Member` for a member without a title.
 */
function senateRole(position: string | null): SeatRole {
  const lower = position?.trim().toLowerCase() ?? '';
  if (lower === '' || lower === 'member') return 'member';
  if (lower === 'ranking' || lower === 'ranking member') return 'ranking_member';
  return normaliseRole(position).role;
}

/** The first entry for each committee id and member, and the number of repeats dropped. */
function indexSeats<T extends { thomasId: string; bioguide: string }>(
  rows: readonly T[],
): { byId: Map<string, T>; repeats: number } {
  const byId = new Map<string, T>();
  let repeats = 0;
  for (const row of rows) {
    const id = seatId(row.thomasId, row.bioguide);
    if (byId.has(id)) {
      repeats += 1;
    } else {
      byId.set(id, row);
    }
  }
  return { byId, repeats };
}

/**
 * The committee rows, the seat rows, the conflict queue and the counts of one Congress run.
 * The Clerk's list checks House committees and the House members of joint committees; the
 * Senate's checks Senate committees. A cross-check source's omission of a seat is a conflict only
 * where that source holds the committee's list, and, for the Senate, only where every member of
 * that list was matched to a bioguide id. Rows and entries are in key order, so the same input
 * gives the same bytes.
 */
export function buildCongressCommittees(input: CongressCommitteesInput): CongressCommitteesOutput {
  const byThomas = new Map(input.committees.map((c) => [c.thomasId, c]));
  const committees: CongressCommitteeRow[] = input.committees.map((c) => ({
    source_key: committeeKey({ congressThomasId: c.thomasId }),
    scope: 'US',
    chamber: c.type,
    parent_key:
      c.parentThomasId === null ? null : committeeKey({ congressThomasId: c.parentThomasId }),
    classification: c.parentThomasId === null ? 'committee' : 'subcommittee',
    name: c.name,
    url: c.url !== null && SafeUrlSchema.safeParse(c.url).success ? c.url : null,
    source_url: input.sourceUrls['congress-committees'],
    checked_at: input.now,
  }));
  committees.sort((a, b) => byteOrder(a.source_key, b.source_key));

  const conflicts: ConflictEntry[] = [];
  const conflictCounts: Record<CommitteeConflictKind, number> = {
    clerk_only: 0,
    clerk_omits: 0,
    clerk_role: 0,
    senate_only: 0,
    senate_omits: 0,
    senate_role: 0,
  };
  const conflict = (entry: ConflictEntry): void => {
    conflicts.push(entry);
    conflictCounts[entry.kind] += 1;
  };

  const legislators = indexSeats(input.seats);
  const clerk =
    'refused' in input.clerk
      ? null
      : {
          ...indexSeats<ClerkAssignment>(input.clerk.assignments),
          members: new Set(input.clerk.members),
        };
  const senateSeats =
    'refused' in input.senate
      ? []
      : input.senate.seats.filter(
          (s): s is SenateSeat & { bioguide: string } => s.bioguide !== null,
        );
  const senate = 'refused' in input.senate ? null : indexSeats(senateSeats);
  // A Senate list with a member matched to no bioguide id cannot show that someone is absent.
  const senateComplete = new Set<string>();
  let senateUnmatched = 0;
  if (!('refused' in input.senate)) {
    const unmatchedLists = new Set<string>();
    for (const s of input.senate.seats) {
      if (s.bioguide === null) {
        senateUnmatched += 1;
        unmatchedLists.add(s.thomasId);
      }
    }
    for (const id of input.senate.lists) {
      if (!unmatchedLists.has(id)) senateComplete.add(id);
    }
  }
  const senateLists = 'refused' in input.senate ? new Set<string>() : new Set(input.senate.lists);

  const clerkInput = 'refused' in input.clerk ? null : input.clerk;
  const today = input.now.slice(0, 10);
  const clerkHouseState =
    clerkInput?.congressNum !== undefined && clerkInput.congressNum !== null
      ? buildClerkHouseState(
          {
            publishDate: clerkInput.publishDate ?? null,
            congressNum: clerkInput.congressNum,
            seats: clerkInput.seats ?? [],
          },
          today,
        )
      : null;
  const congressStartDate =
    clerkHouseState === null
      ? null
      : `${String(1789 + (clerkHouseState.expectedCongress - 1) * 2)}-01-03`;
  const membershipFreshForCongress =
    congressStartDate !== null &&
    input.membershipModifiedOn !== undefined &&
    input.membershipModifiedOn !== null &&
    input.membershipModifiedOn > congressStartDate;
  // Hold House committee seats when the Clerk file still names the prior Congress OR has rolled
  // to the new Congress without committee assignments yet (until either Clerk lists assignments
  // or the membership file is updated after Congress convenes).
  const holdReason: HeldHouseCommitteeSeats['reason'] | null =
    membershipFreshForCongress || clerkHouseState === null
      ? null
      : clerkHouseState.reason === 'stale_congress'
        ? 'stale_congress'
        : clerkHouseState.reason === 'ok' &&
            clerkInput !== null &&
            clerkInput.assignments.length === 0
          ? 'unassigned_congress'
          : null;
  const holdHouseSeats = holdReason !== null;

  /** Whether the Clerk's list speaks for this member on this committee. */
  const clerkCovers = (committee: CongressCommittee, bioguide: string): boolean =>
    clerk !== null &&
    (committee.type === 'house' || (committee.type === 'joint' && clerk.members.has(bioguide)));

  const ids = new Set<string>([
    ...legislators.byId.keys(),
    ...(clerk?.byId.keys() ?? []),
    ...(senate?.byId.keys() ?? []),
  ]);
  const seats: BCommitteeSeat[] = [];
  let peopleMissing = 0;
  let committeeMissing = 0;
  let agreed = 0;
  let heldHouseSeats = 0;
  for (const id of [...ids].sort(byteOrder)) {
    const [thomasId = '', bioguide = ''] = id.split('|');
    const committee = byThomas.get(thomasId);
    if (committee === undefined) {
      committeeMissing += 1;
      continue;
    }
    const personKey = `bioguide:${bioguide}`;
    if (!input.people.has(personKey)) {
      peopleMissing += 1;
      continue;
    }
    if (holdHouseSeats && clerkCovers(committee, bioguide)) {
      heldHouseSeats += 1;
      continue;
    }
    const key = committeeKey({ congressThomasId: thomasId });
    const listed = legislators.byId.get(id);
    const fromClerk = clerkCovers(committee, bioguide) ? clerk?.byId.get(id) : undefined;
    const fromSenate = committee.type === 'senate' ? senate?.byId.get(id) : undefined;
    const base = { committee_key: key, person_key: personKey };
    if (listed === undefined) {
      // Only a cross-check source lists the seat: written from it, as a member, with that source alone.
      const source = fromClerk !== undefined ? CLERK : SENATE;
      if (fromClerk === undefined && fromSenate === undefined) continue;
      conflict({
        ...base,
        kind: source === CLERK ? 'clerk_only' : 'senate_only',
        field: 'seat',
        source,
        congress_legislators: 'absent',
        other: 'listed',
      });
      seats.push({
        source_key: committeeSeatKey(key, personKey),
        committee_key: key,
        person_key: personKey,
        role: 'member',
        role_as_written: null,
        side: null,
        rank: source === CLERK ? (fromClerk?.rank ?? null) : null,
        sources: [source],
        conflict: true,
        checked_at: input.now,
      });
      continue;
    }
    const { role, roleAsWritten } = normaliseRole(listed.title);
    const sources: string[] = [MEMBERSHIP];
    let disagrees = false;
    if (clerkCovers(committee, bioguide)) {
      if (fromClerk === undefined) {
        disagrees = true;
        conflict({
          ...base,
          kind: 'clerk_omits',
          field: 'seat',
          source: CLERK,
          congress_legislators: 'listed',
          other: 'absent',
        });
      } else {
        sources.push(CLERK);
        const clerkRole = normaliseRole(fromClerk.leadership).role;
        if ((CLERK_ROLES.has(role) || CLERK_ROLES.has(clerkRole)) && clerkRole !== role) {
          disagrees = true;
          conflict({
            ...base,
            kind: 'clerk_role',
            field: 'role',
            source: CLERK,
            congress_legislators: roleAsWritten,
            other: fromClerk.leadership,
          });
        }
      }
    }
    if (committee.type === 'senate' && senate !== null) {
      if (fromSenate !== undefined) {
        sources.push(SENATE);
        if (senateRole(fromSenate.position) !== role) {
          disagrees = true;
          conflict({
            ...base,
            kind: 'senate_role',
            field: 'role',
            source: SENATE,
            congress_legislators: roleAsWritten,
            other: fromSenate.position,
          });
        }
      } else if (senateLists.has(thomasId) && senateComplete.has(thomasId)) {
        disagrees = true;
        conflict({
          ...base,
          kind: 'senate_omits',
          field: 'seat',
          source: SENATE,
          congress_legislators: 'listed',
          other: 'absent',
        });
      }
    }
    if (sources.length > 1 && !disagrees) agreed += 1;
    seats.push({
      source_key: committeeSeatKey(key, personKey),
      committee_key: key,
      person_key: personKey,
      role,
      role_as_written: roleAsWritten,
      side: listed.side,
      rank: listed.rank,
      sources,
      conflict: disagrees,
      checked_at: input.now,
    });
  }
  conflicts.sort(
    (a, b) =>
      byteOrder(a.committee_key, b.committee_key) ||
      byteOrder(a.person_key, b.person_key) ||
      byteOrder(a.kind, b.kind),
  );
  const subcommittees = input.committees.filter((c) => c.parentThomasId !== null).length;
  const clerkPublishDate = clerkInput?.publishDate ?? null;
  const clerkCongressNum = clerkInput?.congressNum ?? null;
  const vacancies: ClerkHouseVacancy[] =
    clerkHouseState?.reason === 'stale_congress' || clerkInput?.seats === undefined
      ? []
      : clerkInput.seats
          .filter((seat) => seat.vacant)
          .map((seat) => ({
            stateDistrict: seat.stateDistrict,
            state: seat.state,
            districtCode: seat.districtCode,
            predecessorBioguide: seat.predecessorBioguide,
            cause: seat.vacancyCause,
            vacatedOn: seat.vacatedOn ?? (seat.hasVacancyNote ? clerkPublishDate : null),
            publishDate: clerkPublishDate,
            congressNum: clerkCongressNum,
          }))
          .sort((a, b) => byteOrder(a.stateDistrict, b.stateDistrict));
  const houseSeatsHeld: HeldHouseCommitteeSeats | null =
    holdReason !== null && clerkHouseState !== null && clerkHouseState.fileCongress !== null
      ? {
          reason: holdReason,
          expectedCongress: clerkHouseState.expectedCongress,
          fileCongress: clerkHouseState.fileCongress,
          heldSeats: heldHouseSeats,
        }
      : null;
  return {
    committees,
    seats,
    conflicts,
    vacancies,
    houseSeatsHeld,
    report: {
      committees: input.committees.length - subcommittees,
      subcommittees,
      seats: seats.length,
      agreed,
      conflicts: conflictCounts,
      people_missing: peopleMissing,
      committee_missing: committeeMissing,
      duplicate_seats: legislators.repeats + (clerk?.repeats ?? 0) + (senate?.repeats ?? 0),
      clerk:
        'refused' in input.clerk
          ? { answer: 'refused', unknown_codes: 0 }
          : { answer: 'ok', unknown_codes: input.clerk.unknownCodes.length },
      senate:
        'refused' in input.senate
          ? { answer: 'refused', lists: 0, missing_files: 0, unmatched: 0 }
          : {
              answer: 'ok',
              lists: input.senate.lists.length,
              missing_files: input.senate.missing.length,
              unmatched: senateUnmatched,
            },
    },
  };
}
