import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { tightKey } from '../extract/grounding.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { readRecordsPolls } from '../lib/freshness.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import { fixtureDocumentsDeps } from '../records/__fixtures__/documents/zz-documents.ts';
import {
  DOCUMENTS_STAGE,
  DOCUMENT_SCOPES,
  PERSON_DOCUMENTS_FILE,
  SCOPE_STATES,
  STATE_READERS,
  isDocumentScope,
  makeDocumentsStage,
} from '../records/documents.ts';
import { buildPeopleFacts } from '../records/own-words-people.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { documentQuote } from '../records/documents-quote.ts';
import { TX_JUDICIAL_READERS } from './judicial-disclosures.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { storedText } from './house-ethics.ts';
import type {
  Batch1Document,
  Batch1Read,
  Batch1ReadOptions,
  Batch1State,
} from './ethics-batch1.ts';
import {
  BATCH1_STATES,
  CT_ACTIONS_URLS,
  ETHICS_BATCH1_READERS,
  FL_ORDERS_URL,
  GA_ORDERS_URL,
  IL_DECISIONS_URL,
  MN_ACTIONS_URL,
  SOURCE_IDS,
  TX_ORDERS_URL,
  ctRespondent,
  mnIsDisposition,
  parseFlListing,
  parseTxOrders,
  respondentName,
  usDate,
} from './ethics-batch1.ts';

// Every page and document below is a made-up fixture in the shape of the publisher's own page:
// the names are fixture names and every address, phone, complainant and allegation is invented.

const NOW = new Date('2026-12-15T12:00:00.000Z');

async function textPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  lines.forEach((line, i) => {
    page.drawText(line, { x: 40, y: 740 - i * 18, size: 10, font });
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
  body: `<!doctype html><html><head><title>Fixture</title></head><body>${body}</body></html>`,
  contentType: 'text/html; charset=utf-8',
});
const pdf = (body: Uint8Array): FakeAnswer => ({ body, contentType: 'application/pdf' });
const json = (value: unknown): FakeAnswer => ({
  body: JSON.stringify(value),
  contentType: 'application/json;charset=utf-8',
});

/** An order whose text names the respondent once, after an address and a phone line it must not quote. */
const order = (name: string, heading = 'FINAL ORDER') =>
  textPdf([
    'BEFORE THE FIXTURE ETHICS COMMISSION',
    heading,
    'Respondent address: 100 Fixture Street, Fixtureville, FX 00000. Telephone (555) 010-0100.',
    `The Commission finds that ${name} violated a fixture rule and orders this resolution.`,
    'This order is final and is entered by the Commission on the date shown.',
  ]);

async function run(
  state: Batch1State,
  table: Record<string, FakeAnswer>,
  opts: Batch1ReadOptions = {},
) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table);
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  const read = await ETHICS_BATCH1_READERS[state].read(ctx, opts);
  return { ctx, read, asked: () => fetcher.requests.map((req) => req.url) };
}

/** The quote the documents stage would take for `family` (Q1), and the text it grounds in. */
async function quoteOf(
  ctx: Parameters<typeof storedText>[0],
  document: Batch1Document | undefined,
  family: string,
): Promise<{ quote: string; text: string }> {
  const text = await storedText(ctx, document?.textSha256 ?? '');
  if (text === null) {
    throw new Error('no stored text');
  }
  const result = documentQuote(text, family);
  if ('drop' in result) {
    throw new Error('no grounded quote');
  }
  return { quote: result.quote, text };
}

function expectGrounded(found: { quote: string; text: string }, sentence: string): void {
  expect(found.quote).toBe(sentence);
  expect(found.text).toContain(found.quote);
  expect(tightKey(found.text)).toContain(tightKey(found.quote));
}

const STREET = /\b\d{1,6}\s+[A-Z][a-z]+\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Drive|Lane)\b/u;
const PHONE = /\(?\d{3}\)?[\s.-]\d{3}-\d{4}/u;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/u;

/** D-084: no output field holds an address, a phone, an email or any of `words`. */
function expectNoPersonalData(read: Batch1Read, words: readonly string[]): void {
  const out = JSON.stringify(read);
  expect(out).not.toMatch(STREET);
  expect(out).not.toMatch(PHONE);
  expect(out).not.toMatch(EMAIL);
  for (const word of words) {
    expect(out).not.toContain(word);
  }
}

// ---- Texas -------------------------------------------------------------------------------------

const txPdf = (path: string) => `https://www.ethics.texas.gov${path}`;

async function txAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [TX_ORDERS_URL]: html(`
      <p>Orders dismissing a complaint are confidential and may not be disclosed.</p>
      <table id="complaints-table">
        <thead><tr><th>Order #</th><th>Respondent</th><th>Date Issued</th><th>Year Filed</th></tr></thead>
        <tbody>
          <tr><td> <a href="https://www.ethics.texas.gov/wp-content/uploads/2026/09/SC-3250001-Order.pdf">SC-3250001</a></td>
            <td>Fixture Member One, Jr.</td><td>09/24/2026</td><td>2025</td></tr>
          <tr><td> <a href="https://www.ethics.state.tx.us/data/enforcement/sworn_complaints/2017/3170002.pdf">SC-3170002</a></td>
            <td>Fixture Member Two, Campaign Treasurer, Fixture Citizens PAC</td><td>01/03/1970</td><td>2017</td></tr>
          <tr><td>SC-3170003</td><td>Fixture Member Three</td><td>05/01/2018</td><td>2017</td></tr>
          <tr><td> <a href="https://example.org/3170004.pdf">SC-3170004</a></td><td>Fixture Member Four</td><td>05/01/2018</td><td>2017</td></tr>
          <tr><td> <a href="/wp-content/uploads/2025/07/3240005.pdf">SC-3240005</a></td><td>Fixture Member Five</td><td>06/18/2025</td><td>2024</td></tr>
        </tbody>
      </table>`),
    [txPdf('/wp-content/uploads/2026/09/SC-3250001-Order.pdf')]: pdf(
      await order('Fixture Member One', 'ORDER AND AGREED RESOLUTION'),
    ),
    ['https://www.ethics.state.tx.us/data/enforcement/sworn_complaints/2017/3170002.pdf']: pdf(
      await scannedPdf(),
    ),
    [txPdf('/wp-content/uploads/2025/07/3240005.pdf')]: pdf(await order('Fixture Member Five')),
  };
}

describe('Texas sworn complaint orders', () => {
  it('a final order is listed with its title, date and respondent, and its quote grounds', async () => {
    const { ctx, read } = await run('TX', await txAnswers());
    const doc = read.documents.find((d) => d.documentId === 'SC-3250001');
    expect(doc).toEqual({
      publisher: 'tx-ethics-orders',
      documentId: 'SC-3250001',
      kind: 'state_final_order',
      title: 'Order SC-3250001',
      publishedOn: '2026-09-24',
      documentUrl: txPdf('/wp-content/uploads/2026/09/SC-3250001-Order.pdf'),
      sourceUrl: TX_ORDERS_URL,
      textSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      disposition: null,
      namedPersons: ['Fixture Member One Jr'],
    });
    expectGrounded(
      await quoteOf(ctx, doc, 'One'),
      'The Commission finds that Fixture Member One violated a fixture rule and orders this resolution.',
    );
  });

  it('a scan, a row with no order and an order on another host are skipped and counted', async () => {
    const { read } = await run('TX', await txAnswers());
    expect(read.documents.map((d) => d.documentId)).toEqual(['SC-3250001', 'SC-3240005']);
    expect(read.counts).toMatchObject({
      rows: 5,
      scanned: 1,
      noDocument: 1,
      offHost: 1,
      fetched: 2,
    });
    expect(read.faults).toEqual([]);
  });

  it('a date issued before the complaint was filed is not the order date', async () => {
    const { read } = await run('TX', await txAnswers(), { readText: () => false });
    const doc = read.documents.find((d) => d.documentId === 'SC-3170002');
    expect(doc?.publishedOn).toBeNull();
    expect(doc?.namedPersons).toEqual(['Fixture Member Two']);
  });

  it('no output holds an address', async () => {
    const { read } = await run('TX', await txAnswers());
    expectNoPersonalData(read, ['Campaign Treasurer', 'Fixture Citizens PAC', 'Fixtureville']);
  });

  it('an order number printed twice takes each order path as its id', () => {
    const row = (href: string, name: string) =>
      `<tr><td><a href="${href}">SC-3250009</a></td><td>${name}</td><td>09/24/2026</td><td>2025</td></tr>`;
    const parsed = parseTxOrders(
      `<table id="complaints-table"><thead><tr><th>Order #</th><th>Respondent</th><th>Date Issued</th><th>Year Filed</th></tr></thead><tbody>${row('/wp-content/uploads/2026/09/a.pdf', 'Fixture Member Forty')}${row('/wp-content/uploads/2026/09/b.pdf', 'Fixture Member FortyOne')}</tbody></table>`,
      TX_ORDERS_URL,
    );
    const ids = parsed?.listed.map((entry) => entry.documentId) ?? [];
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it('a page with no orders table is a changed layout', async () => {
    const { read } = await run('TX', { [TX_ORDERS_URL]: html('<p>Moved.</p>') });
    expect(read.documents).toEqual([]);
    expect(read.faults).toEqual(['layout_changed:tx-ethics-orders']);
  });
});

// ---- Florida -----------------------------------------------------------------------------------

const FL_2026 = 'https://ethics.state.fl.us/Documents/Orders/2026/2026_first.pdf';
const FL_2017 = 'https://ethics.state.fl.us/Documents/Orders/2017/2017_first.pdf';
const flDoc = (path: string) => `https://ethics.state.fl.us/Documents/Orders/${path}`;

const FL_LISTING_LINES = [
  'FLORIDA COMMISSION ON ETHICS',
  'LISTING OF UNPUBLISHED FINAL ORDERS',
  'First Quarter 2026',
  'Type of proceeding',
  'Complaint No. Final Order No. Respondent Name Ethics Law(s) at Issue',
  'S 24-041, 24-115 (cons.) 26-001 Fixture Member Six 112.313(6)',
  'D 24-100 26-002 Fixture Member Seven',
  'FD FD25-001 26-003 Fixture Member Eight Article II, Sec 8',
  'Sec 112.3144',
  '*-Recommended Order H-Request for Hearing',
  'S-Stipulation FD- Financial Disclosure Appeal',
  'D - Dismissal',
];

async function flAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [FL_ORDERS_URL]: html(`
      <div id="Order">
        <h3><strong>Listing of Unpublished Final Orders (PDF format)</strong></h3>
        <p><a href="/Documents/Orders/2026/2026_first.pdf">2026 - First Quarter</a> |</p>
        <p><a href="/Documents/Orders/2017/2017_first.pdf">2017 - First Quarter</a></p>
        <h3>Final and Recommended Orders (by complaint number)</h3>
        <h4><a id="2020"></a>2020 Final and Recommended Orders</h4>
        <table class="ordersTable">
          <tr><td class="firstColumn"><h3>Complaint Number</h3></td><td><h3>Name</h3></td><td><h3>Document</h3></td></tr>
          <tr><td>20-001</td><td>Fixture Member Nine "Nine"</td>
            <td><a href="/Documents/Orders/2020/20-001fo.pdf">Final Order</a><br /><a href="/Documents/Orders/2020/20-001ro.pdf">Recommended Order</a></td></tr>
          <tr><td>20-002 (On appeal)</td><td>Fixture Member Ten</td>
            <td><a href="/Documents/Orders/2020/20-002ro.pdf">Recommended Order</a></td></tr>
        </table>
      </div>`),
    [FL_2026]: pdf(await textPdf(FL_LISTING_LINES)),
    [flDoc('2020/20-001fo.pdf')]: pdf(await order('Fixture Member Nine')),
  };
}

describe('Florida final orders', () => {
  it('each row of a quarterly listing is a final order with the listing legend as its disposition, and its quote grounds', async () => {
    const { ctx, read } = await run('FL', await flAnswers());
    const rows = read.documents.filter((d) => d.documentUrl === FL_2026);
    expect(rows.map((d) => [d.documentId, d.namedPersons, d.disposition])).toEqual([
      ['2026-first-26-001', ['Fixture Member Six'], 'Stipulation'],
      ['2026-first-26-002', ['Fixture Member Seven'], 'Dismissal'],
      ['2026-first-26-003', ['Fixture Member Eight'], 'Financial Disclosure Appeal'],
    ]);
    expect(rows[0]).toMatchObject({
      publisher: 'fl-ethics-orders',
      kind: 'state_final_order',
      title: 'Listing of Unpublished Final Orders, 2026 - First Quarter',
      sourceUrl: FL_ORDERS_URL,
      publishedOn: null,
    });
    expectGrounded(await quoteOf(ctx, rows[1], 'Seven'), 'D 24-100 26-002 Fixture Member Seven');
  });

  it("the table's final order is listed and its recommended orders are never read", async () => {
    const { ctx, read, asked } = await run('FL', await flAnswers());
    const doc = read.documents.find((d) => d.documentUrl === flDoc('2020/20-001fo.pdf'));
    expect(doc).toMatchObject({ title: 'Final Order', namedPersons: ['Fixture Member Nine'] });
    expectGrounded(
      await quoteOf(ctx, doc, 'Nine'),
      'The Commission finds that Fixture Member Nine violated a fixture rule and orders this resolution.',
    );
    expect(asked()).not.toContain(flDoc('2020/20-001ro.pdf'));
    expect(asked()).not.toContain(flDoc('2020/20-002ro.pdf'));
    expect(read.counts.open).toBe(1);
  });

  it('a final order number printed in two quarters gives two documents', async () => {
    const second = 'https://ethics.state.fl.us/Documents/Orders/2026/2026_second.pdf';
    const table = await flAnswers();
    table[FL_ORDERS_URL] = html(`
      <p><a href="/Documents/Orders/2026/2026_first.pdf">2026 - First Quarter</a> |
        <a href="/Documents/Orders/2026/2026_second.pdf">2026 - Second Quarter</a></p>`);
    table[second] = pdf(
      await textPdf([
        ...FL_LISTING_LINES.slice(0, 5),
        'S 25-200 26-001 Fixture Member Thirty One 112.313(6)',
        ...FL_LISTING_LINES.slice(9),
      ]),
    );
    const { read } = await run('FL', table);
    const repeated = read.documents.filter((d) => d.documentId.endsWith('-26-001'));
    expect(repeated.map((d) => [d.documentId, d.namedPersons])).toEqual([
      ['2026-first-26-001', ['Fixture Member Six']],
      ['2026-second-26-001', ['Fixture Member Thirty One']],
    ]);
  });

  it('a quarter before 2018 is never requested', async () => {
    const { asked } = await run('FL', await flAnswers());
    expect(asked()).not.toContain(FL_2017);
  });

  it('an unchanged quarterly listing is read again from its stored body', async () => {
    const bucket = createMemoryBucket();
    const table = await flAnswers();
    const first = await ETHICS_BATCH1_READERS.FL.read(
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, table), now: NOW }),
    );
    const prior = first.listings.map((check) =>
      check.url === FL_2026 ? { ...check, etag: '"fixture"' } : check,
    );
    const again = fakeFetcher(bucket, {
      ...table,
      [FL_2026]: { kind: 'not_modified', finalUrl: FL_2026 },
    });
    const second = await ETHICS_BATCH1_READERS.FL.read(
      fixtureContext({ bucket, fetcher: again, now: NOW }),
      { prior },
    );
    expect(again.requests.find((req) => req.url === FL_2026)?.conditional).toEqual({
      etag: '"fixture"',
      lastModified: null,
    });
    expect(second.documents.filter((d) => d.documentUrl === FL_2026)).toHaveLength(3);
    expect(second.changed).toBe(false);
  });

  it('no output holds an address or the law at issue', async () => {
    const { read } = await run('FL', await flAnswers());
    expectNoPersonalData(read, ['112.313', 'Article II', 'Fixtureville']);
  });
});

describe('parseFlListing', () => {
  it('reads rows and the legend, and not the continuation lines', () => {
    const { rows, legend } = parseFlListing(
      [
        'S 16-116, -117(cons.) 18-001 Fixture Member Eleven 112.3135(2)(a),',
        '112.313(6)',
        'F 15-215 18-014 Fixture Member Twelve dismissed',
        'S 17-004 18-002 Fixture Q. Member Art. II, Sec. 8, 112.3144',
        'F 25-079 26-003 Fixture Member Thirty Fees Dismissed',
        'L-Informal Hearing of Lobbyist Appeal D - Dismissal',
        'F-Attorney Fees Petition W – Willful Failure to File',
      ].join('\n'),
    );
    expect(rows).toEqual([
      { code: 'S', orderNo: '18-001', name: 'Fixture Member Eleven' },
      { code: 'F', orderNo: '18-014', name: 'Fixture Member Twelve' },
      { code: 'S', orderNo: '18-002', name: 'Fixture Q. Member' },
      { code: 'F', orderNo: '26-003', name: 'Fixture Member Thirty' },
    ]);
    expect(Object.fromEntries(legend)).toEqual({
      L: 'Informal Hearing of Lobbyist Appeal',
      D: 'Dismissal',
      F: 'Attorney Fees Petition',
      W: 'Willful Failure to File',
    });
  });
});

// ---- Georgia -----------------------------------------------------------------------------------

const gaPdf = (file: string) => `https://ethics.ga.gov/wp-content/uploads/2026/06/${file}`;

async function gaAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [GA_ORDERS_URL]: html(`
      <header><ul><li><a href="https://ethics.ga.gov/about/">About</a></li>
        <li><a href="https://ethics.ga.gov/wp-content/uploads/2026/01/annual-report.pdf">Annual Report</a></li></ul></header>
      <h1>FINAL ORDERS</h1>
      <p>2026</p><hr>
      <ul>
        <li><a href="${gaPdf('26-0001-C-Fixture-Member-Thirteen.pdf')}">26-0001-C Fixture Member Thirteen&nbsp;</a></li>
        <li><a href="${gaPdf('24-0024-C-Fixture.pdf')}">24-0024 &amp; 24-0081-C Fixture Member Fourteen Jr</a></li>
        <li><a href="https://elsewhere.example/26-0003-C.pdf">26-0003-C Fixture Member Fifteen</a></li>
      </ul>`),
    [gaPdf('26-0001-C-Fixture-Member-Thirteen.pdf')]: pdf(
      await order('Fixture Member Thirteen', 'CONSENT ORDER'),
    ),
    [gaPdf('24-0024-C-Fixture.pdf')]: pdf(await scannedPdf()),
  };
}

describe('Georgia final orders', () => {
  it('a final order is listed with its case number and respondent, and its quote grounds', async () => {
    const { ctx, read } = await run('GA', await gaAnswers());
    expect(read.documents).toHaveLength(1);
    const doc = read.documents[0];
    expect(doc).toMatchObject({
      publisher: 'ga-ethics-orders',
      title: 'Final Order 26-0001-C',
      documentUrl: gaPdf('26-0001-C-Fixture-Member-Thirteen.pdf'),
      sourceUrl: GA_ORDERS_URL,
      publishedOn: null,
      disposition: null,
      namedPersons: ['Fixture Member Thirteen'],
    });
    expect(doc?.documentId).toMatch(/^[0-9a-f]{40}$/);
    expectGrounded(
      await quoteOf(ctx, doc, 'Thirteen'),
      'The Commission finds that Fixture Member Thirteen violated a fixture rule and orders this resolution.',
    );
  });

  it('a link that is no order, a scan and an order on another host are not listed', async () => {
    const { read, asked } = await run('GA', await gaAnswers());
    expect(asked()).not.toContain(
      'https://ethics.ga.gov/wp-content/uploads/2026/01/annual-report.pdf',
    );
    expect(read.counts).toMatchObject({ rows: 3, scanned: 1, offHost: 1 });
  });

  it('a refusal returns nothing with the fault', async () => {
    const { read } = await run('GA', { [GA_ORDERS_URL]: { kind: 'challenge', status: 403 } });
    expect(read.documents).toEqual([]);
    expect(read.faults).toEqual(['refused']);
  });

  it('no output holds an address', async () => {
    const { read } = await run('GA', await gaAnswers());
    expectNoPersonalData(read, ['Fixtureville', 'Annual Report']);
  });
});

// ---- Illinois ----------------------------------------------------------------------------------

const IL_DATA =
  'https://eec.illinois.gov/content/soi/eec/en/publications/disciplinary-decisions/jcr:content/fixture/data_table_assets.datatableassets.json';
const ilPdf = (file: string) =>
  `https://eec.illinois.gov/content/dam/soi/en/web/eec/disciplinary-decisions-list/${file}`;

async function ilAnswers(): Promise<Record<string, FakeAnswer>> {
  const path = (file: string) => new URL(ilPdf(file)).pathname;
  return {
    [IL_DECISIONS_URL]: html(`
      <div class="cmp-datatable" data-asset-table-api="${new URL(IL_DATA).pathname}"
        data-column-headers="Subject Name,Case Number,Action Date,OEIG,Fiscal Year,Nature of Violation(s),Agency,Subject Name"></div>`),
    [IL_DATA]: json({
      data: [
        [
          ['Sixteen, Fixture Member', path('sixteen-published-decision.pdf'), 'false'],
          '21-EEC-002',
          '04/23/2021',
          'Governor',
          'FY2021',
          'fixture allegation',
          'Fixture Agency',
          'Sixteen, Fixture Member',
        ],
        [
          [
            'Seventeen, Fixture; Eighteen, Fixture (Fixturemaiden)',
            path('seventeen-report.pdf'),
            'false',
          ],
          '08-EEC-014',
          '11/18/2009',
          'Governor',
          'FY2010',
          'fixture allegation',
          'Fixture Agency',
          'Seventeen, Fixture; Eighteen, Fixture (Fixturemaiden)',
        ],
        [
          ['Nineteen, Fixture', '', 'false'],
          '13-EEC-005',
          '01/23/2013',
          'Governor',
          'FY2013',
          'x',
          'y',
          'z',
        ],
      ],
    }),
    [ilPdf('sixteen-published-decision.pdf')]: pdf(
      await order('Fixture Member Sixteen', 'DECISION AND ORDER'),
    ),
    [ilPdf('seventeen-report.pdf')]: pdf(await order('Fixture Seventeen and Fixture Eighteen')),
  };
}

describe('Illinois disciplinary decisions', () => {
  it('a decision is listed with its case number, date and subjects, and its quote grounds', async () => {
    const { ctx, read } = await run('IL', await ilAnswers());
    const doc = read.documents.find(
      (d) => d.documentUrl === ilPdf('sixteen-published-decision.pdf'),
    );
    expect(doc).toMatchObject({
      publisher: 'il-ethics-decisions',
      title: 'Disciplinary Decision 21-EEC-002',
      publishedOn: '2021-04-23',
      sourceUrl: IL_DECISIONS_URL,
      disposition: null,
      namedPersons: ['Fixture Member Sixteen'],
    });
    expectGrounded(
      await quoteOf(ctx, doc, 'Sixteen'),
      'The Commission finds that Fixture Member Sixteen violated a fixture rule and orders this resolution.',
    );
    const both = read.documents.find((d) => d.documentUrl === ilPdf('seventeen-report.pdf'));
    expect(both?.namedPersons).toEqual(['Fixture Seventeen', 'Fixture Eighteen']);
    expect(read.counts).toMatchObject({ rows: 3, noDocument: 1, fetched: 2 });
  });

  it('the agency, the allegation and the jurisdiction are never read into an output', async () => {
    const { read } = await run('IL', await ilAnswers());
    expectNoPersonalData(read, [
      'Fixture Agency',
      'fixture allegation',
      'Governor',
      'Fixturemaiden',
    ]);
  });

  it('a page whose table names no data is a changed layout', async () => {
    const { read } = await run('IL', {
      [IL_DECISIONS_URL]: html('<div class="cmp-datatable"></div>'),
    });
    expect(read.faults).toEqual(['layout_changed:il-ethics-decisions']);
  });
});

// ---- Minnesota ---------------------------------------------------------------------------------

const mnIndex = (id: number) => `${MN_ACTIONS_URL}${String(id)}`;
const mnPdf = (file: string) => `https://cfb.mn.gov/pdf/bdactions/${file}`;
const MN_HEAD =
  '<thead><tr><th class="col-ResolutionDate">Resolution Date</th><th class="col-ActionType">Action Type</th><th class="col-Complainant">Complainant</th><th class="col-Respondents">Respondent(s)</th><th class="col-MatterSubject">Subject</th><th class="col-ActionTaken">Action Taken</th><th class="col-InitiationDate">Initiation Date</th><th class="col-view">View Documents</th></tr></thead>';

function mnRow(resolved: string, respondents: string, action: string, id: number): string {
  return `<tr><td class="col-ResolutionDate">${resolved}</td><td class="col-ActionType">Complaint</td><td class="col-Complainant">Fixture Complainant</td><td class="col-Respondents"> ${respondents}</td><td class="col-MatterSubject">Fixture subject of the complaint</td><td class="col-ActionTaken">${action}</td><td class="col-InitiationDate">7/8/2026</td><td class="col-documents"><a href="/citizen-resources/the-board/board-decisions/enforcement-actions/date/${String(id)}" class="button">Document Index</a></td></tr>`;
}

const MN_ROWS = [
  mnRow('12/9/2026', 'Sen. Fixture Member Twenty; Twenty for Senate', 'Agreements', 1001),
  mnRow('11/6/2026', 'Fixture Member TwentyOne', 'Dismissal', 1002),
  mnRow('', 'Fixture Member TwentyTwo', '', 1003),
  mnRow('10/1/2026', 'Fixture Member TwentyThree', 'Pending review', 1004),
].join('');

function mnIndexPage(row: string, docs: readonly [string, string, string][]): string {
  const expanded = `<tr><td colspan=8><table><tr><td><div class="board-enforcement-documents"><h2>Document Index</h2>
    <table>${row.replace(/<td class="col-documents">.*<\/td><\/tr>$/u, '</tr>')}</table>
    <p class="well docs-description">In the matter of the Complaint of Fixture Complainant</p>
    <table><thead><tr><th class="col-DocumentName">Document Name</th><th class="col-DocumentDate">Date</th></tr></thead><tbody>
    ${docs.map(([title, file, date]) => `<tr><td class="col-DocumentName"><a href="/pdf/bdactions/${file}">${title}</a></td><td class="col-DocumentDate">${date}</td></tr>`).join('')}
    </tbody></table></div></td></tr></table></td></tr>`;
  return `<h1>Board enforcement actions</h1><table>${MN_HEAD}<tbody>${expanded}${MN_ROWS}</tbody></table>`;
}

async function mnAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [MN_ACTIONS_URL]: html(
      `<h1>Board enforcement actions</h1><table>${MN_HEAD}<tbody>${MN_ROWS}</tbody></table>`,
    ),
    [mnIndex(1001)]: html(
      mnIndexPage(
        mnRow('12/9/2026', 'Sen. Fixture Member Twenty; Twenty for Senate', 'Agreements', 1001),
        [
          ['Complaint', '1001_Complaint.pdf', '7/8/2026'],
          ['Probable Cause Determination', '1001_Probable_Cause_Determination.pdf', '9/17/2026'],
          ['Twenty Conciliation Agreement', '1001_Twenty_Conciliation_Agreement.pdf', '12/2/2026'],
        ],
      ),
    ),
    [mnIndex(1002)]: html(
      mnIndexPage(mnRow('11/6/2026', 'Fixture Member TwentyOne', 'Dismissal', 1002), [
        ['Complaint', '1002_Complaint.pdf', '10/22/2026'],
        ['Prima Facie Determination', '1002_Prima_Facie_Determination.pdf', '11/6/2026'],
      ]),
    ),
    [mnPdf('1001_Twenty_Conciliation_Agreement.pdf')]: pdf(
      await order('Fixture Member Twenty', 'CONCILIATION AGREEMENT'),
    ),
    [mnPdf('1002_Prima_Facie_Determination.pdf')]: pdf(
      await order('Fixture Member TwentyOne', 'PRIMA FACIE DETERMINATION'),
    ),
  };
}

describe('Minnesota enforcement actions', () => {
  it("a resolved matter's disposition documents are listed with the action taken, and their quotes ground", async () => {
    const { ctx, read, asked } = await run('MN', await mnAnswers());
    expect(
      read.documents.map((d) => [d.documentId, d.title, d.disposition, d.publishedOn]),
    ).toEqual([
      [
        '1001_Twenty_Conciliation_Agreement',
        'Twenty Conciliation Agreement',
        'Agreements',
        '2026-12-02',
      ],
      ['1002_Prima_Facie_Determination', 'Prima Facie Determination', 'Dismissal', '2026-11-06'],
    ]);
    expect(read.documents[0]).toMatchObject({
      publisher: 'mn-ethics-enforcement',
      sourceUrl: mnIndex(1001),
      documentUrl: mnPdf('1001_Twenty_Conciliation_Agreement.pdf'),
      namedPersons: ['Fixture Member Twenty', 'Twenty for Senate'],
    });
    expectGrounded(
      await quoteOf(ctx, read.documents[0], 'Twenty'),
      'The Commission finds that Fixture Member Twenty violated a fixture rule and orders this resolution.',
    );
    // The complaint and the probable cause step are not the disposition and are never read.
    expect(asked()).not.toContain(mnPdf('1001_Complaint.pdf'));
    expect(asked()).not.toContain(mnPdf('1001_Probable_Cause_Determination.pdf'));
    expect(asked()).not.toContain(mnPdf('1002_Complaint.pdf'));
  });

  it('an open matter and an unknown action are skipped and never read', async () => {
    const { read, asked } = await run('MN', await mnAnswers());
    expect(read.counts).toMatchObject({ rows: 4, open: 1, unknownStatus: 1 });
    expect(asked()).not.toContain(mnIndex(1003));
    expect(asked()).not.toContain(mnIndex(1004));
  });

  it("a matter's document index is read only when the caller wants a respondent's documents", async () => {
    const { read, asked } = await run('MN', await mnAnswers(), {
      readText: (doc) => doc.namedPersons.includes('Fixture Member TwentyOne'),
    });
    expect(asked()).toEqual([
      MN_ACTIONS_URL,
      mnIndex(1002),
      mnPdf('1002_Prima_Facie_Determination.pdf'),
    ]);
    expect(read.counts.textNotRead).toBe(1);
  });

  it('no output holds the complainant, the subject or an address', async () => {
    const { read } = await run('MN', await mnAnswers());
    expectNoPersonalData(read, ['Fixture Complainant', 'Fixture subject', 'Fixtureville', 'Sen.']);
  });
});

describe('mnIsDisposition', () => {
  it('reads the disposition from the document name and the action taken', () => {
    expect(mnIsDisposition('Findings, Conclusions, and Order', 'Findings')).toBe(true);
    expect(mnIsDisposition('Fixture Conciliation Agreement', 'Agreements')).toBe(true);
    expect(mnIsDisposition('Audit Report', 'Audit report')).toBe(true);
    expect(mnIsDisposition('Complaint', 'Findings')).toBe(false);
    expect(mnIsDisposition('Amended Complaint', 'Findings')).toBe(false);
    expect(mnIsDisposition('Probable Cause Determination', 'Findings')).toBe(false);
    expect(mnIsDisposition('Prima Facie Determination', 'Findings')).toBe(false);
    expect(mnIsDisposition('Prima Facie Determination', 'Dismissal')).toBe(true);
    expect(mnIsDisposition('Response to complaint', 'Dismissal')).toBe(false);
  });
});

// ---- Connecticut -------------------------------------------------------------------------------

const [CT_CURRENT = '', CT_ARCHIVE = ''] = CT_ACTIONS_URLS;
const ctPdf = (path: string) => `https://portal.ct.gov/-/media/ethics/enforcement_actions/${path}`;

async function ctAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [CT_CURRENT]: html(`<div class="content"><h1>Enforcement Actions 2023 - 2033</h1>
      <p><a href="${ctPdf('2026/dkt-no-2025-1.pdf?rev=1&amp;hash=A')}">Docket No. 2025-1</a>&nbsp;In the matter of a complaint against Fixture Member TwentyFour, III. On August 26, 2026, Fixture Member TwentyFour (&ldquo;Respondent&rdquo;), former employee of the Fixture Department, entered into a settlement agreement. Under its terms the Respondent paid a penalty of $12,500.</p>
      <p>The Office publishes its enforcement actions below.</p></div>`),
    [CT_ARCHIVE]: html(`<div class="content"><h1>Enforcement Actions 2010 - 2022</h1>
      <p><strong><a href="${ctPdf('2022/dkt-no-2020-17.pdf?rev=2')}">Docket No. 2020-17</a></strong> In the Matter of a Complaint against R. J. Fixture-TwentyFive (&ldquo;Respondent&rdquo;). On October 24, 2022, Respondent stipulated to a violation.</p>
      <p><a href="${ctPdf('2014/dkt-no-2014-39.pdf')}">Docket No. 2014-39</a> In the Matter of a Complaint against Fixture Member TwentySix. On May 1, 2015, the Respondent entered into an agreement. See also <a href="https://portal.ct.gov/-/media/ethics/press_releases/2014-21.pdf">2014-21</a>.</p></div>`),
    [ctPdf('2026/dkt-no-2025-1.pdf?rev=1&hash=A')]: pdf(
      await order('Fixture Member TwentyFour', 'SETTLEMENT AGREEMENT'),
    ),
    [ctPdf('2022/dkt-no-2020-17.pdf?rev=2')]: pdf(await scannedPdf()),
    [ctPdf('2014/dkt-no-2014-39.pdf')]: pdf(await order('Fixture Member TwentySix')),
  };
}

describe('Connecticut enforcement actions', () => {
  it("a docket's agreement is listed with its respondent and the paragraph's date, and its quote grounds", async () => {
    const { ctx, read } = await run('CT', await ctAnswers());
    const doc = read.documents.find((d) => d.title === 'Docket No. 2025-1');
    expect(doc).toMatchObject({
      publisher: 'ct-ethics-enforcement',
      documentUrl: ctPdf('2026/dkt-no-2025-1.pdf?rev=1&hash=A'),
      sourceUrl: CT_CURRENT,
      publishedOn: '2026-08-26',
      disposition: null,
      namedPersons: ['Fixture Member TwentyFour III'],
    });
    expectGrounded(
      await quoteOf(ctx, doc, 'TwentyFour'),
      'The Commission finds that Fixture Member TwentyFour violated a fixture rule and orders this resolution.',
    );
    expect(read.documents.map((d) => d.title)).toEqual(['Docket No. 2025-1', 'Docket No. 2014-39']);
    expect(read.counts).toMatchObject({ rows: 3, scanned: 1 });
  });

  it('a press release linked beside a docket is never read', async () => {
    const { asked } = await run('CT', await ctAnswers());
    expect(asked()).not.toContain(
      'https://portal.ct.gov/-/media/ethics/press_releases/2014-21.pdf',
    );
  });

  it('no output holds the penalty, the employer or an address', async () => {
    const { read } = await run('CT', await ctAnswers());
    expectNoPersonalData(read, ['$12,500', 'Fixture Department', 'Fixtureville']);
  });
});

describe('ctRespondent', () => {
  it('ends the name at the sentence, keeping initials and a suffix', () => {
    expect(
      ctRespondent(
        'In the matter of a complaint against Fixture W. Member, III. On June 15, 2023, x',
      )?.name,
    ).toBe('Fixture W. Member III');
    expect(
      ctRespondent('In the Matter of a Complaint against R. J. Fixture (“Respondent”). On')?.name,
    ).toBe('R. J. Fixture');
    expect(
      ctRespondent('In the Matter of a Complaint against Fixture Member Jr. On May 1')?.name,
    ).toBe('Fixture Member Jr');
    expect(
      ctRespondent('In the Matter of a Complaint against Fixture Consulting LLC. On April 10')
        ?.name,
    ).toBe('Fixture Consulting LLC');
    expect(ctRespondent('In the Matter of a Complaint against R.J. Fixture. On May 1')?.name).toBe(
      'R.J. Fixture',
    );
    expect(ctRespondent('A paragraph naming nobody.')).toBeNull();
  });
});

// ---- Shared ------------------------------------------------------------------------------------

describe('respondentName and usDate', () => {
  it('read a name as given names then family name, in memory', () => {
    expect(respondentName('Fixture Member, Jr.')).toBe('Fixture Member Jr');
    expect(respondentName('Fixture Member, Campaign Treasurer, Fixture PAC')).toBe(
      'Fixture Member',
    );
    expect(respondentName('Member, Fixture Q.', { lastFirst: true })).toBe('Fixture Q. Member');
    expect(respondentName('Rep. Fixture "Fix" Member')).toBe('Fixture Member');
    expect(respondentName('Fixture Member Jr_')).toBe('Fixture Member Jr');
    expect(respondentName(' ')).toBe('');
  });

  it('reads only calendar dates', () => {
    expect(usDate('9/7/2026')).toBe('2026-09-07');
    expect(usDate('02/30/2026')).toBeNull();
    expect(usDate('2026-09-07')).toBeNull();
  });
});

describe('the batch reader table', () => {
  it('has one order reader per state, each listing on its own hosts', () => {
    expect(Object.keys(ETHICS_BATCH1_READERS)).toEqual([...BATCH1_STATES]);
    const listingUrls: Record<Batch1State, readonly string[]> = {
      TX: [TX_ORDERS_URL],
      FL: [FL_ORDERS_URL],
      GA: [GA_ORDERS_URL],
      IL: [IL_DECISIONS_URL],
      MN: [MN_ACTIONS_URL],
      CT: CT_ACTIONS_URLS,
    };
    for (const state of BATCH1_STATES) {
      const reader = ETHICS_BATCH1_READERS[state];
      expect(reader.state).toBe(state);
      expect(reader.id).toMatch(new RegExp(`^${state.toLowerCase()}-ethics-[a-z]+$`, 'u'));
      for (const url of listingUrls[state]) {
        expect(reader.hosts).toContain(new URL(url).hostname);
      }
    }
  });

  it('every document a reader lists is an https link on its publisher host', async () => {
    const tables: Record<Batch1State, () => Promise<Record<string, FakeAnswer>>> = {
      TX: txAnswers,
      FL: flAnswers,
      GA: gaAnswers,
      IL: ilAnswers,
      MN: mnAnswers,
      CT: ctAnswers,
    };
    for (const state of BATCH1_STATES) {
      const { read } = await run(state, await tables[state]());
      expect(read.documents.length).toBeGreaterThan(0);
      for (const doc of read.documents) {
        for (const url of [doc.documentUrl, doc.sourceUrl]) {
          expect(url.startsWith('https://')).toBe(true);
          expect(ETHICS_BATCH1_READERS[state].hosts).toContain(new URL(url).hostname);
        }
        expect(`doc:${doc.publisher}:${doc.documentId}`).toMatch(
          /^doc:[a-z0-9-]+:[A-Za-z0-9._-]{1,120}$/u,
        );
        expect(doc.title.length).toBeLessThanOrEqual(400);
      }
    }
  });
});

// ---- The documents stage -----------------------------------------------------------------------

describe('the documents stage reader table', () => {
  it('resolves each scope of the batch to its order reader, with no statements reader', () => {
    for (const state of BATCH1_STATES) {
      expect(isDocumentScope(state), state).toBe(true);
      expect(DOCUMENT_SCOPES, state).toContain(state);
      const row = STATE_READERS[state];
      expect(row.ethics, state).toBe(ETHICS_BATCH1_READERS[state]);
      if (state === 'FL') {
        expect(row.statements?.id, state).toBe('fl-ethics-sei');
      } else {
        expect(row.statements, state).toBeUndefined();
      }
      expect(SCOPE_STATES[state], state).toContain(ETHICS_BATCH1_READERS[state].id);
    }
    expect(SCOPE_STATES).toMatchObject({
      TX: ['tx-ethics-orders', 'tx-scjc-sanctions'],
      FL: ['fl-ethics-orders', 'fl-ethics-sei'],
      GA: ['ga-ethics-orders'],
      IL: ['il-ethics-decisions'],
      MN: ['mn-ethics-enforcement'],
      CT: ['ct-ethics-enforcement'],
    });
    // Texas reads its judicial conduct commission's orders beside the Ethics Commission's.
    expect(STATE_READERS.TX.judicial).toBe(TX_JUDICIAL_READERS.judicial);
    for (const state of ['FL', 'GA', 'IL', 'MN', 'CT'] as const) {
      expect(STATE_READERS[state].judicial, state).toBeUndefined();
    }
  });

  it("registers each source on its reader's hosts and the daily documents schedule", async () => {
    const sources = await loadSources();
    expect([...SOURCE_IDS]).toEqual(BATCH1_STATES.map((state) => ETHICS_BATCH1_READERS[state].id));
    for (const state of BATCH1_STATES) {
      const reader = ETHICS_BATCH1_READERS[state];
      const entry = sources.find((candidate) => candidate.id === reader.id);
      expect(entry, reader.id).toMatchObject({
        kind: 'dataset',
        state,
        fetch_class: 'crawl',
        cadence: 'daily',
        credit: false,
        forbidden: false,
        schedule: { workflow: 'pipeline-records.yml', job: 'documents', cron: '47 16 * * *' },
      });
      // The records bundle's document_publishers block admits a row's URLs on these hosts only.
      expect(entry?.hosts, reader.id).toEqual([...reader.hosts]);
      expect(entry?.terms_url, reader.id).not.toBeNull();
      expect(entry?.robots_decisions?.length, reader.id).toBeGreaterThan(0);
    }
  });
});

const LATER = new Date('2026-12-16T12:00:00.000Z');

const fixturePerson = (n: number) =>
  `openstates:ocd-person/00000000-0000-4000-8000-${String(700 + n).padStart(12, '0')}`;

/** One respondent per state that a reviewed alias names, whose order has a text layer. */
const LINKED: Readonly<Record<Batch1State, { name: string; last: string; key: string }>> = {
  TX: { name: 'Fixture Member Five', last: 'Five', key: fixturePerson(5) },
  FL: { name: 'Fixture Member Nine', last: 'Nine', key: fixturePerson(9) },
  GA: { name: 'Fixture Member Thirteen', last: 'Thirteen', key: fixturePerson(13) },
  IL: { name: 'Fixture Member Sixteen', last: 'Sixteen', key: fixturePerson(16) },
  MN: { name: 'Fixture Member Twenty', last: 'Twenty', key: fixturePerson(20) },
  CT: { name: 'Fixture Member TwentySix', last: 'TwentySix', key: fixturePerson(26) },
};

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

describe('records-documents reads each scope of the batch through its reader', () => {
  it('links by reviewed alias, grounds the quote, and skips an unchanged run', async () => {
    const bucket = createMemoryBucket();
    const table = {
      ...(await txAnswers()),
      ...(await flAnswers()),
      ...(await gaAnswers()),
      ...(await ilAnswers()),
      ...(await mnAnswers()),
      ...(await ctAnswers()),
    };
    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () =>
          Promise.resolve(
            buildPeopleFacts({
              fullVersion: '20261201T020000Z-full',
              people: BATCH1_STATES.map((state) => ({
                source_key: LINKED[state].key,
                name: LINKED[state].name,
                last_name: LINKED[state].last,
                party: null,
                website: null,
              })),
              officeholders: [],
              offices: [],
            }),
          ),
        aliases: (state) => {
          const linked = (LINKED as Partial<Record<string, (typeof LINKED)[Batch1State]>>)[state];
          return linked === undefined ? [] : [{ source_name: linked.name, person: linked.key }];
        },
        text: (ctx, sha) => storedText(ctx, sha),
        stateReaders: {
          FL: {
            ethics: ETHICS_BATCH1_READERS.FL,
            statements: {
              id: 'fl-ethics-sei',
              read: (readCtx) =>
                Promise.resolve({
                  statements: [],
                  listings: [
                    {
                      url: 'https://disclosure.floridaethics.gov/PublicSearch/Filers',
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
    const scopes = [...BATCH1_STATES];
    const fetcher = fakeFetcher(bucket, table);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, scopes, {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    for (const state of BATCH1_STATES) {
      const rows = await documentRows(bucket, state);
      expect(rows, state).toEqual([
        expect.objectContaining({
          person_key: LINKED[state].key,
          scope: state,
          family: 'ethics',
          kind: 'state_final_order',
          publisher: ETHICS_BATCH1_READERS[state].id,
          match_basis: 'reviewed_alias',
          quote: `The Commission finds that ${LINKED[state].name} violated a fixture rule and orders this resolution.`,
        }),
      ]);
    }

    // The next day nothing changed: every scope is skipped, and each reader's poll is noted.
    const again = fakeFetcher(bucket, table);
    const later = fixtureContext({ bucket, fetcher: again, now: LATER });
    const second = await runStage(makeDocumentsStage(deps, { ifChanged: true }), later, scopes, {
      dryRun: false,
    });
    expect(second.exitCode).toBe(0);
    expect(second.summaries.map((summary) => summary.status)).toEqual(scopes.map(() => 'skipped'));
    const polls = (await readRecordsPolls(later)).sources;
    for (const state of BATCH1_STATES) {
      expect(polls[ETHICS_BATCH1_READERS[state].id], state).toBe(LATER.toISOString());
    }
  });
});
