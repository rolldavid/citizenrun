import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import { fixtureContext } from '../../../owner-saves/__fixtures__/zz-fixtures.ts';
import type { DailyRecordsFile } from '../../daily-file.ts';
import {
  OK_FILINGS_EXTRACT_URL,
  OK_FILINGS_SOURCE_ID,
  OK_FILINGS_STATE,
} from '../../../filings/adapters/ok-filings/adapter.ts';
import { putRawSnapshot } from '../../../filings/raw-snapshot.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import {
  JAN_2027_SESSION_SOURCES,
  OK_HOUSE_MEMBERS_URL,
  OK_HOUSE_SEATS,
  OK_TERM_START_2026,
  WI_ASSEMBLY_MEMBERS_URL_2027,
  WI_SENATE_JOURNAL_URL_2027,
  WI_SENATE_MEMBERS_URL_2027,
  WI_TERM_START_2027,
  applySessionHandover,
  buildIncomingRoster,
  createNameIndexWithIncoming,
  foldVtDistrictName,
  isWiNewTermDistrict,
  loadIncomingSessionMembers,
  loadOkIncomingMembers,
  loadWiIncomingMembers,
  parseMoHouseIncomingMembers,
  parseMtIncomingMembers,
  parseNhIncomingLegislators,
  parseNvIncomingMembers,
  parseOkHouseIncomingMembers,
  parseOkSenateSoleFilers,
  parseSdIncomingMembers,
  parseVaIncomingMembers,
  parseVtIncomingMembers,
  parseWaIncomingSponsors,
  parseWiFirstDayJournal,
  parseWiIncomingMembers,
  parseWyIncomingLegislators,
  selectIncomingSeatHolders,
  wiFirstDayJournalUrl,
  wiMembersUrl,
  wiSenateNewTermParity,
} from './incoming-members.ts';
import type { RosterMember } from './common.ts';
import { loadStateLegislativeHandover, ownSiteBase } from '../../openstates.ts';
import type { OwnSiteContextFile } from '../../openstates.ts';

const WI_FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'wi-incoming');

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

  it('parses Nevada 84th (2027) Assembly and Senate member pages with Term Ends while stripping PII', () => {
    const assemblyHtml = `
      <div class="list-group">
        <div class="row">
          <a href="/App/Legislator/A/Assembly/84th2027/401">Rivera, Elena</a>
          <div>Democrat | District No. 1 | Term Ends: 11/7/2028</div>
          <div>Email: elena@example.test | Phone: 775-555-0101 | 100 Capitol Way</div>
        </div>
        <div class="row">
          <a href="/App/Legislator/A/Assembly/84th2027/402">Brooks, Marcus</a>
          <div>Republican | District 42 | Term Ends: Nov 2028</div>
        </div>
        <div class="row">
          <a href="/App/Legislator/A/Assembly/84th2027/403">Vacant</a>
          <div>District 3 | Term Ends: 11/7/2028</div>
        </div>
      </div>
    `;
    const assembly = parseNvIncomingMembers(assemblyHtml, 'lower');
    expect(assembly).toEqual([
      {
        chamber: 'lower',
        sourceId: '401',
        name: 'Elena Rivera',
        givenName: 'Elena',
        familyName: 'Rivera',
        district: '1',
        party: 'Democratic',
        start: '2026-11-04',
        end: '2028-11-07',
      },
      {
        chamber: 'lower',
        sourceId: '402',
        name: 'Marcus Brooks',
        givenName: 'Marcus',
        familyName: 'Brooks',
        district: '42',
        party: 'Republican',
        start: '2026-11-04',
        end: '2028-11-07',
      },
    ]);
    const serialized = JSON.stringify(assembly);
    expect(serialized).not.toContain('elena@example.test');
    expect(serialized).not.toContain('775-555-0101');
    expect(serialized).not.toContain('Capitol Way');

    const senateHtml = `
      <table>
        <tr><th>Name</th><th>District</th><th>Party</th><th>Term Ends</th><th>Email</th></tr>
        <tr><td><a href="/App/Legislator/A/Senate/84th2027/501">Chen, Dana</a></td><td>2</td><td>Democrat</td><td>November 5, 2030</td><td>dana@example.test</td></tr>
        <tr><td><a href="/App/Legislator/A/Senate/84th2027/502">Ward, Ellis</a></td><td>6</td><td>Republican</td><td>2028</td><td>ellis@example.test</td></tr>
      </table>
    `;
    const senate = parseNvIncomingMembers(senateHtml, 'upper');
    expect(senate).toEqual([
      {
        chamber: 'upper',
        sourceId: '501',
        name: 'Dana Chen',
        givenName: 'Dana',
        familyName: 'Chen',
        district: '2',
        party: 'Democratic',
        start: '2026-11-04',
        end: '2030-11-05',
      },
      {
        chamber: 'upper',
        sourceId: '502',
        name: 'Ellis Ward',
        givenName: 'Ellis',
        familyName: 'Ward',
        district: '6',
        party: 'Republican',
        start: '2026-11-04',
        end: '2028-11-07',
      },
    ]);
    expect(JSON.stringify(senate)).not.toContain('@example.test');
  });

  it('registers all configured incoming session states and fails closed when a fetch fails', async () => {
    expect(Object.keys(JAN_2027_SESSION_SOURCES).sort()).toEqual([
      'MO',
      'MT',
      'NV',
      'OK',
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

describe('Wisconsin Legislature incoming members (January 4, 2027)', () => {
  it('computes Wisconsin Senate odd/even term parity and official URLs accurately', () => {
    expect(wiSenateNewTermParity(2023)).toBe('odd');
    expect(wiSenateNewTermParity(2025)).toBe('even');
    expect(wiSenateNewTermParity(2027)).toBe('odd');
    expect(wiSenateNewTermParity(2029)).toBe('even');

    const odd2027 = Array.from({ length: 33 }, (_, i) => i + 1).filter((d) =>
      isWiNewTermDistrict('upper', d, 2027),
    );
    const even2025 = Array.from({ length: 33 }, (_, i) => i + 1).filter((d) =>
      isWiNewTermDistrict('upper', d, 2025),
    );
    expect(odd2027).toHaveLength(17);
    expect(odd2027[0]).toBe(1);
    expect(odd2027.at(-1)).toBe(33);
    expect(even2025).toHaveLength(16);
    expect(even2025[0]).toBe(2);
    expect(even2025.at(-1)).toBe(32);

    const asm2027 = Array.from({ length: 99 }, (_, i) => i + 1).filter((d) =>
      isWiNewTermDistrict('lower', d, 2027),
    );
    expect(asm2027).toHaveLength(99);
    expect(isWiNewTermDistrict('lower', 100, 2027)).toBe(false);
    expect(isWiNewTermDistrict('upper', 34, 2027)).toBe(false);

    expect(wiMembersUrl(2027, 'lower')).toBe(WI_ASSEMBLY_MEMBERS_URL_2027);
    expect(wiMembersUrl(2027, 'upper')).toBe(WI_SENATE_MEMBERS_URL_2027);
    expect(wiFirstDayJournalUrl(2027, 'upper', WI_TERM_START_2027)).toBe(
      WI_SENATE_JOURNAL_URL_2027,
    );
    expect(wiFirstDayJournalUrl(2027, 'lower', WI_TERM_START_2027, 'pdf')).toBe(
      'https://docs.legis.wisconsin.gov/2027/related/journals/assembly/20270104.pdf',
    );
  });

  it('parses all 99 Assembly and 17 odd / 16 even Senate seats from saved docs.legis.wisconsin.gov HTML', async () => {
    const decoder = new TextDecoder('utf-8');
    const asmSample = await readSavedSample(join(WI_FIXTURES_DIR, 'assembly-2025.html'));
    const senSample = await readSavedSample(join(WI_FIXTURES_DIR, 'senate-2025.html'));

    const assembly = parseWiIncomingMembers(
      decoder.decode(asmSample.bytes),
      'lower',
      WI_TERM_START_2027,
    );
    expect(assembly).toHaveLength(99);
    expect(assembly.map((r) => Number(r.district))).toEqual(
      Array.from({ length: 99 }, (_, i) => i + 1),
    );
    // Verifies letter-anchor (<a id="A" />), leadership title exclusion, and multi-word surname.
    expect(assembly.find((r) => r.district === '82')).toEqual({
      chamber: 'lower',
      sourceId: '2872',
      name: 'Scott Allen',
      givenName: 'Scott',
      familyName: 'Allen',
      district: '82',
      party: 'Republican',
      start: '2027-01-04',
      end: null,
    });
    expect(assembly.find((r) => r.district === '33')).toMatchObject({
      name: 'Robin Vos',
      givenName: 'Robin',
      familyName: 'Vos',
      party: 'Republican',
    });
    expect(assembly.find((r) => r.district === '45')).toMatchObject({
      name: 'Clinton Anderson',
      givenName: 'Clinton',
      familyName: 'Anderson',
      party: 'Democratic',
    });
    expect(assembly.find((r) => r.district === '17')).toMatchObject({
      name: 'Supreme Moore Omokunde',
      givenName: 'Supreme',
      familyName: 'Moore Omokunde',
      party: 'Democratic',
    });
    // Leadership titles and hometowns must never leak into member names.
    for (const member of assembly) {
      expect(member.name).not.toMatch(/Speaker|Chair|Leader|Whip|Waukesha|Milwaukee/i);
    }

    // 2027 session: ONLY the 17 odd Senate districts turn over; 16 even holdovers stay excluded.
    const senate2027 = parseWiIncomingMembers(
      decoder.decode(senSample.bytes),
      'upper',
      WI_TERM_START_2027,
    );
    expect(senate2027).toHaveLength(17);
    expect(senate2027.every((r) => Number(r.district) % 2 === 1)).toBe(true);
    expect(senate2027.find((r) => r.district === '19')).toMatchObject({
      name: 'Rachael Cabral-Guevara',
      givenName: 'Rachael',
      familyName: 'Cabral-Guevara',
      party: 'Republican',
    });
    expect(senate2027.find((r) => r.district === '28')).toBeUndefined();

    // 2025 session: ONLY the 16 even Senate districts turned over.
    const senate2025 = parseWiIncomingMembers(
      decoder.decode(senSample.bytes),
      'upper',
      '2025-01-06',
    );
    expect(senate2025).toHaveLength(16);
    expect(senate2025.every((r) => Number(r.district) % 2 === 0)).toBe(true);
    expect(senate2025.find((r) => r.district === '8')).toMatchObject({
      name: 'Jodi Habush Sinykin',
      givenName: 'Jodi',
      familyName: 'Habush Sinykin',
      party: 'Democratic',
    });

    // Full directory mode returns all 33 Senators.
    const allSenators = parseWiIncomingMembers(
      decoder.decode(senSample.bytes),
      'upper',
      WI_TERM_START_2027,
      { newTermsOnly: false },
    );
    expect(allSenators).toHaveLength(33);
  });

  it('strips Capitol contact, voting address, staff spans, vacant seats, and handles suffixes', () => {
    const html = `
      <div class="rounded odd" id="district12">
        <span class="info" style="width:16em;">
          <span>
            <a id="G" />
            <strong><a href="https://legis.wisconsin.gov/assembly/12/goodwin">Goodwin, Russell Antonio, Sr.</a></strong>
            <small>(D - Milwaukee)</small>
            <br /><span style="width:8em;"><strong>Assistant Minority Leader</strong></span>
          </span>
          <br /><span style="width:8em;"><small>District 12</small></span>
          <br /><span style="width:8em;"><a href="/2027/legislators/assembly/3012">Details</a></span>
        </span>
        <span class='info office'><span class='title'><strong>Madison Office</strong>:</span>Room 100 North</span>
        <span class='info telephone'>(608) 555-0199</span>
        <span class='info fax'>(608) 555-0198</span>
        <span class='info email'><a href="mailto:Rep.Goodwin@legis.wisconsin.gov">Rep.Goodwin@legis.wisconsin.gov</a></span>
        <span class='info voting_address'>123 Home Rd, Milwaukee, WI 53201</span>
        <span class='info staff'><span>Staff Person</span><a href="mailto:staff@legis.wisconsin.gov">staff@legis.wisconsin.gov</a></span>
      </div>
      <div class="rounded even" id="district13">
        <span class="info"><span><strong>Vacant</strong></span><span style="width:8em;"><small>District 13</small></span></span>
      </div>
    `;
    const parsed = parseWiIncomingMembers(html, 'lower', WI_TERM_START_2027);
    expect(parsed).toEqual([
      {
        chamber: 'lower',
        sourceId: '3012',
        name: 'Russell Antonio Goodwin Sr.',
        givenName: 'Russell',
        familyName: 'Goodwin',
        district: '12',
        party: 'Democratic',
        start: '2027-01-04',
        end: null,
      },
    ]);
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('555-0199');
    expect(serialized).not.toContain('legis.wisconsin.gov');
    expect(serialized).not.toContain('123 Home Rd');
    expect(serialized).not.toContain('Staff Person');
    expect(serialized).not.toContain('Milwaukee');
    expect(serialized).not.toContain('Assistant Minority Leader');
  });

  it('parses official Wisconsin first-day opening journal HTML and PDF-extracted text as fallback', async () => {
    const decoder = new TextDecoder('utf-8');
    const asmJournal = await readSavedSample(
      join(WI_FIXTURES_DIR, 'assembly-journal-20250106.html'),
    );
    const senJournal = await readSavedSample(join(WI_FIXTURES_DIR, 'senate-journal-20250106.html'));

    const asmRows = parseWiFirstDayJournal(decoder.decode(asmJournal.bytes), 'lower', '2025-01-06');
    expect(asmRows).toHaveLength(33);
    expect(asmRows[0]).toEqual({
      chamber: 'lower',
      sourceId: null,
      name: 'Joel Kitchens',
      givenName: 'Joel',
      familyName: 'Kitchens',
      district: '1',
      party: 'Republican',
      start: '2025-01-06',
      end: null,
    });
    expect(asmRows.find((r) => r.district === '12')).toMatchObject({
      name: 'Russell Antonio Goodwin, Sr.',
      givenName: 'Russell',
      familyName: 'Goodwin',
      party: 'Democratic',
    });
    expect(JSON.stringify(asmRows)).not.toContain('Sturgeon Bay');

    // Strips LEAVE OF ABSENCE notes from PDF text lines.
    const asmPdfText = [
      '95 Jill Billings – (D – La Crosse) L EAVE OF A BSENCE',
      '96 Tara Johnson – (D – Town of Shelby)',
    ].join('\n');
    expect(parseWiFirstDayJournal(asmPdfText, 'lower', WI_TERM_START_2027)).toEqual([
      {
        chamber: 'lower',
        sourceId: null,
        name: 'Jill Billings',
        givenName: 'Jill',
        familyName: 'Billings',
        district: '95',
        party: 'Democratic',
        start: '2027-01-04',
        end: null,
      },
      {
        chamber: 'lower',
        sourceId: null,
        name: 'Tara Johnson',
        givenName: 'Tara',
        familyName: 'Johnson',
        district: '96',
        party: 'Democratic',
        start: '2027-01-04',
        end: null,
      },
    ]);

    // 2025 Senate Statement of Canvass: all 16 even-numbered districts.
    const sen2025Rows = parseWiFirstDayJournal(
      decoder.decode(senJournal.bytes),
      'upper',
      '2025-01-06',
    );
    expect(sen2025Rows).toHaveLength(16);
    expect(sen2025Rows.every((r) => Number(r.district) % 2 === 0)).toBe(true);
    expect(sen2025Rows[0]).toMatchObject({
      district: '2',
      name: 'Eric Wimberger',
      givenName: 'Eric',
      familyName: 'Wimberger',
    });

    // 2027 Senate Statement of Canvass: 17 odd-numbered districts, stopping before introductions.
    const oddLines = Array.from(
      { length: 17 },
      (_, i) =>
        `${String(i * 2 + 1)}${i === 0 ? 'st' : i === 1 ? 'rd' : 'th'} District Senator Winner${String(i + 1)}`,
    );
    const sen2027Text = [
      'Statement of Canvass',
      'Senate District Elected',
      ...oddLines,
      'Done in the City of Milwaukee, this 30th day of November 2026.',
      '2nd District Holdover Mentioned In Speech',
    ].join('\n');
    const sen2027Rows = parseWiFirstDayJournal(sen2027Text, 'upper', WI_TERM_START_2027);
    expect(sen2027Rows).toHaveLength(17);
    expect(sen2027Rows.every((r) => Number(r.district) % 2 === 1)).toBe(true);
  });

  it('replaces outgoing WI Assembly and odd Senate members on 2027-01-04 without disturbing holdover Senators', () => {
    const existingRoster: RosterMember[] = [
      {
        personId: 'ocd-person/wi-asm-82-old',
        orgId: 'org-wi-assembly',
        name: 'Scott Allen',
        givenName: 'Scott',
        familyName: 'Allen',
        district: '82',
        party: 'Republican',
        start: '2025-01-06',
        end: null,
      },
      {
        personId: 'ocd-person/wi-asm-45-reelected',
        orgId: 'org-wi-assembly',
        name: 'Clinton Anderson',
        givenName: 'Clinton',
        familyName: 'Anderson',
        district: '45',
        party: 'Democratic',
        start: '2025-01-06',
        end: null,
      },
      {
        personId: 'ocd-person/wi-sen-1-old',
        orgId: 'org-wi-senate',
        name: 'Andre Jacque',
        givenName: 'Andre',
        familyName: 'Jacque',
        district: '1',
        party: 'Republican',
        start: '2023-01-03',
        end: null,
      },
      {
        personId: 'ocd-person/wi-sen-28-holdover',
        orgId: 'org-wi-senate',
        name: 'Julian Bradley',
        givenName: 'Julian',
        familyName: 'Bradley',
        district: '28',
        party: 'Republican',
        start: '2025-01-06',
        end: null,
      },
    ];

    const incomingAsm = parseWiIncomingMembers(
      `
      <div class="rounded odd" id="district82">
        <span class="info"><span><strong><a href="/a">Newcomer, Jordan</a></strong> <small>(D - Waukesha)</small></span></span>
      </div>
      <div class="rounded even" id="district45">
        <span class="info"><span><strong><a href="/b">Anderson, Clinton</a></strong> <small>(D - Beloit)</small></span></span>
      </div>
      `,
      'lower',
      WI_TERM_START_2027,
    );
    const incomingSen = parseWiIncomingMembers(
      `
      <div class="rounded odd" id="district1">
        <span class="info"><span><strong><a href="/c">Winner, Casey</a></strong> <small>(D - Green Bay)</small></span></span>
      </div>
      <div class="rounded even" id="district28">
        <span class="info"><span><strong><a href="/d">Bradley, Julian</a></strong> <small>(R - New Berlin)</small></span></span>
      </div>
      `,
      'upper',
      WI_TERM_START_2027,
    );
    // Even Senate District 28 was filtered out as a holdover.
    expect(incomingSen).toHaveLength(1);

    const built = buildIncomingRoster({
      existingRoster,
      knownPeople: [
        {
          personId: 'ocd-person/wi-asm-82-new',
          orgId: 'org-wi-assembly',
          name: 'Jordan Newcomer',
          district: '82',
        },
        {
          personId: 'ocd-person/wi-asm-45-reelected',
          orgId: 'org-wi-assembly',
          name: 'Clinton Anderson',
          district: '45',
        },
        {
          personId: 'ocd-person/wi-sen-1-new',
          orgId: 'org-wi-senate',
          name: 'Casey Winner',
          district: '1',
        },
      ],
      incoming: [...incomingAsm, ...incomingSen],
      chamberOrgIds: { lower: 'org-wi-assembly', upper: 'org-wi-senate' },
      replaceOutgoingByDistrict: true,
    });

    expect(built.added).toBe(3);
    expect(built.replaced).toBe(2);
    expect(built.unmatchedIncoming).toBe(0);

    const oldAsm82 = built.roster.find((m) => m.personId === 'ocd-person/wi-asm-82-old');
    const reelectedAsm45 = built.roster.find(
      (m) => m.personId === 'ocd-person/wi-asm-45-reelected' && m.start === '2025-01-06',
    );
    const oldSen1 = built.roster.find((m) => m.personId === 'ocd-person/wi-sen-1-old');
    const holdoverSen28 = built.roster.find((m) => m.personId === 'ocd-person/wi-sen-28-holdover');

    expect(oldAsm82?.end).toBe('2027-01-03');
    expect(reelectedAsm45?.end).toBeNull();
    expect(oldSen1?.end).toBe('2027-01-03');
    expect(holdoverSen28?.end).toBeNull();

    const index = createNameIndexWithIncoming({
      dumpLinks: [],
      aliases: [],
      memberships: new Map(),
      roster: built.roster,
    });

    // Day before session opens (2027-01-03): outgoing still resolve; incoming do not.
    expect(index.resolve('org-wi-assembly', 'Scott Allen', '2027-01-03')).toEqual({
      personId: 'ocd-person/wi-asm-82-old',
    });
    expect(index.resolve('org-wi-assembly', 'Jordan Newcomer', '2027-01-03')).toEqual({
      miss: 'unmatched',
    });
    expect(index.resolve('org-wi-senate', 'Julian Bradley', '2027-01-03')).toEqual({
      personId: 'ocd-person/wi-sen-28-holdover',
    });

    // On and after 2027-01-04: incoming members replace outgoing; holdover Senator continues.
    expect(index.resolve('org-wi-assembly', 'Scott Allen', '2027-01-04')).toEqual({
      miss: 'unmatched',
    });
    expect(index.resolve('org-wi-assembly', 'Jordan Newcomer', '2027-01-04')).toEqual({
      personId: 'ocd-person/wi-asm-82-new',
    });
    expect(index.resolve('org-wi-senate', 'Andre Jacque', '2027-01-05')).toEqual({
      miss: 'unmatched',
    });
    expect(index.resolve('org-wi-senate', 'Casey Winner', '2027-01-05')).toEqual({
      personId: 'ocd-person/wi-sen-1-new',
    });
    expect(index.resolve('org-wi-senate', 'Julian Bradley', '2027-01-05')).toEqual({
      personId: 'ocd-person/wi-sen-28-holdover',
    });
  });

  it('loads 116 incoming WI members on 2027-01-04, gates earlier dates, falls back to journal, and fails closed', async () => {
    const asmSample = await readSavedSample(join(WI_FIXTURES_DIR, 'assembly-2025.html'));
    const senSample = await readSavedSample(join(WI_FIXTURES_DIR, 'senate-2025.html'));

    const makeCtx = (
      today: string,
      responses: Readonly<Record<string, Uint8Array | '404' | '503'>>,
    ) => {
      const requested: string[] = [];
      const cache = new Map<string, Uint8Array>();
      const warnings: string[] = [];
      const ctx = {
        today,
        fetcher: {
          fetch: (req: { readonly url: string }) => {
            requested.push(req.url);
            const entry = responses[req.url];
            if (entry === undefined || entry === '404') {
              return Promise.resolve({ kind: 'not_found' as const });
            }
            if (entry === '503') {
              return Promise.resolve({ kind: 'server_error' as const });
            }
            const key = `cache:${req.url}`;
            cache.set(key, entry);
            return Promise.resolve({ kind: 'ok' as const, cacheKey: key });
          },
        },
        bucket: {
          getBytes: (key: string) => Promise.resolve(cache.get(key) ?? null),
        },
        log: {
          warn: (event: string) => {
            warnings.push(event);
          },
        },
      } as unknown as Parameters<typeof loadWiIncomingMembers>[0];
      return { ctx, requested, warnings };
    };

    // Before 2027-01-04: gated off without making requests.
    const before = makeCtx('2027-01-03', {});
    expect(await loadWiIncomingMembers(before.ctx)).toBeNull();
    expect(before.requested).toEqual([]);

    // On 2027-01-04: reads member lists first and returns 99 Assembly + 17 odd Senate = 116.
    const onOpening = makeCtx('2027-01-04', {
      [WI_ASSEMBLY_MEMBERS_URL_2027]: asmSample.bytes,
      [WI_SENATE_MEMBERS_URL_2027]: senSample.bytes,
    });
    const loaded = await loadWiIncomingMembers(onOpening.ctx);
    expect(loaded).not.toBeNull();
    expect(loaded).toHaveLength(116);
    expect(loaded?.filter((r) => r.chamber === 'lower')).toHaveLength(99);
    expect(loaded?.filter((r) => r.chamber === 'upper')).toHaveLength(17);
    expect(onOpening.requested).toEqual([WI_ASSEMBLY_MEMBERS_URL_2027, WI_SENATE_MEMBERS_URL_2027]);

    // Member-list 503 on Senate falls back to first-day Senate journal HTML.
    const oddJournalHtml = `<html><body><div data-path="/1">Statement of Canvass</div><div data-path="/2">Senate District Elected</div>${Array.from(
      { length: 17 },
      (_, i) =>
        `<div data-path="/r${String(i)}">${String(i * 2 + 1)}th District Member${String(i + 1)} Person</div>`,
    ).join('')}<div data-path="/end">Done in the City of Milwaukee</div></body></html>`;
    const fallback = makeCtx('2027-01-04', {
      [WI_ASSEMBLY_MEMBERS_URL_2027]: asmSample.bytes,
      [WI_SENATE_MEMBERS_URL_2027]: '503',
      [WI_SENATE_JOURNAL_URL_2027]: Buffer.from(oddJournalHtml, 'utf8'),
    });
    const loadedFallback = await loadWiIncomingMembers(fallback.ctx);
    expect(loadedFallback).toHaveLength(116);
    expect(fallback.requested).toEqual([
      WI_ASSEMBLY_MEMBERS_URL_2027,
      WI_SENATE_MEMBERS_URL_2027,
      WI_SENATE_JOURNAL_URL_2027,
    ]);

    // Fails closed to null when both member list and journal fail.
    const failed = makeCtx('2027-01-04', {
      [WI_ASSEMBLY_MEMBERS_URL_2027]: '404',
      [WI_SENATE_MEMBERS_URL_2027]: '404',
    });
    expect(await loadWiIncomingMembers(failed.ctx)).toBeNull();
    expect(failed.warnings).toContain('records.wi_incoming_incomplete');
  });
});

describe('Oklahoma Legislature incoming members (House 101 roster + Senate sole filers)', () => {
  it('parses all 101 House districts from the real okhouse.gov __NEXT_DATA__ fixture with valid sidecar', async () => {
    const fixturePath = join(
      import.meta.dirname,
      '__fixtures__',
      'ok-house-representatives-2026-12-27.html',
    );
    const sample = await readSavedSample(fixturePath);
    const html = new TextDecoder('utf-8').decode(sample.bytes);

    const members = parseOkHouseIncomingMembers(html, OK_TERM_START_2026);
    expect(members).toHaveLength(OK_HOUSE_SEATS);
    expect(members.map((m) => Number(m.district))).toEqual(
      Array.from({ length: OK_HOUSE_SEATS }, (_, i) => i + 1),
    );
    expect(members.every((m) => m.chamber === 'lower')).toBe(true);
    expect(members.every((m) => m.start === '2026-11-18')).toBe(true);
    expect(members.every((m) => m.party === 'Republican' || m.party === 'Democratic')).toBe(true);
    expect(
      members.filter((m) => m.portraitUrl !== null && m.portraitUrl.startsWith('https://')).length,
    ).toBeGreaterThanOrEqual(99);
    // Zero personal contact data appears anywhere in parsed output.
    expect(JSON.stringify(members)).not.toMatch(/@|\b\d{3}-\d{3}-\d{4}\b/u);
  });

  it('parses Oklahoma Senate sole filers (including unexpired District 17) and loads House + Senate without touching oksenate.gov', async () => {
    const header = [
      'filing_county',
      'office_code',
      'filing_date',
      'type_description',
      'office_type',
      'office_description',
      'entity_name',
      'removal_date',
      'removal_reason',
      'first_name',
      'middle_name',
      'last_name',
      'suffix',
    ];
    const row = (cells: readonly string[]) => cells.map((c) => `"${c}"`).join(',');
    const senateCsv = new TextEncoder().encode(
      [
        row(header),
        row([
          'STATE',
          '17',
          '04/08/2026',
          'Special',
          'SEN',
          'State Senator, District 17 (Unexpired)',
          '',
          '',
          '',
          'Rachel',
          '',
          'Dawson',
          '',
        ]),
        row([
          'STATE',
          '38',
          '04/08/2026',
          'Regular',
          'SEN',
          'State Senator, District 38',
          '',
          '',
          '',
          'Brent',
          '',
          'Howard',
          '',
        ]),
        // Contested Senate district -> must NOT be emitted as sole filer
        row([
          'STATE',
          '40',
          '04/08/2026',
          'Regular',
          'SEN',
          'State Senator, District 40',
          '',
          '',
          '',
          'First',
          '',
          'Contender',
          '',
        ]),
        row([
          'STATE',
          '40',
          '04/09/2026',
          'Regular',
          'SEN',
          'State Senator, District 40',
          '',
          '',
          '',
          'Second',
          '',
          'Contender',
          '',
        ]),
      ].join('\r\n') + '\r\n',
    );

    const senators = parseOkSenateSoleFilers(senateCsv, { asOf: '2027-01-07' });
    expect(senators).toEqual([
      {
        chamber: 'upper',
        sourceId: 'ok-sen-17',
        name: 'Rachel Dawson',
        givenName: 'Rachel',
        familyName: 'Dawson',
        district: '17',
        party: null,
        start: '2026-11-18',
        end: null,
      },
      {
        chamber: 'upper',
        sourceId: 'ok-sen-38',
        name: 'Brent Howard',
        givenName: 'Brent',
        familyName: 'Howard',
        district: '38',
        party: null,
        start: '2026-11-18',
        end: null,
      },
    ]);

    const fixturePath = join(
      import.meta.dirname,
      '__fixtures__',
      'ok-house-representatives-2026-12-27.html',
    );
    const houseSample = await readSavedSample(fixturePath);
    const bucket = createMemoryBucket();
    await bucket.putBytes('cache/ok-house.html', houseSample.bytes, 'text/html');
    await putRawSnapshot(bucket, {
      state: OK_FILINGS_STATE,
      source: OK_FILINGS_SOURCE_ID,
      now: new Date('2027-01-07T12:00:00.000Z'),
      ext: 'csv',
      body: senateCsv,
      url: OK_FILINGS_EXTRACT_URL,
      status: 200,
    });

    const requestedUrls: string[] = [];
    const ctx = {
      today: '2027-01-07',
      bucket,
      fetcher: {
        fetch: (req: { readonly url: string }) => {
          requestedUrls.push(req.url);
          if (req.url === OK_HOUSE_MEMBERS_URL) {
            return Promise.resolve({ kind: 'ok' as const, cacheKey: 'cache/ok-house.html' });
          }
          return Promise.resolve({ kind: 'failed' as const });
        },
      },
      log: { warn: () => undefined },
    } as unknown as Parameters<typeof loadOkIncomingMembers>[0];

    const loaded = await loadIncomingSessionMembers(ctx, 'OK');
    expect(loaded).not.toBeNull();
    expect(loaded?.filter((m) => m.chamber === 'lower')).toHaveLength(101);
    expect(loaded?.filter((m) => m.chamber === 'upper')).toHaveLength(2);
    expect(requestedUrls).toEqual([OK_HOUSE_MEMBERS_URL]);
    expect(requestedUrls.some((u) => u.includes('oksenate.gov'))).toBe(false);

    // Fails closed when House fetch returns truncated/error response.
    const badCtx = {
      today: '2027-01-07',
      bucket,
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'challenge' as const }),
      },
      log: { warn: () => undefined },
    } as unknown as Parameters<typeof loadOkIncomingMembers>[0];
    expect(await loadOkIncomingMembers(badCtx)).toBeNull();
  });

  it('hands newly seated WA and NC members to ownSiteBase and caps departed open-ended memberships so 2027 roll calls link to incoming legislators', () => {
    const context: OwnSiteContextFile = {
      state: 'NC',
      dump_month: '2026-12',
      last_modified: '2026-12-09',
      built_at: '2026-12-09T00:00:00.000Z',
      chambers: { 'nc-house': 'org-nc-house', 'nc-senate': 'org-nc-senate' },
      sessions: [
        {
          id: 'ocd-session-2025',
          identifier: '2025',
          start: '2025-01-11',
          end: '2026-07-01',
        },
      ],
      names: [
        // Departing legislator shares surname "Carter" with incoming 2027 legislator.
        { orgId: 'org-nc-house', name: 'Carter', personId: 'ocd-person/departing-carter' },
      ],
      tables: {
        opencivicdata_person: [
          {
            id: 'ocd-person/departing-carter',
            name: 'Robert Carter',
            given_name: 'Robert',
            family_name: 'Carter',
          },
        ],
        opencivicdata_membership: [
          {
            person_id: 'ocd-person/departing-carter',
            organization_id: 'org-nc-house',
            start_date: '2025-01-11',
            end_date: null,
          },
        ],
        opencivicdata_bill: [],
      },
    };

    const incoming: RosterMember[] = [
      {
        personId: 'ocd-person/incoming-carter',
        orgId: 'org-nc-house',
        name: 'Maya Carter',
        givenName: 'Maya',
        familyName: 'Carter',
        district: '42',
        party: 'Democratic',
        start: '2027-01-13',
        end: null,
      },
    ];

    const base = ownSiteBase(context, '2027-01-13', {
      roster: incoming,
      completeChambers: new Set(['org-nc-house']),
      turnoverStartByOrg: new Map([['org-nc-house', '2027-01-13']]),
      dailySessions: [
        { id: '2027', name: '2027-2028 Session', start: '2027-01-13', end: '2028-07-01' },
      ],
    });

    // Old session date (2026-06-10) still links to the departing legislator.
    expect(base.names.resolve('org-nc-house', 'Carter', '2026-06-10')).toEqual({
      personId: 'ocd-person/departing-carter',
    });
    // New session date (2027-01-13) links strictly to the incoming legislator, not the leaver.
    expect(base.names.resolve('org-nc-house', 'Carter', '2027-01-13')).toEqual({
      personId: 'ocd-person/incoming-carter',
    });
    // Configured 2027 session is available even before the monthly dump carries it.
    expect(base.sessions.some((s) => s.identifier === '2027')).toBe(true);

    // Direct helper check for WA Jan 11 district turnover.
    const waHandover = applySessionHandover({
      memberships: new Map([
        ['ocd-person/wa-leaver', [{ orgId: 'org-wa-house', start: '2025-01-13', end: null }]],
      ]),
      dumpRoster: [
        {
          personId: 'ocd-person/wa-leaver',
          name: 'Alex Morgan',
          district: '15',
        },
      ],
      incomingRoster: [
        {
          personId: 'ocd-person/wa-incoming',
          orgId: 'org-wa-house',
          name: 'Taylor Morgan',
          district: '15',
          start: '2027-01-11',
          end: null,
        },
      ],
    });
    expect(waHandover.cappedDeparted).toBe(1);
    expect(waHandover.memberships.get('ocd-person/wa-leaver')?.[0]?.end).toBe('2027-01-10');
  });

  it('keeps a Washington member on a turnover hold active when no other person holds the seat', async () => {
    const bucket = createMemoryBucket();
    const writeNdjson = async (file: string, rows: readonly Record<string, unknown>[]) => {
      const payload = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
      await bucket.putBytes(
        bucketKeys.stageOut('s02-known', 'WA', file),
        gzipSync(Buffer.from(payload, 'utf8')),
        'application/gzip',
      );
    };

    await writeNdjson('offices.ndjson.gz', [
      {
        source_key: 'wa:house:15:pos-1',
        office_type_id: 'state-house',
        district_key: 'us:wa:sldl:15',
      },
      {
        source_key: 'wa:house:15:pos-2',
        office_type_id: 'state-house',
        district_key: 'us:wa:sldl:15',
      },
      {
        source_key: 'wa:house:22:pos-1',
        office_type_id: 'state-house',
        district_key: 'us:wa:sldl:22',
      },
    ]);
    await writeNdjson('people.ndjson.gz', [
      {
        source_key: 'openstates:ocd-person/wa-continuing',
        name: 'Hannah Lindholm',
        first_name: 'Hannah',
        last_name: 'Lindholm',
        party: 'Democratic',
      },
      {
        source_key: 'openstates:ocd-person/wa-held-marked',
        name: 'David Morales',
        first_name: 'David',
        last_name: 'Morales',
        party: 'Republican',
      },
      {
        source_key: 'openstates:ocd-person/wa-replaced-old',
        name: 'Jordan Mercer',
        first_name: 'Jordan',
        last_name: 'Mercer',
        party: 'Democratic',
      },
      {
        source_key: 'openstates:ocd-person/wa-replaced-new',
        name: 'Casey Mercer',
        first_name: 'Casey',
        last_name: 'Mercer',
        party: 'Democratic',
      },
    ]);
    await writeNdjson('officeholders.ndjson.gz', [
      // Continuing member still carries prior term_end (2027-01-10) during 60-day turnover hold.
      {
        office_key: 'wa:house:15:pos-1',
        person_key: 'openstates:ocd-person/wa-continuing',
        since: '2025-01-13',
        term_end: '2027-01-10',
      },
      // Member on a seat with both old term_end and term_ended_on hold mark, no successor on seat.
      {
        office_key: 'wa:house:22:pos-1',
        person_key: 'openstates:ocd-person/wa-held-marked',
        since: '2025-01-13',
        term_end: '2027-01-10',
        term_ended_on: '2027-01-10',
      },
      // Seat where another person actually took over Position 2 on 2027-01-11.
      {
        office_key: 'wa:house:15:pos-2',
        person_key: 'openstates:ocd-person/wa-replaced-old',
        since: '2025-01-13',
        term_end: '2027-01-10',
        term_ended_on: '2027-01-10',
      },
      {
        office_key: 'wa:house:15:pos-2',
        person_key: 'openstates:ocd-person/wa-replaced-new',
        since: '2027-01-11',
        term_end: '2029-01-08',
      },
    ]);

    const context: OwnSiteContextFile = {
      state: 'WA',
      dump_month: '2026-12',
      last_modified: '2026-12-09',
      built_at: '2026-12-09T00:00:00.000Z',
      chambers: { 'wa-house': 'org-wa-house', 'wa-senate': 'org-wa-senate' },
      sessions: [
        {
          id: 'ocd-session-2025',
          identifier: '2025-2026',
          start: '2025-01-13',
          end: '2026-04-01',
        },
      ],
      names: [
        { orgId: 'org-wa-house', name: 'Lindholm', personId: 'ocd-person/wa-continuing' },
        { orgId: 'org-wa-house', name: 'Morales', personId: 'ocd-person/wa-held-marked' },
        { orgId: 'org-wa-house', name: 'Mercer', personId: 'ocd-person/wa-replaced-old' },
      ],
      tables: {
        opencivicdata_person: [
          {
            id: 'ocd-person/wa-continuing',
            name: 'Hannah Lindholm',
            given_name: 'Hannah',
            family_name: 'Lindholm',
          },
          {
            id: 'ocd-person/wa-held-marked',
            name: 'David Morales',
            given_name: 'David',
            family_name: 'Morales',
          },
          {
            id: 'ocd-person/wa-replaced-old',
            name: 'Jordan Mercer',
            given_name: 'Jordan',
            family_name: 'Mercer',
          },
        ],
        opencivicdata_membership: [
          {
            person_id: 'ocd-person/wa-continuing',
            organization_id: 'org-wa-house',
            start_date: '2025-01-13',
            end_date: null,
          },
          {
            person_id: 'ocd-person/wa-held-marked',
            organization_id: 'org-wa-house',
            start_date: '2025-01-13',
            end_date: null,
          },
          {
            person_id: 'ocd-person/wa-replaced-old',
            organization_id: 'org-wa-house',
            start_date: '2025-01-13',
            end_date: null,
          },
        ],
        opencivicdata_bill: [],
      },
    };

    const daily = {
      state: 'WA',
      openstates: {
        jurisdiction: 'ocd-jurisdiction/country:us/state:wa/government',
        sessions: [
          { id: '2027-2028', name: '2027-2028 Regular Session', start: '2027-01-11', end: null },
        ],
      },
      own_source: { parser: 'wa-lws', url: 'https://wslwebservices.leg.wa.gov/' },
    } as unknown as DailyRecordsFile;

    const ctx = fixtureContext(bucket, { now: new Date('2027-01-20T12:00:00.000Z') });
    const handover = await loadStateLegislativeHandover(ctx, 'WA', context, daily);
    const base = ownSiteBase(context, '2027-01-11', {
      roster: handover.roster,
      completeChambers: handover.completeChambers,
      turnoverStartByOrg: handover.turnoverStartByOrg,
      dailySessions: daily.openstates.sessions,
    });

    // Votes on 2027-01-20 still reach continuing members carrying a passed term_end or hold mark.
    expect(base.names.resolve('org-wa-house', 'Lindholm', '2027-01-20')).toEqual({
      personId: 'ocd-person/wa-continuing',
    });
    expect(base.names.resolve('org-wa-house', 'Morales', '2027-01-20')).toEqual({
      personId: 'ocd-person/wa-held-marked',
    });
    // Replaced seat cuts off the departed member and routes 2027 votes to the newly seated member.
    expect(base.names.resolve('org-wa-house', 'Mercer', '2027-01-20')).toEqual({
      personId: 'ocd-person/wa-replaced-new',
    });
    // Historical vote before turnover still resolves to the former holder.
    expect(base.names.resolve('org-wa-house', 'Mercer', '2026-03-01')).toEqual({
      personId: 'ocd-person/wa-replaced-old',
    });
  });

  it('does not cut off a member in applySessionHandover from a passed end date alone when no other person holds the district', () => {
    const heldOnly = applySessionHandover({
      memberships: new Map([
        ['ocd-person/wa-staying', [{ orgId: 'org-wa-house', start: '2025-01-13', end: null }]],
      ]),
      dumpRoster: [
        {
          personId: 'ocd-person/wa-staying',
          name: 'Hannah Lindholm',
          district: '15',
        },
      ],
      incomingRoster: [
        {
          personId: 'ocd-person/wa-staying',
          orgId: 'org-wa-house',
          name: 'Hannah Lindholm',
          district: '15',
          start: '2025-01-13',
          end: '2027-01-10',
        },
      ],
    });
    expect(heldOnly.cappedDeparted).toBe(0);
    expect(heldOnly.memberships.get('ocd-person/wa-staying')?.[0]?.end).toBeNull();
    const index = createNameIndexWithIncoming({
      dumpLinks: [{ orgId: 'org-wa-house', name: 'Lindholm', personId: 'ocd-person/wa-staying' }],
      aliases: [],
      memberships: heldOnly.memberships,
      roster: heldOnly.roster,
    });
    expect(index.resolve('org-wa-house', 'Lindholm', '2027-01-20')).toEqual({
      personId: 'ocd-person/wa-staying',
    });
  });
});
