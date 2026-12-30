import { Readable } from 'node:stream';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { readStageRows, runStage } from '../../lib/runner.ts';
import {
  DOCUMENT_SCOPES,
  DOCUMENTS_STAGE,
  PERSON_DOCUMENTS_FILE,
  SCOPE_STATES,
  STATE_READERS,
  makeDocumentsStage,
} from '../../records/documents.ts';
import { documentsPersonalData } from '../../records/bundle-documents.ts';
import { buildPeopleFacts } from '../../records/own-words-people.ts';
import { fixtureDocumentsDeps } from '../../records/__fixtures__/documents/zz-documents.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NJ_DCA_FDS_URL } from '../state-local-rosters/nj-dca-fds.ts';
import { NJ_SCHOOL_ETHICS_API_BASE } from '../state-local-rosters/nj-doe-school-ethics.ts';
import {
  NJ_DCA_FDS_TITLE,
  NJ_DOE_SCHOOL_ETHICS_TITLE,
  NJ_READERS,
  njDcaFdsStatementLinks,
  njDoeSchoolEthicsStatementLinks,
  readNjDcaFdsStatements,
  readNjDoeSchoolEthicsStatements,
} from './nj-fds.ts';

const LANDING_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_INITIAL" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_INITIAL" />
  </form>
</body></html>`;

/**
 * Mirrors the verified live ASP.NET GridView DOM on fds.dca.nj.gov (`#ContentPlaceHolder1_gvFDSSearch`):
 * top pager row (`tr.pagerclass`), header row (`tr.headerclass`), separate Last/First Name columns,
 * `Entity` carrying `"<Municipality> - County of <County>"`, and CAPTCHA-gated statement links
 * that are never opened.
 */
const NJ_FDS_2026_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_2026" />
    <span>Showing Records 1 to 7 of 7</span>
    <table id="ContentPlaceHolder1_gvFDSSearch">
      <tbody>
        <tr class="pagerclass"><td colspan="7"><table><tr><td><span>1</span></td></tr></table></td></tr>
        <tr class="headerclass">
          <th>Statement</th><th>Last Name</th><th>First Name</th><th>Entity</th><th>Board</th><th>Position</th><th>Year</th>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700001">View PDF</a></td>
          <td>Smith (Amended)</td><td>Jane</td><td>Westfield Town - County of Union</td><td>Governing Body</td><td>Mayor (Amended)</td><td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700002">View PDF</a></td>
          <td>Smith</td><td>Jane</td><td>Westfield Town - County of Union</td><td>Governing Body</td><td>Mayor</td><td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700003">View PDF</a></td>
          <td>Patel</td><td>Priya</td><td>Glen Ridge Borough Township - County of Essex</td><td>Borough of Glen Ridge</td><td>Council Person</td><td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700004">View PDF</a></td>
          <td>Rivera</td><td>Alex</td><td>Washington Township - County of Bergen</td><td>Township Committee</td><td>Committeeman</td><td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700005">View PDF</a></td>
          <td>Firefighter</td><td>Sam</td><td>Woodbridge Township - County of Middlesex</td><td>Fire District #1</td><td>Fire Commissioner</td><td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700006">View PDF</a></td>
          <td>Lawyer</td><td>Alex</td><td>Westfield Town - County of Union</td><td>Legal</td><td>Corporation Council</td><td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=700007">View PDF</a></td>
          <td>Wardmember</td><td>Taylor</td><td>Newark City - County of Essex</td><td>Municipal Council</td><td>Ward 2 Councilman</td><td>2026</td>
        </tr>
      </tbody>
    </table>
  </form>
</body></html>`;

const NJ_FDS_2025_HTML = NJ_FDS_2026_HTML.replaceAll('2026', '2025').replace('VS_2026', 'VS_2025');

describe('New Jersey financial disclosure statements registration', () => {
  it('registers NJ in DOCUMENT_SCOPES, SCOPE_STATES, and STATE_READERS', () => {
    expect(DOCUMENT_SCOPES).toContain('NJ');
    expect(SCOPE_STATES.NJ).toEqual(['nj-dca-fds', 'nj-doe-school-ethics', 'nj-elec-pfds']);
    expect(STATE_READERS.NJ.statements).toBe(NJ_READERS.statements);
    expect(STATE_READERS.NJ.statements?.id).toBe('nj-dca-fds');
    expect(STATE_READERS.NJ.extraStatements?.map((reader) => reader.id)).toEqual([
      'nj-doe-school-ethics',
      'nj-elec-pfds',
    ]);
  });
});

describe('readNjDcaFdsStatements', () => {
  it('streams multi-year search grids with transientStream, excludes non-elected/ward rows, and never opens ViewFDS links', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.url).toBe(NJ_DCA_FDS_URL);
        expect(req.url).not.toContain('ViewFDS');
        seenUrls.push(req.url);
        const body = req.body ? Buffer.from(req.body).toString('utf8') : '';
        const html =
          req.method !== 'POST'
            ? LANDING_HTML
            : body.includes('ddYear=2025')
              ? NJ_FDS_2025_HTML
              : NJ_FDS_2026_HTML;
        const bytes = Buffer.from(html, 'utf8');
        await consume(Readable.from([bytes]), {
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
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });
    const read = await readNjDcaFdsStatements(ctx, {
      years: [2026, 2025],
      agencyQueries: ['%County of Union'],
    });

    expect(read.faults).toEqual([]);
    expect(read.changed).toBe(true);
    // 4 elected officials x 2 filing years (amended duplicate collapsed, counsel & ward dropped).
    expect(read.statements).toHaveLength(8);
    expect(seenUrls.every((u) => u === NJ_DCA_FDS_URL)).toBe(true);
    const serialized = JSON.stringify(read.statements);
    expect(serialized).not.toContain('ViewFDS');
    expect(serialized).not.toContain('Corporation Council');
    expect(serialized).not.toContain('Wardmember');

    const westfield2026 = read.statements.find(
      (s) => s.filerName === 'Jane Smith' && s.year === 2026,
    );
    expect(westfield2026).toMatchObject({
      publisher: 'nj-dca-fds',
      kind: 'statement_of_economic_interest',
      title: NJ_DCA_FDS_TITLE,
      year: 2026,
      filedOn: null,
      documentUrl: NJ_DCA_FDS_URL,
      sourceUrl: NJ_DCA_FDS_URL,
      seats: [
        {
          state: 'NJ',
          officeTypeId: 'mayor',
          officeTitle: 'Mayor',
          jurisdictionName: 'Westfield',
          county: 'Union',
          seatLabel: null,
        },
      ],
    });
  });

  it('stops cleanly with refused fault when challenged (e.g. 403 WAF response)', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream() {
        return Promise.resolve({ kind: 'challenge', status: 403 });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });
    const read = await readNjDcaFdsStatements(ctx, { agencyQueries: ['%County of Union'] });
    expect(read.statements).toEqual([]);
    expect(read.faults).toEqual(['refused']);
  });

  it('drops placeholder names and out-of-range years cleanly', () => {
    const built = njDcaFdsStatementLinks([
      {
        name: 'Vacant Seat',
        agency: 'Westfield Town - County of Union',
        board: 'Governing Body',
        position: 'Mayor',
        year: 2026,
      },
      {
        name: 'Jane Smith',
        agency: 'Westfield Town - County of Union',
        board: 'Governing Body',
        position: 'Mayor',
        year: 999,
      },
    ]);
    expect(built.statements).toEqual([]);
    expect(built.skipped).toBe(2);
  });
});

describe('readNjDoeSchoolEthicsStatements', () => {
  it('retains all yearly Board Member statements with filing IDs, strips all PII, and skips charters/administrators', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const countyUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/county/39/districts`;
    const westfieldUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`;
    const responses: Record<string, string> = {
      [countyUrl]: JSON.stringify([
        { districtCode: '5730', districtName: 'Westfield' },
        { districtCode: '9001', districtName: 'Riverfront Charter School' },
      ]),
      [westfieldUrl]: JSON.stringify([
        {
          id: '41001',
          filingYear: 2026,
          position: 'Board Member',
          firstName: 'Jordan',
          lastName: 'Ellis',
          email: 'jordan.ellis@example.org',
          phone: '908-555-0199',
          homeAddress: '123 Oak St, Westfield, NJ 07090',
        },
        {
          id: '31001',
          filingYear: 2025,
          position: 'Board Member',
          fullName: 'Ellis, Jordan',
        },
        {
          id: '21001',
          filingYear: 2024,
          position: 'Board Member',
          fullName: 'Jordan Ellis',
        },
        {
          id: '41002',
          filingYear: 2026,
          position: 'Superintendent',
          fullName: 'Morgan Taylor',
        },
      ]),
    };

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        seenUrls.push(req.url);
        const bytes = Buffer.from(responses[req.url] ?? '[]', 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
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
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });
    const read = await readNjDoeSchoolEthicsStatements(ctx, { countyCodes: ['39'] });
    expect(read.faults).toEqual([]);
    // All 3 filing years preserved (2024, 2025, 2026); charter district & superintendent skipped.
    expect(read.statements.map((s) => [s.documentId, s.year, s.filerName, s.documentUrl])).toEqual([
      [
        '21001',
        2024,
        'Jordan Ellis',
        'https://homeroom4.doe.nj.gov/schoolethics/filing/21001/disclosure',
      ],
      [
        '31001',
        2025,
        'Jordan Ellis',
        'https://homeroom4.doe.nj.gov/schoolethics/filing/31001/disclosure',
      ],
      [
        '41001',
        2026,
        'Jordan Ellis',
        'https://homeroom4.doe.nj.gov/schoolethics/filing/41001/disclosure',
      ],
    ]);
    expect(seenUrls).toEqual([countyUrl, westfieldUrl]);

    const serialized = JSON.stringify(read.statements);
    for (const secret of [
      'jordan.ellis@example.org',
      '908-555-0199',
      '123 Oak St',
      'Morgan Taylor',
    ]) {
      expect(serialized).not.toContain(secret);
    }

    const bad = njDoeSchoolEthicsStatementLinks(
      {
        countyCode: '39',
        county: 'Union',
        districtCode: '5730',
        districtName: 'Westfield',
        districtType: null,
      },
      { unexpected: true },
      westfieldUrl,
    );
    expect(bad).toBeNull();
  });
});

describe('documents stage end-to-end for scope NJ', () => {
  it('links NJ DCA FDS and NJ DOE School Ethics statements strictly by seat + full name with zero PII', async () => {
    const bucket = createMemoryBucket();
    const njPeople = buildPeopleFacts({
      fullVersion: 'fixture-nj',
      people: [
        {
          source_key: 'roster:nj-westfield-mayor:jane-smith',
          name: 'Jane Smith',
          last_name: 'Smith',
          party: null,
          website: null,
        },
        {
          source_key: 'roster:nj-westfield-school:jordan-ellis',
          name: 'Jordan Ellis',
          last_name: 'Ellis',
          party: null,
          website: null,
        },
        {
          source_key: 'roster:nj-washington-bergen:alex-rivera',
          name: 'Alex Rivera',
          last_name: 'Rivera',
          party: null,
          website: null,
        },
        {
          source_key: 'roster:nj-washington-morris:alex-rivera',
          name: 'Alex Rivera',
          last_name: 'Rivera',
          party: null,
          website: null,
        },
      ],
      jurisdictions: [
        { source_key: 'county:nj-union', name: 'Union County', state: 'NJ', kind: 'county' },
        { source_key: 'county:nj-bergen', name: 'Bergen County', state: 'NJ', kind: 'county' },
        { source_key: 'county:nj-morris', name: 'Morris County', state: 'NJ', kind: 'county' },
        {
          source_key: 'census:nj-westfield',
          name: 'Westfield town',
          state: 'NJ',
          kind: 'city',
          parent_key: 'county:nj-union',
        },
        {
          source_key: 'census:nj-westfield-sd',
          name: 'Westfield School District',
          state: 'NJ',
          kind: 'school_district',
          parent_key: 'county:nj-union',
        },
        {
          source_key: 'census:nj-wash-bergen',
          name: 'Washington township',
          state: 'NJ',
          kind: 'township',
          parent_key: 'county:nj-bergen',
        },
        {
          source_key: 'census:nj-wash-morris',
          name: 'Washington township',
          state: 'NJ',
          kind: 'township',
          parent_key: 'county:nj-morris',
        },
      ],
      offices: [
        {
          source_key: 'nj-westfield-mayor',
          office_type_id: 'mayor',
          jurisdiction_key: 'census:nj-westfield',
          title: 'Mayor of Westfield',
        },
        {
          source_key: 'nj-westfield-school-board',
          office_type_id: 'school-board',
          jurisdiction_key: 'census:nj-westfield-sd',
          title: 'Westfield Board of Education',
        },
        {
          source_key: 'nj-wash-bergen-committee',
          office_type_id: 'township-board',
          jurisdiction_key: 'census:nj-wash-bergen',
          title: 'Washington Township Committee',
        },
        {
          source_key: 'nj-wash-morris-committee',
          office_type_id: 'township-board',
          jurisdiction_key: 'census:nj-wash-morris',
          title: 'Washington Township Committee',
        },
      ],
      officeholders: [
        {
          person_key: 'roster:nj-westfield-mayor:jane-smith',
          office_key: 'nj-westfield-mayor',
          until: null,
        },
        {
          person_key: 'roster:nj-westfield-school:jordan-ellis',
          office_key: 'nj-westfield-school-board',
          until: null,
        },
        {
          person_key: 'roster:nj-washington-bergen:alex-rivera',
          office_key: 'nj-wash-bergen-committee',
          until: null,
        },
        {
          person_key: 'roster:nj-washington-morris:alex-rivera',
          office_key: 'nj-wash-morris-committee',
          until: null,
        },
      ],
    });

    const dcaStatements = njDcaFdsStatementLinks([
      {
        name: 'Jane Smith',
        agency: 'Westfield Town - County of Union',
        board: 'Governing Body',
        position: 'Mayor',
        year: 2026,
      },
      {
        name: 'Alex Rivera',
        agency: 'Washington Township - County of Bergen',
        board: 'Township Committee',
        position: 'Committeeman',
        year: 2026,
      },
      // County-less Washington Township is ambiguous across Bergen & Morris -> held!
      {
        name: 'Alex Rivera',
        agency: 'Washington Township',
        board: 'Township Committee',
        position: 'Committeeman',
        year: 2025,
      },
    ]).statements;

    const schoolStatements =
      njDoeSchoolEthicsStatementLinks(
        {
          countyCode: '39',
          county: 'Union',
          districtCode: '5730',
          districtName: 'Westfield',
          districtType: null,
        },
        [
          { id: '41001', filingYear: 2026, position: 'Board Member', fullName: 'Jordan Ellis' },
          { id: '31001', filingYear: 2025, position: 'Board Member', fullName: 'Ellis, Jordan' },
        ],
        `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`,
      )?.statements ?? [];

    const check = {
      url: NJ_DCA_FDS_URL,
      etag: null,
      lastModified: null,
      textSha256: 'a'.repeat(64),
      rawKey: null,
      checkedAt: '2026-12-27T12:00:00.000Z',
    };

    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () => Promise.resolve(njPeople),
        stateReaders: {
          NJ: {
            statements: {
              id: 'nj-dca-fds',
              read: () =>
                Promise.resolve({
                  statements: dcaStatements,
                  listings: [check],
                  changed: true,
                  counts: { pages: 1, statements: dcaStatements.length, statementsSkipped: 0 },
                  faults: [],
                }),
            },
            extraStatements: [
              {
                id: 'nj-doe-school-ethics',
                read: () =>
                  Promise.resolve({
                    statements: schoolStatements,
                    listings: [
                      { ...check, url: `${NJ_SCHOOL_ETHICS_API_BASE}/county/39/districts` },
                    ],
                    changed: true,
                    counts: { pages: 1, statements: schoolStatements.length, statementsSkipped: 0 },
                    faults: [],
                  }),
              },
            ],
          },
        },
      },
    });

    const ctx = filingsRunContext({ bucket, now: '2026-12-27T12:00:00.000Z', runId: 'nj-test' });
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['NJ'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);

    const rows: BPersonDocument[] = [];
    for await (const row of readStageRows(
      bucket,
      DOCUMENTS_STAGE,
      'NJ',
      PERSON_DOCUMENTS_FILE,
      BPersonDocumentSchema,
    )) {
      rows.push(row);
    }

    expect(
      rows
        .map((r) => [r.publisher, r.person_key, r.report_year, r.match_basis, r.title])
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual([
      [
        'nj-dca-fds',
        'roster:nj-washington-bergen:alex-rivera',
        2026,
        'state_district_name',
        NJ_DCA_FDS_TITLE,
      ],
      [
        'nj-dca-fds',
        'roster:nj-westfield-mayor:jane-smith',
        2026,
        'state_district_name',
        NJ_DCA_FDS_TITLE,
      ],
      [
        'nj-doe-school-ethics',
        'roster:nj-westfield-school:jordan-ellis',
        2025,
        'state_district_name',
        NJ_DOE_SCHOOL_ETHICS_TITLE,
      ],
      [
        'nj-doe-school-ethics',
        'roster:nj-westfield-school:jordan-ellis',
        2026,
        'state_district_name',
        NJ_DOE_SCHOOL_ETHICS_TITLE,
      ],
    ]);
    // County-less Washington Township 2025 filing was held (ambiguous between Bergen & Morris).
    expect(rows.some((r) => r.publisher === 'nj-dca-fds' && r.report_year === 2025)).toBe(false);
    // Zero personal data in any emitted row.
    expect(documentsPersonalData(rows)).toEqual([]);
  });
});
