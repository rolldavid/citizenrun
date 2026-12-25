import { describe, expect, it } from 'vitest';
import {
  COLUMN_STANDARD_QUERIES,
  buildAspxPerPageForm,
  buildAspxSearchForm,
  buildColumnSearchBody,
  extractAspxFormFields,
  parseAspxGridRows,
  parseColumnSearchResponse,
  processPortalNoticeBatch,
} from './notice-portals.ts';

describe('notice-portals', () => {
  it('builds Column search payloads and parses full-text hits while flagging 9,000-char truncations', () => {
    expect(COLUMN_STANDARD_QUERIES.length).toBe(7);

    const body = buildColumnSearchBody({
      words: 'incumbents',
      stateName: 'Wisconsin',
      startMs: 1_760_486_400_000,
      endMs: 1_766_534_400_000,
    });
    expect(body).toEqual({
      search: 'incumbents',
      allFilters: [
        { publishedtimestamp: { from: 1_760_486_400_000, to: 1_766_534_400_000 } },
        { state: ['Wisconsin'] },
      ],
      noneFilters: [],
      sort: [{ publishedtimestamp: 'desc' }],
      pageSize: 1000,
      current: 1,
      isDemo: false,
    });

    const parsed = parseColumnSearchResponse({
      total: 2,
      results: [
        {
          id: 'col-1',
          title: 'Type A Notice - Village of Oregon',
          text: 'VILLAGE OF OREGON. Present incumbents: Village President Phil Van Kampen, Village Trustee Amanda Peterson. DONE in the Village of Oregon.',
          state: 'Wisconsin',
          county: 'Dane County',
          newspaper: 'Oregon Observer',
          publishedtimestamp: Date.parse('2026-11-24T00:00:00Z'),
        },
        {
          id: 'col-2',
          title: 'Long County Sample Ballot',
          text: 'A'.repeat(9000),
          state: 'New York',
          county: 'Monroe County',
          publishedtimestamp: Date.parse('2026-11-24T00:00:00Z'),
        },
      ],
    });

    expect(parsed.total).toBe(2);
    expect(parsed.truncatedCount).toBe(1);
    expect(parsed.notices[0]?.state).toBe('WI');
    expect(parsed.notices[0]?.textTruncated).toBe(false);
    expect(parsed.notices[1]?.textTruncated).toBe(true);

    const batch = processPortalNoticeBatch(parsed.notices, { lastElectionDate: '2026-04-07' });
    expect(batch.counts.inputNotices).toBe(2);
    expect(batch.counts.truncatedNotices).toBe(1);
    expect(batch.wisconsinTypeA).toHaveLength(1);
    expect(batch.wisconsinTypeA[0]?.incumbents).toEqual(['Phil Van Kampen', 'Amanda Peterson']);
  });

  it('builds ASPX press-list forms using EXACT for multi-word phrases and parses GridView1 list rows only', () => {
    const searchPage = `
      <form>
        <input type="hidden" name="__VIEWSTATE" value="abc123" />
        <input type="radio" name="ctl00$ContentPlaceHolder1$as1$rdoType" value="AND" checked="checked" />
        <input type="text" name="ctl00$ContentPlaceHolder1$as1$txtSearch" value="" />
      </form>`;
    const fields = extractAspxFormFields(searchPage);
    expect(fields['__VIEWSTATE']).toBe('abc123');

    const gaForm = buildAspxSearchForm(fields, { query: 'qualifying fee', days: 30 });
    expect(gaForm.get('ctl00$ContentPlaceHolder1$as1$rdoType')).toBe('EXACT');
    expect(gaForm.get('ctl00$ContentPlaceHolder1$as1$txtSearch')).toBe('qualifying fee');

    const perPageForm = buildAspxPerPageForm(fields, 50);
    expect(
      perPageForm.get('ctl00$ContentPlaceHolder1$WSExtendedGridNP1$GridView1$ctl01$ddlPerPage'),
    ).toBe('50');

    const resultsHtml = `
      <div>Page 1 of 4 Pages</div>
      <table id="GridView1">
        <tr>
          <td><a href="Details.aspx?SID=xyz&amp;ID=99101">View</a></td>
          <td>The Columbia Missourian\nTuesday, December 15, 2026\nNOTICE OF FILING FOR CANDIDACY City of Ashland Mayor and Alderman Ward 1... click 'view' to open the full text.</td>
        </tr>
        <tr>
          <td><a href="Details.aspx?SID=xyz&amp;ID=99102">View</a></td>
          <td>St. Louis Countian\nWednesday, December 16, 2026\nDECLARATION OF CANDIDACY City of Kirkwood Council Member... click 'view' to open the full text.</td>
        </tr>
      </table>`;

    const grid = parseAspxGridRows(resultsHtml);
    expect(grid.totalPages).toBe(4);
    expect(grid.rows).toEqual([
      {
        newspaper: 'The Columbia Missourian',
        publishedDateRaw: 'Tuesday, December 15, 2026',
        publishedDate: '2026-12-15',
        previewText: 'NOTICE OF FILING FOR CANDIDACY City of Ashland Mayor and Alderman Ward 1...',
        noticeId: '99101',
      },
      {
        newspaper: 'St. Louis Countian',
        publishedDateRaw: 'Wednesday, December 16, 2026',
        publishedDate: '2026-12-16',
        previewText: 'DECLARATION OF CANDIDACY City of Kirkwood Council Member...',
        noticeId: '99102',
      },
    ]);
  });
});
