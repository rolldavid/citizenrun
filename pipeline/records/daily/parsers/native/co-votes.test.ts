import { describe, expect, it } from 'vitest';
import {
  CO_BILL_SEARCH_URL,
  parseCoBillLinks,
  parseCoFloorVoteLinks,
  parseRollCalls,
} from './co-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [
  { id: 'sess-co-2026A', identifier: '2026A', start: '2026-01-14', end: '2026-05-13' },
];

const ROSTER = syntheticRoster('co', {
  'co-senate': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell', familyName: 'Bramwell' },
    { id: '3', name: 'Hannah Corwin', familyName: 'Corwin' },
  ],
  'co-house': [
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
    { id: '5', name: 'Nora Ellery', familyName: 'Ellery' },
  ],
});

describe('Colorado floor votes parser (co-votes)', () => {
  it('extracts official bill and floor-vote links only', () => {
    const searchHtml = `<html><body>
      <a href="/bills/HB26-1116">HB26-1116</a>
      <a href="/bills/SB26-080">SB26-080</a>
      <a href="https://example.invalid/bills/HB26-9999">Off-host</a>
    </body></html>`;
    expect(parseCoBillLinks(searchHtml, CO_BILL_SEARCH_URL)).toEqual([
      'https://leg.colorado.gov/bills/HB26-1116',
      'https://leg.colorado.gov/bills/SB26-080',
    ]);

    const billHtml = `<html><body>
      <a href="https://leg.colorado.gov/bill_votes/29130">Vote record</a>
      <a href="/committee_meeting_hearing_items/30226/votes/44343">Committee vote</a>
      <a href="https://example.invalid/bill_votes/99999">Bad</a>
    </body></html>`;
    expect(parseCoFloorVoteLinks(billHtml, 'https://leg.colorado.gov/bills/HB26-1116')).toEqual([
      'https://leg.colorado.gov/bill_votes/29130',
    ]);
  });

  it('parses a Senate floor vote page and verifies stated vs listed tallies', () => {
    const voteHtml = `<html><body><main>
      <h1>Floor Vote</h1>
      <h2>HB26-1116 Synthetic Grid Modernization Act</h2>
      <h3>Senate</h3>
      <table>
        <tr><th>Calendar</th><th>Motion</th><th>Voted on</th></tr>
        <tr><td>Third reading</td><td>Bill</td><td>04/14/2026 11:24:28 AM</td></tr>
      </table>
      <h3>Vote Count</h3>
      <table>
        <tr><td>2 Yes</td></tr>
        <tr><td>1 No</td></tr>
        <tr><td>0 Absent</td></tr>
        <tr><td>0 Excused</td></tr>
      </table>
      <h3>Votes by Senate member</h3>
      <table>
        <tr><td>Alden</td><td>Yes</td></tr>
        <tr><td>Bramwell</td><td>No</td></tr>
        <tr><td>Corwin</td><td>Yes</td></tr>
      </table>
    </main></body></html>`;

    const res = parseRollCalls(
      [{ url: 'https://leg.colorado.gov/bill_votes/29130', body: voteHtml }],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(1);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      motion_text: 'Third reading - Bill',
      start_date: '2026-04-14',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_personvote.map((v) => v['option'])).toEqual(['yes', 'no', 'yes']);
  });

  it('holds back mismatched tallies and skips non-official hosts', () => {
    const badVoteHtml = `<html><body><main>
      <h1>House</h1>
      <h2>SB26-080 Synthetic Bill</h2>
      <table>
        <tr><th>Calendar</th><th>Motion</th><th>Voted on</th></tr>
        <tr><td>Third reading</td><td>Bill</td><td>04/15/2026 09:10:00 AM</td></tr>
      </table>
      <table>
        <tr><td>2 Yes</td></tr>
        <tr><td>0 No</td></tr>
      </table>
      <table>
        <tr><td>Davenport</td><td>Yes</td></tr>
      </table>
    </main></body></html>`;

    const res = parseRollCalls(
      [
        { url: 'https://example.invalid/bill_votes/1', body: badVoteHtml },
        { url: 'https://leg.colorado.gov/bill_votes/29131', body: badVoteHtml },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
