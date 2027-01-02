import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  TN_VOTES_PARSER_ID,
  formatTnBillCode,
  parseRollCalls,
  parseTnBillLinks,
  parseTnBillRangeLinks,
  tnBillInfoUrl,
  tnBillsByIndexUrl,
  tnGeneralAssembly,
} from './tn-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const INDEX_HTML = `
<html><body>
  <table aria-label="House and Senate Bills Index Table">
    <tbody>
      <tr>
        <td>
          <a href="https://wapp.capitol.tn.gov/apps/Indexes/BillIndex?startNum=HB0001&amp;endNum=HB0050&amp;ga=115">HB0001 - HB0050</a>
        </td>
        <td>
          <a href="https://wapp.capitol.tn.gov/apps/Indexes/BillIndex?startNum=SB0001&amp;endNum=SB0040&amp;ga=115">SB0001 - SB0040</a>
        </td>
      </tr>
    </tbody>
  </table>
</body></html>
`;

const RANGE_HTML = `
<html><body>
  <table>
    <tr>
      <td>
        <a href="https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=HB0006&amp;ga=115">HB0006</a><br />
        <a href="https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=HB0010&amp;ga=115">HB0010</a>
      </td>
    </tr>
  </table>
</body></html>
`;

const BILL_HTML = `
<html><body>
  <ul class="tabs-container">
    <li id="tabpanel-votes" data-tab="votes">
      <div class="row">
        <div class="large-15 columns">
          <asp:Panel ID="pnlHouseVotes" runat="server" aria-label="House Votes">
            <h3 class="sans house">House <small>Floor and Committee Votes</small></h3>
            <p>
              <strong>House moved to substitute and conform to <a href="https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=SB0120&amp;ga=115">SB0120</a></strong><br/><br/>
              SB0120 by Blake - FLOOR VOTE: REGULAR CALENDAR AS AMENDED PASSAGE ON THIRD CONSIDERATION 2/18/2027 <br/>
              Passed<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Ayes...............................................2<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Noes...............................................1<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Present and not voting...................1<br/><br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Representatives voting Aye were: Rivers G, Mr. Speaker Mercer -- 2.<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Representatives voting No were: Hale -- 1.<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Representatives present and not voting were: Quinn -- 1.<br/><br/>
              HB0006 by Rivers - HOUSE EDUCATION COMMITTEE: <br />
              Rec. for pass; ref to Calendar &amp; Rules Committee 2/10/2027 <br/>
              Passed<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Ayes...............................................2<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Noes...............................................0<br/><br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Representatives voting Aye were: Rivers G, Hale -- 2.<br/><br/>
              HB0006 by Rivers - HOUSE K-12 SUBCOMMITTEE: <br />
              Rec. for pass by s/c 2/05/2027 <br/>
              Passed<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Ayes...............................................1<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Noes...............................................0<br/><br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Representatives voting Aye were: Hale -- 1.<br/><br/>
            </p>
          </asp:Panel>
        </div>
        <div class="large-15 columns">
          <asp:Panel ID="pnlSenateVotes" runat="server" aria-label="Senate Votes">
            <h3 class="sans senate">Senate <small>Floor and Committee Votes</small></h3>
            <p>
              SB0120 by Blake - FLOOR VOTE: Motion to Adopt 2/15/2027 <br/>
              Passed<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Ayes...............................................2<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Noes...............................................1<br/><br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Senators voting Aye were: Blake, Mr. Speaker Sutton -- 2.<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Senators voting No were: Vance -- 1.<br/><br/>
              SB0120 by Blake - SENATE EDUCATION COMMITTEE: <br />
              Recommended for passage 2/08/2027 <br/>
              Passed<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Ayes...............................................2<br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Noes...............................................0<br/><br/>
              &nbsp;&nbsp;&nbsp;&nbsp;Senators voting Aye were: Blake, Vance -- 2.<br/><br/>
            </p>
          </asp:Panel>
        </div>
      </div>
    </li>
  </ul>
</body></html>
`;

function tnCtx() {
  const roster = syntheticRoster('tn', {
    'tn-house': [
      { id: 'h1', name: 'Gabriel Rivers', familyName: 'Rivers', district: '1' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '2' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', district: '3' },
      { id: 'h4', name: 'Avery Quinn', familyName: 'Quinn', district: '4' },
    ],
    'tn-senate': [
      { id: 's1', name: 'Jordan Blake', familyName: 'Blake', district: '1' },
      { id: 's2', name: 'Ellis Sutton', familyName: 'Sutton', district: '2' },
      { id: 's3', name: 'Drew Vance', familyName: 'Vance', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [{ id: 'sess-tn-115', identifier: '115', start: '2027-01-12', end: '2028-04-25' }],
    bills: new Map([['sess-tn-115|SB 120', 'ocd-bill/tn-sb-120']]),
  });
}

describe('tn-votes native parser', () => {
  it('builds General Assembly index/bill URLs and parses index + range pages', () => {
    expect(TN_VOTES_PARSER_ID).toBe('tn-votes');
    expect(tnGeneralAssembly('114')).toBe('114');
    expect(tnGeneralAssembly('115')).toBe('115');
    expect(formatTnBillCode('HB 6')).toBe('HB0006');
    expect(formatTnBillCode('SJR 12')).toBe('SJR0012');
    expect(tnBillsByIndexUrl('115')).toBe(
      'https://wapp.capitol.tn.gov/apps/Indexes/BillsByIndex?ga=115',
    );
    expect(tnBillInfoUrl('HB0006', '115')).toBe(
      'https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=HB0006&GA=115',
    );

    const ranges = parseTnBillRangeLinks(INDEX_HTML, tnBillsByIndexUrl('115'));
    expect(ranges).toEqual([
      'https://wapp.capitol.tn.gov/apps/Indexes/BillIndex?startNum=HB0001&endNum=HB0050&ga=115',
      'https://wapp.capitol.tn.gov/apps/Indexes/BillIndex?startNum=SB0001&endNum=SB0040&ga=115',
    ]);

    const bills = parseTnBillLinks(RANGE_HTML, ranges[0] ?? '');
    expect(bills).toEqual([
      {
        url: 'https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=HB0006&GA=115',
        billCode: 'HB0006',
        ga: '115',
      },
      {
        url: 'https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=HB0010&GA=115',
        billCode: 'HB0010',
        ga: '115',
      },
    ]);
  });

  it('parses only FLOOR VOTE blocks from House and Senate panels, excluding committee/subcommittee votes', () => {
    const res = parseRollCalls(
      [
        { url: tnBillInfoUrl('HB0006', '115'), body: BILL_HTML },
        // Companion bill repeating the identical floor votes deduplicates cleanly.
        { url: tnBillInfoUrl('SB0120', '115'), body: BILL_HTML },
      ],
      tnCtx(),
    );
    expect(res.reports).toEqual([]);
    expect(res.counts['committee_votes_skipped']).toBe(6);
    expect(res.counts['roll_calls_duplicate']).toBe(2);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      result: 'pass',
      start_date: '2027-02-18',
      bill_id: 'ocd-bill/tn-sb-120',
      motion_text: 'REGULAR CALENDAR AS AMENDED PASSAGE ON THIRD CONSIDERATION',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      result: 'pass',
      start_date: '2027-02-15',
      bill_id: 'ocd-bill/tn-sb-120',
      motion_text: 'Motion to Adopt',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(7);
    expect(res.counts['members_linked']).toBe(7);
    expect(res.counts['members_unmatched']).toBeUndefined();
  });

  it('flags tally mismatches and skips unofficial hosts', () => {
    const bad = BILL_HTML.replace(
      'Ayes...............................................2',
      'Ayes...............................................5',
    );
    const res = parseRollCalls(
      [
        {
          url: 'https://mirror.example.com/apps/BillInfo/Default?BillNumber=HB0006&GA=115',
          body: BILL_HTML,
        },
        { url: tnBillInfoUrl('HB0006', '115'), body: bad },
      ],
      tnCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError on non-BillInfo URLs or missing #tabpanel-votes', () => {
    expect(() =>
      parseRollCalls(
        [{ url: tnBillInfoUrl('HB0006', '115'), body: '<html><body>No tab</body></html>' }],
        tnCtx(),
      ),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls([{ url: tnBillsByIndexUrl('115'), body: BILL_HTML }], tnCtx()),
    ).toThrow(OwnSiteFormatError);
  });
});
