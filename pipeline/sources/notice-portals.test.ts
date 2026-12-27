import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import {
  COLUMN_STANDARD_QUERIES,
  buildAspxPerPageForm,
  buildAspxSearchForm,
  buildColumnSearchBody,
  buildMoArCountyElectionColumnQueries,
  buildMoFilingColumnQueries,
  extractAspxFormFields,
  fetchColumnNotices,
  parseAspxGridRows,
  parseColumnSearchResponse,
  processPortalNoticeBatch,
  trimTruncatedNoticeTail,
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

  it('parses live Column response shape (newspapername, noticetype, page metadata) and paginates fetchColumnNotices', async () => {
    const moQueries = buildMoFilingColumnQueries('april 6, 2027');
    expect(moQueries.map((q) => q.words)).toEqual(['candidacy', 'filing april 6, 2027']);

    const bucket = createMemoryBucket();
    const seenBodies: Record<string, unknown>[] = [];
    const pages: readonly Record<string, unknown>[] = [
      {
        success: true,
        page: { current: 1, total_pages: 2, total_results: 2, size: 1 },
        results: [
          {
            id: 'mo-1',
            text: 'NOTICE OF ELECTION City of Grain Valley April 6, 2027 Filing Fee of $5.00.',
            newspapername: 'Examiner',
            noticetype: 'Notice of Election',
            county: 'Jackson',
            state: 'Missouri',
            publishedtimestamp: Date.parse('2026-12-03T00:00:00Z'),
          },
        ],
      },
      {
        success: true,
        page: { current: 2, total_pages: 2, total_results: 2, size: 1 },
        results: [
          {
            id: 'mo-2',
            text: 'NOTICE OF ELECTION City of Savannah April 6, 2027 Filing fee is $3.00.',
            newspapername: 'Savannah Reporter',
            noticetype: 'Notice of Election',
            county: 'Andrew',
            state: 'Missouri',
            publishedtimestamp: Date.parse('2026-12-03T00:00:00Z'),
          },
        ],
      },
    ];

    let callIdx = 0;
    const fetcher: Fetcher = {
      async fetch(req: FetchRequest): Promise<FetchResult> {
        expect(req.method).toBe('POST');
        expect(req.class).toBe('adapter');
        expect(req.state).toBe('MO');
        const payload = JSON.parse(
          Buffer.from(req.body ?? new Uint8Array()).toString('utf8'),
        ) as Record<string, unknown>;
        seenBodies.push(payload);
        const pagePayload = pages[callIdx] ?? {
          results: [],
          page: { current: callIdx + 1, total_pages: 2, total_results: 2 },
        };
        const key = `cache/raw/col-page-${String(callIdx)}.json`;
        callIdx += 1;
        await bucket.putBytes(
          key,
          new Uint8Array(Buffer.from(JSON.stringify(pagePayload), 'utf8')),
          'application/json',
        );
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          sha256: '0'.repeat(64),
          bytes: 100,
          cacheKey: key,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const res = await fetchColumnNotices(
      { fetcher, bucket },
      {
        words: 'candidacy',
        stateName: 'Missouri',
        stateCode: 'MO',
        startMs: Date.parse('2026-11-15T00:00:00Z'),
        endMs: Date.parse('2027-01-31T00:00:00Z'),
        pageSize: 1,
      },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pagesFetched).toBe(2);
    expect(res.totalReported).toBe(2);
    expect(res.notices).toHaveLength(2);
    expect(res.notices[0]?.newspaper).toBe('Examiner');
    expect(res.notices[0]?.noticeType).toBe('Notice of Election');
    expect(res.notices[1]?.newspaper).toBe('Savannah Reporter');
    expect(seenBodies.map((b) => b['current'])).toEqual([1, 2]);
  });

  it('returns ok=false on Column fetch failure without throwing', async () => {
    const bucket = createMemoryBucket();
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const res = await fetchColumnNotices(
      { fetcher: failingFetcher, bucket },
      {
        words: 'candidacy',
        stateName: 'Missouri',
        stateCode: 'MO',
        startMs: Date.parse('2026-11-15T00:00:00Z'),
        endMs: Date.parse('2027-01-31T00:00:00Z'),
      },
    );

    expect(res).toEqual({
      ok: false,
      reason: 'http_status',
      status: 503,
      pagesFetched: 0,
    });
  });

  it('trims trailing cut text on 9,000-char truncated Column notices and wires MO/AR county election extraction', () => {
    const queries = buildMoArCountyElectionColumnQueries();
    expect(queries.map((q) => [q.stateCode, q.words])).toEqual([
      ['MO', 'notice of election'],
      ['AR', 'unopposed candidates'],
    ]);

    const padding = 'Notice details for voters. '.repeat(335);
    const truncatedWiText =
      padding +
      '\nNOTICE OF SPRING ELECTION\nVILLAGE OF OREGON\nPresent incumbents:\nVillage President Phil Van Kampen\nVillage Trustee Amanda Peter';
    expect(truncatedWiText.length).toBeGreaterThanOrEqual(8950);

    const trimmed = trimTruncatedNoticeTail(truncatedWiText, true);
    expect(trimmed.trimmedChars).toBeGreaterThan(0);
    expect(trimmed.text).not.toContain('Amanda Peter');

    const parsed = parseColumnSearchResponse({
      total: 1,
      results: [
        {
          id: 'trunc-wi-1',
          title: 'Long Wisconsin Notice',
          text: truncatedWiText,
          state: 'Wisconsin',
          county: 'Dane',
          publishedtimestamp: Date.parse('2026-11-24T00:00:00Z'),
        },
      ],
    });
    expect(parsed.truncatedCount).toBe(1);
    const batch = processPortalNoticeBatch(parsed.notices);
    expect(batch.counts.truncatedNotices).toBe(1);
    expect(batch.counts.truncatedTailTrimmed).toBe(1);
    expect(batch.wisconsinTypeA[0]?.incumbents).toEqual(['Phil Van Kampen']);
    expect(batch.wisconsinTypeA[0]?.incumbents).not.toContain('Amanda Peter');
  });
});
