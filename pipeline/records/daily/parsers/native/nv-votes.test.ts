import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  NV_VOTES_HOST,
  NV_VOTES_PARSER_ID,
  nvBillVotesTabUrl,
  nvBillsTabUrl,
  nvSessionSlug,
  parseNvBillsTab,
  parseNvVoteSummaries,
  parseNvVoteTypeLinks,
  parseRollCalls,
} from './nv-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const BILLS_TAB_HTML = `<html><body>
  <a href="/App/NELIS/REL/84th2027/Bill/20001/Overview">AB10</a>
  <a href="/App/NELIS/REL/84th2027/Bill/20002/Overview">SB 5</a>
</body></html>`;

const VOTES_TAB_HTML = `<html><body>
  <a href="/App/NELIS/REL/84th2027/Bill/GetBillVotes?billKey=20001&amp;voteTypeId=3">Final Passage</a>
</body></html>`;

const BILL_VOTES_HTML = `<html><body>
  <div id="billVoteWidget">
    <div>
      <h2>Assembly (As Introduced)</h2>
      <div id="billVoteTitleForVoteKey 30001" class="vote-revision">
        <ul class="list-group">
          <li class="list-group-item"><span>Passed</span><span>Yes (Constitutional Majority)</span></li>
          <li class="list-group-item">Date <span>Thursday, February 18, 2027</span></li>
        </ul>
        <a href="/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&amp;voteResultPanel=All">All: 3</a>
        <a href="/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&amp;voteResultPanel=Yea">Yea: 2</a>
        <a href="/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&amp;voteResultPanel=Nay">Nay: 1</a>
        <a href="/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&amp;voteResultPanel=Excused">Excused: 0</a>
        <a href="/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&amp;voteResultPanel=NotVoting">Not Voting: 0</a>
        <a href="/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&amp;voteResultPanel=Absent">Absent: 0</a>
      </div>
    </div>
  </div>
</body></html>`;

const MEMBERS_HTML = `<html><body>
  <div class="vote-yea vote">Rivers, Morgan (Yea )</div>
  <div class="vote-yea vote">Mercer, Casey (Yea )</div>
  <div class="vote-nay vote">Hale, Taylor (Nay )</div>
</body></html>`;

const BILL_VOTES_URL = `https://${NV_VOTES_HOST}/App/NELIS/REL/84th2027/Bill/GetBillVotes?billKey=20001&voteTypeId=3`;
const MEMBERS_URL = `https://${NV_VOTES_HOST}/App/NELIS/REL/84th2027/Bill/GetBillVoteMembers?voteKey=30001&voteResultPanel=All`;

function nvCtx() {
  const roster = syntheticRoster('nv', {
    'nv-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', district: '1' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '2' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [{ id: 'sess-84', identifier: '84', start: '2027-02-01', end: '2027-05-31' }],
    bills: new Map([['sess-84|AB 10', 'ocd-bill/nv-ab-10']]),
  });
}

describe('nv-votes native parser', () => {
  it('derives NELIS session slugs and parses BillsTab and VotesTab links', () => {
    expect(nvSessionSlug('84', 2027)).toBe('84th2027');
    expect(nvSessionSlug('83', 2025)).toBe('83rd2025');
    expect(nvSessionSlug('2025Special36', 2025)).toBe('36th2025Special');

    expect(parseNvBillsTab(BILLS_TAB_HTML)).toEqual([
      { billKey: 20001, billIdentifier: 'AB 10' },
      { billKey: 20002, billIdentifier: 'SB 5' },
    ]);
    expect(parseNvVoteTypeLinks(VOTES_TAB_HTML, nvBillVotesTabUrl('84th2027', 20001))).toEqual([
      BILL_VOTES_URL,
    ]);
    const summaries = parseNvVoteSummaries(BILL_VOTES_HTML, BILL_VOTES_URL);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.membersUrl).toBe(MEMBERS_URL);
  });

  it('pairs vote summary and member list HTML and verifies tallies', () => {
    const res = parseRollCalls(
      [
        { url: nvBillsTabUrl('84th2027', 1), body: BILLS_TAB_HTML },
        { url: BILL_VOTES_URL, body: BILL_VOTES_HTML },
        { url: MEMBERS_URL, body: MEMBERS_HTML },
      ],
      nvCtx(),
    );
    expect(NV_VOTES_PARSER_ID).toBe('nv-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(1);
    expect(res.rows.opencivicdata_voteevent[0]?.bill_id).toBe('ocd-bill/nv-ab-10');
    expect(res.rows.opencivicdata_personvote).toHaveLength(3);
  });

  it('flags tally mismatches, skips unofficial hosts, and rejects empty vote pages', () => {
    const badSummary = BILL_VOTES_HTML.replace('Yea: 2', 'Yea: 4');
    const res = parseRollCalls(
      [
        { url: 'https://mirror.example.com/Bill/GetBillVotes', body: BILL_VOTES_HTML },
        { url: BILL_VOTES_URL, body: badSummary },
        { url: MEMBERS_URL, body: MEMBERS_HTML },
      ],
      nvCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');

    expect(() =>
      parseRollCalls([{ url: BILL_VOTES_URL, body: '<html><body>Empty</body></html>' }], nvCtx()),
    ).toThrow(OwnSiteFormatError);
  });
});
