import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import {
  COLUMN_STANDARD_QUERIES,
  PA_WEEKLY_VACANCY_QUERIES,
  buildAspxNextPageForm,
  buildAspxPerPageForm,
  buildAspxSearchForm,
  buildColumnSearchBody,
  buildMnTownshipColumnQueries,
  buildMoArCountyElectionColumnQueries,
  buildMoFilingColumnQueries,
  extractAspxFormAction,
  extractAspxFormFields,
  fetchCoCancelledDistrictNotices,
  fetchColumnNotices,
  mnTownshipFilingNoticesKey,
  parseAspxGridRows,
  parseCoCancelledElectionNotice,
  parseColumnSearchResponse,
  processPortalNoticeBatch,
  runMnTownshipFilingNotices,
  trimTruncatedNoticeTail,
} from './notice-portals.ts';
import {
  VERIFIED_PA_TAX_COLLECTOR_APPOINTMENT_MARKS,
  extractPaTaxCollectorVacancyNotice,
} from './statutory-notices.ts';

describe('notice-portals', () => {
  it('builds Column search payloads and parses full-text hits while flagging 9,000-char truncations', () => {
    expect(COLUMN_STANDARD_QUERIES.length).toBe(9);
    expect(buildMnTownshipColumnQueries().map((q) => q.id)).toEqual([
      'mn-township-candidacy',
      'mn-township-filing',
    ]);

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
    expect(batch.wisconsinNoncandidacy).toEqual([]);

    const noncandBatch = processPortalNoticeBatch(
      [
        {
          portalId: 'wi-public-notices',
          noticeId: 'wi-nc-1',
          url: 'https://wna.eclipping.org/notice/wi-nc-1',
          title: 'Public Notice of Noncandidacy - Village of Theresa',
          entityName: 'Village of Theresa',
          state: 'WI',
          county: 'Dodge County',
          publishedDate: '2026-12-14',
          newspaper: 'Dodge County Pionier',
          textTruncated: false,
          body: `
            PUBLIC NOTICE OF NONCANDIDACY
            April 6, 2027 Spring Election
            Pursuant to Wis. Stat. § 8.10(2)(am), public notice is hereby given that the Village of Theresa Clerk-Treasurer has received a Notification of Noncandidacy (Form EL-163) from the following incumbent:
            Robin Billings – Village Trustee, received 12/4/2026
            Updated: December 14, 2026
            Becky Tellier, WCPC, MMC
            Clerk-Treasurer
          `,
        },
      ],
      { lastElectionDate: '2026-04-07' },
    );
    expect(noncandBatch.wisconsinTypeA).toEqual([]);
    expect(noncandBatch.wisconsinNoncandidacy).toHaveLength(1);
    expect(noncandBatch.wisconsinNoncandidacy[0]?.filings).toEqual([
      {
        incumbent: 'Robin Billings',
        office: 'Village Trustee',
        seatLabel: null,
        filedDate: '2026-12-04',
        electionDate: '2027-04-06',
        incumbentSeatedUntil: '2027-04-20',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      },
    ]);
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

  it('keeps recall notices out of vacancies and routes them to recallQuestions without emitting official records', () => {
    const parsed = parseColumnSearchResponse({
      total: 3,
      results: [
        {
          id: 'recall-ks-1',
          title: 'County Commission 1 - Special Election',
          text: 'COUNTY COMMISSION DISTRICT 1 SPECIAL QUESTION ELECTION SEWARD COUNTY, KANSAS TO BE HELD TUESDAY, JANUARY 19, 2027. Notice is hereby given pursuant to K.S.A. 25-105 that the following question will appear on the ballot for special recall election: Shall Todd Stanton be recalled from the office of County Commissioner District 1? YES NO',
          state: 'Kansas',
          county: 'Seward County',
          newspaper: 'Leader & Times',
          publishedtimestamp: Date.parse('2026-12-22T00:00:00Z'),
        },
        {
          id: 'recall-co-2',
          title: 'Notice of Recall Election - Town of Gilcrest',
          text: 'A recall election for Town Trustee will be held on December 8, 2026 to vote on the recall question and, if recalled, fill any resulting vacancy.',
          state: 'Colorado',
          county: 'Weld County',
          newspaper: 'Greeley Tribune',
          publishedtimestamp: Date.parse('2026-11-18T00:00:00Z'),
        },
        {
          id: 'vacancy-ia-3',
          title: 'Notice of Vacancy - City Council Ward 2',
          text: 'Notice of vacancy on the City Council Ward 2. A special election to fill a vacancy will be held on January 12, 2027.',
          state: 'Iowa',
          county: 'Polk County',
          newspaper: 'Des Moines Register',
          publishedtimestamp: Date.parse('2026-12-10T00:00:00Z'),
        },
      ],
    });

    const batch = processPortalNoticeBatch(parsed.notices, { lastElectionDate: '2026-11-03' });
    expect(batch.counts.officialRecords).toBe(0);
    expect(batch.recallQuestions).toEqual([
      {
        kind: 'recall_question',
        office: 'County Commissioner District 1',
        electionDateText: 'JANUARY 19, 2027',
        appointedBoardExcluded: false,
        nonSeatMeasureExcluded: false,
      },
      {
        kind: 'recall_question',
        office: 'Trustee',
        electionDateText: 'December 8, 2026',
        appointedBoardExcluded: false,
        nonSeatMeasureExcluded: false,
      },
    ]);
    // Only the true vacancy enters batch.vacancies; neither recall notice produces a vacancy signal.
    expect(batch.vacancies).toEqual([
      {
        kind: 'vacancy',
        office: 'City Council',
        electionDateText: 'January 12, 2027',
        fillMeetingDate: '2027-01-12',
        appointedBoardExcluded: false,
        nonSeatMeasureExcluded: false,
      },
    ]);
    expect(batch.officialExtractions.slice(0, 2).map((e) => e.noticeType)).toEqual([
      'recall_question',
      'recall_question',
    ]);
  });

  it('fetches Colorado cancelled special-district election notices via Search.aspx and Next pagination without opening detail pages', async () => {
    const initialHtml = `
      <form action="/(S(sess123))/Search.aspx" method="post">
        <input type="hidden" name="__VIEWSTATE" value="vs0" />
        <input type="radio" name="ctl00$ContentPlaceHolder1$as1$rdoType" value="AND" checked="checked" />
      </form>`;
    expect(extractAspxFormAction(initialHtml, 'https://www.publicnoticecolorado.com/')).toBe(
      'https://www.publicnoticecolorado.com/(S(sess123))/Search.aspx',
    );

    const nextForm = buildAspxNextPageForm({ __VIEWSTATE: 'vs1' }, 2);
    expect(nextForm.get('__EVENTTARGET')).toContain('lbNext');

    const page1Html = `
      <form action="/(S(sess123))/Search.aspx" method="post">
        <input type="hidden" name="__VIEWSTATE" value="vs1" />
        <select name="ctl00$ContentPlaceHolder1$WSExtendedGridNP1$GridView1$ctl01$ddlPerPage"></select>
        <div>Page 1 of 2 Pages</div>
        <table id="GridView1">
          <tr>
            <td><a href="Details.aspx?SID=abc&amp;ID=5001">View</a></td>
            <td>Denver Post\nThursday, March 20, 2025\nNOTICE OF CANCELLATION OF REGULAR ELECTION BY THE DESIGNATED ELECTION OFFICIAL FOR 13th Ave. Station Metro. Dist. No. 1 for the May 6, 2025 regular election... click 'view' to open the full text.</td>
          </tr>
          <tr>
            <td><a href="Details.aspx?SID=abc&amp;ID=5002">View</a></td>
            <td>Denver Post\nThursday, March 20, 2025\nNOTICE OF CANCELLATION OF REGULAR ELECTION Downtown Business Improvement District May 6, 2025... click 'view' to open the full text.</td>
          </tr>
        </table>
      </form>`;
    const page2Html = `
      <form action="/(S(sess123))/Search.aspx" method="post">
        <input type="hidden" name="__VIEWSTATE" value="vs2" />
        <div>Page 2 of 2 Pages</div>
        <table id="GridView1">
          <tr>
            <td><a href="Details.aspx?SID=abc&amp;ID=5003">View</a></td>
            <td>Colorado Springs Gazette\nFriday, March 21, 2025\nNOTICE OF CANCELLATION OF REGULAR ELECTION Peak Metropolitan District No. 4 May 6, 2025... click 'view' to open the full text.</td>
          </tr>
        </table>
      </form>`;

    // Business improvement districts are excluded while Metro. Dist. short forms normalize cleanly.
    const bidParsed = parseCoCancelledElectionNotice({
      newspaper: 'Denver Post',
      publishedDateRaw: 'Thursday, March 20, 2025',
      publishedDate: '2025-03-20',
      previewText:
        'NOTICE OF CANCELLATION OF REGULAR ELECTION Downtown Business Improvement District',
      noticeId: '5002',
    });
    expect(bidParsed).toBeNull();

    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const seenTargets: string[] = [];
    let step = 0;
    const responses = [initialHtml, page1Html, page1Html, page2Html];

    const fetcher: Fetcher = {
      async fetch(req: FetchRequest): Promise<FetchResult> {
        expect(req.url).not.toContain('Details.aspx');
        seenUrls.push(req.url);
        if (req.body) {
          const bodyStr = Buffer.from(req.body).toString('utf8');
          const params = new URLSearchParams(bodyStr);
          seenTargets.push(
            params.get('__EVENTTARGET') ??
              params.get('ctl00$ContentPlaceHolder1$as1$rdoType') ??
              '',
          );
        }
        const html = responses[step] ?? page2Html;
        const key = `cache/raw/co-notice-${String(step)}.html`;
        step += 1;
        await bucket.putBytes(key, new Uint8Array(Buffer.from(html, 'utf8')), 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256: '1'.repeat(64),
          bytes: html.length,
          cacheKey: key,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const res = await fetchCoCancelledDistrictNotices(
      { fetcher, bucket },
      { dateRange: ['03/01/2025', '05/10/2025'], perPage: 50, maxPages: 5 },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pagesFetched).toBe(2);
    expect(res.totalPages).toBe(2);
    expect(res.notices.map((n) => [n.normalizedName, n.electionYear, n.noticeId])).toEqual([
      ['13th ave station metropolitan district 1', 2025, '5001'],
      ['peak metropolitan district 4', 2025, '5003'],
    ]);
    // Every POST went to session Search.aspx, never default.aspx or Details.aspx.
    expect(seenUrls.slice(1).every((u) => u.endsWith('/(S(sess123))/Search.aspx'))).toBe(true);
    expect(seenTargets[0]).toBe('EXACT');
    expect(seenTargets[1]).toContain('ddlPerPage');
    expect(seenTargets[2]).toContain('lbNext');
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

  it('includes tax collector in weekly PA vacancy searches and distinguishes confirmed appointed vacancies from ordinances, delinquent firms, and unconfirmed calls', () => {
    expect(PA_WEEKLY_VACANCY_QUERIES.some((q) => q.query === 'tax collector')).toBe(true);
    expect(
      VERIFIED_PA_TAX_COLLECTOR_APPOINTMENT_MARKS.map((m) => [m.municipality, m.county, m.status]),
    ).toEqual([
      ['Lackawannock Township', 'Mercer', 'confirmed_appointed_vacancy'],
      ['Doylestown Township', 'Bucks', 'needs_confirmation'],
    ]);

    const confirmed = extractPaTaxCollectorVacancyNotice(
      'Lackawannock Township Notice',
      'Lackawannock Township gives notice that the elected office of Tax Collector is vacant and is now filled by appointment for the unexpired term. Submit letters of interest.',
      { county: 'Mercer', publishedDate: '2026-12-20', url: 'https://www.publicnoticepa.com/' },
    );
    expect(confirmed).toMatchObject({
      municipality: 'Lackawannock Township',
      county: 'Mercer',
      office: 'Tax Collector',
      status: 'confirmed_appointed_vacancy',
    });

    const needsConfirm = extractPaTaxCollectorVacancyNotice(
      'Doylestown Township Tax Collector Applications',
      'Doylestown Township is accepting applications and resumes for Tax Collector for the year 2027.',
      { county: 'Bucks', publishedDate: '2026-12-20', url: 'https://www.publicnoticepa.com/' },
    );
    expect(needsConfirm).toMatchObject({
      municipality: 'Doylestown Township',
      status: 'needs_confirmation',
    });

    // Rejects delinquent tax collector firms and tax levy ordinances.
    expect(
      extractPaTaxCollectorVacancyNotice(
        'Delinquent Tax Collector Appointment',
        'Borough Council appoints Keystone Collections Group LLC as delinquent real estate tax collector.',
      ),
    ).toBeNull();
    expect(
      extractPaTaxCollectorVacancyNotice(
        'Tax Ordinance Notice',
        'Notice of adoption of the 2027 budget and real estate tax rate millage rate ordinance payable to the tax collector.',
      ),
    ).toBeNull();

    const batch = processPortalNoticeBatch([
      {
        portalId: 'pa-public-notices',
        noticeId: 'pa-1',
        url: 'https://www.publicnoticepa.com/',
        title: 'Lackawannock Township Notice',
        body: 'Lackawannock Township gives notice that the elected office of Tax Collector is vacant and is now filled by appointment.',
        entityName: 'Lackawannock Township',
        state: 'PA',
        county: 'Mercer',
        publishedDate: '2026-12-20',
        newspaper: 'The Herald',
        textTruncated: false,
      },
    ]);
    expect(batch.paTaxCollectorVacancies).toHaveLength(1);
    expect(batch.paTaxCollectorVacancies[0]?.status).toBe('confirmed_appointed_vacancy');
  });

  it('runs the Minnesota township filing notice caller across both Column queries, strips PII, and stores matched towns', async () => {
    const bucket = createMemoryBucket();
    const seenWords: string[] = [];
    const fetcher: Fetcher = {
      async fetch(req: FetchRequest): Promise<FetchResult> {
        const rawBody =
          typeof req.body === 'string'
            ? req.body
            : req.body instanceof Uint8Array
              ? new TextDecoder().decode(req.body)
              : '{}';
        const parsed = JSON.parse(rawBody) as { search?: string };
        seenWords.push(parsed.search ?? '');
        const results =
          parsed.search === 'township candidacy'
            ? [
                {
                  id: 'mn-col-1',
                  title: 'Rochester Township Filing Notice',
                  text: 'NOTICE OF FILING Rochester Township, Olmsted County: Affidavits of candidacy for One (1) Supervisor, Seat 1, 3-year term and One (1) Supervisor, Seat 5, 3-year term. Call clerk at 507-555-0142 or clerk@example.invalid. Filing December 29, 2026 through January 12, 2027 for March 9, 2027 election.',
                  state: 'Minnesota',
                  county: 'Olmsted County',
                  newspaper: 'Post-Bulletin (Rochester)',
                  publishedtimestamp: Date.parse('2026-12-10T00:00:00Z'),
                },
              ]
            : [
                {
                  id: 'mn-col-2',
                  title: 'Turtle River Township Notice',
                  text: 'Notice of Filing for Turtle River Township, Beltrami County: Supervisor (C) for 3 year term, Supervisor (E) for 3 year term. Filing December 29, 2026 through January 12, 2027.',
                  state: 'Minnesota',
                  county: 'Beltrami County',
                  newspaper: 'Bemidji Pioneer',
                  publishedtimestamp: Date.parse('2026-12-02T00:00:00Z'),
                },
                {
                  id: 'mn-col-3',
                  title: 'No County Notice',
                  text: 'Notice of Filing for Pine Lake Township: Supervisor 3-year term. Filing December 29, 2026 through January 12, 2027.',
                  state: 'Minnesota',
                  newspaper: 'North Pine Multi-County News',
                  publishedtimestamp: Date.parse('2026-12-10T00:00:00Z'),
                },
              ];
        const raw = Buffer.from(JSON.stringify({ total: results.length, results }), 'utf8');
        const written = await bucket.putBytes(
          `cache/raw/mn-${String(seenWords.length)}.json`,
          raw,
          'application/json',
        );
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: `cache/raw/mn-${String(seenWords.length)}.json`,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const result = await runMnTownshipFilingNotices(
      { fetcher, bucket },
      {
        censusUnits: [
          { censusId: 'census:168214', name: 'Rochester township', county: 'Olmsted County' },
          { censusId: 'census:167758', name: 'Turtle River township', county: 'Beltrami County' },
        ],
        targetElectionYear: 2027,
        today: '2026-12-29',
      },
    );

    expect(seenWords).toEqual(['township candidacy', 'township filing']);
    expect(result.ok).toBe(true);
    expect(result.matched).toHaveLength(2);
    expect(result.missingCounty).toBe(1);
    expect(result.piiTokensStripped).toBeGreaterThanOrEqual(2);
    const savedBytes = await bucket.getBytes(mnTownshipFilingNoticesKey(2027));
    expect(savedBytes).not.toBeNull();
    const savedText = Buffer.from(savedBytes ?? new Uint8Array()).toString('utf8');
    expect(savedText).not.toContain('507-555-0142');
    expect(savedText).not.toContain('clerk@example.invalid');
  });

  it('builds all five Utah PMN cancellation queries for 2025 and 2023, fetches notices, strips home addresses, and skips empty notices', async () => {
    const {
      UTAH_PMN_CANCELLATION_QUERIES,
      buildUtahPmnCancellationSearchRequests,
      fetchUtahPmnCancellationNotices,
      parseUtahPmnNoticePage,
      parseUtahPmnSearchResultLinks,
    } = await import('./notice-portals.ts');

    expect(UTAH_PMN_CANCELLATION_QUERIES).toHaveLength(5);
    expect(UTAH_PMN_CANCELLATION_QUERIES.map((q) => [q.title, q.text])).toEqual([
      ['election', 'cancel'],
      ['cancel', 'election'],
      ['', 'unopposed'],
      ['', '20A-1-206'],
      ['', 'considered elected'],
    ]);

    const requests = buildUtahPmnCancellationSearchRequests([2025, 2023]);
    expect(requests).toHaveLength(10);

    const searchHtml = `
      <ul>
        <li><a href="/pmn/sitemap/notice/1022301.html">Alta Cancellation of Election</a></li>
        <li><a href="/pmn/sitemap/notice/864101.html">Maeser Water Improvement District 2023 Cancellation</a></li>
        <li><a href="/pmn/sitemap/notice/1029999.html">Empty Cancellation Notice</a></li>
      </ul>
    `;
    const links = parseUtahPmnSearchResultLinks(searchHtml);
    expect(links.map((l) => l.noticeId)).toEqual(['1022301', '864101', '1029999']);

    const maeserHtml = `
      <html><body>
        <h1>Notice of Cancellation of 2023 Election</h1>
        <div class="entity-name">Maeser Water Improvement District</div>
        <p>Posted: 2023-09-12</p>
        <p>Description/Agenda:
          Pursuant to Utah Code 20A-1-206, the 2023 election is hereby cancelled.
          Board of Trustees (4-year term):
          Avery Sample, 1234 N 2500 W, Vernal, UT 84078
          Jordan Sample, 123 Main St, Vernal, UT 84078
          Contact Clerk Dana Clerk at 801-555-0199 or clerk@example.invalid.
        </p>
      </body></html>
    `;
    const parsedPage = parseUtahPmnNoticePage(
      maeserHtml,
      'https://www.utah.gov/pmn/sitemap/notice/864101.html',
    );
    expect(parsedPage.piiTokensStripped).toBeGreaterThanOrEqual(3);
    expect(parsedPage.text).not.toContain('1234 N 2500 W');
    expect(parsedPage.text).not.toContain('123 Main St');
    expect(parsedPage.text).not.toContain('801-555-0199');
    expect(parsedPage.text).not.toContain('clerk@example.invalid');

    const emptyNoticeHtml = `
      <html><body>
        <h1>Notice of Cancellation of Municipal Election</h1>
        <div class="entity-name">Sample Town</div>
        <p>Posted: 2025-09-10</p>
        <p>Description/Agenda: Pursuant to Utah Code 20A-1-206, the 2025 municipal election is cancelled.</p>
      </body></html>
    `;
    const altaHtml = `
      <html><body>
        <h1>Notice of Cancellation of 2025 Election</h1>
        <div class="entity-name">Town of Alta</div>
        <p>Posted: 2025-09-15</p>
        <p>Description/Agenda:
          Pursuant to Utah Code 20A-1-206, the 2025 municipal election is hereby cancelled and the following unopposed candidates are considered elected:
          Mayor: Morgan Sample
          Town Council: Taylor Sample
          Town Council: Casey Sample
        </p>
      </body></html>
    `;

    const cache = new Map<string, Uint8Array>();
    const fetchResult = await fetchUtahPmnCancellationNotices(
      {
        bucket: {
          getBytes: (key: string) => Promise.resolve(cache.get(key) ?? null),
        } as never,
        fetcher: {
          fetch: (req: { url: string }) => {
            const body = req.url.includes('/pmn/search.html')
              ? searchHtml
              : req.url.endsWith('1022301.html')
                ? altaHtml
                : req.url.endsWith('864101.html')
                  ? maeserHtml
                  : req.url.endsWith('1029999.html')
                    ? emptyNoticeHtml
                    : null;
            if (body === null) {
              return Promise.resolve({
                kind: 'error' as const,
                status: 404,
                reason: 'http_status' as const,
              });
            }
            const bytes = new TextEncoder().encode(body);
            cache.set(req.url, bytes);
            return Promise.resolve({
              kind: 'ok' as const,
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: '0'.repeat(64),
              bytes: bytes.byteLength,
              cacheKey: req.url,
            });
          },
        } as never,
      },
      { years: [2025], readOn: '2026-12-29' },
    );

    expect(fetchResult.queriesRun).toBe(5);
    expect(fetchResult.noticesFetched).toBe(3);
    const alta = fetchResult.results.find((r) => r.body === 'Town of Alta');
    expect(alta?.status).toBe('extracted');
    expect(alta?.winners.map((w) => [w.office, w.name, w.termEnd])).toEqual([
      ['Mayor', 'Morgan Sample', '2029-12-31'],
      ['Council Member', 'Taylor Sample', '2029-12-31'],
      ['Council Member', 'Casey Sample', '2029-12-31'],
    ]);
    const maeser = fetchResult.results.find((r) => r.body === 'Maeser Water Improvement District');
    expect(maeser?.status).toBe('extracted');
    expect(maeser?.winners.map((w) => w.name)).toEqual(['Avery Sample', 'Jordan Sample']);
    expect(JSON.stringify(maeser)).not.toContain('1234 N 2500 W');
    const empty = fetchResult.results.find((r) => r.body === 'Sample Town');
    expect(empty?.status).toBe('no_candidates_named');
    expect(empty?.winners).toEqual([]);
  });
});
