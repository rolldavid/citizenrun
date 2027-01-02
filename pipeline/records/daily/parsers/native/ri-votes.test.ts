import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  parseRiReportLinks,
  parseRiSessionDayLinks,
  parseRollCalls,
  riChamberYearUrl,
  riSessionDayUrl,
  riVoteReportUrl,
} from './ri-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000003101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000003102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000003201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000003202';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000003203';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000003204';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000003205';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-05', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-05', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-05', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-05', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-05', end: null }]],
    ]),
    roster: [
      { personId: REP_A, orgId: HOUSE_ORG, name: 'Alex Aldridge', familyName: 'Aldridge' },
      { personId: REP_B, orgId: HOUSE_ORG, name: 'Morgan Hollis', familyName: 'Hollis' },
      { personId: REP_C, orgId: HOUSE_ORG, name: 'Drew Mercer', familyName: 'Mercer' },
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Jamie Prescott', familyName: 'Prescott' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'Robin Vance', familyName: 'Vance' },
    ],
  });
  return {
    chambers: { 'ri-house': HOUSE_ORG, 'ri-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-05', end: '2027-06-30' }],
    bills: new Map([['sess-2027|H 8345', 'ocd-bill/00000000-0000-4000-8000-000000003301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const HOUSE_REPORT = `<!DOCTYPE html><html><body><div>
<table>
  <tr><td colspan="3">RHODE ISLAND HOUSE OF REPRESENTATIVES<br />2027 SESSION</td></tr>
  <tr><td>SEQUENCE NO. 225</td><td>&nbsp;</td><td>TUESDAY, JANUARY 19, 2027<br />4:15:35 PM</td></tr>
  <tr style="font-family: monospace; font-size:10pt;">
    <td colspan="3">&nbsp;CALENDAR&nbsp;<br />&nbsp;ITEM&nbsp;1&nbsp;&nbsp;2027-H&nbsp;8345&nbsp;SUB&nbsp;A&nbsp;<br />&nbsp;SYNTHETIC&nbsp;EDUCATION&nbsp;ACT&nbsp;<br />&nbsp;PASSAGE&nbsp;<br /></td>
  </tr>
  <tr><td colspan="3">YEAS - 1 <span>&nbsp;</span> NAYS - 1 <span>&nbsp;</span> NOT VOTING - 1 <span>&nbsp;</span> RECUSED - 0</td></tr>
</table>
<table><tr><td>
  <br /><span style="width: 40px; display: inline-block;">Y</span><span>&nbsp;&nbsp;Aldridge</span>
  <br /><span style="width: 40px; display: inline-block;">N</span><span>&nbsp;&nbsp;Hollis</span>
  <br /><span style="width: 40px; display: inline-block;">NV</span><span>&nbsp;&nbsp;Mercer</span>
</td></tr></table>
</div></body></html>`;

const SENATE_REPORT = `<!DOCTYPE html><html><body><div>
<table>
  <tr><td colspan="3">RHODE ISLAND SENATE</td></tr>
  <tr><td>SEQUENCE NO. 12</td><td>&nbsp;</td><td>THURSDAY, JANUARY 21, 2027<br />3:10:00 PM</td></tr>
  <tr style="font-family: monospace; font-size:10pt;">
    <td colspan="3">&nbsp;2027-S&nbsp;102&nbsp;<br />&nbsp;ADOPTION&nbsp;</td>
  </tr>
  <tr><td colspan="3">YEAS - 1 <span>&nbsp;</span> NAYS - 0 <span>&nbsp;</span> NOT VOTING - 0 <span>&nbsp;</span> RECUSED - 1</td></tr>
</table>
<table><tr><td>
  <br /><span style="width: 40px; display: inline-block;">Y</span><span>&nbsp;&nbsp;Prescott</span>
  <br /><span style="width: 40px; display: inline-block;">R</span><span>&nbsp;&nbsp;Vance</span>
</td></tr></table>
</div></body></html>`;

describe('ri-votes native roll-call parser', () => {
  it('extracts session-day links and report links and parses House and Senate reports', () => {
    const dayLinks = parseRiSessionDayLinks(
      `<table class="grid">
        <tr><td><a href="/Votes/House/Session/20270107">7th</a></td></tr>
        <tr><td><a href="/Votes/House/Session/20270119">19th</a></td></tr>
        <tr><td><a href="https://unofficial.example.org/Votes/House/Session/20270120">20th</a></td></tr>
      </table>`,
      riChamberYearUrl('House', 2027),
      '2027-01-15',
    );
    expect(dayLinks).toEqual([
      { url: riSessionDayUrl('House', '20270119'), chamber: 'House', date: '2027-01-19' },
    ]);

    const repLinks = parseRiReportLinks(
      `<a href="/Votes/House/Report/22610">Details</a><a href="/Votes/House/Report/22611">Details</a>`,
      riSessionDayUrl('House', '20270119'),
    );
    expect(repLinks.map((r) => r.reportId)).toEqual(['22610', '22611']);

    const result = parseRollCalls(
      [
        { url: riVoteReportUrl('House', 22610), body: HOUSE_REPORT },
        { url: riVoteReportUrl('Senate', 17573), body: SENATE_REPORT },
      ],
      makeContext('2027-01-15'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'ri-house',
      voteDate: '2027-01-19',
      billIdentifier: 'H 8345',
      motionText: 'PASSAGE',
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'ri-senate',
      voteDate: '2027-01-21',
      billIdentifier: 'S 102',
      motionText: 'ADOPTION',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(5);
  });

  it('holds back tally mismatches, skips unofficial hosts, and throws on malformed HTML', () => {
    const mismatch = HOUSE_REPORT.replace('YEAS - 1', 'YEAS - 5');
    const held = parseRollCalls(
      [{ url: riVoteReportUrl('House', 22610), body: mismatch }],
      makeContext('2027-01-15'),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [{ url: 'https://unofficial.example.org/Votes/House/Report/1', body: HOUSE_REPORT }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls(
        [{ url: riVoteReportUrl('House', 99), body: '<html><body></body></html>' }],
        makeContext(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
