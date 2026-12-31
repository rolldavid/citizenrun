import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  CT_SEEC_FINANCE_SOURCE_ID,
  CT_SEEC_REGISTRATION_SEARCH_URL,
  createCtSeecFinance,
  ctSeecUpcomingDownloads,
  extractCtSeecCandidates,
  parseCtSeecFinance,
  parseCtSeecRegistrationSearchHtml,
  resolveCtProbateDistrictCode,
  resolveCtSeecOffice,
} from './adapter.ts';

function buildParseContext(today = '2026-12-30'): ParseContext {
  return {
    state: 'CT',
    today,
    checkedAt: `${today}T12:00:00.000Z`,
    jurisdictions: [
      { key: 'state:CT', name: 'Connecticut', kind: 'state', parentKey: null },
      { key: 'census:161447', name: 'New Haven city', kind: 'city', parentKey: 'state:CT' },
      { key: 'census:161448', name: 'Hartford city', kind: 'city', parentKey: 'state:CT' },
      // Ambiguous municipality pair (town + borough with the same base name)
      { key: 'census:161901', name: 'Stonington town', kind: 'township', parentKey: 'state:CT' },
      { key: 'census:161902', name: 'Stonington borough', kind: 'city', parentKey: 'state:CT' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ct-governor',
        title: 'Governor of Connecticut',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:CT',
        districtKey: 'state:CT',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ct-state-senate-district-10',
        title: 'State Senator, District 10',
        officeTypeId: 'state-senate',
        jurisdictionKey: 'state:CT',
        districtKey: 'tiger:sldu:09010',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ct-state-house-district-12',
        title: 'State Representative, District 12',
        officeTypeId: 'state-house',
        jurisdictionKey: 'state:CT',
        districtKey: 'tiger:sldl:09012',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ct-probate-tobacco-valley',
        title: 'Judge of probate, Tobacco Valley Probate District',
        officeTypeId: 'trial-judge',
        jurisdictionKey: 'state:CT',
        districtKey: 'court-probate-tobacco-valley',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ct-probate-new-haven',
        title: 'Judge of probate, New Haven city',
        officeTypeId: 'trial-judge',
        jurisdictionKey: 'census:161447',
        districtKey: 'census:161447',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ct-new-haven-mayor',
        title: 'Mayor, New Haven city',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:161447',
        districtKey: 'census:161447',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [
      {
        key: 'ct-house-12-special-2027',
        officeSlug: 'ct-state-house-district-12',
        date: '2027-02-23',
        kind: 'special',
        party: null,
      },
    ],
    tracks: [],
    officeholders: [],
  };
}

const REG_HEADERS = [
  'Document', // 0 - dropped
  'Form', // 1
  'Candidate / Chairperson', // 2
  'Committee Name', // 3 - dropped
  'Office', // 4
  'Committee Type', // 5
  'Treasurer', // 6 - dropped
  'Report Type', // 7
  'Version', // 8
  'Address', // 9 - dropped
  'Received Date', // 10
  'Phone', // 11 - dropped
  'Email', // 12 - dropped
  'Election Year', // 13
  'Filed Year', // 14
  'District', // 15
  'Notes', // 16 - dropped
];

function regRow(cells: readonly string[]): string {
  return `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
}

function buildSearchFormHtml(options: {
  readonly formType?: string;
  readonly selectedYear?: number;
  readonly selectedMuni?: string;
  readonly years?: readonly number[];
  readonly maxRecordsOption?: number;
  readonly rows?: readonly (readonly string[])[];
  readonly banner?: string;
  readonly headers?: readonly string[];
  readonly includeViewState?: boolean;
  readonly includeNextLink?: boolean;
}): string {
  const years = options.years ?? [2027, 2028];
  const formType = options.formType ?? 'REG';
  const maxOpt = options.maxRecordsOption ?? 5000;
  const headers = options.headers ?? REG_HEADERS;
  const viewState =
    options.includeViewState === false
      ? ''
      : '<input type="hidden" name="__VIEWSTATE" value="VS_TOKEN_1" /><input type="hidden" name="__EVENTVALIDATION" value="EV_TOKEN_1" />';

  const yearOpts = years
    .map(
      (y) =>
        `<option value="${String(y)}"${options.selectedYear === y ? ' selected="selected"' : ''}>${String(y)}</option>`,
    )
    .join('');

  const muniOpts = [
    { code: '', name: 'All' },
    { code: '09300', name: 'New Haven' },
    { code: '06400', name: 'Hartford' },
  ]
    .map(
      (m) =>
        `<option value="${m.code}"${options.selectedMuni === m.code ? ' selected="selected"' : ''}>${m.name}</option>`,
    )
    .join('');

  const tableHtml =
    options.rows === undefined
      ? ''
      : `<table id="gvResults"><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr>${options.rows.map(regRow).join('')}</table>`;
  const nextHtml = options.includeNextLink
    ? "<a href=\"javascript:__doPostBack('gvResults','Page$2')\">Next</a>"
    : '';

  return `<html><body><form>
    ${viewState}
    <input type="radio" name="ctl00$Main$rblFormType" value="REG"${formType === 'REG' ? ' checked="checked"' : ''} />
    <input type="radio" name="ctl00$Main$rblFormType" value="FIN"${formType === 'FIN' ? ' checked="checked"' : ''} />
    <select name="ctl00$Main$lstFYear"><option value="">All</option>${yearOpts}</select>
    <select name="ctl00$Main$lstYear"><option value="">All</option><option value="2026">2026</option><option value="2027">2027</option></select>
    <select name="ctl00$Main$lstNoOfRecords"><option value="250">250</option><option value="${String(maxOpt)}">${String(maxOpt)}</option></select>
    <select name="ctl00$Main$lstMunicipality">${muniOpts}</select>
    <input type="submit" name="ctl00$Main$btnSearch" value="Search" />
    ${options.banner !== undefined ? `<div id="lblStatus">${options.banner}</div>` : ''}
    ${tableHtml}
    ${nextHtml}
  </form></body></html>`;
}

function scriptedEcrisFetcher(
  handler: (
    req: FetchRequest,
    formParams: URLSearchParams | null,
  ) => string | { kind: 'challenge' },
): {
  readonly fetcher: Fetcher;
  readonly calls: { method: string; url: string; params: Record<string, string> | null }[];
} {
  const calls: { method: string; url: string; params: Record<string, string> | null }[] = [];
  const stream: Fetcher['stream'] = async (req, consume) => {
    const formParams =
      req.body !== undefined ? new URLSearchParams(Buffer.from(req.body).toString('utf8')) : null;
    calls.push({
      method: req.method ?? 'GET',
      url: req.url,
      params: formParams === null ? null : Object.fromEntries(formParams.entries()),
    });
    const reply = handler(req, formParams);
    if (typeof reply !== 'string') {
      return { kind: 'challenge', status: 403 };
    }
    const body = Readable.from([Buffer.from(reply, 'utf8')]);
    const action = await consume(body, {
      status: 200,
      contentType: 'text/html',
      contentRange: null,
      contentLength: null,
      etag: null,
      lastModified: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      aborted: action === 'abort',
      bytes: Buffer.byteLength(reply, 'utf8'),
    };
  };
  return { fetcher: { stream } as unknown as Fetcher, calls };
}

describe('the Connecticut SEEC eCRIS finance registrations adapter (CR-57)', () => {
  it('reads SearchingDoc.aspx registrations via ASP.NET form round-trip, drops non-public columns, disambiguates municipal towns, routes legislative + probate + municipal offices, and respects Exploratory / post-election amendments / specials', async () => {
    const row2027Mayor = [
      '<a href="/attachment/999.pdf">PDF</a>',
      'SEEC Form 1',
      'Alvarez, Jordan',
      'PRIVATE_COMMITTEE_NOTE',
      'Mayor',
      'Candidate',
      'PRIVATE_TREASURER',
      'Registration',
      'Original',
      '123 Private Street, New Haven CT',
      '12/15/2026',
      '203-555-0199',
      'private.ct@example.test',
      '2027',
      '2026',
      '',
      'PRIVATE_NOTE',
    ];
    const row2027Special = [
      '<a href="/attachment/1000.pdf">PDF</a>',
      'SEEC Form 1',
      'Okafor, Taylor',
      'Okafor Special',
      'State Representative',
      'Candidate',
      'Treas',
      'Special Election Registration',
      'Original',
      '123 Example Rd',
      '12/20/2026',
      '860-555-0100',
      'okafor@example.test',
      '2027',
      '2026',
      '12',
      '',
    ];
    const row2027UnscheduledSpecial = [
      '<a href="/attachment/1001.pdf">PDF</a>',
      'SEEC Form 1',
      'Brooks, Casey',
      'Brooks Special',
      'State Senator',
      'Candidate',
      'Treas',
      'Special Election Registration',
      'Original',
      '123 Example Ln',
      '12/21/2026',
      '860-555-0101',
      'brooks@example.test',
      '2027',
      '2026',
      '10',
      '',
    ];
    const row2028Leg = [
      '<a href="/attachment/2001.pdf">PDF</a>',
      'SEEC Form 1A',
      'Rivera, Alex',
      'Rivera for Senate',
      'State Senator',
      'Candidate',
      'Treas',
      'Registration',
      'Original',
      '100 Example Ave',
      '12/18/2026',
      '860-555-0102',
      'rivera@example.test',
      '2028',
      '2026',
      '10',
      '',
    ];
    const row2028Probate = [
      '<a href="/attachment/2002.pdf">PDF</a>',
      'SEEC Form 1A',
      'Chen, Morgan',
      'Chen Probate',
      'Judge of Probate',
      'Candidate',
      'Treas',
      'Registration',
      'Original',
      '200 Example Blvd',
      '12/19/2026',
      '860-555-0103',
      'chen@example.test',
      '2028',
      '2026',
      'PD-03',
      '',
    ];
    const row2028Exploratory = [
      '<a href="/attachment/2003.pdf">PDF</a>',
      'SEEC Form 4',
      'Patel, Avery',
      'Explore CT',
      'Governor',
      'Exploratory',
      'Treas',
      'Registration',
      'Original',
      '300 Example Ct',
      '12/22/2026',
      '860-555-0104',
      'patel@example.test',
      '2028',
      '2026',
      'Statewide',
      '',
    ];
    const row2028IeDropped = [
      '<a href="/attachment/2004.pdf">PDF</a>',
      'SEEC Form 8',
      'Independent Group',
      'IE PAC',
      'Governor',
      'Independent Expenditure',
      'Treas',
      'Registration',
      'Original',
      '400 Example Dr',
      '12/22/2026',
      '860-555-0105',
      'ie@example.test',
      '2028',
      '2026',
      'Statewide',
      '',
    ];
    const row2028PostElectionAmendment = [
      '<a href="/attachment/2005.pdf">PDF</a>',
      'SEEC Form 1A',
      'Late, Amendment',
      'Late Comm',
      'Governor',
      'Candidate',
      'Treas',
      'Registration',
      'Amendment',
      '500 Example Way',
      '11/20/2028',
      '860-555-0106',
      'late@example.test',
      '2028',
      '2028',
      'Statewide',
      '',
    ];

    const { fetcher, calls } = scriptedEcrisFetcher((req, params) => {
      if (req.method === 'GET') {
        return buildSearchFormHtml({ years: [2027, 2028] });
      }
      const year = Number(params?.get('ctl00$Main$lstFYear'));
      const muni = params?.get('ctl00$Main$lstMunicipality') ?? '';
      expect(params?.get('ctl00$Main$rblFormType')).toBe('REG');
      expect(params?.get('ctl00$Main$lstYear')).toBe(''); // filing year unconstrained
      expect(params?.get('ctl00$Main$lstNoOfRecords')).toBe('5000');
      expect(params?.get('__VIEWSTATE')).toBe('VS_TOKEN_1');

      if (year === 2027 && muni === '') {
        return buildSearchFormHtml({
          selectedYear: 2027,
          banner: 'Showing 1 - 3 of 3',
          rows: [row2027Mayor, row2027Special, row2027UnscheduledSpecial],
        });
      }
      if (year === 2027 && muni === '09300') {
        return buildSearchFormHtml({
          selectedYear: 2027,
          selectedMuni: '09300',
          banner: 'Showing 1 - 1 of 1',
          rows: [row2027Mayor],
        });
      }
      if (year === 2027 && muni === '06400') {
        return buildSearchFormHtml({
          selectedYear: 2027,
          selectedMuni: '06400',
          banner: 'No matching records found.',
        });
      }
      if (year === 2028) {
        return buildSearchFormHtml({
          selectedYear: 2028,
          banner: 'Showing 1 - 5 of 5',
          rows: [
            row2028Leg,
            row2028Probate,
            row2028Exploratory,
            row2028IeDropped,
            row2028PostElectionAmendment,
          ],
        });
      }
      return buildSearchFormHtml({ selectedYear: year, banner: 'No records found.' });
    });

    const bucket = memoryBucket();
    const parse = buildParseContext();
    const run = filingsRunContext({ bucket, now: parse.checkedAt });
    const adapter = createCtSeecFinance({ fetcher });

    expect(adapter.id).toBe(CT_SEEC_FINANCE_SOURCE_ID);
    expect(adapter.coversLocalOffices).toBe(true);

    const snapshot = await adapter.fetch({ run, parse, previous: null });
    expect(snapshot).not.toBeNull();
    // Never followed any PDF attachment link.
    expect(calls.every((c) => c.url === CT_SEEC_REGISTRATION_SEARCH_URL)).toBe(true);

    const bodyBytes = await bucket.getBytes(snapshot?.bodyKey ?? '');
    expect(bodyBytes).not.toBeNull();
    const bodyText = Buffer.from(bodyBytes ?? new Uint8Array()).toString('utf8');
    // Private/dropped columns never reach the snapshot.
    for (const secret of [
      'PRIVATE_COMMITTEE_NOTE',
      'PRIVATE_TREASURER',
      '123 Private Street',
      '203-555-0199',
      'private.ct@example.test',
      'PRIVATE_NOTE',
      'Independent Group',
      '/attachment/999.pdf',
    ]) {
      expect(bodyText).not.toContain(secret);
    }
    // Receipt date and publication date stay distinct in the snapshot.
    const rawSnap = JSON.parse(bodyText) as {
      publishedOn: string;
      records: { receivedOn?: string }[];
    };
    expect(rawSnap.publishedOn).toBe('2026-12-30');
    expect(rawSnap.records.some((r) => r.receivedOn === '2026-12-15')).toBe(true);

    const parsed = parseCtSeecFinance(bodyBytes ?? new Uint8Array(), parse);
    expect(parsed.errors).toBe(0);
    // 4 emitted rows: New Haven Mayor, 2027 Special House 12, 2028 Senate 10, 2028 Probate PD-03.
    // Held: Exploratory (1), Post-election amendment (1), Unscheduled special (1).
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.counts).toMatchObject({
      exploratoryHeld: 1,
      postElectionAmendment: 1,
      nonNovemberHeld: 1,
    });
    expectNoPersonalData(parsed.rows);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('committee_registered');
    }

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Jordan Alvarez')).toMatchObject({
      officeHint: 'ct-new-haven-mayor',
      electionKind: 'general',
    });
    expect(byName.get('Jordan Alvarez')?.row).toMatchObject({
      jurisdiction_text: 'New Haven',
      filed_on: '2026-12-15',
      election_date: '2027-11-02',
    });
    // Special election uses exact context special date (never forced to November).
    expect(byName.get('Taylor Okafor')).toMatchObject({
      officeHint: 'ct-state-house-district-12',
      electionKind: 'special',
    });
    expect(byName.get('Taylor Okafor')?.row.election_date).toBe('2027-02-23');

    expect(byName.get('Alex Rivera')?.officeHint).toBe('ct-state-senate-district-10');
    expect(byName.get('Alex Rivera')?.row.election_date).toBe('2028-11-07');

    expect(byName.get('Morgan Chen')?.officeHint).toBe('ct-probate-tobacco-valley');
    expect(byName.get('Morgan Chen')?.row.district_text).toBe('PD-03');
  });

  it('refuses to persist a silent empty snapshot on challenge, lost form state, unexpected columns, capped result, or missing result page', async () => {
    const parse = buildParseContext();
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: parse.checkedAt });

    // 1. Challenge page on POST
    const challenged = scriptedEcrisFetcher((req) =>
      req.method === 'GET' ? buildSearchFormHtml({ years: [2028] }) : { kind: 'challenge' },
    );
    await expect(
      createCtSeecFinance({ fetcher: challenged.fetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);

    // 2. Lost form state (rblFormType reverted to FIN)
    expect(() =>
      parseCtSeecRegistrationSearchHtml(
        buildSearchFormHtml({ formType: 'FIN', selectedYear: 2028, banner: 'No records found.' }),
        { electionYear: 2028, maxRecords: 5000 },
      ),
    ).toThrow(FilingFormatError);

    // 3. Lost election year state
    expect(() =>
      parseCtSeecRegistrationSearchHtml(
        buildSearchFormHtml({ selectedYear: 2027, banner: 'No records found.' }),
        { electionYear: 2028, maxRecords: 5000 },
      ),
    ).toThrow(FilingFormatError);

    // 4. Unexpected columns
    const badHeaders = [...REG_HEADERS];
    badHeaders[4] = 'Unexpected Column';
    expect(() =>
      parseCtSeecRegistrationSearchHtml(
        buildSearchFormHtml({
          selectedYear: 2028,
          headers: badHeaders,
          rows: [new Array(17).fill('x')],
        }),
        { electionYear: 2028, maxRecords: 5000 },
      ),
    ).toThrow(FilingFormatError);

    // 5. Capped result (reportedTotal > shown rows OR Next pager)
    expect(() =>
      parseCtSeecRegistrationSearchHtml(
        buildSearchFormHtml({
          selectedYear: 2028,
          banner: 'Showing 1 - 1 of 312',
          rows: [
            [
              '',
              'SEEC Form 1',
              'Rivera, Alex',
              '',
              'Governor',
              'Candidate',
              '',
              'Registration',
              'Original',
              '',
              '12/10/2026',
              '',
              '',
              '2028',
              '2026',
              'Statewide',
              '',
            ],
          ],
        }),
        { electionYear: 2028, maxRecords: 250 },
      ),
    ).toThrow(FilingFormatError);

    // 6. Missing result grid AND no explicit empty banner
    expect(() =>
      parseCtSeecRegistrationSearchHtml(buildSearchFormHtml({ selectedYear: 2028 }), {
        electionYear: 2028,
        maxRecords: 5000,
      }),
    ).toThrow(FilingFormatError);

    // 7. Missing __VIEWSTATE on landing page
    const noViewState = scriptedEcrisFetcher(() =>
      buildSearchFormHtml({ includeViewState: false, years: [2028] }),
    );
    await expect(
      createCtSeecFinance({ fetcher: noViewState.fetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFormatError);
  });

  it('resolves all 54 Probate Districts via CT_PROBATE_TITLES and keeps ambiguous/unmapped towns held', () => {
    const parse = buildParseContext();
    expect(resolveCtProbateDistrictCode('PD-03')).toBe('PD-03');
    expect(resolveCtProbateDistrictCode('38')).toBe('PD-38');
    expect(resolveCtProbateDistrictCode('Tobacco Valley')).toBe('PD-03');
    expect(
      resolveCtSeecOffice(
        {
          officeSought: 'Judge of Probate',
          district: 'PD-38',
          municipalityCode: null,
          municipalityName: null,
        },
        parse,
      ),
    ).toBe('ct-probate-new-haven');

    // Ambiguous town (Stonington matches both town and borough) stays held.
    const snap = Buffer.from(
      JSON.stringify({
        version: 1,
        records: [
          {
            committeeId: 'REG-AMB-1',
            firstName: 'Sam',
            lastName: 'Diaz',
            officeSought: 'Mayor',
            district: null,
            electionYear: 2027,
            committeeClass: 'Candidate',
            version: 'Original',
            municipalityName: 'Stonington',
            sourceUrl: CT_SEEC_REGISTRATION_SEARCH_URL,
          },
        ],
      }),
      'utf8',
    );
    const parsed = parseCtSeecFinance(snap, parse);
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.counts.unmappedMunicipalityHeld).toBe(1);
  });

  it('retains CurPreYears download link helper and strict CSV column validation', async () => {
    const html = `<a href="/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2028ElectionYearCandidateExploratoryCommittees.csv">2028 CSV</a>`;
    expect(ctSeecUpcomingDownloads(html, '2026-12-30')).toHaveLength(1);
    expect(() =>
      parseCtSeecFinance(new TextEncoder().encode('<html>error</html>'), buildParseContext()),
    ).toThrow(FilingFormatError);
    await expect(
      extractCtSeecCandidates(new TextEncoder().encode('BadCol\nval\n'), 'csv', 2028),
    ).rejects.toThrow(FilingFormatError);
  });
});
