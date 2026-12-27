import { describe, expect, it } from 'vitest';
import {
  JAN_2027_SESSION_SOURCES,
  buildIncomingRoster,
  createNameIndexWithIncoming,
  foldVtDistrictName,
  loadIncomingSessionMembers,
  parseMoHouseIncomingMembers,
  parseMtIncomingMembers,
  parseNhIncomingLegislators,
  parseSdIncomingMembers,
  parseVaIncomingMembers,
  parseVtIncomingMembers,
  parseWaIncomingSponsors,
  parseWyIncomingLegislators,
  selectIncomingSeatHolders,
} from './incoming-members.ts';
import type { RosterMember } from './common.ts';

describe('incoming legislative members for NameIndex', () => {
  it('parses NH legislators.txt while stripping home addresses, phones, and emails', () => {
    const sample = [
      '\ufeff1001|Kowalski|Elena|M.|h|50012|123 Maple St|Concord|NH|03301|603-555-0199|elena@example.com|Hillsborough 12|D',
      '1002|Thornton|Marcus||s|50045|45 Oak Ave|Manchester|NH|03101|(603) 555-0144|m.thornton@example.org|14|R',
    ].join('\n');

    const parsed = parseNhIncomingLegislators(sample, '2027-01-06');
    expect(parsed).toEqual([
      {
        chamber: 'lower',
        sourceId: '1001',
        name: 'Elena M. Kowalski',
        givenName: 'Elena',
        familyName: 'Kowalski',
        district: 'Hillsborough 12',
        party: 'Democratic',
        start: '2027-01-06',
        end: null,
      },
      {
        chamber: 'upper',
        sourceId: '1002',
        name: 'Marcus Thornton',
        givenName: 'Marcus',
        familyName: 'Thornton',
        district: '14',
        party: 'Republican',
        start: '2027-01-06',
        end: null,
      },
    ]);
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('123 Maple St');
    expect(serialized).not.toContain('603-555-0199');
    expect(serialized).not.toContain('@example');
  });

  it('parses VA Members.csv incoming rows', () => {
    const csv = [
      'MBR_HOU,MBR_MBRNO,MBR_NAME,MBR_DISTNO,MBR_PARTY',
      'H,H0901,"Delgado, Sofia R.",42,D',
      'S,S0402,"Whitaker, James",18,R',
    ].join('\n');

    const parsed = parseVaIncomingMembers(csv, '2027-01-13');
    expect(parsed).toEqual([
      {
        chamber: 'lower',
        sourceId: 'H0901',
        name: 'Sofia R. Delgado',
        givenName: 'Sofia',
        familyName: 'Delgado',
        district: '42',
        party: 'Democratic',
        start: '2027-01-13',
        end: null,
      },
      {
        chamber: 'upper',
        sourceId: 'S0402',
        name: 'James Whitaker',
        givenName: 'James',
        familyName: 'Whitaker',
        district: '18',
        party: 'Republican',
        start: '2027-01-13',
        end: null,
      },
    ]);
  });

  it('links first-term January 2027 legislators before their first dump roll call', () => {
    const incoming = parseNhIncomingLegislators(
      [
        '2001|Garcia|Mateo||h|60001|Hillsborough 7|D',
        '2002|Smith|Alice||h|60002|Rockingham 3|D',
        '2003|Smith|Arthur||h|60003|Cheshire 9|R',
        '2004|O’Connor|Siobhán||s|60004|5|D',
      ].join('\n'),
      '2027-01-06',
    );

    const built = buildIncomingRoster({
      knownPeople: [
        {
          personId: 'ocd-person/p-garcia',
          orgId: 'org-nh-house',
          name: 'Mateo Garcia',
          district: 'Hillsborough 7',
        },
        {
          personId: 'ocd-person/p-smith-a',
          orgId: 'org-nh-house',
          name: 'Alice Smith',
          district: 'Rockingham 3',
        },
        {
          personId: 'ocd-person/p-smith-b',
          orgId: 'org-nh-house',
          name: 'Arthur Smith',
          district: 'Cheshire 9',
        },
        {
          personId: 'ocd-person/p-oconnor',
          orgId: 'org-nh-senate',
          name: "Siobhan O'Connor",
          district: '5',
        },
      ],
      incoming,
      chamberOrgIds: { lower: 'org-nh-house', upper: 'org-nh-senate' },
    });

    expect(built.added).toBe(4);
    expect(built.unmatchedIncoming).toBe(0);

    const index = createNameIndexWithIncoming({
      dumpLinks: [],
      aliases: [],
      memberships: new Map(),
      roster: built.roster,
    });

    // Before term start (2026-12-02): incoming Jan 2027 member must not match.
    expect(index.resolve('org-nh-house', 'Mateo Garcia', '2026-12-02')).toEqual({
      miss: 'unmatched',
    });

    // On and after term start (2027-01-06): matches full name, filed order, surname, title prefix, diacritics.
    expect(index.resolve('org-nh-house', 'Mateo Garcia', '2027-01-06')).toEqual({
      personId: 'ocd-person/p-garcia',
    });
    expect(index.resolve('org-nh-house', 'Garcia, Mateo', '2027-01-06')).toEqual({
      personId: 'ocd-person/p-garcia',
    });
    expect(index.resolve('org-nh-house', 'Rep. Garcia', '2027-01-06')).toEqual({
      personId: 'ocd-person/p-garcia',
    });
    expect(index.resolve('org-nh-senate', 'Sen. OConnor, Siobhan', '2027-01-06')).toEqual({
      personId: 'ocd-person/p-oconnor',
    });

    // Ambiguous surname refuses to guess without disambiguation, resolves with district or party hint.
    expect(index.resolve('org-nh-house', 'Smith', '2027-01-06')).toEqual({ miss: 'ambiguous' });
    expect(index.resolve('org-nh-house', 'Smith', '2027-01-06', { party: 'R' })).toEqual({
      personId: 'ocd-person/p-smith-b',
    });
    expect(
      index.resolve('org-nh-house', 'Smith', '2027-01-06', { district: 'Rockingham 3' }),
    ).toEqual({
      personId: 'ocd-person/p-smith-a',
    });
  });

  it('fails closed when the incoming list is missing or empty without removing existing members', () => {
    const existing: RosterMember[] = [
      {
        personId: 'ocd-person/p-existing',
        orgId: 'org-nh-senate',
        name: 'Sharon Carson',
        givenName: 'Sharon',
        familyName: 'Carson',
        district: '14',
        party: 'Republican',
        start: '2024-12-04',
        end: null,
      },
    ];

    const onNull = buildIncomingRoster({
      existingRoster: existing,
      knownPeople: [],
      incoming: null,
      chamberOrgIds: { upper: 'org-nh-senate' },
    });
    expect(onNull.roster).toEqual(existing);
    expect(onNull.added).toBe(0);

    const onEmpty = buildIncomingRoster({
      existingRoster: existing,
      knownPeople: [],
      incoming: [],
      chamberOrgIds: { upper: 'org-nh-senate' },
    });
    expect(onEmpty.roster).toEqual(existing);
  });

  it('parses SD, MT (legislature 70 only), MO House, VT, WA, and WY session lists while stripping all PII', () => {
    const sdJson = JSON.stringify([
      {
        PersonId: 9001,
        MemberType: 'H',
        MemberTypeLong: 'Representative',
        Name: 'Fixture, Jordan',
        FirstName: 'Jordan',
        LastName: 'Fixture',
        District: '05',
        HomeAddress1: '100 Private Rd',
        HomePhone: '605-555-0100',
        CellPhone: '605-555-0101',
        BusinessPhone: '605-555-0102',
        EmailState: 'j@example.test',
        Politics: 'R',
        PartyName: 'Republican',
        InactiveDate: null,
      },
      {
        PersonId: 9002,
        MemberType: 'S',
        MemberTypeLong: 'Senator',
        FirstName: 'Inactive',
        LastName: 'Member',
        District: '12',
        Politics: 'D',
        InactiveDate: '2026-12-01',
      },
    ]);
    const sd = parseSdIncomingMembers(sdJson);
    expect(sd).toEqual([
      {
        chamber: 'lower',
        sourceId: '9001',
        name: 'Jordan Fixture',
        givenName: 'Jordan',
        familyName: 'Fixture',
        district: '5',
        party: 'Republican',
        start: '2027-01-12',
        end: null,
      },
    ]);
    expect(JSON.stringify(sd)).not.toContain('Private Rd');
    expect(JSON.stringify(sd)).not.toContain('605-555');

    const mtJson = JSON.stringify([
      {
        id: 101,
        firstName: 'Morgan',
        middleName: null,
        lastName: 'Reyes',
        displayName: null,
        emailAddress: 'private@example.test',
        phoneNumber: '406-555-0100',
        legislativeTerms: [
          {
            chamber: 'SENATE',
            district: { number: 26 },
            endDate: '2028-12-31',
            legislature: { ordinals: '70', startDate: '2027-01-04' },
            politicalParty: { code: 'R', name: 'Republican' },
          },
        ],
      },
      {
        id: 102,
        firstName: 'Prior',
        lastName: 'Session',
        legislativeTerms: [
          {
            chamber: 'HOUSE',
            district: { number: 10 },
            endDate: null,
            legislature: { ordinals: '69', startDate: '2025-01-06' },
            politicalParty: { code: 'D', name: 'Democratic' },
          },
        ],
      },
    ]);
    const mt = parseMtIncomingMembers(mtJson);
    expect(mt).toHaveLength(1);
    expect(mt[0]).toMatchObject({
      chamber: 'upper',
      sourceId: '101',
      name: 'Morgan Reyes',
      district: '26',
      party: 'Republican',
      start: '2027-01-04',
      end: '2028-12-31',
    });

    const moHtml = `
      <table id="theTable">
        <thead><tr><th></th><th>Last Name</th><th>First Name</th><th>District</th><th>Party</th><th>Home Town</th><th>Phone</th></tr></thead>
        <tr><td></td><td>Vargas</td><td>Casey</td><td>076</td><td>D</td><td>St. Louis</td><td>573-555-0199</td></tr>
        <tr><td></td><td>Vacant</td><td></td><td>077</td><td></td><td></td><td></td></tr>
      </table>
    `;
    const mo = parseMoHouseIncomingMembers(moHtml);
    expect(mo).toEqual([
      {
        chamber: 'lower',
        sourceId: 'mo-h-76',
        name: 'Casey Vargas',
        givenName: 'Casey',
        familyName: 'Vargas',
        district: '76',
        party: 'Democratic',
        start: '2027-01-06',
        end: null,
      },
    ]);

    const vtJson = JSON.stringify({
      data: [
        {
          PersonID: '40390',
          Title: 'Senator',
          PersonTypeID: 'S',
          FirstName: 'Avery',
          MI: 'L',
          LastName: 'Nguyen',
          NameSuffix: '',
          Party: 'Republican',
          District: 'Chittenden-Southeast District',
          HomeAddress1: '99 Private Ln',
          HomePhone: '802-555-0199',
          TerminationReason: '',
        },
        {
          PersonID: '40391',
          Title: 'Representative',
          FirstName: 'Resigned',
          LastName: 'Member',
          District: 'Addison-1',
          Party: 'Democratic',
          TerminationReason: 'Resigned',
        },
      ],
    });
    const vt = parseVtIncomingMembers(vtJson);
    expect(vt).toEqual([
      {
        chamber: 'upper',
        sourceId: '40390',
        name: 'Avery L Nguyen',
        givenName: 'Avery',
        familyName: 'Nguyen',
        district: 'Chittenden-Southeast',
        party: 'Republican',
        start: '2027-01-06',
        end: null,
      },
    ]);
    expect(foldVtDistrictName('Chittenden-Southeast District')).toBe(
      foldVtDistrictName('Chittenden South East'),
    );

    const waXml = `<?xml version="1.0" encoding="utf-8"?>
      <ArrayOfMember xmlns="http://WSLWebServices.leg.wa.gov/">
        <Member><Id>11</Id><Name>Devon Patel</Name><Agency>House</Agency><Party>D</Party><District>05</District><Phone>360-555-0100</Phone><Email>p@example.test</Email><FirstName>Devon</FirstName><LastName>Patel</LastName></Member>
        <Member><Id>12</Id><Name>Robin Cho</Name><Agency>Senate</Agency><Party>R</Party><District>15</District><FirstName>Robin</FirstName><LastName>Cho</LastName></Member>
        <Member><Id>13</Id><Name>Extra Member</Name><Agency>Senate</Agency><Party>R</Party><District>15</District><FirstName>Extra</FirstName><LastName>Member</LastName></Member>
        <Member><Id>14</Id><Name>Taylor Kim</Name><Agency>Senate</Agency><Party>D</Party><District>20</District><FirstName>Taylor</FirstName><LastName>Kim</LastName></Member>
      </ArrayOfMember>
    `;
    const wa = parseWaIncomingSponsors(waXml);
    expect(wa).toHaveLength(4);
    expect(JSON.stringify(wa)).not.toContain('360-555');

    // Seat placement guard refuses WA House (position unknown) and over-full WA Senate 15, while keeping clean WA Senate 20.
    const waGuarded = selectIncomingSeatHolders(
      'WA',
      wa,
      new Map([
        ['upper\u000015', 1],
        ['upper\u000020', 1],
      ]),
    );
    expect(waGuarded.skippedPositionUnknown).toBe(1);
    expect(waGuarded.skippedOverfullDistrict).toBe(2);
    expect(waGuarded.placeable.map((r) => r.name)).toEqual(['Taylor Kim']);

    const wyJson = JSON.stringify([
      {
        legID: 1980,
        name: 'Quinn Brooks',
        firstName: 'Quinn',
        lastName: 'Brooks',
        party: 'R',
        district: 'H07',
        legStatus: 'C',
        address: '10 Private Ave',
        phone: '307-555-0100',
        dob: '1970-01-01',
      },
    ]);
    const wy = parseWyIncomingLegislators(wyJson, 'lower');
    expect(wy).toEqual([
      {
        chamber: 'lower',
        sourceId: '1980',
        name: 'Quinn Brooks',
        givenName: 'Quinn',
        familyName: 'Brooks',
        district: '7',
        party: 'Republican',
        start: '2027-01-12',
        end: null,
      },
    ]);
    expect(JSON.stringify(wy)).not.toContain('Private Ave');
  });

  it('registers all six January 2027 session states and fails closed when a fetch fails', async () => {
    expect(Object.keys(JAN_2027_SESSION_SOURCES).sort()).toEqual([
      'MO',
      'MT',
      'SD',
      'VT',
      'WA',
      'WY',
    ]);
    const failed = await loadIncomingSessionMembers(
      {
        fetcher: {
          fetch: () => Promise.resolve({ kind: 'failed' as const, error: new Error('network') }),
        } as never,
        bucket: {
          getBytes: () => Promise.resolve(null),
        } as never,
        log: { warn: () => undefined } as never,
      },
      'SD',
    );
    expect(failed).toBeNull();
  });
});
