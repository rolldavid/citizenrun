import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readRecordsPolls } from '../lib/freshness.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { fixtureDocumentsDeps } from '../records/__fixtures__/documents/zz-documents.ts';
import {
  DOCUMENTS_REPORT_FILE,
  DOCUMENTS_STAGE,
  DOCUMENT_SCOPES,
  DocumentsReportSchema,
  PERSON_DOCUMENTS_FILE,
  SCOPE_STATES,
  STATE_READERS,
  makeDocumentsStage,
} from '../records/documents.ts';
import { buildPeopleFacts } from '../records/own-words-people.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { TX_ORDERS_URL } from './ethics-batch1.ts';
import { storedText } from './house-ethics.ts';
import {
  CA_DECISIONS_URL,
  CA_JUDICIAL_READERS,
  CL_FD_HOSTS,
  CL_FD_SOURCE,
  CL_FD_TYPES,
  SOURCE_IDS,
  TX_JUDICIAL_READERS,
  TX_SANCTIONS_URL,
  clFdFileUrl,
  clFdKind,
  clFdListingUrl,
  clFiledName,
  judgeName,
  listedFdDates,
  parseCaDecisions,
  parseFinancialDisclosures,
  parseTxSanctions,
  parseTxYearPages,
  readCaDecisions,
  readCourtListenerFd,
  readTxSanctions,
  txDate,
} from './judicial-disclosures.ts';
import type { ClFdReadOptions } from './judicial-disclosures.ts';

// Every page, CSV row, name and document here is a fixture shaped like the publisher's: the judges
// are `Fixture Judge <n>`, and every court, city, county and holding is made up.

const NOW = new Date('2026-12-15T12:00:00.000Z');
const LATER = new Date('2026-12-16T12:00:00.000Z');

const FIXTURE_HEADING =
  'BEFORE THE FIXTURE COMMISSION ON JUDICIAL CONDUCT OF THE FIXTURE STATE, IN A FIXTURE MATTER';

async function textPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  [FIXTURE_HEADING, ...lines].forEach((line, i) => {
    page.drawText(line, { x: 50, y: 740 - i * 18, size: 11, font });
  });
  return doc.save();
}

async function scannedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc
    .addPage([612, 792])
    .drawRectangle({ x: 40, y: 40, width: 500, height: 700, color: rgb(0.7, 0.7, 0.7) });
  return doc.save();
}

const html = (body: string): FakeAnswer => ({
  body: `<!DOCTYPE html><html><head><title>Fixture</title></head><body>${body}</body></html>`,
  contentType: 'text/html; charset=utf-8',
});
const pdf = (body: Uint8Array): FakeAnswer => ({ body, contentType: 'application/pdf' });

const person = (n: number) =>
  `openstates:ocd-person/00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`;

async function documentRows(bucket: DataBucket, scope: string): Promise<BPersonDocument[]> {
  const out: BPersonDocument[] = [];
  for await (const row of readStageRows(
    bucket,
    DOCUMENTS_STAGE,
    scope,
    PERSON_DOCUMENTS_FILE,
    BPersonDocumentSchema,
  )) {
    out.push(row);
  }
  return out;
}

function peopleOf(rows: readonly (readonly [string, string, string])[]) {
  return buildPeopleFacts({
    fullVersion: '20261201T020000Z-full',
    people: rows.map(([key, name, last]) => ({
      source_key: key,
      name,
      last_name: last,
      party: null,
      website: null,
    })),
    officeholders: [],
    offices: [],
  });
}

// ---- CourtListener financial disclosures -------------------------------------------------------

const EDITION = '2026-09-30';

// The header is the bulk file's own; the rows are made up. Row 501's addendum holds an escaped
// quote and a line break, as the PostgreSQL COPY export writes them.
const FD_HEADER =
  'id,date_created,date_modified,year,download_filepath,filepath,thumbnail,thumbnail_status,page_count,sha1,report_type,is_amended,addendum_content_raw,addendum_redacted,has_been_extracted,person_id';
const fdRow = (
  id: number,
  year: string,
  filepath: string,
  reportType: string,
  amended: 'f' | 't',
  personId: string,
  addendum = '',
) =>
  `"${String(id)}","2021-01-04 03:23:26+00","2021-01-04 03:23:52+00","${year}","https://example.invalid/fixture.pdf","${filepath}","","1","7","00","${reportType}","${amended}","${addendum}","f","t","${personId}"`;
const fdPath = (personId: string, file: string) =>
  `us/federal/judicial/financial-disclosures/${personId}/${file}`;
const FD_CSV = [
  FD_HEADER,
  fdRow(
    501,
    '2019',
    fdPath('9001', 'fixture-judge-nine-disclosure.2019.pdf'),
    '2',
    'f',
    '9001',
    'Part VII. A Fixture Trust holds \\"Fixture Fund\\" shares\nof a fixture company.',
  ),
  fdRow(502, '2019', fdPath('9001', 'fixture-judge-nine-disclosure.2019_2.pdf'), '2', 't', '9001'),
  fdRow(503, '2018', fdPath('9001', 'fixture-judge-nine-disclosure.2018.pdf'), '-1', 'f', '9001'),
  fdRow(504, '2019', fdPath('9002', 'fixture-judge-ten-disclosure.2019.pdf'), '2', 'f', '9002'),
  fdRow(505, '2018', fdPath('9001', 'fixture-judge-other-disclosure.2018.pdf'), '2', 'f', '9001'),
  fdRow(506, '2017', '', '2', 'f', '9001'),
  fdRow(507, '2020', fdPath('9001', 'fixture-judge-nine-disclosure.2020.pdf'), '3', 'f', '9001'),
  fdRow(508, '2010', fdPath('9001', 'fixture-judge-nine-disclosure.2010.pdf'), '0', 'f', '9001'),
].join('\n');

const listingXml = (keys: readonly string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${keys
    .map((key) => `<Contents><Key>${key}</Key><Size>1</Size></Contents>`)
    .join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`;
const LISTING = listingXml([
  'bulk-data/financial-disclosures-2026-06-30.csv.bz2',
  `bulk-data/financial-disclosures-${EDITION}.csv.bz2`,
  'bulk-data/financial-disclosures-gifts-2026-12-31.csv.bz2',
  'bulk-data/financial-disclosures-spousal-income-2026-12-31.csv.bz2',
]);

/** The stored bodies are the fixture's text; `bzip2 -dc` is CourtListener's own reader's concern. */
const identity = (packed: Uint8Array): Promise<Buffer> => Promise.resolve(Buffer.from(packed));

function clFetcher(
  bucket: DataBucket,
  csv: string = FD_CSV,
  listing: Answer = {
    body: LISTING,
    contentType: 'application/xml',
  },
) {
  return scriptFetcher(bucket, (req) => {
    if (req.url === clFdListingUrl()) return listing;
    if (req.url === clFdFileUrl(EDITION)) return { body: csv, contentType: 'binary/octet-stream' };
    return undefined;
  });
}

describe('CourtListener disclosure index', () => {
  it('lists only the disclosure table editions, never its sibling tables', () => {
    expect(listedFdDates(LISTING)).toEqual(['2026-06-30', EDITION]);
    expect(CL_FD_HOSTS).toEqual([
      'com-courtlistener-storage.s3-us-west-2.amazonaws.com',
      'storage.courtlistener.com',
    ]);
  });

  it('reads the six columns, drops the addendum at parse and skips a report without a PDF', () => {
    const parsed = parseFinancialDisclosures(FD_CSV);
    expect(parsed.counts).toEqual({ rows: 8, no_document: 1 });
    expect(parsed.disclosures).toHaveLength(7);
    expect(parsed.disclosures[0]).toEqual({
      id: '501',
      personId: '9001',
      year: 2019,
      reportType: '2',
      amended: false,
      documentUrl:
        'https://storage.courtlistener.com/us/federal/judicial/financial-disclosures/9001/fixture-judge-nine-disclosure.2019.pdf',
      filedName: 'fixture judge nine',
    });
    expect(JSON.stringify(parsed)).not.toContain('Fixture Fund');
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
  });

  it('a header without a needed column is a changed layout', async () => {
    const bucket = createMemoryBucket();
    const fetcher = clFetcher(bucket, 'id,year,filepath\n"1","2019","x.pdf"');
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await readCourtListenerFd(ctx, { bunzip2: identity });
    expect(read.faults).toEqual([`layout_changed:${CL_FD_SOURCE}`]);
    expect(read.listings).toEqual([]);
  });

  it('maps each report type one to one, an amendment as such, and an unknown type to no kind', () => {
    expect(clFdKind({ reportType: '2', amended: false })).toEqual({
      kind: 'annual_report',
      title: 'Annual Report',
    });
    expect(clFdKind({ reportType: '2', amended: true })).toEqual({
      kind: 'amendment',
      title: 'Annual Report',
    });
    expect(clFdKind({ reportType: '0', amended: false })?.kind).toBe('candidate_report');
    expect(clFdKind({ reportType: '1', amended: false })?.kind).toBe('new_member_report');
    expect(clFdKind({ reportType: '3', amended: false })?.kind).toBe('termination_report');
    expect(clFdKind({ reportType: '-1', amended: false })).toBeNull();
    expect(clFdKind({ reportType: '-1', amended: true })).toBeNull();
    expect(clFdKind({ reportType: '7', amended: false })).toBeNull();
    expect(Object.keys(CL_FD_TYPES).sort()).toEqual(['-1', '0', '1', '2', '3']);
  });

  it('reads the filer name a report file is named by', () => {
    expect(clFiledName(fdPath('1', 'harry-sandlin-fixture-jr-disclosure.2009_1.pdf'))).toBe(
      'harry sandlin fixture jr',
    );
    expect(clFiledName(fdPath('1', 'report.pdf'))).toBeNull();
  });

  it('the change test reads only the listing, and an edition already read is unchanged', async () => {
    const bucket = createMemoryBucket();
    const fetcher = clFetcher(bucket);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const first = await readCourtListenerFd(ctx, { changeTest: true });
    expect(first).toMatchObject({ edition: EDITION, changed: true, faults: [], disclosures: [] });
    expect(first.listings.map((check) => check.url)).toEqual([clFdFileUrl(EDITION)]);
    const again = await readCourtListenerFd(ctx, { changeTest: true, prior: first.listings });
    expect(again.changed).toBe(false);
    expect(fetcher.requests.map((r) => [r.mode, r.req.url, r.req.class])).toEqual([
      ['fetch', clFdListingUrl(), 'dataset'],
      ['fetch', clFdListingUrl(), 'dataset'],
    ]);
  });

  it('a refused listing or an edition that cannot be had leaves no listing check', async () => {
    const bucket = createMemoryBucket();
    const refused = clFetcher(bucket, FD_CSV, { kind: 'challenge', status: 403 });
    const read = await readCourtListenerFd(fixtureContext({ bucket, fetcher: refused, now: NOW }), {
      bunzip2: identity,
    });
    expect(read).toMatchObject({ faults: ['refused'], listings: [], disclosures: [] });
    const other = createMemoryBucket();
    const missing = scriptFetcher(other, (req) =>
      req.url === clFdListingUrl() ? { body: LISTING, contentType: 'application/xml' } : undefined,
    );
    const gone = await readCourtListenerFd(
      fixtureContext({ bucket: other, fetcher: missing, now: NOW }),
      { bunzip2: identity },
    );
    expect(gone.faults).toEqual([expect.stringMatching(/^dataset_unavailable:/)]);
    expect(gone.listings).toEqual([]);
  });
});

describe('the documents stage reads the disclosure index for US', () => {
  const JUDGE = 'courtlistener:9001';

  it('links reports of a judge the people hold by person and filed name, as links only', async () => {
    const bucket = createMemoryBucket();
    const fetcher = clFetcher(bucket);
    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () => Promise.resolve(peopleOf([[JUDGE, 'Fixture Judge Nine', 'Nine']])),
        readCourtListenerFd: (ctx, opts: ClFdReadOptions) =>
          readCourtListenerFd(ctx, { ...opts, bunzip2: identity }),
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['US'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const rows = (await documentRows(bucket, 'US')).filter((row) => row.publisher === CL_FD_SOURCE);
    expect(rows.map((row) => [row.source_key, row.kind, row.title, row.report_year])).toEqual([
      ['doc:courtlistener-fd:501', 'annual_report', 'Annual Report', 2019],
      ['doc:courtlistener-fd:502', 'amendment', 'Annual Report', 2019],
      ['doc:courtlistener-fd:507', 'termination_report', 'Final Report', 2020],
      ['doc:courtlistener-fd:508', 'candidate_report', 'Nomination Report', 2010],
    ]);
    expect(rows[0]).toEqual({
      source_key: 'doc:courtlistener-fd:501',
      person_key: JUDGE,
      scope: 'US',
      family: 'financial_disclosure',
      kind: 'annual_report',
      publisher: CL_FD_SOURCE,
      title: 'Annual Report',
      quote: null,
      report_year: 2019,
      filed_on: null,
      published_on: null,
      disposition: null,
      filing_type_code: '2',
      document_url:
        'https://storage.courtlistener.com/us/federal/judicial/financial-disclosures/9001/fixture-judge-nine-disclosure.2019.pdf',
      source_url: clFdFileUrl(EDITION),
      match_basis: 'filing_name',
      checked_at: NOW.toISOString(),
      quote_text_sha256: null,
    });
    // Both links are on the publisher's own hosts (the bundle gate's check).
    for (const row of rows) {
      expect(CL_FD_HOSTS).toContain(new URL(row.document_url).hostname);
      expect(CL_FD_HOSTS).toContain(new URL(row.source_url).hostname);
    }
    // No PDF is ever requested, and nothing of a report's contents reaches the output.
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([
      clFdListingUrl(),
      clFdFileUrl(EDITION),
    ]);
    expect(JSON.stringify(rows)).not.toContain('Fixture Fund');
    const report = await bucket.getJson(
      bucketKeys.stageOut(DOCUMENTS_STAGE, 'US', DOCUMENTS_REPORT_FILE),
      DocumentsReportSchema,
    );
    expect(report?.sources.find((source) => source.id === CL_FD_SOURCE)).toEqual({
      id: CL_FD_SOURCE,
      rows: 4,
      faults: [],
      counts: {
        rows: 8,
        no_document: 1,
        filings: 7,
        no_kind: 1,
        unlinked_no_person: 1,
        unlinked_name_disagrees: 1,
        linked_filing_name: 4,
      },
    });
    const meta = await readStageMeta(bucket, DOCUMENTS_STAGE, 'US');
    expect(meta?.datasets[CL_FD_SOURCE]).toMatchObject({ edition: EDITION });

    // The next day the edition is the same: only the listing is read, and it counts as a poll.
    const again = clFetcher(bucket);
    const later = fixtureContext({ bucket, fetcher: again, now: LATER });
    const second = await runStage(makeDocumentsStage(deps, { ifChanged: true }), later, ['US'], {
      dryRun: false,
    });
    expect(second.summaries.map((summary) => summary.status)).toEqual(['skipped']);
    expect(again.requests.map((r) => r.req.url)).toEqual([clFdListingUrl()]);
    expect((await readRecordsPolls(later)).sources[CL_FD_SOURCE]).toBe(LATER.toISOString());
  });
});

// ---- Texas -------------------------------------------------------------------------------------

const TX_ORIGIN = 'https://www.scjc.texas.gov';
const txYear = (year: number) => `${TX_ORIGIN}/discipline/public-sanctions/fy${String(year)}/`;
const txDoc = (path: string) => `${TX_ORIGIN}/media/${path}`;

const TX_INDEX = `
<nav aria-label="Sub pages"><ul>
<li><a href="/discipline/public-sanctions/">Public Sanctions</a><ul>
<li><a href="/discipline/public-sanctions/fy2027/">Issued FY 2027</a></li>
<li><a href="/discipline/public-sanctions/fy2026/">Issued FY 2026</a></li>
<li><a href="/discipline/public-sanctions/fy2017/">Issued FY 2017</a></li>
</ul></li>
<li><a href="/discipline/suspensions/">Suspensions</a></li></ul></nav>
<main><h1>Public Sanctions</h1><p>Fixture text about public sanctions.</p></main>
<footer><a href="https://elsewhere.example/discipline/public-sanctions/fy2025/">FY 2025 elsewhere</a></footer>`;

const txTable = (rows: string) => `
<main><h1 class="heading main base-heading">Public Sanctions Issued FY</h1>
<table border="0"><tbody>
<tr><th>Judge</th><th>Date Issued</th><th>Court</th><th>Case Number(s)</th><th>Action</th></tr>
${rows}
</tbody></table></main>
<footer><p>Fixture Commission, 100 Fixture Plaza, Fixture City</p><p>(512) 555-0100</p></footer>`;

const TX_2026 = txTable(`
<tr><td>Hon. Fixture Judge Seven</td><td>08/25/26</td><td>Municipal Court, Fixture City, Fixture County, Texas</td><td>CJC No. 25-0001</td><td><a rel="noopener" href="/media/aaaa/seven25-0001-final-public-admonition.pdf" title="SEVEN.25 0001">Public Admonition</a></td></tr>
<tr><td>Hon. Fixture "Fix" Judge Eight, Jr.</td><td>10/20/25</td><td>Justice of the Peace, Pct. 1, Fixture County</td><td>CJC Nos. 25-0002 &amp; 25-0003</td><td><a href="/media/bbbb/eight25-0002.pdf">Public Reprimand &amp; Order of Additional Education</a></td></tr>
<tr><td>Hon. Fixture Judge Nine</td><td>01/05/26</td><td>County Court at Law No. 1, Fixture County</td><td>CJC No. 25-0004</td><td></td></tr>
<tr><td>Hon. Fixture Judge Ten</td><td>02/02/26</td><td>District Court, Fixture County</td><td>CJC No. 25-0005</td><td><a href="https://elsewhere.example/ten.pdf">Public Warning</a></td></tr>`);

const TX_2027 = txTable(`
<tr><td>Hon. Fixture Judge Seven</td><td>10/01/26</td><td>Municipal Court, Fixture City, Fixture County, Texas</td><td>CJC No. 26-0010</td><td><a href="/media/cccc/seven26-0010-final-public-warning.pdf">Public Warning</a></td></tr>
<tr><td>Hon. Fixture Judge Eleven</td><td>11/12/26</td><td>Justice of the Peace, Fixture County</td><td>CJC No. 26-0011</td><td><a href="/media/dddd/eleven26-0011.pdf">Public Admonition</a></td></tr>`);

async function txAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [TX_SANCTIONS_URL]: html(TX_INDEX),
    [txYear(2027)]: html(TX_2027),
    [txYear(2026)]: html(TX_2026),
    [txDoc('aaaa/seven25-0001-final-public-admonition.pdf')]: pdf(
      await textPdf([
        'PUBLIC ADMONITION',
        'The Commission concludes that Fixture Judge Seven failed to follow a fixture rule.',
      ]),
    ),
    [txDoc('cccc/seven26-0010-final-public-warning.pdf')]: pdf(
      await textPdf([
        'PUBLIC WARNING',
        'The Commission issues a public warning to Fixture Judge Seven for a fixture lapse.',
      ]),
    ),
    [txDoc('bbbb/eight25-0002.pdf')]: pdf(
      await textPdf(['The Commission reprimands Fixture Judge Eight for a fixture lapse.']),
    ),
    [txDoc('dddd/eleven26-0011.pdf')]: pdf(await scannedPdf()),
  };
}

describe('Texas public sanctions', () => {
  it('reads the fiscal year pages from 2018, newest first, on the publisher host only', () => {
    expect(parseTxYearPages(TX_INDEX, TX_SANCTIONS_URL)).toEqual([
      { url: txYear(2027), fiscalYear: 2027 },
      { url: txYear(2026), fiscalYear: 2026 },
    ]);
  });

  it('reads each date in the century of its fiscal year', () => {
    expect(txDate('08/25/26', 2026)).toBe('2026-08-25');
    expect(txDate('10/01/26', 2027)).toBe('2026-10-01');
    expect(txDate('10/03/99', 2000)).toBe('1999-10-03');
    expect(txDate('10/03/2018', 2019)).toBe('2018-10-03');
    expect(txDate('02/30/26', 2026)).toBeNull();
    expect(txDate('Pending', 2026)).toBeNull();
  });

  it('lists each linked action with its date, case numbers and disposition, never the court', () => {
    const parsed = parseTxSanctions(TX_2026, txYear(2026), 2026);
    expect(parsed).toMatchObject({ rows: 4, noDocument: 1, unknownStatus: 0 });
    expect(parsed?.orders).toEqual([
      {
        names: ['Fixture Judge Seven'],
        title: 'CJC No. 25-0001',
        url: txDoc('aaaa/seven25-0001-final-public-admonition.pdf'),
        disposition: 'Public Admonition',
        publishedOn: '2026-08-25',
        sourceUrl: txYear(2026),
      },
      {
        names: ['Fixture Judge Eight Jr.'],
        title: 'CJC Nos. 25-0002 & 25-0003',
        url: txDoc('bbbb/eight25-0002.pdf'),
        disposition: 'Public Reprimand & Order of Additional Education',
        publishedOn: '2025-10-20',
        sourceUrl: txYear(2026),
      },
      expect.objectContaining({ names: ['Fixture Judge Ten'], url: null }),
    ]);
    expect(JSON.stringify(parsed)).not.toContain('Fixture County');
    expect(JSON.stringify(parsed)).not.toContain('Municipal Court');
    // A page without the sanctions table is a changed layout.
    expect(parseTxSanctions('<main><p>Fixture</p></main>', txYear(2026), 2026)).toBeNull();
  });

  it('reads every listed order once, skips a scan, and the change test reads two pages', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, await txAnswers());
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await readTxSanctions(ctx);
    expect(read.faults).toEqual([]);
    expect(read.documents.map((d) => [d.namedPersons, d.disposition, d.publishedOn])).toEqual([
      [['Fixture Judge Seven'], 'Public Warning', '2026-10-01'],
      [['Fixture Judge Seven'], 'Public Admonition', '2026-08-25'],
      [
        ['Fixture Judge Eight Jr.'],
        'Public Reprimand & Order of Additional Education',
        '2025-10-20',
      ],
    ]);
    expect(read.documents[0]).toMatchObject({
      publisher: 'tx-scjc-sanctions',
      kind: 'state_final_order',
      sourceUrl: txYear(2027),
      documentId: expect.stringMatching(/^[0-9a-f]{40}$/),
    });
    expect(await storedText(ctx, read.documents[1]?.textSha256 ?? '')).toContain(
      'The Commission concludes that Fixture Judge Seven failed to follow a fixture rule.',
    );
    expect(read.counts).toMatchObject({
      rows: 6,
      noDocument: 1,
      offHost: 1,
      scanned: 1,
      fetched: 3,
    });
    expect(read.listings.map((check) => check.url)).toEqual([
      TX_SANCTIONS_URL,
      txYear(2027),
      txYear(2026),
    ]);
    expect(fetcher.requests.map((req) => req.url)).not.toContain(txYear(2017));

    const check = fakeFetcher(bucket, await txAnswers());
    const test = await readTxSanctions(fixtureContext({ bucket, fetcher: check, now: LATER }), {
      prior: read.listings,
      changeTest: true,
      readText: () => false,
    });
    expect(test).toMatchObject({ changed: false, faults: [], documents: [] });
    expect(check.requests.map((req) => req.url)).toEqual([TX_SANCTIONS_URL, txYear(2027)]);
  });

  it('a refused or changed page returns nothing and leaves no listing check', async () => {
    const bucket = createMemoryBucket();
    const refused = await readTxSanctions(
      fixtureContext({
        bucket,
        fetcher: fakeFetcher(bucket, {
          ...(await txAnswers()),
          [txYear(2026)]: { kind: 'challenge', status: 403 },
        }),
        now: NOW,
      }),
    );
    expect(refused).toMatchObject({ faults: ['refused'], documents: [], listings: [] });
    const changed = await readTxSanctions(
      fixtureContext({
        bucket,
        fetcher: fakeFetcher(bucket, {
          ...(await txAnswers()),
          [txYear(2026)]: html('<main><p>Moved.</p></main>'),
        }),
        now: NOW,
      }),
    );
    expect(changed).toMatchObject({
      faults: ['layout_changed:tx-scjc-sanctions'],
      documents: [],
      listings: [],
    });
  });
});

// ---- California --------------------------------------------------------------------------------

const caDoc = (path: string) => `https://cjp.ca.gov/wp-content/uploads/sites/40/${path}`;

const CA_PAGE = `
<main class="main-primary"><article><div class="entry-content">
<div class="et_pb_text_inner"><h1>Decisions by Judge&#8217;s Name</h1>
<hr />
<p><a name="top"></a></p>
<p><span>[<a href="#a">A</a>] [<a href="#b">B</a>] <a href="#top">Back to Top</a></span><br /><span><a name="a"></a></span><br /><span><a href="/wp-content/uploads/sites/40/2025/12/One_Pub_Adm_12-18-25.pdf" target="_blank" rel="noopener">ONE</a>, Fixture Judge &#8211; Fixture County Superior Court, Public Admonishment by Commission (2025)</span><br /><span><a href="https://cjp.ca.gov/wp-content/uploads/sites/40/2019/02/McTwo_DO_Censure_Bar_02-27-19.pdf" target="_blank">McTWO </a>, Fixture J., III &#8211; Fixture County Superior Court, Censured and Barred by Commission (2019)</span><br /><span>(Private Admonishment available to public pursuant to stipulation and order)</span><br /><span><a href="/wp-content/uploads/sites/40/2016/08/Three_1989.pdf">THREE</a>, Fixture Judge &#8211; Removed by Supreme Court (1989)</span></p>
<p><span><a href="#top">Back to Top</a></span><br /><span><a href="http://cjp.ca.gov/wp-content/uploads/sites/40/2016/08/Four_2001.pdf">FOUR</a>, Fixture Judge &#8211; Fixture County Municipal Court, Public Reproval by Commission (2001)</span><br /><span><a href="/wp-content/uploads/sites/40/2016/08/Five.pdf">A fixture decision</a> (2003)</span></p>
<p><span>Other Cases Relating to the Commission</span><br /><span><em><a href="/wp-content/uploads/sites/40/2016/08/Fixture_v_Commission.pdf">Fixture v. Commission on Judicial Performance</a></em> (1994)</span></p>
</div></div></article></main>
<aside><ul><li><a href="/pending_cases/">Pending Cases - Press Releases &amp; Documents</a></li></ul></aside>`;

async function caAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [CA_DECISIONS_URL]: html(CA_PAGE),
    [caDoc('2025/12/One_Pub_Adm_12-18-25.pdf')]: pdf(
      await textPdf([
        'DECISION AND ORDER IMPOSING PUBLIC ADMONISHMENT',
        'This disciplinary matter concerns Judge Fixture Judge One, a judge of a fixture court.',
      ]),
    ),
    [caDoc('2019/02/McTwo_DO_Censure_Bar_02-27-19.pdf')]: pdf(
      await textPdf(['The commission censures former Judge Fixture J. McTwo for a fixture lapse.']),
    ),
    [caDoc('2016/08/Three_1989.pdf')]: pdf(
      await textPdf(['The Supreme Court removes Judge Fixture Judge Three from office.']),
    ),
  };
}

describe('California public decisions', () => {
  it('lists each decision line with its disposition and year, never the court, and no other case', () => {
    const parsed = parseCaDecisions(CA_PAGE, CA_DECISIONS_URL);
    expect(parsed).toMatchObject({ rows: 5, unknownStatus: 1, noDocument: 0 });
    expect(parsed?.orders).toEqual([
      {
        names: ['Fixture Judge ONE'],
        title: 'Public Admonishment by Commission (2025)',
        url: caDoc('2025/12/One_Pub_Adm_12-18-25.pdf'),
        disposition: 'Public Admonishment by Commission',
        publishedOn: null,
        sourceUrl: CA_DECISIONS_URL,
      },
      expect.objectContaining({
        names: ['Fixture J. McTWO III'],
        disposition: 'Censured and Barred by Commission',
        title: 'Censured and Barred by Commission (2019)',
      }),
      expect.objectContaining({
        names: ['Fixture Judge THREE'],
        disposition: 'Removed by Supreme Court',
      }),
      // An http link is not on the publisher's https host.
      expect.objectContaining({ names: ['Fixture Judge FOUR'], url: null }),
    ]);
    expect(JSON.stringify(parsed)).not.toContain('Fixture County');
    expect(JSON.stringify(parsed)).not.toContain('Fixture v. Commission');
    expect(parseCaDecisions('<main><h1>Other</h1></main>', CA_DECISIONS_URL)).toBeNull();
  });

  it('reads the decisions, and a page without its heading is a changed layout', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, await caAnswers());
    const read = await readCaDecisions(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read.faults).toEqual([]);
    expect(read.documents.map((d) => d.namedPersons)).toEqual([
      ['Fixture Judge ONE'],
      ['Fixture J. McTWO III'],
      ['Fixture Judge THREE'],
    ]);
    expect(read.counts).toMatchObject({ offHost: 1, fetched: 3, unknownStatus: 1 });
    const moved = await readCaDecisions(
      fixtureContext({
        bucket,
        fetcher: fakeFetcher(bucket, { [CA_DECISIONS_URL]: html('<main><h1>Moved</h1></main>') }),
        now: NOW,
      }),
    );
    expect(moved).toMatchObject({ faults: ['layout_changed:ca-cjp-decisions'], listings: [] });
  });

  it('judgeName drops the honorific and a nickname and keeps a suffix last', () => {
    expect(judgeName('Hon. Fixture "Fix" Judge Eight, Jr.')).toBe('Fixture Judge Eight Jr.');
    expect(judgeName('The Honorable Fixture Judge Twelve')).toBe('Fixture Judge Twelve');
    expect(judgeName('McTWO, Fixture J., III')).toBe('Fixture J. McTWO III');
  });
});

// ---- The reader table and the stage ------------------------------------------------------------

describe('the reader table', () => {
  it('registers each commission under its state, as a judicial reader beside any ethics reader', () => {
    expect(DOCUMENT_SCOPES).toEqual(expect.arrayContaining(['TX', 'CA']));
    expect(STATE_READERS.TX.judicial).toBe(TX_JUDICIAL_READERS.judicial);
    expect(STATE_READERS.TX.ethics?.id).toBe('tx-ethics-orders');
    expect(STATE_READERS.CA.judicial).toBe(CA_JUDICIAL_READERS.judicial);
    expect(STATE_READERS.CA.statements?.id).toBe('ca-fppc-form700');
    expect(SCOPE_STATES.TX).toEqual(['tx-ethics-orders', 'tx-scjc-sanctions']);
    expect(SCOPE_STATES.CA).toEqual(['ca-cjp-decisions', 'ca-fppc-form700']);
    expect(SCOPE_STATES.US).toContain(CL_FD_SOURCE);
    expect([...SOURCE_IDS]).toEqual(['courtlistener-fd', 'tx-scjc-sanctions', 'ca-cjp-decisions']);
  });
});

describe('the documents stage reads the judicial conduct orders', () => {
  const SEVEN = person(7);
  const ONE = person(1);

  it('links by reviewed alias, grounds each quote, reads only linked orders, and skips an unchanged run', async () => {
    const bucket = createMemoryBucket();
    const table = { ...(await txAnswers()), ...(await caAnswers()) };
    const fetcher = fakeFetcher(bucket, table);
    const aliases: Record<string, { source_name: string; person: string }[]> = {
      TX: [{ source_name: 'Fixture Judge Seven', person: SEVEN }],
      CA: [{ source_name: 'Fixture Judge ONE', person: ONE }],
    };
    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () =>
          Promise.resolve(
            peopleOf([
              [SEVEN, 'Fixture Judge Seven', 'Seven'],
              [ONE, 'Fixture Judge One', 'One'],
            ]),
          ),
        aliases: (state) => aliases[state] ?? [],
        text: (ctx, sha) => storedText(ctx, sha),
        stateReaders: {
          CA: {
            ...CA_JUDICIAL_READERS,
            statements: {
              id: 'ca-fppc-form700',
              read: (readCtx) =>
                Promise.resolve({
                  statements: [],
                  listings: [
                    {
                      url: 'https://www.fppc.ca.gov/transparency/form-700-filed-by-public-officials.html',
                      etag: null,
                      lastModified: null,
                      textSha256: '0'.repeat(64),
                      rawKey: null,
                      checkedAt: readCtx.now.toISOString(),
                    },
                  ],
                  changed: false,
                  counts: { pages: 1, statements: 0, statementsSkipped: 0 },
                  faults: [],
                }),
            },
          },
        },
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const scopes = ['TX', 'CA'];
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, scopes, {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);

    // Rows are in key order; read them by date.
    const tx = (await documentRows(bucket, 'TX')).sort((a, b) =>
      (a.published_on ?? '').localeCompare(b.published_on ?? ''),
    );
    expect(tx.map((row) => [row.person_key, row.disposition, row.published_on, row.quote])).toEqual(
      [
        [
          SEVEN,
          'Public Admonition',
          '2026-08-25',
          'The Commission concludes that Fixture Judge Seven failed to follow a fixture rule.',
        ],
        [
          SEVEN,
          'Public Warning',
          '2026-10-01',
          'The Commission issues a public warning to Fixture Judge Seven for a fixture lapse.',
        ],
      ],
    );
    expect(tx[0]).toMatchObject({
      scope: 'TX',
      family: 'ethics',
      kind: 'state_final_order',
      publisher: 'tx-scjc-sanctions',
      match_basis: 'reviewed_alias',
      source_key: expect.stringMatching(/^doc:tx-scjc-sanctions:[0-9a-f]{40}$/),
    });

    const ca = await documentRows(bucket, 'CA');
    expect(ca).toEqual([
      expect.objectContaining({
        person_key: ONE,
        scope: 'CA',
        publisher: 'ca-cjp-decisions',
        title: 'Public Admonishment by Commission (2025)',
        disposition: 'Public Admonishment by Commission',
        published_on: null,
        quote:
          'This disciplinary matter concerns Judge Fixture Judge One, a judge of a fixture court.',
        document_url: caDoc('2025/12/One_Pub_Adm_12-18-25.pdf'),
        source_url: CA_DECISIONS_URL,
        match_basis: 'reviewed_alias',
      }),
    ]);

    // Only linked orders are read: no alias names Fixture Judge Eight, Three or McTwo.
    const asked = fetcher.requests.map((req) => req.url);
    expect(asked).not.toContain(txDoc('bbbb/eight25-0002.pdf'));
    expect(asked).not.toContain(caDoc('2016/08/Three_1989.pdf'));
    expect(asked).not.toContain(caDoc('2019/02/McTwo_DO_Censure_Bar_02-27-19.pdf'));

    // No output holds a court, a city, a county, an address or a phone (D-084).
    const out = JSON.stringify([tx, ca]);
    for (const word of [
      'Fixture County',
      'Municipal Court',
      'Superior Court',
      'Justice of the Peace',
      'Fixture Plaza',
      '555-0100',
    ]) {
      expect(out).not.toContain(word);
    }

    // The next day nothing changed: Texas reads its page and newest year, then the Ethics
    // Commission's orders listing its row also holds (no answer here), California its page.
    const again = fakeFetcher(bucket, table);
    const later = fixtureContext({ bucket, fetcher: again, now: LATER });
    const second = await runStage(makeDocumentsStage(deps, { ifChanged: true }), later, scopes, {
      dryRun: false,
    });
    expect(second.exitCode).toBe(0);
    expect(second.summaries.map((summary) => summary.status)).toEqual(['skipped', 'skipped']);
    expect(again.requests.map((req) => req.url)).toEqual([
      TX_SANCTIONS_URL,
      txYear(2027),
      TX_ORDERS_URL,
      CA_DECISIONS_URL,
    ]);
    const polls = (await readRecordsPolls(later)).sources;
    expect(polls['tx-scjc-sanctions']).toBe(LATER.toISOString());
    expect(polls['ca-cjp-decisions']).toBe(LATER.toISOString());
  });
});
