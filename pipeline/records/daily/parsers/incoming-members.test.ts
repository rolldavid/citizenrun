import { describe, expect, it } from 'vitest';
import {
  applySessionHandover,
  buildIncomingRoster,
  createNameIndexWithIncoming,
  parseNhIncomingLegislators,
  parseVaIncomingMembers,
} from './incoming-members.ts';
import type { RosterMember } from './common.ts';
import { ownSiteBase } from '../../openstates.ts';
import type { OwnSiteContextFile } from '../../openstates.ts';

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
});
