import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError, billKey } from '../common.ts';
import type { RosterMember } from '../common.ts';
import {
  NH_ROLLCALLS_HOST,
  NH_ROLLCALLS_PARSER_ID,
  nhBulkFileUrl,
  nhRollCallPageUrl,
  parseNhLegislators,
  parseRollCalls,
} from './nh-rollcalls.ts';

const CHAMBERS = {
  'nh-house': 'ocd-organization/nh-house',
  'nh-senate': 'ocd-organization/nh-senate',
};

const SESSIONS = [
  { id: 'sess-2026', identifier: '2026', start: '2026-01-01', end: '2026-12-31' },
  { id: 'sess-2027', identifier: '2027', start: '2027-01-01', end: '2027-12-31' },
];

const ROSTER: RosterMember[] = [
  {
    personId: 'ocd-person/nh-s-carson',
    orgId: CHAMBERS['nh-senate'],
    name: 'Sharon Carson',
    givenName: 'Sharon',
    familyName: 'Carson',
    district: '14',
    party: 'Republican',
    start: '2024-12-04',
    end: null,
  },
  {
    personId: 'ocd-person/nh-s-altschiller',
    orgId: CHAMBERS['nh-senate'],
    name: 'Debra Altschiller',
    givenName: 'Debra',
    familyName: 'Altschiller',
    district: '24',
    party: 'Democratic',
    start: '2024-12-04',
    end: null,
  },
  {
    personId: 'ocd-person/nh-h-new1',
    orgId: CHAMBERS['nh-house'],
    name: 'Elena Kowalski',
    givenName: 'Elena',
    familyName: 'Kowalski',
    district: 'Hillsborough 12',
    party: 'Democratic',
    start: '2027-01-06',
    end: null,
  },
  {
    personId: 'ocd-person/nh-h-new2',
    orgId: CHAMBERS['nh-house'],
    name: 'David Morales',
    givenName: 'David',
    familyName: 'Morales',
    district: 'Rockingham 8',
    party: 'Republican',
    start: '2027-01-06',
    end: null,
  },
];

const LEGISLATORS_TXT = [
  '\ufeff101|Carson|Sharon||s|9001|12 Main St|Londonderry|NH|03053|603-555-0100|sharon@example.com|14|R',
  '102|Altschiller|Debra||s|9002|99 Elm St|Stratham|NH|03885|603-555-0101|debra@example.com|24|D',
  '201|Kowalski|Elena||h|9101|44 Pine Rd|Nashua|NH|03060|603-555-0102|elena@example.com|Hillsborough 12|D',
  '202|Morales|David||h|9102|77 Oak Ln|Salem|NH|03079|603-555-0103|david@example.com|Rockingham 8|R',
].join('\n');

const SUMMARY_TXT = [
  '\ufeff2026|S|1|SR 1|Adopt Senate Rules|1|1|Passed|Rules adoption',
  '2027|H|1|HB 101|Ought to Pass|1|1|Passed|House floor passage',
].join('\n');

const HISTORY_TXT = [
  '\ufeff2026|S|1|0|101|SR 1|Yea|12/02/2026 10:15:00 AM',
  '2026|S|1|0|9002|SR 1|Nay|12/02/2026 10:15:00 AM',
  '2027|H|1|0|201|HB 101|Yea|01/06/2027 11:00:00 AM',
  '2027|H|1|0|9102|HB 101|Nay|01/06/2027 11:00:00 AM',
].join('\n');

describe('nh-rollcalls native parser', () => {
  it('exports the expected parser id, host, and URLs', () => {
    expect(NH_ROLLCALLS_PARSER_ID).toBe('nh-rollcalls');
    expect(NH_ROLLCALLS_HOST).toBe('gc.nh.gov');
    expect(nhBulkFileUrl('RollCallSummary.txt')).toBe(
      'https://gc.nh.gov/dynamicdatafiles/RollCallSummary.txt',
    );
    expect(nhRollCallPageUrl(2027, 'H', 12)).toBe(
      'https://gc.nh.gov/bill_status/legacy/bs2016/Roll_Calls/billstatus_rcdetails.aspx?vs=12&sy=2027&lb=H',
    );
  });

  it('parses legislators.txt in memory with both id and employee number while discarding PII', () => {
    const map = parseNhLegislators(LEGISLATORS_TXT);
    expect(map.get('101')).toEqual({
      name: 'Sharon Carson',
      chamber: 'S',
      district: '14',
      party: 'R',
    });
    expect(map.get('e9002')?.name).toBe('Debra Altschiller');
    const serialized = JSON.stringify([...map.entries()]);
    expect(serialized).not.toContain('Main St');
    expect(serialized).not.toContain('603-555');
    expect(serialized).not.toContain('@example.com');
  });

  it('reads December 2026 Senate and January 2027 House bulk calls including first-term members', () => {
    const names = new NameIndex({
      dumpLinks: [],
      aliases: [],
      memberships: new Map(),
      roster: ROSTER,
    });
    const bills = new Map([
      [billKey('sess-2026', 'SR 1'), 'ocd-bill/nh-sr1'],
      [billKey('sess-2027', 'HB 101'), 'ocd-bill/nh-hb101'],
    ]);

    const result = parseRollCalls(
      [
        { url: nhBulkFileUrl('RollCallSummary.txt'), body: SUMMARY_TXT },
        { url: nhBulkFileUrl('RollCallHistory.txt'), body: HISTORY_TXT },
        { url: nhBulkFileUrl('legislators.txt'), body: LEGISLATORS_TXT },
      ],
      { chambers: CHAMBERS, sessions: SESSIONS, bills, names },
    );

    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.counts).toMatchObject({ roll_calls: 2, members_linked: 4 });
    expect(result.rollCalls.map((r) => [r.bodyKey, r.voteDate, r.billIdentifier])).toEqual([
      ['nh-senate', '2026-12-02', 'SR 1'],
      ['nh-house', '2027-01-06', 'HB 101'],
    ]);
    expect(
      result.rows.opencivicdata_personvote.map((v) => [
        v['voter_id'],
        v['option'],
        v['voter_name'],
      ]),
    ).toEqual([
      ['ocd-person/nh-s-carson', 'yes', null],
      ['ocd-person/nh-s-altschiller', 'no', null],
      ['ocd-person/nh-h-new1', 'yes', null],
      ['ocd-person/nh-h-new2', 'no', null],
    ]);
  });

  it('respects ctx.from and reports tally mismatches cleanly', () => {
    const names = new NameIndex({
      dumpLinks: [],
      aliases: [],
      memberships: new Map(),
      roster: ROSTER,
    });
    const mismatchedSummary = '2027|H|1|HB 101|Ought to Pass|3|1|Passed|House floor passage';
    const result = parseRollCalls(
      [
        {
          url: nhBulkFileUrl('RollCallSummary.txt'),
          body: `${SUMMARY_TXT.split('\n')[0] ?? ''}\n${mismatchedSummary}`,
        },
        { url: nhBulkFileUrl('RollCallHistory.txt'), body: HISTORY_TXT },
        { url: nhBulkFileUrl('legislators.txt'), body: LEGISLATORS_TXT },
      ],
      { chambers: CHAMBERS, sessions: SESSIONS, bills: new Map(), names, from: '2027-01-01' },
    );

    expect(result.counts['before_from']).toBe(1);
    expect(result.rollCalls).toHaveLength(1);
    expect(result.reports).toHaveLength(1);
    expect(result.reports[0]?.reason).toBe('tally_mismatch');
    expect(result.reports[0]?.detail).toBe('yes stated 3 listed 1');
  });

  it('parses the fallback HTML roll-call detail page', () => {
    const html = `<!doctype html><html><body>
      <h2>House Roll Call - HB 101</h2>
      <table>
        <tr><td>Vote Date</td><td>01/06/2027</td></tr>
        <tr><td>Question</td><td>Ought to Pass</td></tr>
        <tr><td>Yeas</td><td>1</td><td>Nays</td><td>1</td></tr>
      </table>
      <p>2 members</p>
      <table>
        <tr><td>Kowalski, Elena</td><td>Hillsborough 12</td><td>Yea</td></tr>
        <tr><td>Morales, David</td><td>Rockingham 8</td><td>Nay</td></tr>
      </table>
    </body></html>`;
    const names = new NameIndex({
      dumpLinks: [],
      aliases: [],
      memberships: new Map(),
      roster: ROSTER,
    });

    const result = parseRollCalls([{ url: nhRollCallPageUrl(2027, 'H', 1), body: html }], {
      chambers: CHAMBERS,
      sessions: SESSIONS,
      bills: new Map(),
      names,
    });

    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(1);
    expect(result.rollCalls[0]?.billIdentifier).toBe('HB 101');
    expect(result.counts['members_linked']).toBe(2);
  });

  it('throws OwnSiteFormatError when required bulk files are missing', () => {
    const names = new NameIndex({ dumpLinks: [], aliases: [], memberships: new Map() });
    expect(() =>
      parseRollCalls([{ url: nhBulkFileUrl('RollCallSummary.txt'), body: SUMMARY_TXT }], {
        chambers: CHAMBERS,
        sessions: SESSIONS,
        bills: new Map(),
        names,
      }),
    ).toThrow(OwnSiteFormatError);
  });
});
