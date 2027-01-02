import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  neBillVotesListUrl,
  neSummarySheetUrl,
  neVoteDetailUrl,
  parseNeBillVoteLinks,
  parseNeSummaryDocumentIds,
  parseRollCalls,
} from './ne-votes.ts';

const LEG_ORG = 'ocd-organization/00000000-0000-4000-8000-000000005101';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000005201';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000005202';
const SEN_C = 'ocd-person/00000000-0000-4000-8000-000000005203';
const SEN_D = 'ocd-person/00000000-0000-4000-8000-000000005204';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [SEN_A, [{ orgId: LEG_ORG, start: '2027-01-06', end: null }]],
      [SEN_B, [{ orgId: LEG_ORG, start: '2027-01-06', end: null }]],
      [SEN_C, [{ orgId: LEG_ORG, start: '2027-01-06', end: null }]],
      [SEN_D, [{ orgId: LEG_ORG, start: '2027-01-06', end: null }]],
    ]),
    roster: [
      { personId: SEN_A, orgId: LEG_ORG, name: 'Alex Aldridge', familyName: 'Aldridge' },
      { personId: SEN_B, orgId: LEG_ORG, name: 'Morgan Halstead', familyName: 'Halstead' },
      { personId: SEN_C, orgId: LEG_ORG, name: 'Taylor Hollis', familyName: 'Hollis' },
      { personId: SEN_D, orgId: LEG_ORG, name: 'Casey Prescott', familyName: 'Prescott' },
    ],
  });
  return {
    chambers: { 'ne-legislature': LEG_ORG },
    sessions: [{ id: 'sess-110', identifier: '110', start: '2027-01-06', end: '2028-04-20' }],
    bills: new Map([['sess-110|LB 1', 'ocd-bill/00000000-0000-4000-8000-000000005301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const VOTE_DETAIL_HTML = `<!DOCTYPE html><html><body>
<div class="card mb-2 mt-2">
  <div class="card-header leg-header">LB1 - Synthetic appropriation bill</div>
  <table class="table">
    <tr><td><span><b>Stage:</b> General File</span> <span><b>Date of Vote:</b> January 29, 2027</span></td></tr>
    <tr><td><span><b>Motion/Amendment:</b> ADVANCE TO E&amp;R INITIAL</span></td></tr>
    <tr><td><span><b>Totals:</b> <b>Yes:</b> 2 <b>No:</b> 0 <b>Present Not Voting:</b> 1 <b>Absent Not Voting:</b> 0 <b>Excused Not Voting:</b> 1</span></td></tr>
  </table>
</div>
<div id="by_vote_viewport">
  <div class="card"><div class="card-header">Yes : 2</div><table><tr><td class="row"><div class="col">Aldridge</div><div class="col">Halstead</div></td></tr></table></div>
  <div class="card"><div class="card-header">No : 0</div><table></table></div>
  <div class="card"><div class="card-header">Present Not Voting : 1</div><table><tr><td class="row"><div class="col">Hollis</div></td></tr></table></div>
  <div class="card"><div class="card-header">Excused Not Voting : 1</div><table><tr><td class="row"><div class="col">Prescott</div></td></tr></table></div>
</div>
</body></html>`;

describe('ne-votes native roll-call parser', () => {
  it('extracts summary DocumentIDs, bill vote KeyIDs, and parses recorded vote details with tally checks', () => {
    const docIds = parseNeSummaryDocumentIds(
      `<a href="/bills/view_bill.php?DocumentID=58014">LB1</a>
       <a href="/bills/view_bill.php?DocumentID=58014">LB1</a>
       <a href="https://unofficial.example.org/bills/view_bill.php?DocumentID=99999">Other</a>`,
      neSummarySheetUrl('2027-01-29'),
    );
    expect(docIds).toEqual(['58014']);

    const voteLinks = parseNeBillVoteLinks(
      `<table>
        <tr><td>January 10, 2027</td><td>General File</td><td>Advance</td><td>40-1-0</td><td><a href="view_votes.php?KeyID=11000">View</a></td></tr>
        <tr><td>January 29, 2027</td><td>General File</td><td>Advance</td><td>47-0-1</td><td><a href="view_votes.php?KeyID=11440">View</a></td></tr>
      </table>`,
      neBillVotesListUrl(58014),
      '2027-01-20',
    );
    expect(voteLinks).toEqual([
      { keyId: '11440', url: neVoteDetailUrl(11440), date: '2027-01-29' },
    ]);

    const result = parseRollCalls(
      [{ url: neVoteDetailUrl(11440), body: VOTE_DETAIL_HTML }],
      makeContext('2027-01-20'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(1);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'ne-legislature',
      voteDate: '2027-01-29',
      billIdentifier: 'LB 1',
      motionText: 'General File - ADVANCE TO E&R INITIAL',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(4);
  });

  it('holds back tally mismatches, skips unofficial hosts, and throws on malformed HTML', () => {
    const mismatch = VOTE_DETAIL_HTML.replace('<b>Yes:</b> 2', '<b>Yes:</b> 4');
    const held = parseRollCalls(
      [{ url: neVoteDetailUrl(11440), body: mismatch }],
      makeContext('2027-01-20'),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [
        {
          url: 'https://unofficial.example.org/bills/view_votes.php?KeyID=1',
          body: VOTE_DETAIL_HTML,
        },
      ],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls(
        [{ url: neVoteDetailUrl(1), body: '<html><body></body></html>' }],
        makeContext(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
