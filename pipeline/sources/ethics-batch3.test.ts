import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import { fixtureDocumentsDeps } from '../records/__fixtures__/documents/zz-documents.ts';
import {
  DOCUMENTS_STAGE,
  DOCUMENT_SCOPES,
  PERSON_DOCUMENTS_FILE,
  SCOPE_STATES,
  STATE_READERS,
  makeDocumentsStage,
} from '../records/documents.ts';
import { buildPeopleFacts } from '../records/own-words-people.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  AR_DECISIONS_URL,
  DC_DISPOSITIONS_URL,
  DC_ORDERS_URL,
  ND_RESOLUTIONS_URL,
  NH_COMPLAINTS_URL,
  VT_DISCLOSURES_URL,
  arUrl,
  dcName,
  ndName,
  nhRespondents,
  parseVtYearPages,
  readArDecisions,
  readDcOrders,
  readNdResolutions,
  readNhComplaints,
  readVtStatements,
  usDate,
  vtStatementId,
} from './ethics-batch3.ts';
import { storedText } from './house-ethics.ts';

// Every page and document here is made up: fixture names, fixture places, fixture rules.

const NOW = new Date('2026-12-15T12:00:00.000Z');
const html = (body: string): FakeAnswer => ({
  body: `<!doctype html><html><head><title>Fixture</title></head><body>${body}</body></html>`,
  contentType: 'text/html; charset=utf-8',
});
const pdf = (body: Uint8Array): FakeAnswer => ({ body, contentType: 'application/pdf' });

async function textPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  lines.forEach((line, i) => {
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

async function read<T>(
  table: Record<string, FakeAnswer>,
  reader: (ctx: ReturnType<typeof fixtureContext>) => Promise<T>,
) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table);
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  const out = await reader(ctx);
  return { ctx, out, asked: () => fetcher.requests.map((req) => req.url) };
}

// ---- New Hampshire -----------------------------------------------------------------------------

const NH_DOC = (path: string) => `https://gc.nh.gov/ethics/Complaints/${path}`;
const NH_LISTING = html(`<main><div class="card-body">
  <a href="/ethics/Complaints/Complaint 2026-1 - Special Report.pdf" class="link-primary">Complaint 2026-1 - Special Report</a><br/>
  <a href="/ethics/Complaints/Complaint%202025-2%20-%20Informal%20Resolution.pdf" class="link-primary">Complaint 2025-2 - Informal Resolution</a><br/>
  <a href="/ethics/Complaints/Complaint%202024-3%20-%20Letter%20of%20Admonishment.pdf" class="link-primary">Complaint 2024-3 - Letter of Admonishment</a><br/>
  <a href="/ethics/Complaints/2009-1%20-%20Report%20of%20Preliminary%20Investigation.pdf" class="link-primary">Complaint 2009-1 - Report of Preliminary Investigation</a><br/>
  <a href="/ethics/Complaints/2008-1%20-%20Fixture%20Memo.pdf" class="link-primary">Complaint 2008-1 - Fixture Memo</a><br/>
  <a href="https://fixture.example.org/2007-1.pdf" class="link-primary">Complaint 2007-1 - Informal Resolution</a>
</div></main><footer><a href="/misc/Fixture Policy.pdf">Fixture Policy</a></footer>`);

async function nhTable(): Promise<Record<string, FakeAnswer>> {
  return {
    [NH_COMPLAINTS_URL]: NH_LISTING,
    [NH_DOC('Complaint%202026-1%20-%20Special%20Report.pdf')]: pdf(
      await textPdf([
        'FIXTURE LEGISLATIVE ETHICS COMMITTEE',
        'In the Matter of Representative Fixture Member One',
        'Representative Fixture Complainant Nine filed the complaint.',
        'The Committee finds that Fixture Member One violated a fixture rule.',
      ]),
    ),
    [NH_DOC('Complaint%202025-2%20-%20Informal%20Resolution.pdf')]: pdf(await scannedPdf()),
    [NH_DOC('Complaint%202024-3%20-%20Letter%20of%20Admonishment.pdf')]: pdf(
      await textPdf([
        'FIXTURE LEGISLATIVE ETHICS COMMITTEE',
        'A letter of the Committee that names no respondent in its opening lines.',
        'The Committee closes the fixture complaint with this letter to the member.',
      ]),
    ),
  };
}

describe('readNhComplaints', () => {
  it('a final document is listed with its disposition and the respondent its text names', async () => {
    const { ctx, out } = await read(await nhTable(), (c) => readNhComplaints(c));
    const doc = out.documents.find((d) => d.title === 'Complaint 2026-1 - Special Report');
    expect(doc).toEqual({
      publisher: 'nh-ethics-complaints',
      documentId: expect.stringMatching(/^[0-9a-f]{40}$/),
      kind: 'state_final_order',
      title: 'Complaint 2026-1 - Special Report',
      publishedOn: null,
      documentUrl: NH_DOC('Complaint%202026-1%20-%20Special%20Report.pdf'),
      sourceUrl: NH_COMPLAINTS_URL,
      textSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      disposition: 'Special Report',
      namedPersons: ['Fixture Member One'],
    });
    expect(await storedText(ctx, doc?.textSha256 ?? '')).toContain(
      'The Committee finds that Fixture Member One violated a fixture rule.',
    );
    // A document whose opening names no respondent is listed with no name.
    expect(out.documents.find((d) => d.disposition === 'Letter of Admonishment')).toMatchObject({
      namedPersons: [],
    });
  });

  it('an interim paper, an unknown paper and an off-host link are skipped and counted; a scan is counted', async () => {
    const { out, asked } = await read(await nhTable(), (c) => readNhComplaints(c));
    expect(out.counts).toMatchObject({
      rows: 6,
      open: 1,
      unknownStatus: 1,
      offHost: 1,
      scanned: 1,
      fetched: 2,
    });
    expect(out.documents).toHaveLength(2);
    expect(asked().some((url) => url.includes('Preliminary'))).toBe(false);
    expect(asked().some((url) => url.includes('Fixture%20Memo'))).toBe(false);
    expect(asked()).not.toContain('https://gc.nh.gov/misc/Fixture%20Policy.pdf');
    expect(out.faults).toEqual([]);
  });

  it('the change test reads the listing and no document', async () => {
    const { out, asked } = await read(await nhTable(), (c) =>
      readNhComplaints(c, { changeTest: true, readText: () => false }),
    );
    expect(asked()).toEqual([NH_COMPLAINTS_URL]);
    expect(out.counts.textNotRead).toBe(3);
  });

  it('a refusal returns nothing with the fault; a page with no complaint link is a changed layout', async () => {
    const table = await nhTable();
    table[NH_DOC('Complaint%202024-3%20-%20Letter%20of%20Admonishment.pdf')] = {
      kind: 'challenge',
      status: 403,
    };
    const refused = await read(table, (c) => readNhComplaints(c));
    expect(refused.out.documents).toEqual([]);
    expect(refused.out.faults).toEqual(['refused']);
    const changed = await read({ [NH_COMPLAINTS_URL]: html('<main><p>Moved.</p></main>') }, (c) =>
      readNhComplaints(c),
    );
    expect(changed.out.faults).toEqual(['layout_changed:nh-ethics-complaints']);
  });

  it('reads only the respondent of a document, never a complainant', () => {
    expect(
      nhRespondents(
        'Representative Fixture Complainant Nine filed this. In re: Senator Fixture Member Two, respondent.',
      ),
    ).toEqual(['Fixture Member Two']);
    expect(nhRespondents('Respondent: Fixture Member Three. In the Matter of Complaint')).toEqual([
      'Fixture Member Three',
    ]);
  });
});

// ---- North Dakota ------------------------------------------------------------------------------

const ND_MATTER_ONE =
  'https://www.ethicscommission.nd.gov/matter-representative-fixture-member-one';
const ND_MATTER_TWO = 'https://www.ethicscommission.nd.gov/news/fixture-member-two-settlement';
const ND_MATTER_BODY = 'https://www.ethicscommission.nd.gov/news/fixture-association-resolution';
const ND_LISTING = html(`<main>
  <nav><a href="/complaint-resolution">Complaint Resolution</a></nav>
  <div class="ndit_base_layouts"><h2>COMPLAINT RESOLUTION DASHBOARD</h2><table><tr><td>2026</td><td>9</td></tr></table></div>
  <div class="ndit_base_layouts"><div class="layout"><div class="section-title"><h3>PUBLIC RESOLUTION OF COMPLAINTS</h3></div>
    <section><p><a href="/matter-representative-fixture-member-one">In the Matter of: Representative Fixture Member One</a></p></section>
    <section><p><a href="https://www.ethicscommission.nd.gov/news/fixture-member-two-settlement">In the Matter of: Former Representative Ms. Fixture Member Two</a></p></section>
    <section><p><a href="/news/fixture-association-resolution">In the Matter of: the Fixture Association</a></p></section>
    <section><p><a href="https://fixture.example.org/matter">In the Matter of: Fixture Member Five</a></p></section>
  </div></div>
  <div class="ndit_base_layouts"><h4>COMPLAINT RESOLUTION STEPS</h4><a href="/forms">In the Matter of forms</a></div>
</main>`);

function ndTable(): Record<string, FakeAnswer> {
  return {
    [ND_RESOLUTIONS_URL]: ND_LISTING,
    [ND_MATTER_ONE]: html(`<nav><a href="/orders">Fixture Order Archive</a></nav><main>
      <h1>In the Matter of: Representative Fixture Member One</h1>
      <p>On May 27, 2025, the Fixture Ethics Commission found Representative Fixture Member One engaged in a fixture violation.</p>
      <p><a href="/sites/files/Order.pdf">Commission Order</a></p>
      <p><a href="/sites/files/Investigation.zip">Investigation File</a></p></main>`),
    [ND_MATTER_TWO]:
      html(`<main><h1>Fixture Commission Settles Complaints Against Fixture Member Two</h1>
      <time class="news-date" datetime="2026-12-11T19:43:00-06:00">Friday, December 11, 2026</time>
      <p>The Fixture Ethics Commission has reached a settlement with Ms. Fixture Member Two, former state representative.</p>
      <p><a href="/sites/files/Settlement.pdf">Settlement Agreement</a></p></main>`),
  };
}

describe('readNdResolutions', () => {
  it('a publicly resolved matter is listed with its page as the document, its date and its disposition', async () => {
    const { ctx, out } = await read(ndTable(), (c) =>
      readNdResolutions(c, { readText: (d) => d.namedPersons.length > 0 }),
    );
    expect(
      out.documents.map((d) => [d.documentUrl, d.namedPersons, d.publishedOn, d.disposition]),
    ).toEqual([
      [ND_MATTER_ONE, ['Fixture Member One'], null, 'Commission Order'],
      [ND_MATTER_TWO, ['Fixture Member Two'], '2026-12-11', 'Settlement Agreement'],
      [ND_MATTER_BODY, [], null, null],
    ]);
    const one = out.documents[0];
    expect(one).toMatchObject({
      publisher: 'nd-ethics-resolutions',
      kind: 'state_final_order',
      title: 'In the Matter of: Representative Fixture Member One',
      sourceUrl: ND_RESOLUTIONS_URL,
    });
    expect(await storedText(ctx, one?.textSha256 ?? '')).toContain(
      'found Representative Fixture Member One engaged in a fixture violation.',
    );
    expect(out.counts).toMatchObject({ rows: 4, offHost: 1, textNotRead: 1, fetched: 2 });
  });

  it('a matter naming a body is not read, and the change test reads only the listing', async () => {
    const declined = await read(ndTable(), (c) =>
      readNdResolutions(c, { readText: (d) => d.namedPersons.length > 0 }),
    );
    expect(declined.asked()).not.toContain(ND_MATTER_BODY);
    const test = await read(ndTable(), (c) => readNdResolutions(c, { changeTest: true }));
    expect(test.asked()).toEqual([ND_RESOLUTIONS_URL]);
  });

  it('a page without the section is a changed layout', async () => {
    const { out } = await read({ [ND_RESOLUTIONS_URL]: html('<main><h2>News</h2></main>') }, (c) =>
      readNdResolutions(c),
    );
    expect(out).toMatchObject({ documents: [], faults: ['layout_changed:nd-ethics-resolutions'] });
  });

  it('ndName drops the office words and leaves a body unnamed', () => {
    expect(ndName('In the Matter of: Former Representative Ms. Fixture Member Two')).toBe(
      'Fixture Member Two',
    );
    expect(ndName('In the Matter of: the Fixture Association')).toBeNull();
  });
});

// ---- Arkansas ----------------------------------------------------------------------------------

const AR_FILE = (path: string) => `https://www.arkansasethics.com/wp-content/uploads/${path}`;
const AR_LISTING = html(`<div class="container"><table border="1"><tbody>
  <tr><td><h6><b>Contested Matter #</b></h6></td><td><h6><b>Date Ordered</b></h6></td><td><h6><b>Respondent</b></h6></td></tr>
  <tr><td><strong><a href="http://www.arkansasethics.com/wp-content/uploads/2025/07/2024-CM-001.pdf">24-CM-001</a></strong></td><td>07/25/2025</td><td><span>Fixture Member One</span></td></tr>
  <tr><td><a href="https://www.arkansasethics.com/wp-content/uploads/2025/01/2024-CO-002-Final-Order.pdf">24-CO-002 </a><a href="https://www.arkansasethics.com/wp-content/uploads/2024/12/2024-CO-002-Final-Order.pdf"> </a></td><td>01/16/2025</td><td>Fixture Member Two, Fixture Role</td></tr>
  <tr><td><a href="https://fixture.example.org/order.pdf">23-CO-003</a></td><td>08/15/2023</td><td>Fixture Member Three</td></tr>
  <tr><td>22-CO-004</td><td>05/16/2023</td><td>Fixture Member Four</td></tr>
</tbody></table></div>
<footer><table><tr><td>PHONE: (000) 000-0000</td></tr><tr><td>Location - 1 Fixture Street</td></tr></table></footer>`);

async function arTable(): Promise<Record<string, FakeAnswer>> {
  return {
    [AR_DECISIONS_URL]: AR_LISTING,
    [AR_FILE('2025/07/2024-CM-001.pdf')]: pdf(
      await textPdf([
        'BEFORE THE FIXTURE ETHICS COMMISSION',
        'FINAL ORDER',
        'The Commission finds that Fixture Member One violated a fixture rule.',
      ]),
    ),
    [AR_FILE('2025/01/2024-CO-002-Final-Order.pdf')]: pdf(await scannedPdf()),
  };
}

describe('readArDecisions', () => {
  it('a decision is listed with its order date, its matter number and the respondent', async () => {
    const { out } = await read(await arTable(), (c) => readArDecisions(c));
    expect(out.documents).toEqual([
      {
        publisher: 'ar-ethics-decisions',
        documentId: expect.stringMatching(/^[0-9a-f]{40}$/),
        kind: 'state_final_order',
        title: '24-CM-001',
        publishedOn: '2025-07-25',
        documentUrl: AR_FILE('2025/07/2024-CM-001.pdf'),
        sourceUrl: AR_DECISIONS_URL,
        textSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        disposition: null,
        namedPersons: ['Fixture Member One'],
      },
    ]);
    // The scanned order is counted, the off-host link and the row with no link are counted.
    expect(out.counts).toMatchObject({ rows: 4, scanned: 1, offHost: 1, noDocument: 1 });
  });

  it('a declined text is not fetched; a refusal returns nothing', async () => {
    const declined = await read(await arTable(), (c) =>
      readArDecisions(c, { readText: (d) => d.namedPersons.includes('Fixture Member Two') }),
    );
    expect(declined.asked()).toEqual([
      AR_DECISIONS_URL,
      AR_FILE('2025/01/2024-CO-002-Final-Order.pdf'),
    ]);
    const table = await arTable();
    table[AR_DECISIONS_URL] = { kind: 'challenge', status: 403 };
    const refused = await read(table, (c) => readArDecisions(c));
    expect(refused.out).toMatchObject({ documents: [], faults: ['refused'] });
  });

  it('reads http links on the host as https, dates as ISO days, and nothing off the host', () => {
    expect(arUrl('http://www.arkansasethics.com/wp-content/uploads/a.pdf', AR_DECISIONS_URL)).toBe(
      'https://www.arkansasethics.com/wp-content/uploads/a.pdf',
    );
    expect(arUrl('http://fixture.example.org/a.pdf', AR_DECISIONS_URL)).toBeNull();
    expect(usDate('02/29/2024')).toBe('2024-02-29');
    expect(usDate('02/30/2024')).toBeNull();
  });
});

// ---- District of Columbia ----------------------------------------------------------------------

const DC_FILE = (name: string) =>
  `https://bega.dc.gov/sites/bega/files/publication/attachments/${name}`;
const dcRow = (date: string, title: string, files: readonly string[]) => `
  <div class="views-row">
    <div class="views-field views-field-field-date"><div class="field-content"><span class="date-display-single" content="${date}T00:00:00-05:00">x</span></div></div>
    <div class="views-field views-field-title-1"><span class="field-content"><a href="/publication/${encodeURIComponent(title)}">${title}</a></span></div>
    <div class="views-field views-field-body"><div class="field-content"><p>Respondent of Fixture Street violated a fixture rule...</p></div></div>
    <div class="views-field views-field-field-attachment"><div class="field-content"><ul>${files
      .map(
        (f) =>
          `<li><a href="/%5Buri%5D"><span class="file"><a href="${f}">${f}</a></span></a></li>`,
      )
      .join('')}</ul></div></div>
  </div>`;
const dcPage = (rows: string, next: string | null) =>
  html(
    `<div class="view"><div class="view-content">${rows}</div>${
      next === null
        ? ''
        : `<ul class="pager"><li class="pager-next"><a href="${next}">next ›</a></li></ul>`
    }</div>`,
  );

async function dcTable(): Promise<Record<string, FakeAnswer>> {
  const order = (name: string) =>
    textPdf([
      'FIXTURE BOARD OF ETHICS',
      'FINAL ORDER',
      `The Board finds that ${name} violated a fixture rule.`,
    ]);
  return {
    [DC_ORDERS_URL]: dcPage(
      dcRow('2026-12-03', '26-0001-F In re Fixture Member Four Final Decision &amp; Order', [
        DC_FILE('26-0001-F%20Final%20Decision.pdf'),
        DC_FILE('26-0001-F%20Final%20Order.pdf'),
      ]) +
        dcRow('2026-09-16', '26-0001-F Fixture Member Four Notice of Hearing', [
          DC_FILE('26-0001-F%20Notice.pdf'),
        ]),
      '/publications?type=1421&page=1',
    ),
    [`${DC_ORDERS_URL}&page=1`]: dcPage(
      dcRow('2026-05-08', '24-0002-F In re Fixture Member Five Dismissal Order', [
        DC_FILE('24-0002-F%20Dismissal.pdf'),
      ]) + dcRow('2026-05-07', '24-0003-F Fixture Member Six Order', []),
      null,
    ),
    [DC_DISPOSITIONS_URL]: dcPage(
      dcRow('2026-10-06', '26-0099-P F. Seven Negotiated Disposition Redacted', [
        DC_FILE('26-0099-P%20ND_Redacted.pdf'),
        'https://fixture.example.org/elsewhere/files/x.pdf',
      ]),
      null,
    ),
    [DC_FILE('26-0001-F%20Final%20Decision.pdf')]: pdf(await order('Fixture Member Four')),
    [DC_FILE('26-0001-F%20Final%20Order.pdf')]: pdf(await order('Fixture Member Four')),
    [DC_FILE('24-0002-F%20Dismissal.pdf')]: pdf(await order('Fixture Member Five')),
    [DC_FILE('26-0099-P%20ND_Redacted.pdf')]: pdf(await scannedPdf()),
  };
}

describe('readDcOrders', () => {
  it('final orders and negotiated dispositions are listed with their dates; open papers are skipped', async () => {
    const { out, asked } = await read(await dcTable(), (c) => readDcOrders(c));
    expect(
      out.documents.map((d) => [
        d.documentUrl,
        d.publishedOn,
        d.disposition,
        d.namedPersons,
        d.sourceUrl,
      ]),
    ).toEqual([
      [
        DC_FILE('26-0001-F%20Final%20Decision.pdf'),
        '2026-12-03',
        'Final Decision & Order',
        ['Fixture Member Four'],
        DC_ORDERS_URL,
      ],
      [
        DC_FILE('26-0001-F%20Final%20Order.pdf'),
        '2026-12-03',
        'Final Decision & Order',
        ['Fixture Member Four'],
        DC_ORDERS_URL,
      ],
      [
        DC_FILE('24-0002-F%20Dismissal.pdf'),
        '2026-05-08',
        'Dismissal Order',
        ['Fixture Member Five'],
        `${DC_ORDERS_URL}&page=1`,
      ],
    ]);
    expect(out.documents[0]?.title).toBe(
      '26-0001-F In re Fixture Member Four Final Decision & Order',
    );
    expect(asked()).not.toContain(DC_FILE('26-0001-F%20Notice.pdf'));
    expect(out.counts).toMatchObject({ rows: 5, open: 2, scanned: 1, offHost: 1, fetched: 3 });
    expect(out.listings.map((check) => check.url)).toEqual([
      DC_ORDERS_URL,
      `${DC_ORDERS_URL}&page=1`,
      DC_DISPOSITIONS_URL,
    ]);
  });

  it('the change test reads the first page of each listing and no document', async () => {
    const { asked } = await read(await dcTable(), (c) =>
      readDcOrders(c, { changeTest: true, readText: () => false }),
    );
    expect(asked()).toEqual([DC_ORDERS_URL, DC_DISPOSITIONS_URL]);
  });

  it('a listing page that fails returns nothing: every document of the publisher, or none', async () => {
    const second = `${DC_ORDERS_URL}&page=1`;
    const table = Object.fromEntries(
      Object.entries(await dcTable()).filter(([url]) => url !== second),
    );
    const { out } = await read(table, (c) => readDcOrders(c));
    expect(out).toMatchObject({ documents: [], faults: ['listing_failed:dc-ethics-orders'] });
  });

  it('dcName reads the respondent between the case number and the paper', () => {
    expect(dcName('26-0001-F In re Fixture Member Four Final Decision & Order')).toBe(
      'Fixture Member Four',
    );
    expect(dcName('#24-0069-P F. Seven Ministerial Fine Order_Redacted')).toBe('F. Seven');
    expect(dcName('25-0029-P F. Eight Negotiated Disposition')).toBe('F. Eight');
  });
});

// ---- Vermont -----------------------------------------------------------------------------------

const VT = (path: string) => `https://ethicscommission.vermont.gov${path}`;
const VT_2027 = VT('/filings/all/2026-12-01/2027-12-14');
const VT_2026 = VT('/filings/all/2025-12-01/2026-12-14');
const VT_2023 = VT('/2023-executive-officer-disclosure-statements');
const VT_MENU = `<nav><ul class="usa-sidenav">
  <li class="usa-sidenav__item"><a href="/about-us">About Us</a></li>
  <li class="usa-sidenav__item"><a href="/financial-disclosure">Financial Disclosures</a>
    <ul class="usa-sidenav__sublist">
      <li><a href="/filings/all/2026-12-01/2027-12-14">View 2027 Financial Disclosures</a></li>
      <li><a href="/filings/all/2025-12-01/2026-12-14">View 2026 Financial Disclosures</a></li>
      <li><a href="/2023-executive-officer-disclosure-statements">2023 Financial Disclosures</a></li>
    </ul></li>
  <li class="usa-sidenav__item"><a href="/training">Training</a></li>
</ul></nav>`;
const vtStatement = (name: string, n: number) => `
  <div class="usa-accordion"><h4 class="usa-accordion__heading">
    <button type="button" class="usa-accordion__button" aria-controls="accordion-${String(n)}">${name}</button></h4>
    <div id="accordion-${String(n)}" class="usa-accordion__content usa-prose" hidden="">
      <b>Name</b>:<br/>${name}<br/><br/>
      <b>Employment income in the previous 12 months</b>:<br/>Employer Name / Address: 1 Fixture Street, Fixtureville<br/>
      <b>Spouse / Domestic Partner Full Name</b>:<br/>Fixture Spouse Person<br/>
      <b>Signature</b>:<br/>${name}<br/>
    </div></div>`;

function vtTable(): Record<string, FakeAnswer> {
  return {
    [VT_DISCLOSURES_URL]: html(`${VT_MENU}<main><h1>Financial Disclosures</h1></main>`),
    [VT_2027]: html(
      `${VT_MENU}<main><h1>2027 Financial Disclosure Statements</h1><h4>For calendar year 2026</h4></main>`,
    ),
    [VT_2026]: html(
      `${VT_MENU}<main><h1>2026 Financial Disclosure Statements</h1>${vtStatement('Fixture Officer One', 11)}${vtStatement('Fixture Officer Two', 12)}${vtStatement('Fixture Officer Two', 13)}</main>`,
    ),
    [VT_2023]: html(`${VT_MENU}<main><h1>2023 Executive Officer Disclosure Statements</h1>
      <div class="field--name-body"><p><strong>For calendar year 2022</strong></p>
      <p><a href="https://ethicscommission.vermont.gov/sites/ethics/files/doc_library/Three%20-%20Fixture.pdf"><span>Three, Fixture Officer 2023 Disclosure</span></a></p>
      <p><a href="/sites/ethics/files/doc_library/Fixture-Guide.pdf">Filing guide</a></p>
      <p><a href="https://www.sec.state.vt.us/fixture.pdf">Four, Fixture Officer 2023 Disclosure</a></p>
      </div></main>`),
  };
}

describe('readVtStatements', () => {
  it('a statement printed on its year page gives a link to that page with the filer and the year', async () => {
    const { out } = await read(vtTable(), (c) => readVtStatements(c));
    expect(out.statements).toEqual([
      {
        publisher: 'vt-ethics-fds',
        kind: 'statement_of_economic_interest',
        documentId: vtStatementId(VT_2026, 'Fixture Officer One'),
        filerName: 'Fixture Officer One',
        title: '2026 Financial Disclosure Statements',
        year: 2026,
        filedOn: null,
        documentUrl: VT_2026,
        sourceUrl: VT_2026,
      },
      expect.objectContaining({
        filerName: 'Fixture Officer Two',
        year: 2026,
        documentUrl: VT_2026,
      }),
      {
        publisher: 'vt-ethics-fds',
        kind: 'statement_of_economic_interest',
        documentId: expect.stringMatching(/^[0-9a-f]{40}$/),
        filerName: 'Fixture Officer Three',
        title: 'Three, Fixture Officer 2023 Disclosure',
        year: 2023,
        filedOn: null,
        documentUrl: VT('/sites/ethics/files/doc_library/Three%20-%20Fixture.pdf'),
        sourceUrl: VT_2023,
      },
    ]);
    // A filer's second statement on a page is the same link; the guide link is not a statement.
    expect(out.counts).toEqual({ pages: 4, statements: 3, statementsSkipped: 1 });
    expect(out.faults).toEqual([]);
  });

  it('no statement is fetched, and the change test reads the menu and the two newest year pages', async () => {
    const full = await read(vtTable(), (c) => readVtStatements(c));
    expect(full.asked()).toEqual([VT_DISCLOSURES_URL, VT_2027, VT_2026, VT_2023]);
    const test = await read(vtTable(), (c) => readVtStatements(c, { changeTest: true }));
    expect(test.asked()).toEqual([VT_DISCLOSURES_URL, VT_2027, VT_2026]);
  });

  it('a menu with no year page is a changed layout; a refusal returns nothing', async () => {
    expect(
      parseVtYearPages(
        '<ul><li><a href="/financial-disclosure">x</a></li></ul>',
        VT_DISCLOSURES_URL,
      ),
    ).toBeNull();
    const table = vtTable();
    table[VT_DISCLOSURES_URL] = html('<main><h1>Financial Disclosures</h1></main>');
    const changed = await read(table, (c) => readVtStatements(c));
    expect(changed.out).toMatchObject({ statements: [], faults: ['layout_changed:vt-ethics-fds'] });
    const refusing = vtTable();
    refusing[VT_2023] = { kind: 'challenge', status: 403 };
    const refused = await read(refusing, (c) => readVtStatements(c));
    expect(refused.out).toMatchObject({ statements: [], faults: ['refused'] });
  });
});

describe('no output holds an address', () => {
  it("no reader's output carries a statement's contents, an address, a summary, a complainant or a role", async () => {
    const outputs = [
      (await read(await nhTable(), (c) => readNhComplaints(c))).out.documents,
      (await read(ndTable(), (c) => readNdResolutions(c))).out.documents,
      (await read(await arTable(), (c) => readArDecisions(c))).out.documents,
      (await read(await dcTable(), (c) => readDcOrders(c))).out.documents,
      (await read(vtTable(), (c) => readVtStatements(c))).out.statements,
    ];
    const out = JSON.stringify(outputs);
    for (const word of [
      'Fixture Street',
      'Fixtureville',
      'Fixture Spouse',
      'Employer',
      'Complainant',
      'Fixture Role',
      'PHONE',
      'Investigation File',
      'violated a fixture rule',
    ]) {
      expect(out).not.toContain(word);
    }
  });
});

// ---- The documents stage -----------------------------------------------------------------------

const FOUR = 'openstates:ocd-person/00000000-0000-4000-8000-000000000304';
const OFFICER = 'openstates:ocd-person/00000000-0000-4000-8000-000000000311';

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

function stageDeps() {
  return fixtureDocumentsDeps({
    over: {
      people: () =>
        Promise.resolve(
          buildPeopleFacts({
            fullVersion: '20261201T020000Z-full',
            people: [
              {
                source_key: FOUR,
                name: 'Fixture Member Four',
                last_name: 'Four',
                party: null,
                website: null,
              },
              {
                source_key: OFFICER,
                name: 'Fixture Officer One',
                last_name: 'One',
                party: null,
                website: null,
              },
            ],
            officeholders: [],
            offices: [],
          }),
        ),
      aliases: (state) =>
        state === 'DC'
          ? [{ source_name: 'Fixture Member Four', person: FOUR }]
          : state === 'VT'
            ? [{ source_name: 'Fixture Officer One', person: OFFICER }]
            : [],
      text: (ctx, sha) => storedText(ctx, sha),
    },
  }).deps;
}

describe('the documents stage reads the batch through the state reader table', () => {
  it('registers each state with its readers and its change-test state files', () => {
    expect(DOCUMENT_SCOPES).toEqual(expect.arrayContaining(['NH', 'ND', 'AR', 'DC', 'VT']));
    expect(SCOPE_STATES).toMatchObject({
      NH: ['nh-ethics-complaints'],
      ND: ['nd-ethics-resolutions'],
      AR: ['ar-ethics-decisions'],
      DC: ['dc-ethics-orders'],
      VT: ['vt-ethics-fds'],
    });
    expect(STATE_READERS.VT.ethics).toBeUndefined();
    expect(STATE_READERS.VT.statements?.id).toBe('vt-ethics-fds');
    for (const scope of ['NH', 'ND', 'AR', 'DC'] as const) {
      expect(STATE_READERS[scope].statements).toBeUndefined();
      expect(STATE_READERS[scope].ethics?.id).toBe(SCOPE_STATES[scope][0]);
    }
  });

  it('DC: links by reviewed alias, grounds each quote, reads only linked documents and skips an unchanged run', async () => {
    const bucket = createMemoryBucket();
    const table = await dcTable();
    const fetcher = fakeFetcher(bucket, table);
    const deps = stageDeps();
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['DC'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const rows = await documentRows(bucket, 'DC');
    expect(
      rows
        .map((row) => [row.person_key, row.family, row.match_basis, row.document_url])
        .sort((a, b) => String(a[3]).localeCompare(String(b[3]))),
    ).toEqual([
      [FOUR, 'ethics', 'reviewed_alias', DC_FILE('26-0001-F%20Final%20Decision.pdf')],
      [FOUR, 'ethics', 'reviewed_alias', DC_FILE('26-0001-F%20Final%20Order.pdf')],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        scope: 'DC',
        kind: 'state_final_order',
        publisher: 'dc-ethics-orders',
        quote: 'The Board finds that Fixture Member Four violated a fixture rule.',
        disposition: 'Final Decision & Order',
        published_on: '2026-12-03',
        source_url: DC_ORDERS_URL,
      });
      expect(row.source_key).toMatch(/^doc:dc-ethics-orders:[0-9a-f]{40}$/);
    }
    // An unlinked respondent's order is never fetched.
    expect(fetcher.requests.map((req) => req.url)).not.toContain(
      DC_FILE('24-0002-F%20Dismissal.pdf'),
    );

    const again = fakeFetcher(bucket, table);
    const later = fixtureContext({
      bucket,
      fetcher: again,
      now: new Date('2026-12-16T12:00:00.000Z'),
    });
    const second = await runStage(makeDocumentsStage(deps, { ifChanged: true }), later, ['DC'], {
      dryRun: false,
    });
    expect(second.exitCode).toBe(0);
    expect(second.summaries[0]?.status).toBe('skipped');
    expect(again.requests.map((req) => req.url)).toEqual([DC_ORDERS_URL, DC_DISPOSITIONS_URL]);
  });

  it('VT: a statements-only state writes statement links and no ethics row', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, vtTable()), now: NOW });
    const run = await runStage(makeDocumentsStage(stageDeps(), { ifChanged: false }), ctx, ['VT'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const rows = await documentRows(bucket, 'VT');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      person_key: OFFICER,
      scope: 'VT',
      family: 'financial_disclosure',
      kind: 'statement_of_economic_interest',
      publisher: 'vt-ethics-fds',
      title: '2026 Financial Disclosure Statements',
      quote: null,
      report_year: 2026,
      document_url: VT_2026,
      source_url: VT_2026,
      match_basis: 'reviewed_alias',
    });
  });

  it('NH: an orders-only state reads the respondent from the document and needs no listed name', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, await nhTable()), now: NOW });
    const deps = fixtureDocumentsDeps({
      over: {
        people: () =>
          Promise.resolve(
            buildPeopleFacts({
              fullVersion: '20261201T020000Z-full',
              people: [
                {
                  source_key: FOUR,
                  name: 'Fixture Member One',
                  last_name: 'One',
                  party: null,
                  website: null,
                },
              ],
              officeholders: [],
              offices: [],
            }),
          ),
        aliases: (state) =>
          state === 'NH' ? [{ source_name: 'Fixture Member One', person: FOUR }] : [],
        text: (c, sha) => storedText(c, sha),
      },
    }).deps;
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['NH'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const rows = await documentRows(bucket, 'NH');
    expect(rows.map((row) => [row.publisher, row.disposition, row.quote])).toEqual([
      [
        'nh-ethics-complaints',
        'Special Report',
        // Q1: the first sentence (a line is one) that names the person.
        'In the Matter of Representative Fixture Member One',
      ],
    ]);
  });
});
