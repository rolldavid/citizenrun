import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../testing/saved-sample.ts';
import { LEGISLATORS_URL } from './congress.ts';
import {
  CLERK_MEMBERS_URL,
  COMMITTEES_URL,
  CongressCommitteesFormatError,
  MEMBERSHIP_URL,
  congressNumberOn,
  loadClerkMemberRoster,
  loadCongressCommittees,
  matchSenator,
  normaliseRole,
  parseClerkAssignments,
  parseClerkMemberRoster,
  parseCommittees,
  parseMembership,
  parseSenateMembership,
  resolveSenateSeat,
  senateMembershipUrl,
  senatorIndex,
} from './congress-committees.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'congress-committees');

async function saved(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

const committeesText = () => saved('committees-current-excerpt.yaml');
const membershipText = () => saved('committee-membership-current-excerpt.yaml');
const clerkText = () => saved('MemberData-excerpt.xml');
const senateText = () => saved('committee_memberships_SSAF.xml');

describe('parseCommittees', () => {
  it('parses the saved file to its committees, each followed by its subcommittees', async () => {
    const committees = parseCommittees(await committeesText());
    expect(committees).toHaveLength(21);
    expect(committees.filter((c) => c.parentThomasId === null).map((c) => c.thomasId)).toEqual([
      'HSAG',
      'HLIG',
      'JSEC',
      'SSAF',
    ]);
    expect(committees[0]).toEqual({
      thomasId: 'HSAG',
      parentThomasId: null,
      type: 'house',
      name: 'House Committee on Agriculture',
      url: 'https://agriculture.house.gov/',
      houseCommitteeId: 'AG',
    });
    const joint = committees.find((c) => c.thomasId === 'JSEC');
    expect(joint).toMatchObject({
      type: 'joint',
      houseCommitteeId: 'EC',
      url: 'http://www.jec.senate.gov/',
    });
    expect(committees.find((c) => c.thomasId === 'HLIG')?.houseCommitteeId).toBe('IG');
  });

  it('a subcommittee key is the parent id followed by two digits', async () => {
    const committees = parseCommittees(await committeesText());
    const subs = committees.filter((c) => c.parentThomasId !== null);
    expect(subs).toHaveLength(17);
    for (const sub of subs) {
      expect(sub.thomasId).toMatch(/^[A-Z]{4}[0-9]{2}$/);
      expect(sub.thomasId.slice(0, 4)).toBe(sub.parentThomasId);
      expect(sub.houseCommitteeId).toBeNull();
      expect(sub.url).toBeNull();
    }
    expect(committees[1]).toMatchObject({
      thomasId: 'HSAG15',
      parentThomasId: 'HSAG',
      type: 'house',
      name: 'Forestry and Horticulture',
    });
    expect(subs.map((s) => s.thomasId)).toContain('HSAG03');
  });

  it('pads a subcommittee id the file writes as a number', () => {
    const text =
      '- type: house\n  name: A committee\n  thomas_id: HSZZ\n  subcommittees:\n  - name: A subcommittee\n    thomas_id: 7\n';
    expect(parseCommittees(text).map((c) => c.thomasId)).toEqual(['HSZZ', 'HSZZ07']);
  });

  it('refuses a document of another shape', () => {
    expect(() => parseCommittees('thomas_id: HSAG\n')).toThrow(CongressCommitteesFormatError);
    expect(() => parseCommittees('- type: house\n  name: A\n  thomas_id: HSAGX\n')).toThrow(
      CongressCommitteesFormatError,
    );
    expect(() =>
      parseCommittees(
        '- type: house\n  name: A\n  thomas_id: HSZZ\n- type: house\n  name: B\n  thomas_id: HSZZ\n',
      ),
    ).toThrow(CongressCommitteesFormatError);
  });
});

describe('parseMembership', () => {
  it('parses the saved file to its seats, keyed as the file keys them', async () => {
    const seats = parseMembership(await membershipText());
    expect(seats).toHaveLength(21);
    expect(new Set(seats.map((s) => s.thomasId))).toEqual(
      new Set(['SSAF', 'SSAF13', 'JSEC', 'HSAG', 'HLIG', 'HSAG15']),
    );
    expect(seats[0]).toEqual({
      thomasId: 'SSAF',
      bioguide: 'B001236',
      title: 'Chairman',
      side: 'majority',
      rank: 1,
    });
    expect(seats.find((s) => s.thomasId === 'SSAF' && s.bioguide === 'M000355')?.title).toBeNull();
    expect(seats.filter((s) => s.title === 'Ex Officio')).toHaveLength(2);
    expect(seats.filter((s) => s.title === 'Ranking Member').length).toBeGreaterThan(0);
    // No name leaves the reader.
    expect(JSON.stringify(seats)).not.toContain('Boozman');
  });

  it('refuses a member without a bioguide id and a key that is not a thomas id', () => {
    expect(() => parseMembership('HSAG:\n- name: X\n  rank: 1\n')).toThrow(
      CongressCommitteesFormatError,
    );
    expect(() => parseMembership('hsag:\n- bioguide: Z000001\n')).toThrow(
      CongressCommitteesFormatError,
    );
    expect(parseMembership('SSCM39: []\n')).toEqual([]);
  });
});

describe('normaliseRole', () => {
  it.each([
    ['Chair', 'chair'],
    ['Chairman', 'chair'],
    ['Chairwoman', 'chair'],
    ['Vice Chair', 'vice_chair'],
    ['Vice Chairman', 'vice_chair'],
    ['Vice Chairwoman', 'vice_chair'],
    ['Ranking Member', 'ranking_member'],
    ['Ex Officio', 'ex_officio'],
  ] as const)('%s is %s, the title kept', (title, role) => {
    expect(normaliseRole(title)).toEqual({ role, roleAsWritten: title });
  });

  it('is case-insensitive and trimmed, and keeps the title as written', () => {
    expect(normaliseRole('  vice CHAIRMAN ')).toEqual({
      role: 'vice_chair',
      roleAsWritten: 'vice CHAIRMAN',
    });
    expect(normaliseRole('EX OFFICIO')).toEqual({
      role: 'ex_officio',
      roleAsWritten: 'EX OFFICIO',
    });
  });

  it('no title is a member', () => {
    expect(normaliseRole(null)).toEqual({ role: 'member', roleAsWritten: null });
    expect(normaliseRole('   ')).toEqual({ role: 'member', roleAsWritten: null });
  });

  it('any other title is other, with the title kept', () => {
    expect(normaliseRole('Chair of the Subcommittee')).toEqual({
      role: 'other',
      roleAsWritten: 'Chair of the Subcommittee',
    });
    expect(normaliseRole('Cochairman')).toEqual({ role: 'other', roleAsWritten: 'Cochairman' });
  });
});

describe('parseClerkAssignments', () => {
  it('maps AG00 to HSAG and AG15 to HSAG15, with rank and leadership', async () => {
    const committees = parseCommittees(await committeesText());
    const clerk = parseClerkAssignments(await clerkText(), committees);
    const of = (bioguide: string) => clerk.assignments.filter((a) => a.bioguide === bioguide);
    expect(of('M001212')).toEqual([
      { thomasId: 'HSAG', bioguide: 'M001212', rank: 15, leadership: null },
      { thomasId: 'HSAG15', bioguide: 'M001212', rank: 2, leadership: 'Vice Chair' },
      { thomasId: 'HSAG16', bioguide: 'M001212', rank: 7, leadership: null },
      { thomasId: 'HSAG29', bioguide: 'M001212', rank: 9, leadership: null },
    ]);
    // The committees file's house_committee_id maps the codes that are not HS and two letters.
    expect(of('C001087')).toContainEqual({
      thomasId: 'HLIG',
      bioguide: 'C001087',
      rank: 1,
      leadership: 'Chairman',
    });
    expect(of('S001183')).toContainEqual({
      thomasId: 'JSEC',
      bioguide: 'S001183',
      rank: 1,
      leadership: 'Chairman',
    });
    expect(of('S001189')).toContainEqual({
      thomasId: 'HLIG06',
      bioguide: 'S001189',
      rank: 1,
      leadership: 'Chairman',
    });
  });

  it('lists every member by bioguide id and skips a vacant seat', async () => {
    const clerk = parseClerkAssignments(await clerkText(), parseCommittees(await committeesText()));
    expect(clerk.members).toHaveLength(12);
    expect(clerk.members).toEqual([...clerk.members].sort());
    expect(clerk.members).toContain('C001119');
    expect(JSON.stringify(clerk)).not.toContain('Begich');
  });

  it('reports a code that maps to no committee and leaves it out', async () => {
    const committees = parseCommittees(await committeesText());
    const fromFile = parseClerkAssignments(await clerkText(), committees);
    // The excerpt keeps only four committees, so the members' other committees are unknown here.
    expect(fromFile.unknownCodes).toContain('JU00');
    expect(fromFile.unknownCodes).toContain('WM05');
    expect(
      fromFile.assignments.every((a) => committees.some((c) => c.thomasId === a.thomasId)),
    ).toBe(true);

    const xml =
      '<MemberData><members><member><member-info><bioguideID>Z000001</bioguideID></member-info>' +
      '<committee-assignments><committee comcode="ZZ00" rank="1"/><committee comcode="AG00" rank="3"/>' +
      '<subcommittee subcomcode="AG99" rank="2"/><subcommittee subcomcode="XYZ" rank="2"/></committee-assignments>' +
      '</member></members></MemberData>';
    const one = parseClerkAssignments(xml, committees);
    expect(one.unknownCodes).toEqual(['AG99', 'XYZ', 'ZZ00']);
    expect(one.assignments).toEqual([
      { thomasId: 'HSAG', bioguide: 'Z000001', rank: 3, leadership: null },
    ]);
    expect(one.members).toEqual(['Z000001']);
  });

  it('refuses a document without a member list', () => {
    expect(() => parseClerkAssignments('<MemberData><title-info/></MemberData>', [])).toThrow(
      CongressCommitteesFormatError,
    );
  });
});

describe('congressNumberOn and parseClerkMemberRoster', () => {
  it('advances Congress number on January 3 of every odd year', () => {
    expect(congressNumberOn('2025-01-02')).toBe(118);
    expect(congressNumberOn('2025-01-03')).toBe(119);
    expect(congressNumberOn('2026-12-25')).toBe(119);
    expect(congressNumberOn('2027-01-02')).toBe(119);
    expect(congressNumberOn('2027-01-03')).toBe(120);
    expect(congressNumberOn('2029-01-03')).toBe(121);
  });

  it('extracts publish date, Congress number, sworn-in dates, and CA34 vacancy from the saved excerpt without names', async () => {
    const roster = parseClerkMemberRoster(await clerkText());
    expect(roster.publishDate).toBe('2026-12-03');
    expect(roster.congressNum).toBe(119);
    expect(roster.seats).toHaveLength(13);

    const al01 = roster.seats.find((s) => s.stateDistrict === 'AL01');
    expect(al01).toEqual({
      stateDistrict: 'AL01',
      state: 'AL',
      districtCode: '01',
      bioguide: 'M001212',
      swornDate: '2025-01-03',
      electedDate: '2024-11-05',
      vacant: false,
      predecessorBioguide: null,
      vacancyCause: null,
      vacatedOn: null,
      hasVacancyNote: false,
    });

    const ca34 = roster.seats.find((s) => s.stateDistrict === 'CA34');
    expect(ca34).toEqual({
      stateDistrict: 'CA34',
      state: 'CA',
      districtCode: '34',
      bioguide: null,
      swornDate: null,
      electedDate: null,
      vacant: true,
      predecessorBioguide: 'G000585',
      vacancyCause: 'resignation',
      vacatedOn: '2026-12-03',
      hasVacancyNote: true,
    });

    // Member names and personal notes never leave the parser.
    const serialised = JSON.stringify(roster);
    expect(serialised).not.toContain('Gomez');
    expect(serialised).not.toContain('Moore');
    expect(serialised).not.toContain('Salinas');
  });

  it('handles footnote-only vacancy dates, death causes, and ignores blank bioguide without a vacancy note', () => {
    const xml =
      '<MemberData publish-date="December 22, 2026">' +
      '<title-info><congress-num>119</congress-num></title-info>' +
      '<members>' +
      '<member><statedistrict>CO04</statedistrict>' +
      '<member-info><bioguideID/><footnote>Vacancy due to resignation, December 21, 2026.</footnote></member-info>' +
      '<predecessor-info cause="R"><pred-memindex>Z000404</pred-memindex><pred-vacate-date date="20261221">December 21, 2026</pred-vacate-date></predecessor-info>' +
      '</member>' +
      '<member><statedistrict>TX23</statedistrict>' +
      '<member-info><bioguideID/><footnote>Vacancy due to death, December 10, 2026.</footnote></member-info>' +
      '<predecessor-info cause="D"><pred-memindex>Z000223</pred-memindex></predecessor-info>' +
      '</member>' +
      '<member><statedistrict>ZZ01</statedistrict>' +
      '<member-info><bioguideID/></member-info>' +
      '</member>' +
      '</members></MemberData>';
    const roster = parseClerkMemberRoster(xml);
    expect(roster.publishDate).toBe('2026-12-22');
    expect(roster.seats.find((s) => s.stateDistrict === 'CO04')).toMatchObject({
      vacant: true,
      predecessorBioguide: 'Z000404',
      vacancyCause: 'resignation',
      vacatedOn: '2026-12-21',
    });
    expect(roster.seats.find((s) => s.stateDistrict === 'TX23')).toMatchObject({
      vacant: true,
      predecessorBioguide: 'Z000223',
      vacancyCause: 'death',
      vacatedOn: '2026-12-10',
    });
    expect(roster.seats.find((s) => s.stateDistrict === 'ZZ01')).toMatchObject({
      vacant: false,
      bioguide: null,
      vacatedOn: null,
    });
  });

  it('loadClerkMemberRoster returns refused on host challenge and memoizes per run', async () => {
    const { ctx: okCtx, fetcher: okFetcher } = scriptedRun((url) =>
      url === CLERK_MEMBERS_URL
        ? {
            kind: 'body',
            contentType: 'text/xml',
            body: '<MemberData publish-date="January 3, 2027"><title-info><congress-num>120</congress-num></title-info><members/></MemberData>',
          }
        : undefined,
    );
    const first = await loadClerkMemberRoster(okCtx);
    const second = await loadClerkMemberRoster(okCtx);
    expect(first).toBe(second);
    expect('refused' in first).toBe(false);
    if (!('refused' in first)) {
      expect(first.congressNum).toBe(120);
      expect(first.publishDate).toBe('2027-01-03');
    }
    expect(okFetcher.requests).toHaveLength(1);

    const { ctx: refusedCtx } = scriptedRun(() => ({ kind: 'challenge', status: 403 }));
    expect(await loadClerkMemberRoster(refusedCtx)).toEqual({ refused: 'clerk.house.gov' });
  });
});

describe('parseSenateMembership', () => {
  it('reads the committee and its subcommittees; the file names members by no id', async () => {
    const seats = parseSenateMembership(await senateText());
    expect(new Set(seats.map((s) => s.thomasId))).toEqual(
      new Set(['SSAF', 'SSAF13', 'SSAF14', 'SSAF15', 'SSAF16', 'SSAF17']),
    );
    expect(seats.filter((s) => s.thomasId === 'SSAF')).toHaveLength(23);
    expect(seats.every((s) => s.bioguide === null && s.lisId === null)).toBe(true);
    expect(seats.filter((s) => s.position === 'Chairman')).toHaveLength(6);
    expect(seats.filter((s) => s.position === 'Ranking')).toHaveLength(6);
    expect(JSON.stringify(seats)).not.toContain('Boozman');
  });

  it('reads a bioguide or lis member id when a member carries one', () => {
    const xml =
      '<committee_membership><committees><committee_code>SSZZ00</committee_code><members>' +
      '<member><bioguide_id>Z000001</bioguide_id><position>Chairman</position></member>' +
      '<member><lis_member_id>S999</lis_member_id><position>Member</position></member>' +
      '</members></committees></committee_membership>';
    expect(parseSenateMembership(xml)).toEqual([
      { thomasId: 'SSZZ', bioguide: 'Z000001', lisId: null, position: 'Chairman' },
      { thomasId: 'SSZZ', bioguide: null, lisId: 'S999', position: 'Member' },
    ]);
  });

  it('refuses a document of another shape', () => {
    expect(() => parseSenateMembership('<committee_membership/>')).toThrow(
      CongressCommitteesFormatError,
    );
    expect(() =>
      parseSenateMembership(
        '<committee_membership><committees><committee_code>X1</committee_code></committees></committee_membership>',
      ),
    ).toThrow(CongressCommitteesFormatError);
  });
});

describe('loadCongressCommittees', () => {
  async function files(): Promise<Record<string, Answer>> {
    return {
      [COMMITTEES_URL]: { kind: 'body', contentType: 'text/yaml', body: await committeesText() },
      [MEMBERSHIP_URL]: { kind: 'body', contentType: 'text/yaml', body: await membershipText() },
      [CLERK_MEMBERS_URL]: { kind: 'body', contentType: 'text/xml', body: await clerkText() },
    };
  }

  it('reads the four sources, the Clerk and the Senate as adapter requests', async () => {
    const answers = {
      ...(await files()),
      [senateMembershipUrl('SSAF')]: {
        kind: 'body',
        contentType: 'text/xml',
        body: await senateText(),
      },
    } satisfies Record<string, Answer>;
    const { ctx, fetcher } = scriptedRun((url) => answers[url]);
    const loaded = await loadCongressCommittees(ctx);
    expect(loaded.committees).toHaveLength(21);
    expect(loaded.seats).toHaveLength(21);
    expect('refused' in loaded.clerk).toBe(false);
    expect(loaded.senate).toMatchObject({
      lists: ['SSAF', 'SSAF13', 'SSAF14', 'SSAF15', 'SSAF16', 'SSAF17'],
      missing: [],
    });
    expect(loaded.editions).toEqual({
      'congress-committees': '2026-11-26',
      'congress-committee-membership': '2026-11-26',
      'house-clerk-members': '2026-11-26',
      'senate-committee-membership': '2026-11-26',
    });
    const classes = Object.fromEntries(fetcher.requests.map((r) => [r.url, r.req.class]));
    expect(classes).toEqual({
      [COMMITTEES_URL]: 'dataset',
      [MEMBERSHIP_URL]: 'dataset',
      [CLERK_MEMBERS_URL]: 'adapter',
      [senateMembershipUrl('SSAF')]: 'adapter',
      // The Senate file names members by state and last name: the legislators file matches them.
      [LEGISLATORS_URL]: 'dataset',
    });
  });

  it('a Senate refusal yields { refused: www.senate.gov }', async () => {
    const answers = {
      ...(await files()),
      [senateMembershipUrl('SSAF')]: { kind: 'error', status: 403, reason: 'http_status' },
    } satisfies Record<string, Answer>;
    const { ctx } = scriptedRun((url) => answers[url]);
    const loaded = await loadCongressCommittees(ctx);
    expect(loaded.senate).toEqual({ refused: 'www.senate.gov' });
    expect(loaded.editions['senate-committee-membership']).toBeUndefined();
    expect('refused' in loaded.clerk).toBe(false);
  });

  it('a Clerk refusal yields { refused: clerk.house.gov } and the run goes on', async () => {
    const answers = {
      ...(await files()),
      [CLERK_MEMBERS_URL]: { kind: 'challenge', status: 403 },
      [senateMembershipUrl('SSAF')]: {
        kind: 'body',
        contentType: 'text/xml',
        body: await senateText(),
      },
    } satisfies Record<string, Answer>;
    const { ctx } = scriptedRun((url) => answers[url]);
    const loaded = await loadCongressCommittees(ctx);
    expect(loaded.clerk).toEqual({ refused: 'clerk.house.gov' });
    expect(loaded.seats).toHaveLength(21);
  });

  it('a Senate committee answered with a page is missing, not a refusal', async () => {
    const answers = {
      ...(await files()),
      [senateMembershipUrl('SSAF')]: {
        kind: 'body',
        contentType: 'text/html',
        body: '<html><body>File not found</body></html>',
      },
    } satisfies Record<string, Answer>;
    const { ctx } = scriptedRun((url) => answers[url]);
    const loaded = await loadCongressCommittees(ctx);
    expect(loaded.senate).toEqual({ lists: [], missing: ['SSAF'], seats: [] });
  });

  it('maps a Senate lis member id through the legislators file', async () => {
    const committees = '- type: senate\n  name: A Senate committee\n  thomas_id: SSZZ\n';
    const answers = {
      [COMMITTEES_URL]: { kind: 'body', contentType: 'text/yaml', body: committees },
      [MEMBERSHIP_URL]: {
        kind: 'body',
        contentType: 'text/yaml',
        body: 'SSZZ:\n- bioguide: Z000002\n',
      },
      [CLERK_MEMBERS_URL]: {
        kind: 'body',
        contentType: 'text/xml',
        body: '<MemberData><members/></MemberData>',
      },
      [senateMembershipUrl('SSZZ')]: {
        kind: 'body',
        contentType: 'text/xml',
        body:
          '<committee_membership><committees><committee_code>SSZZ00</committee_code><members>' +
          '<member><lis_member_id>S998</lis_member_id><position>Member</position></member>' +
          '<member><lis_member_id>S997</lis_member_id><position>Member</position></member>' +
          '</members></committees></committee_membership>',
      },
      [LEGISLATORS_URL]: {
        kind: 'body',
        contentType: 'text/csv',
        body: 'bioguide_id,lis_id\nZ000002,S998\n',
      },
    } satisfies Record<string, Answer>;
    const { ctx } = scriptedRun((url) => answers[url]);
    const loaded = await loadCongressCommittees(ctx);
    expect(loaded.senate).toEqual({
      lists: ['SSZZ'],
      missing: [],
      seats: [
        { thomasId: 'SSZZ', bioguide: 'Z000002', lisId: 'S998', position: 'Member' },
        { thomasId: 'SSZZ', bioguide: null, lisId: 'S997', position: 'Member' },
      ],
    });
  });

  it('an unavailable committees file fails the run', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'disallowed', reason: 'blocked_host' }));
    await expect(loadCongressCommittees(ctx)).rejects.toThrow(/unavailable/);
  });
});

// Fixture senators: invented ids and names, not real members.
const SENATORS_CSV =
  'last_name,first_name,type,state,bioguide_id,lis_id\n' +
  'Fixturely,Ann,sen,ZZ,Z000011,S901\n' +
  'Samename,Bea,sen,ZY,Z000012,S902\n' +
  'Samename,Cal,sen,ZY,Z000013,S903\n' +
  'Fixturely,Dee,rep,ZX,Z000014,\n';

describe('the Senate member match by state and last name', () => {
  it('matches only when exactly one current senator of the state has the last name', async () => {
    const index = await senatorIndex(SENATORS_CSV);
    expect(matchSenator(index, 'ZZ', 'Fixturely')).toBe('Z000011');
    // Two current senators of ZY share the name: ambiguous, so no match.
    expect(matchSenator(index, 'ZY', 'Samename')).toBeNull();
    // A representative is not a senator; another state's senator is not this state's.
    expect(matchSenator(index, 'ZX', 'Fixturely')).toBeNull();
    expect(matchSenator(index, 'ZY', 'Fixturely')).toBeNull();
    // Exact keys only: no case folding, no partial name.
    expect(matchSenator(index, 'ZZ', 'fixturely')).toBeNull();
    expect(matchSenator(index, 'ZZ', 'Fixture')).toBeNull();
    expect(matchSenator(index, null, 'Fixturely')).toBeNull();
    expect(matchSenator(index, 'ZZ', null)).toBeNull();
  });

  it('prefers the bioguide id, then the lis id, then the name match', async () => {
    const index = await senatorIndex(SENATORS_CSV);
    const seat = { thomasId: 'SSZZ', position: 'Member', state: 'ZZ', lastName: 'Fixturely' };
    expect(resolveSenateSeat({ ...seat, bioguide: 'Z000099', lisId: 'S902' }, index)).toEqual({
      thomasId: 'SSZZ',
      bioguide: 'Z000099',
      lisId: 'S902',
      position: 'Member',
    });
    expect(resolveSenateSeat({ ...seat, bioguide: null, lisId: 'S902' }, index).bioguide).toBe(
      'Z000012',
    );
    expect(resolveSenateSeat({ ...seat, bioguide: null, lisId: null }, index).bioguide).toBe(
      'Z000011',
    );
    expect(
      resolveSenateSeat(
        { ...seat, bioguide: null, lisId: null, state: 'ZY', lastName: 'Samename' },
        index,
      ),
    ).toEqual({ thomasId: 'SSZZ', bioguide: null, lisId: null, position: 'Member' });
  });

  it('loadCongressCommittees matches the Senate file by state and last name and leaves the ambiguous member unmatched', async () => {
    const committees = '- type: senate\n  name: A Senate committee\n  thomas_id: SSZZ\n';
    const member = (last: string, state: string, position: string) =>
      `<member><name><first>Fixture</first><last>${last}</last></name><state>${state}</state>` +
      `<party>X</party><position>${position}</position></member>`;
    const answers = {
      [COMMITTEES_URL]: { kind: 'body', contentType: 'text/yaml', body: committees },
      [MEMBERSHIP_URL]: {
        kind: 'body',
        contentType: 'text/yaml',
        body: 'SSZZ:\n- bioguide: Z000011\n- bioguide: Z000012\n',
      },
      [CLERK_MEMBERS_URL]: {
        kind: 'body',
        contentType: 'text/xml',
        body: '<MemberData><members/></MemberData>',
      },
      [senateMembershipUrl('SSZZ')]: {
        kind: 'body',
        contentType: 'text/xml',
        body:
          '<committee_membership><committees><committee_code>SSZZ00</committee_code><members>' +
          member('Fixturely', 'ZZ', 'Chairman') +
          member('Samename', 'ZY', 'Member') +
          member('Nobody', 'ZZ', 'Member') +
          '</members></committees></committee_membership>',
      },
      [LEGISLATORS_URL]: { kind: 'body', contentType: 'text/csv', body: SENATORS_CSV },
    } satisfies Record<string, Answer>;
    const { ctx } = scriptedRun((url) => answers[url]);
    const loaded = await loadCongressCommittees(ctx);
    expect(loaded.senate).toEqual({
      lists: ['SSZZ'],
      missing: [],
      seats: [
        { thomasId: 'SSZZ', bioguide: 'Z000011', lisId: null, position: 'Chairman' },
        { thomasId: 'SSZZ', bioguide: null, lisId: null, position: 'Member' },
        { thomasId: 'SSZZ', bioguide: null, lisId: null, position: 'Member' },
      ],
    });
  });
});
