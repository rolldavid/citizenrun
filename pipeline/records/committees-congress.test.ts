import { join } from 'node:path';
import { BCommitteeSeatSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  parseClerkAssignments,
  parseClerkMemberRoster,
  parseCommittees,
  parseMembership,
  parseSenateMembership,
} from '../sources/congress-committees.ts';
import type {
  ClerkAssignment,
  CongressCommittee,
  CongressSeat,
  SenateSeat,
} from '../sources/congress-committees.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { buildClerkHouseState, buildCongressCommittees } from './committees-congress.ts';
import type { CongressCommitteesInput } from './committees-congress.ts';

const NOW = '2026-12-13T06:43:00.000Z';
const SOURCE_URLS = {
  'congress-committees':
    'https://unitedstates.github.io/congress-legislators/committees-current.yaml',
  'congress-committee-membership':
    'https://unitedstates.github.io/congress-legislators/committee-membership-current.yaml',
  'house-clerk-members': 'https://clerk.house.gov/xml/lists/MemberData.xml',
  'senate-committee-membership': 'https://www.senate.gov/general/committee_membership/',
} as const;

// Hand-made inputs: fixture committee ids and fixture bioguide ids (Z prefix).
const HOUSE: CongressCommittee = {
  thomasId: 'HSZZ',
  parentThomasId: null,
  type: 'house',
  name: 'House Committee on Fixtures',
  url: 'https://fixtures.house.example/',
  houseCommitteeId: 'ZZ',
};
const HOUSE_SUB: CongressCommittee = {
  thomasId: 'HSZZ01',
  parentThomasId: 'HSZZ',
  type: 'house',
  name: 'Subcommittee on Samples',
  url: null,
  houseCommitteeId: null,
};
const SENATE: CongressCommittee = {
  thomasId: 'SSZZ',
  parentThomasId: null,
  type: 'senate',
  name: 'Senate Committee on Fixtures',
  url: 'http://fixtures.senate.example/',
  houseCommitteeId: null,
};
const JOINT: CongressCommittee = {
  thomasId: 'JSZZ',
  parentThomasId: null,
  type: 'joint',
  name: 'Joint Committee on Fixtures',
  url: null,
  houseCommitteeId: 'JZ',
};

function seat(thomasId: string, bioguide: string, extra: Partial<CongressSeat> = {}): CongressSeat {
  return { thomasId, bioguide, title: null, side: 'majority', rank: 1, ...extra };
}

function clerkSeat(
  thomasId: string,
  bioguide: string,
  extra: Partial<ClerkAssignment> = {},
): ClerkAssignment {
  return { thomasId, bioguide, rank: 1, leadership: null, ...extra };
}

function senateSeat(
  thomasId: string,
  bioguide: string | null,
  position: string | null,
): SenateSeat {
  return { thomasId, bioguide, lisId: null, position };
}

function input(over: Partial<CongressCommitteesInput>): CongressCommitteesInput {
  const people = new Set(
    ['Z000001', 'Z000002', 'Z000003', 'Z000004', 'Z000005', 'Z000006'].map((b) => `bioguide:${b}`),
  );
  return {
    committees: [HOUSE, HOUSE_SUB, SENATE, JOINT],
    seats: [],
    clerk: { assignments: [], members: ['Z000001', 'Z000002', 'Z000003'], unknownCodes: [] },
    senate: { refused: 'www.senate.gov' },
    people,
    now: NOW,
    sourceUrls: SOURCE_URLS,
    ...over,
  };
}

describe('buildCongressCommittees', () => {
  it('writes each committee with its key, chamber, parent and https page', () => {
    const out = buildCongressCommittees(input({}));
    expect(out.committees.map((c) => c.source_key)).toEqual([
      'congress-committee:HSZZ',
      'congress-committee:HSZZ01',
      'congress-committee:JSZZ',
      'congress-committee:SSZZ',
    ]);
    expect(out.committees[1]).toEqual({
      source_key: 'congress-committee:HSZZ01',
      scope: 'US',
      chamber: 'house',
      parent_key: 'congress-committee:HSZZ',
      classification: 'subcommittee',
      name: 'Subcommittee on Samples',
      url: null,
      source_url: SOURCE_URLS['congress-committees'],
      checked_at: NOW,
    });
    expect(out.committees[0]).toMatchObject({
      classification: 'committee',
      parent_key: null,
      url: 'https://fixtures.house.example/',
    });
    // A page the file gives over http is not kept.
    expect(out.committees[3]?.url).toBeNull();
    expect(out.report).toMatchObject({ committees: 3, subcommittees: 1 });
  });

  it('a seat both sources list has two source ids and conflict false', () => {
    const out = buildCongressCommittees(
      input({
        seats: [seat('HSZZ', 'Z000001', { title: 'Chairman', rank: 1 })],
        clerk: {
          assignments: [clerkSeat('HSZZ', 'Z000001', { leadership: 'Chair' })],
          members: ['Z000001'],
          unknownCodes: [],
        },
      }),
    );
    expect(out.seats).toEqual([
      {
        source_key: 'congress-committee:HSZZ|bioguide:Z000001',
        committee_key: 'congress-committee:HSZZ',
        person_key: 'bioguide:Z000001',
        role: 'chair',
        role_as_written: 'Chairman',
        side: 'majority',
        rank: 1,
        sources: ['congress-committee-membership', 'house-clerk-members'],
        conflict: false,
        checked_at: NOW,
      },
    ]);
    expect(out.conflicts).toEqual([]);
    expect(out.report.agreed).toBe(1);
    expect(BCommitteeSeatSchema.safeParse(out.seats[0]).success).toBe(true);
  });

  it('a seat only the Clerk lists is kept with conflict true and one source id', () => {
    const out = buildCongressCommittees(
      input({
        clerk: {
          assignments: [clerkSeat('HSZZ01', 'Z000002', { rank: 4, leadership: 'Chair' })],
          members: ['Z000002'],
          unknownCodes: [],
        },
      }),
    );
    expect(out.seats).toEqual([
      {
        source_key: 'congress-committee:HSZZ01|bioguide:Z000002',
        committee_key: 'congress-committee:HSZZ01',
        person_key: 'bioguide:Z000002',
        role: 'member',
        role_as_written: null,
        side: null,
        rank: 4,
        sources: ['house-clerk-members'],
        conflict: true,
        checked_at: NOW,
      },
    ]);
    expect(out.conflicts).toEqual([
      {
        committee_key: 'congress-committee:HSZZ01',
        person_key: 'bioguide:Z000002',
        kind: 'clerk_only',
        field: 'seat',
        source: 'house-clerk-members',
        congress_legislators: 'absent',
        other: 'listed',
      },
    ]);
    expect(out.report.conflicts.clerk_only).toBe(1);
    expect(out.report.agreed).toBe(0);
  });

  it('a seat the Clerk omits is kept with conflict true and queued', () => {
    const out = buildCongressCommittees(input({ seats: [seat('HSZZ', 'Z000003')] }));
    expect(out.seats).toHaveLength(1);
    expect(out.seats[0]).toMatchObject({
      sources: ['congress-committee-membership'],
      conflict: true,
    });
    expect(out.conflicts).toEqual([
      {
        committee_key: 'congress-committee:HSZZ',
        person_key: 'bioguide:Z000003',
        kind: 'clerk_omits',
        field: 'seat',
        source: 'house-clerk-members',
        congress_legislators: 'listed',
        other: 'absent',
      },
    ]);
  });

  it('a leadership difference marks conflict and records both titles', () => {
    const out = buildCongressCommittees(
      input({
        seats: [seat('HSZZ', 'Z000001', { title: 'Vice Chair', rank: 2 })],
        clerk: {
          assignments: [clerkSeat('HSZZ', 'Z000001', { leadership: 'Chairman' })],
          members: ['Z000001'],
          unknownCodes: [],
        },
      }),
    );
    expect(out.seats[0]).toMatchObject({
      role: 'vice_chair',
      role_as_written: 'Vice Chair',
      sources: ['congress-committee-membership', 'house-clerk-members'],
      conflict: true,
    });
    expect(out.conflicts).toEqual([
      {
        committee_key: 'congress-committee:HSZZ',
        person_key: 'bioguide:Z000001',
        kind: 'clerk_role',
        field: 'role',
        source: 'house-clerk-members',
        congress_legislators: 'Vice Chair',
        other: 'Chairman',
      },
    ]);
    expect(out.report.agreed).toBe(0);
  });

  it('a title the Clerk does not record (ranking member, ex officio) is no disagreement', () => {
    const out = buildCongressCommittees(
      input({
        seats: [
          seat('HSZZ', 'Z000001', { title: 'Ranking Member', side: 'minority' }),
          seat('HSZZ01', 'Z000001', { title: 'Ex Officio', side: 'minority' }),
        ],
        clerk: {
          assignments: [clerkSeat('HSZZ', 'Z000001'), clerkSeat('HSZZ01', 'Z000001')],
          members: ['Z000001'],
          unknownCodes: [],
        },
      }),
    );
    expect(out.conflicts).toEqual([]);
    expect(out.seats.map((s) => s.role)).toEqual(['ex_officio', 'ranking_member']);
    expect(out.report.agreed).toBe(2);
  });

  it('a member outside people is counted and has no seat', () => {
    const out = buildCongressCommittees(
      input({
        seats: [seat('HSZZ', 'Z000009'), seat('HSZZ', 'Z000001')],
        clerk: {
          assignments: [clerkSeat('HSZZ', 'Z000001'), clerkSeat('HSZZ', 'Z000008')],
          members: ['Z000001', 'Z000008', 'Z000009'],
          unknownCodes: [],
        },
      }),
    );
    expect(out.seats.map((s) => s.person_key)).toEqual(['bioguide:Z000001']);
    expect(out.report.people_missing).toBe(2);
    expect(out.conflicts).toEqual([]);
  });

  it('a seat under a committee the committees file does not have is counted', () => {
    const out = buildCongressCommittees(input({ seats: [seat('HSYY', 'Z000001')] }));
    expect(out.seats).toEqual([]);
    expect(out.report.committee_missing).toBe(1);
  });

  it('the Clerk checks a joint committee only for House members', () => {
    const out = buildCongressCommittees(
      input({
        seats: [
          seat('JSZZ', 'Z000001', { title: 'Chairman' }),
          seat('JSZZ', 'Z000005', { title: 'Vice Chairman' }),
        ],
        clerk: {
          assignments: [clerkSeat('JSZZ', 'Z000001', { leadership: 'Chairman' })],
          members: ['Z000001'],
          unknownCodes: [],
        },
      }),
    );
    expect(out.conflicts).toEqual([]);
    expect(out.seats.map((s) => [s.person_key, s.sources])).toEqual([
      ['bioguide:Z000001', ['congress-committee-membership', 'house-clerk-members']],
      ['bioguide:Z000005', ['congress-committee-membership']],
    ]);
  });

  it('with the Clerk refused, House seats rest on congress-legislators alone', () => {
    const out = buildCongressCommittees(
      input({ seats: [seat('HSZZ', 'Z000001')], clerk: { refused: 'clerk.house.gov' } }),
    );
    expect(out.seats[0]).toMatchObject({
      sources: ['congress-committee-membership'],
      conflict: false,
    });
    expect(out.report.clerk).toEqual({ answer: 'refused', unknown_codes: 0 });
  });

  it('a Senate seat both sources list carries both ids; a different position is a conflict', () => {
    const out = buildCongressCommittees(
      input({
        seats: [
          seat('SSZZ', 'Z000004', { title: 'Ranking Member', side: 'minority' }),
          seat('SSZZ', 'Z000005', { title: 'Chairman' }),
          seat('SSZZ', 'Z000006'),
        ],
        senate: {
          lists: ['SSZZ'],
          missing: [],
          seats: [
            senateSeat('SSZZ', 'Z000004', 'Ranking'),
            senateSeat('SSZZ', 'Z000005', 'Member'),
            senateSeat('SSZZ', 'Z000006', 'Member'),
          ],
        },
      }),
    );
    expect(out.seats.map((s) => [s.person_key, s.sources.length, s.conflict])).toEqual([
      ['bioguide:Z000004', 2, false],
      ['bioguide:Z000005', 2, true],
      ['bioguide:Z000006', 2, false],
    ]);
    expect(out.conflicts).toEqual([
      {
        committee_key: 'congress-committee:SSZZ',
        person_key: 'bioguide:Z000005',
        kind: 'senate_role',
        field: 'role',
        source: 'senate-committee-membership',
        congress_legislators: 'Chairman',
        other: 'Member',
      },
    ]);
    expect(out.report.agreed).toBe(2);
    expect(out.report.senate).toEqual({ answer: 'ok', lists: 1, missing_files: 0, unmatched: 0 });
  });

  it('a Senate list with an unmatched member raises no omission; a fully matched one does', () => {
    const seats = [seat('SSZZ', 'Z000004'), seat('SSZZ', 'Z000005')];
    const unmatched = buildCongressCommittees(
      input({
        seats,
        senate: {
          lists: ['SSZZ'],
          missing: [],
          seats: [senateSeat('SSZZ', 'Z000004', 'Member'), senateSeat('SSZZ', null, 'Member')],
        },
      }),
    );
    expect(unmatched.conflicts).toEqual([]);
    expect(unmatched.seats.map((s) => s.sources.length)).toEqual([2, 1]);
    expect(unmatched.report.senate.unmatched).toBe(1);

    const matched = buildCongressCommittees(
      input({
        seats,
        senate: { lists: ['SSZZ'], missing: [], seats: [senateSeat('SSZZ', 'Z000004', 'Member')] },
      }),
    );
    expect(matched.conflicts.map((c) => [c.person_key, c.kind])).toEqual([
      ['bioguide:Z000005', 'senate_omits'],
    ]);
  });

  it('a seat only the Senate lists is kept with conflict true and the Senate alone', () => {
    const out = buildCongressCommittees(
      input({
        senate: {
          lists: ['SSZZ'],
          missing: [],
          seats: [senateSeat('SSZZ', 'Z000006', 'Chairman')],
        },
      }),
    );
    expect(out.seats).toEqual([
      expect.objectContaining({
        person_key: 'bioguide:Z000006',
        role: 'member',
        rank: null,
        sources: ['senate-committee-membership'],
        conflict: true,
      }),
    ]);
    expect(out.report.conflicts.senate_only).toBe(1);
  });

  it('two runs over the same inputs give the same bytes', () => {
    const make = () =>
      input({
        seats: [
          seat('HSZZ', 'Z000003'),
          seat('HSZZ', 'Z000001', { title: 'Chair' }),
          seat('SSZZ', 'Z000004'),
        ],
        clerk: {
          assignments: [
            clerkSeat('HSZZ01', 'Z000002'),
            clerkSeat('HSZZ', 'Z000001', { leadership: 'Chair' }),
          ],
          members: ['Z000001', 'Z000002', 'Z000003'],
          unknownCodes: [],
        },
      });
    const first = JSON.stringify(buildCongressCommittees(make()));
    const reordered = make();
    const second = JSON.stringify(
      buildCongressCommittees({
        ...reordered,
        committees: [...reordered.committees].reverse(),
        seats: [...reordered.seats].reverse(),
      }),
    );
    expect(second).toBe(first);
    expect(JSON.stringify(buildCongressCommittees(make()))).toBe(first);
  });
});

describe('buildCongressCommittees over the saved files', () => {
  const DIR = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'congress-committees');
  const text = async (name: string) =>
    Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');

  it('agrees with the Clerk on the House seats and writes valid rows', async () => {
    const committees = parseCommittees(await text('committees-current-excerpt.yaml'));
    const seats = parseMembership(await text('committee-membership-current-excerpt.yaml'));
    const clerk = parseClerkAssignments(await text('MemberData-excerpt.xml'), committees);
    const senateSeats = parseSenateMembership(await text('committee_memberships_SSAF.xml'));
    const people = new Set(seats.map((s) => `bioguide:${s.bioguide}`));
    const out = buildCongressCommittees({
      committees,
      seats,
      clerk,
      senate: {
        lists: [...new Set(senateSeats.map((s) => s.thomasId))].sort(),
        missing: [],
        seats: senateSeats,
      },
      people,
      now: NOW,
      sourceUrls: SOURCE_URLS,
    });
    for (const row of out.seats) {
      expect(BCommitteeSeatSchema.safeParse(row).success).toBe(true);
    }
    const find = (thomasId: string, bioguide: string) =>
      out.seats.find((s) => s.source_key === `congress-committee:${thomasId}|bioguide:${bioguide}`);
    const both = ['congress-committee-membership', 'house-clerk-members'];
    expect(find('HSAG', 'T000467')).toMatchObject({
      role: 'chair',
      sources: both,
      conflict: false,
    });
    expect(find('HSAG', 'C001119')).toMatchObject({
      role: 'ranking_member',
      sources: both,
      conflict: false,
    });
    expect(find('HSAG15', 'M001212')).toMatchObject({
      role: 'vice_chair',
      sources: both,
      conflict: false,
    });
    expect(find('HLIG', 'C001087')).toMatchObject({
      role: 'chair',
      sources: both,
      conflict: false,
    });
    expect(find('JSEC', 'S001183')).toMatchObject({
      role: 'chair',
      sources: both,
      conflict: false,
    });
    // A senator on the joint committee is not the Clerk's to list.
    expect(find('JSEC', 'S001227')).toMatchObject({
      role: 'vice_chair',
      sources: ['congress-committee-membership'],
      conflict: false,
    });
    // The Senate's file names its members by no id: its seats rest on congress-legislators alone.
    expect(find('SSAF13', 'B001236')).toMatchObject({
      role: 'ex_officio',
      sources: ['congress-committee-membership'],
      conflict: false,
    });
    expect(out.report.senate.unmatched).toBe(senateSeats.length);
    expect(out.report.conflicts.senate_omits).toBe(0);
    expect(out.report.conflicts.clerk_role).toBe(0);
    expect(out.report.people_missing).toBe(0);
    expect(out.vacancies).toEqual([
      {
        stateDistrict: 'CA34',
        state: 'CA',
        districtCode: '34',
        predecessorBioguide: 'G000585',
        cause: 'resignation',
        vacatedOn: '2026-12-03',
        publishDate: '2026-12-03',
        congressNum: 119,
      },
    ]);
    expect(JSON.stringify(out.vacancies)).not.toContain('Gomez');
  });

  it('buildClerkHouseState enforces the Congress-number guard across the January 3 rollover', async () => {
    const roster119 = parseClerkMemberRoster(await text('MemberData-excerpt.xml'));
    const decState = buildClerkHouseState(roster119, '2026-12-25');
    expect(decState.accepted).toBe(true);
    expect(decState.expectedCongress).toBe(119);
    expect(decState.swornByBioguide.get('M001212')?.swornDate).toBe('2025-01-03');
    expect(decState.vacanciesByDistrict.get('CA34')).toMatchObject({
      predecessorBioguide: 'G000585',
      cause: 'resignation',
      vacatedOn: '2026-12-03',
    });
    expect(decState.vacanciesByPredecessor.get('G000585')?.stateDistrict).toBe('CA34');

    // On January 3, 2027 (120th Congress), a 119th Congress XML file is refused.
    const staleJan3 = buildClerkHouseState(roster119, '2027-01-03');
    expect(staleJan3.accepted).toBe(false);
    expect(staleJan3.reason).toBe('stale_congress');
    expect(staleJan3.expectedCongress).toBe(120);
    expect(staleJan3.fileCongress).toBe(119);
    expect(staleJan3.swornByBioguide.size).toBe(0);
    expect(staleJan3.vacanciesByDistrict.size).toBe(0);

    // Once the 120th Congress XML is published, January 3 sworn-in dates are accepted.
    const roster120 = parseClerkMemberRoster(
      '<MemberData publish-date="January 3, 2027">' +
        '<title-info><congress-num>120</congress-num></title-info>' +
        '<members><member><statedistrict>CO04</statedistrict>' +
        '<member-info><bioguideID>Z000404</bioguideID>' +
        '<sworn-date date="20270103">January 3, 2027</sworn-date></member-info>' +
        '</member></members></MemberData>',
    );
    const freshJan3 = buildClerkHouseState(roster120, '2027-01-03');
    expect(freshJan3.accepted).toBe(true);
    expect(freshJan3.swornByBioguide.get('Z000404')).toMatchObject({
      stateDistrict: 'CO04',
      swornDate: '2027-01-03',
      congressNum: 120,
    });
  });

  it('holds back House committee seats on and after January 3 until the 120th Congress Clerk file or newer membership file arrives while keeping Senate seats', async () => {
    const committees = parseCommittees(await text('committees-current-excerpt.yaml'));
    const seats = parseMembership(await text('committee-membership-current-excerpt.yaml'));
    const clerk119 = parseClerkAssignments(await text('MemberData-excerpt.xml'), committees);
    const senateSeats = parseSenateMembership(await text('committee_memberships_SSAF.xml'));
    const people = new Set(seats.map((s) => `bioguide:${s.bioguide}`));
    const senateInput = {
      lists: [...new Set(senateSeats.map((s) => s.thomasId))].sort(),
      missing: [],
      seats: senateSeats,
    };

    // On January 3, 2027 with the stale 119th Congress Clerk XML: House committee seats and House
    // members on joint committees are held back; Senate seats stay intact.
    const held = buildCongressCommittees({
      committees,
      seats,
      clerk: clerk119,
      senate: senateInput,
      people,
      now: '2027-01-03T09:41:00.000Z',
      sourceUrls: SOURCE_URLS,
    });
    expect(held.houseSeatsHeld).toMatchObject({
      reason: 'stale_congress',
      expectedCongress: 120,
      fileCongress: 119,
    });
    expect(held.houseSeatsHeld?.heldSeats).toBeGreaterThan(0);
    const byKey = new Map(held.committees.map((c) => [c.source_key, c]));
    // Zero House committee seats emitted.
    expect(held.seats.filter((s) => byKey.get(s.committee_key)?.chamber === 'house')).toEqual([]);
    // House member on the joint committee is held back; Senate member on the joint committee stays.
    expect(
      held.seats.find((s) => s.source_key === 'congress-committee:JSEC|bioguide:S001183'),
    ).toBeUndefined();
    expect(
      held.seats.find((s) => s.source_key === 'congress-committee:JSEC|bioguide:S001227'),
    ).toBeDefined();
    // Senate committee seats stay intact.
    expect(
      held.seats.find((s) => s.source_key === 'congress-committee:SSAF13|bioguide:B001236'),
    ).toBeDefined();
    // Stale 119th Congress vacancies are suppressed.
    expect(held.vacancies).toEqual([]);

    // Once the Clerk XML switches to the 120th Congress, House committee seats return.
    const freshClerk = buildCongressCommittees({
      committees,
      seats,
      clerk: { ...clerk119, congressNum: 120, publishDate: '2027-01-03' },
      senate: senateInput,
      people,
      now: '2027-01-03T09:41:00.000Z',
      sourceUrls: SOURCE_URLS,
    });
    expect(freshClerk.houseSeatsHeld).toBeNull();
    expect(
      freshClerk.seats.filter((s) => byKey.get(s.committee_key)?.chamber === 'house').length,
    ).toBeGreaterThan(0);

    // A membership file modified after January 3 also lifts the hold even if Clerk XML lags.
    const freshMembership = buildCongressCommittees({
      committees,
      seats,
      clerk: clerk119,
      senate: senateInput,
      people,
      now: '2027-01-05T09:41:00.000Z',
      sourceUrls: SOURCE_URLS,
      membershipModifiedOn: '2027-01-05',
    });
    expect(freshMembership.houseSeatsHeld).toBeNull();
    expect(
      freshMembership.seats.filter((s) => byKey.get(s.committee_key)?.chamber === 'house').length,
    ).toBeGreaterThan(0);

    // When the Clerk XML flips to the 120th Congress on Jan 4 with zero committee assignments yet,
    // House committee seats stay held until the Clerk lists 120th Congress assignments (or a fresh
    // membership file arrives), while Senate seats remain intact.
    const unassignedClerk = buildCongressCommittees({
      committees,
      seats,
      clerk: {
        ...clerk119,
        congressNum: 120,
        publishDate: '2027-01-04',
        assignments: [],
      },
      senate: senateInput,
      people,
      now: '2027-01-04T09:41:00.000Z',
      sourceUrls: SOURCE_URLS,
    });
    expect(unassignedClerk.houseSeatsHeld).toMatchObject({
      reason: 'unassigned_congress',
      expectedCongress: 120,
      fileCongress: 120,
    });
    expect(unassignedClerk.houseSeatsHeld?.heldSeats).toBeGreaterThan(0);
    expect(
      unassignedClerk.seats.filter((s) => byKey.get(s.committee_key)?.chamber === 'house'),
    ).toEqual([]);
    expect(
      unassignedClerk.seats.filter((s) => byKey.get(s.committee_key)?.chamber === 'senate').length,
    ).toBeGreaterThan(0);
  });
});
