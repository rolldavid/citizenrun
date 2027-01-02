import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  parseRollCalls,
  parseVtBillStatus,
  parseVtBillsIntroduced,
  parseVtRollCallSummaries,
  vtBillRollCallsUrl,
  vtBillStatusUrl,
  vtRollCallDetailsUrl,
} from './vt-json.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000004101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000004102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000004201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000004202';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000004203';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-06', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-06', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-06', end: null }]],
    ]),
    roster: [
      {
        personId: REP_A,
        orgId: HOUSE_ORG,
        name: 'Morgan Mercer',
        familyName: 'Mercer',
        town: 'Montpelier',
      },
      {
        personId: REP_B,
        orgId: HOUSE_ORG,
        name: 'Jordan Mercer',
        familyName: 'Mercer',
        town: 'Burlington',
      },
      {
        personId: REP_C,
        orgId: HOUSE_ORG,
        name: 'Casey Aldridge',
        familyName: 'Aldridge',
        town: 'Rutland',
      },
    ],
  });
  return {
    chambers: { 'vt-house': HOUSE_ORG, 'vt-senate': SENATE_ORG },
    sessions: [
      { id: 'sess-2027-2028', identifier: '2027-2028', start: '2027-01-06', end: '2028-05-31' },
    ],
    bills: new Map([['sess-2027-2028|H 2', 'ocd-bill/00000000-0000-4000-8000-000000004301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const STATUS_HTML = `<html><body>
  <a id="subtab-status-roll-call">Roll Call Votes (1)</a>
  <script>$(function(){ $('#bill-roll-call-table').DataTable({ "ajax": { "url": "bill/loadBillRollCalls/2028/109" } }); });</script>
</body></html>`;

const SUMMARY_JSON = JSON.stringify({
  data: [
    {
      ChamberCode: 'H',
      Chamber: 'House',
      SessionMeetingDate: '1/22/2027',
      VoteHeaderID: '14',
      Biennium: '2028',
      FullStatus1:
        'Which was agreed to on a Roll Call [Passed -- Needed 2 of 2 to Pass -- Yeas = 2, Nays = 1]',
    },
  ],
});

const DETAIL_JSON = JSON.stringify({
  data: [
    { PersonID: '1001', MemberName: 'Mercer of Montpelier', MemberVote: 'Yea' },
    { PersonID: '1002', MemberName: 'Mercer of Burlington', MemberVote: 'Nay' },
    { PersonID: '1003', MemberName: 'Aldridge of Rutland', MemberVote: 'Yea' },
  ],
});

describe('vt-json native roll-call parser', () => {
  it('parses introduced bills, status page bill ID, roll-call summaries, and member vote details with town disambiguation', () => {
    const bills = parseVtBillsIntroduced(
      JSON.stringify({
        data: [
          { BillNumber: 'H.1', ActNo: '' },
          { BillNumber: 'H.2', ActNo: '4' },
        ],
      }),
    );
    expect(bills).toEqual(['H.2', 'H.1']);

    const statusInfo = parseVtBillStatus(STATUS_HTML, vtBillStatusUrl(2028, 'H.2'));
    expect(statusInfo).toEqual({
      billNumber: 'H.2',
      biennium: 2028,
      billId: '109',
      rollCallCount: 1,
    });
    expect(parseVtRollCallSummaries(SUMMARY_JSON, '2027-01-01')).toEqual([
      { voteHeaderId: '14', date: '2027-01-22' },
    ]);

    const result = parseRollCalls(
      [
        { url: vtBillStatusUrl(2028, 'H.2'), body: STATUS_HTML },
        { url: vtBillRollCallsUrl(2028, 109), body: SUMMARY_JSON },
        { url: vtRollCallDetailsUrl(2028, 14), body: DETAIL_JSON },
      ],
      makeContext('2027-01-01'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(1);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'vt-house',
      voteDate: '2027-01-22',
      billIdentifier: 'H 2',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(3);
    expect(
      result.rows.opencivicdata_personvote.find((r) => r['voter_id'] === REP_A)?.['option'],
    ).toBe('yes');
    expect(
      result.rows.opencivicdata_personvote.find((r) => r['voter_id'] === REP_B)?.['option'],
    ).toBe('no');
  });

  it('holds back stated vs listed tally mismatches, skips unofficial hosts, and throws on bad JSON', () => {
    const mismatchSummary = SUMMARY_JSON.replace('Yeas = 2', 'Yeas = 5');
    const held = parseRollCalls(
      [
        { url: vtBillRollCallsUrl(2028, 109), body: mismatchSummary },
        { url: vtRollCallDetailsUrl(2028, 14), body: DETAIL_JSON },
      ],
      makeContext(),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [{ url: 'https://unofficial.example.org/bill/loadBillRollCalls/2028/109', body: '{}' }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls([{ url: vtBillRollCallsUrl(2028, 109), body: 'not-json' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
  });
});
