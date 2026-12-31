import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import {
  CLARK_CANDFILE_EXCLUDED_SCOPES,
  CLARK_TOWN_ADVISORY_BOARDS,
  NV_CLARK_CANDFILE_URL,
  NV_CLARK_CANDIDATES_SOURCE_ID,
  buildClarkPostParams,
  classifyClarkContest,
  extractClarkAspnetHidden,
  fetchNvClarkCandidates,
  nvClarkCandidates,
  parseClarkCandFileHtml,
  parseClarkSummaryHeader,
  parseNvClarkCandidates,
} from './adapter.ts';

const EMPTY_PARSE_CTX = {
  state: 'NV',
  today: '2026-03-15',
  checkedAt: '2026-03-15T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const LANDING_HTML = `
  <html><body>
    <form method="post" action="CandFile_.aspx">
      <input type="hidden" name="__VIEWSTATE" value="VS_TOKEN_123" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN_456" />
      <input type="hidden" name="__EVENTVALIDATION" value="EV_789" />
      <select name="ddlYear">
        <option value="2026">2026</option>
        <option value="2028">2028</option>
      </select>
      <select name="ddlType"><option value="all">All</option></select>
      <select name="ddlParty"><option value="all">All</option></select>
      <select name="ddlDate"><option value="all">All</option></select>
      <select name="ddlOffice"><option value="all">All</option></select>
    </form>
  </body></html>
`;

const RESULTS_HTML = `
  <html><body>
    <div id="lblSummary">Candidates = 7, Withdrawals = 1, Pending Challenges = 0, Successful Challenges = 1</div>
    <table>
      <tr>
        <th>Office</th><th>Term</th><th>Ballot Name</th><th>Party</th><th>Date Filed</th><th>Address</th><th>Phone</th><th>Email</th><th>Status</th>
      </tr>
      <tr>
        <td>COUNTY COMMISSION DISTRICT A</td><td>4 Year</td><td>Alex Mercer</td><td>Democratic</td><td>03/04/2026</td><td>100 Desert Way, Las Vegas, NV 89101</td><td>702-555-0101</td><td>amercer@example.invalid</td><td>Filed</td>
      </tr>
      <tr>
        <td>TRUSTEE CLARK COUNTY SCHOOL DISTRICT B</td><td>4 Year</td><td>Jordan Vance</td><td>Nonpartisan</td><td>03/05/2026</td><td>200 Sahara Ave, Las Vegas, NV 89104</td><td>702-555-0102</td><td>jvance@example.invalid</td><td>WITHDREW</td>
      </tr>
      <tr>
        <td>CONSTABLE HENDERSON TOWNSHIP</td><td>4 Year</td><td>Morgan Ellis</td><td>Nonpartisan</td><td>03/06/2026</td><td>300 Horizon Dr, Henderson, NV 89012</td><td>702-555-0103</td><td>mellis@example.invalid</td><td>Filed</td>
      </tr>
      <tr>
        <td>LAUGHLIN TOWN ADVISORY BOARD</td><td>2 Year</td><td>Casey Lin</td><td>Nonpartisan</td><td>03/07/2026</td><td>400 Casino Dr, Laughlin, NV 89029</td><td>702-555-0104</td><td>clin@example.invalid</td><td>Filed</td>
      </tr>
      <tr>
        <td>JUSTICE OF THE PEACE LAS VEGAS TOWNSHIP DEPT 2</td><td>6 Year</td><td>Taylor Brooks</td><td>Nonpartisan</td><td>01/08/2026</td><td>500 Lewis Ave, Las Vegas, NV 89101</td><td>702-555-0105</td><td>tbrooks@example.invalid</td><td>Filed</td>
      </tr>
      <tr>
        <td>JUSTICE OF THE PEACE HENDERSON TOWNSHIP DEPT 1</td><td>6 Year</td><td>Samir Patel</td><td>Nonpartisan</td><td>01/09/2026</td><td>600 Water St, Henderson, NV 89015</td><td>702-555-0106</td><td>spatel@example.invalid</td><td>Filed</td>
      </tr>
      <tr>
        <td>BOARD MEMBER MOAPA VALLEY WATER DISTRICT AREA 2</td><td>4 Year</td><td>Elena Novak</td><td>Nonpartisan</td><td>03/10/2026</td><td>700 Moapa Blvd, Overton, NV 89040</td><td>702-555-0107</td><td>enovak@example.invalid</td><td>Filed</td>
      </tr>
    </table>
  </body></html>
`;

describe('nv-clark-candidates adapter', () => {
  it('exposes expected metadata and documents excluded municipal/statewide scopes', () => {
    expect(nvClarkCandidates.id).toBe(NV_CLARK_CANDIDATES_SOURCE_ID);
    expect(nvClarkCandidates.state).toBe('NV');
    expect(nvClarkCandidates.class).toBe('form_driven');
    expect(nvClarkCandidates.coversLocalOffices).toBe(true);
    expect(CLARK_TOWN_ADVISORY_BOARDS).toEqual([
      'Laughlin',
      'Moapa',
      'Moapa Valley',
      'Searchlight',
    ]);
    expect(CLARK_CANDFILE_EXCLUDED_SCOPES).toContain('municipal_cities');
  });

  it('extracts ASP.NET hidden fields and builds the __EVENTTARGET=ddlYear POST payload with all filters', () => {
    const hidden = extractClarkAspnetHidden(LANDING_HTML);
    expect(hidden.get('__VIEWSTATE')).toBe('VS_TOKEN_123');
    expect(hidden.get('__VIEWSTATEGENERATOR')).toBe('GEN_456');
    expect(hidden.get('__EVENTVALIDATION')).toBe('EV_789');

    const params = buildClarkPostParams(LANDING_HTML, 2028);
    expect(params.get('__EVENTTARGET')).toBe('ddlYear');
    expect(params.get('ddlYear')).toBe('2028');
    expect(params.get('ddlType')).toBe('all');
    expect(params.get('ddlParty')).toBe('all');
    expect(params.get('ddlDate')).toBe('all');
    expect(params.get('ddlOffice')).toBe('all');
  });

  it('parses the self-check summary header and classifies all Clark contest categories including constables, 4 TABs, and split JPs', () => {
    expect(
      parseClarkSummaryHeader(
        'Candidates = 329, Withdrawals = 6, Pending Challenges = 0, Successful Challenges = 1',
      ),
    ).toEqual({
      candidates: 329,
      withdrawals: 6,
      pendingChallenges: 0,
      successfulChallenges: 1,
    });

    expect(classifyClarkContest('CONSTABLE BOULDER TOWNSHIP')).toMatchObject({
      category: 'constable',
      normalizedOffice: 'Constable, Boulder Township',
      township: 'Boulder',
      district: 'Boulder Township',
    });
    expect(classifyClarkContest('MOAPA VALLEY TOWN ADVISORY BOARD')).toMatchObject({
      category: 'town_advisory_board',
      normalizedOffice: 'Moapa Valley Town Advisory Board',
      jurisdiction: 'Moapa Valley Town',
    });
    expect(classifyClarkContest('SEARCHLIGHT TOWN ADVISORY BOARD')).toMatchObject({
      category: 'town_advisory_board',
      normalizedOffice: 'Searchlight Town Advisory Board',
    });
    expect(classifyClarkContest('JUSTICE OF THE PEACE LAS VEGAS TOWNSHIP DEPT 14')).toMatchObject({
      category: 'justice_of_the_peace',
      normalizedOffice: 'Justice of the Peace, Las Vegas Township, Dept. 14',
      township: 'Las Vegas',
      department: 'Dept. 14',
    });
    expect(classifyClarkContest('DISTRICT COURT JUDGE FAMILY DIVISION DEPT A')).toMatchObject({
      category: 'district_court',
      normalizedOffice:
        'Nevada District Court Judge, Eighth Judicial District, Family Division, Department A',
    });
    expect(classifyClarkContest('TRUSTEE OVERTON POWER DISTRICT SEAT 4')).toMatchObject({
      category: 'water_power',
      district: 'SEAT 4',
    });
  });

  it('fetches GET + POST, reconciles header counts, strips all contact details, handles WITHDREW, and is idempotent', async () => {
    const methods: string[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
      async stream(req, consumer) {
        expect(req.url).toBe(NV_CLARK_CANDFILE_URL);
        const method = req.method ?? 'GET';
        methods.push(method);
        let html: string;
        if (method === 'GET') {
          html = LANDING_HTML;
        } else {
          const postBody = new TextDecoder().decode(req.body);
          expect(postBody).toContain('__EVENTTARGET=ddlYear');
          expect(postBody).toContain('ddlYear=2026');
          expect(postBody).toContain('ddlOffice=all');
          html = RESULTS_HTML;
        }
        const bytes = Buffer.from(html, 'utf8');
        const outcome = await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
      download: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
    };

    const bucket = createMemoryBucket();
    const ctx = {
      run: { ...filingsRunContext({ bucket, now: new Date('2026-03-15T12:00:00.000Z') }), fetcher },
      parse: EMPTY_PARSE_CTX,
      previous: null,
    };

    const snap1 = await fetchNvClarkCandidates(ctx, { years: [2026] });
    expect(snap1).not.toBeNull();
    if (snap1 === null) return;
    expect(methods).toEqual(['GET', 'POST']);

    const rawBytes = await bucket.getBytes(snap1.bodyKey);
    expect(rawBytes).not.toBeNull();
    if (rawBytes === null) return;
    const rawText = new TextDecoder().decode(rawBytes);
    // Zero personal contact data in snapshot.
    expect(rawText).not.toContain('100 Desert Way');
    expect(rawText).not.toContain('702-555-0101');
    expect(rawText).not.toContain('@example.invalid');

    const parsed = parseNvClarkCandidates(rawBytes, EMPTY_PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(7);
    expectNoPersonalData(parsed.rows);
    expect(parsed.summaryChecks).toEqual([
      {
        year: 2026,
        expectedCandidates: 7,
        parsedCandidates: 7,
        expectedWithdrawals: 1,
        parsedWithdrawals: 1,
        pendingChallenges: 0,
        successfulChallenges: 1,
        reconciled: true,
      },
    ]);
    expect(parsed.categoryCounts).toEqual({
      county_commission: 1,
      school_board: 1,
      constable: 1,
      town_advisory_board: 1,
      justice_of_the_peace: 2,
      water_power: 1,
    });

    const withdrawn = parsed.rows.find((r) => r.row.name === 'Jordan Vance');
    expect(withdrawn?.row.status).toBe('withdrawn');
    expect(withdrawn?.row.filed_on).toBe('2026-03-05');

    // Separate Justice of the Peace contests by township and department remain distinct.
    const jpOffices = parsed.rows
      .filter((r) => r.row.office_text.startsWith('Justice of the Peace'))
      .map((r) => r.row.office_text)
      .sort();
    expect(jpOffices).toEqual([
      'Justice of the Peace, Henderson Township, Dept. 1',
      'Justice of the Peace, Las Vegas Township, Dept. 2',
    ]);

    // Idempotent second run returns null.
    const snap2 = await fetchNvClarkCandidates(
      {
        ...ctx,
        previous: {
          url: snap1.url,
          rawKey: snap1.bodyKey,
          sha256: snap1.sha256,
          etag: null,
          lastModified: null,
          fetchedAt: snap1.fetchedAt,
        },
      },
      { years: [2026] },
    );
    expect(snap2).toBeNull();
  });

  it('flags a reconciliation mismatch when header count disagrees with parsed rows', () => {
    const mismatchHtml = RESULTS_HTML.replace('Candidates = 7', 'Candidates = 12');
    const res = parseClarkCandFileHtml(mismatchHtml, 2026);
    expect(res.reconciliation?.reconciled).toBe(false);
    expect(res.reconciliation?.expectedCandidates).toBe(12);
    expect(res.reconciliation?.parsedCandidates).toBe(7);
  });
});
