import { Readable } from 'node:stream';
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
import type { FakeAnswer, FakeFetcher } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { SC_SEI_POSITIONS_URL, SC_SEI_REPORTS_URL } from './ethics-batch3.ts';
import { storedText } from './house-ethics.ts';
import {
  KY_READERS,
  KY_STATEMENTS_URL,
  KY_STATEMENT_TITLE,
  NV_OPINIONS_URL,
  NV_READERS,
  OK_ENFORCEMENT_URL,
  OK_READERS,
  OK_SETTLEMENT_TITLE,
  SC_DISPOSITION,
  SC_READERS,
  SC_RESOLVED_URL,
  kyName,
  nvName,
  nvTitle,
  okNames,
  parseKyStatements,
  parseNvOpinions,
  parseOkSettlements,
  parseScResolved,
  readKyStatements,
  readNvOrders,
  readOkOrders,
  readScOrders,
} from './ethics-batch2.ts';
import type { StateReadOptions } from './states/ny-ethics.ts';

// Every page, name and document here is a fixture shaped like the publisher's page: the people are
// `Fixture Member <n>`, and every address, county and office is made up.

const NOW = new Date('2026-12-15T12:00:00.000Z');

const FIXTURE_HEADING =
  'BEFORE THE FIXTURE ETHICS COMMISSION OF THE FIXTURE STATE, IN THE MATTER OF A FIXTURE COMPLAINT';

async function textPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  // A text layer is at least 100 characters a page: every fixture opens with this heading.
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

// ---- South Carolina ----------------------------------------------------------------------------

const scDoc = (file: string) =>
  `https://ethics.sc.gov/sites/ethics/files/Documents/Complaints/Pending%20Cases/Complaints%20Resolved/Public%20Documents%20Redacted${file}.pdf`;

const SC_PAGE = `
<header><nav><a href="/complaints">Complaints</a></nav></header>
<div class="mainContent group"><div>
<p><strong>You can find documents for cases filed in, or after, 2020 by clicking the case number.</strong></p>
<table><tbody><tr><td><h1 class="text-align-center">Complaints Resolved</h1></td></tr><tr><td>
<h1 class="text-align-center"><strong>F</strong></h1>
<p class="text-align-center"><strong>ONE, FIXTURE MEMBER</strong></p>
<p class="text-align-center">2019-041, <a href="/sites/ethics/files/Documents/Complaints/Pending%20Cases/Complaints%20Resolved/Public%20Documents%20Redacted2022102.pdf">2022-102</a></p>
<p class="text-align-center"><strong>FIXTURE COUNTY DEMOCRATIC PARTY</strong></p>
<p class="text-align-center"><a href="/sites/ethics/files/Documents/Complaints/Pending%20Cases/Complaints%20Resolved/Public%20Documents%20Redacted2023005.pdf">2023-005</a></p>
<p class="text-align-center"><strong>THREE JR., FIXTURE MEMBER</strong></p>
<p class="text-align-center"><a href="/sites/ethics/files/Documents/Complaints/Pending%20Cases/Complaints%20Resolved/Public%20Documents%20Redacted2023001.pdf">2023-001</a></p>
<p class="text-align-center"><strong>TWO, FIXTURE MEMBER</strong></p>
<p class="text-align-center"><a href="/sites/ethics/files/Documents/Complaints/Pending%20Cases/Complaints%20Resolved/Public%20Documents%20Redacted2023001.pdf">2023-001</a>; <a href="/sites/ethics/files/Documents/Complaints/Pending%20Cases/Complaints%20Resolved/Public%20Documents%20Redacted2024009.pdf">2024-009</a></p>
<p class="text-align-center"><strong>FOUR, FIXTURE</strong><br><strong>MEMBER</strong></p>
<p class="text-align-center">2001-036</p>
<p class="text-align-center"><strong>FIVE, FIXTURE MEMBER</strong></p>
<p class="text-align-center"><a href="https://elsewhere.example/Public%20Documents%20Redacted2022001.pdf">2022-001</a></p>
<p class="text-align-center">&nbsp;</p>
</td></tr></tbody></table></div></div>
<footer><p>Fixture State Ethics Commission</p><p>201 Fixture Center Drive, Suite 150</p><p>(803) 555-0100</p></footer>`;

async function scAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [SC_RESOLVED_URL]: html(SC_PAGE),
    [scDoc('2022102')]: pdf(
      await textPdf([
        'BEFORE THE FIXTURE STATE ETHICS COMMISSION',
        'ORDER',
        'The Commission finds that Fixture Member One violated a fixture rule.',
      ]),
    ),
    [scDoc('2023001')]: pdf(
      await textPdf([
        'CONSENT ORDER',
        'Fixture Member Two and Fixture Member Three each admit a fixture violation.',
      ]),
    ),
    [scDoc('2024009')]: pdf(await scannedPdf()),
  };
}

async function readWith(
  read: (
    ctx: ReturnType<typeof fixtureContext>,
    opts: StateReadOptions,
  ) => ReturnType<typeof readScOrders>,
  table: Record<string, FakeAnswer>,
  opts: StateReadOptions = {},
) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table);
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  const result = await read(ctx, opts);
  return { ctx, read: result, asked: () => fetcher.requests.map((req) => req.url) };
}

describe('South Carolina resolved complaints', () => {
  it('lists each linked case of a person under the heading, names read given names first', () => {
    const parsed = parseScResolved(SC_PAGE, SC_RESOLVED_URL);
    expect(parsed).not.toBeNull();
    expect(parsed?.documents).toEqual([
      {
        names: ['FIXTURE MEMBER ONE'],
        title: '2022-102',
        url: scDoc('2022102'),
        disposition: SC_DISPOSITION,
        publishedOn: null,
      },
      expect.objectContaining({ names: ['FIXTURE MEMBER THREE JR.'], url: scDoc('2023001') }),
      expect.objectContaining({ names: ['FIXTURE MEMBER TWO'], url: scDoc('2023001') }),
      expect.objectContaining({ names: ['FIXTURE MEMBER TWO'], url: scDoc('2024009') }),
      expect.objectContaining({ names: ['FIXTURE MEMBER FIVE'], url: null }),
    ]);
    // Five people (the party is not a person); the one with only an archived case has no document.
    expect(parsed).toMatchObject({ rows: 5, noDocument: 1, open: 0, unknownStatus: 0 });
  });

  it('reads each document once, naming every respondent it is listed under, and skips a scan', async () => {
    const { ctx, read, asked } = await readWith(readScOrders, await scAnswers());
    expect(read.faults).toEqual([]);
    expect(read.documents.map((d) => [d.title, d.namedPersons])).toEqual([
      ['2022-102', ['FIXTURE MEMBER ONE']],
      ['2023-001', ['FIXTURE MEMBER THREE JR.', 'FIXTURE MEMBER TWO']],
    ]);
    const first = read.documents[0];
    expect(first).toMatchObject({
      publisher: 'sc-ethics-orders',
      kind: 'state_final_order',
      disposition: 'Complaints Resolved',
      publishedOn: null,
      documentUrl: scDoc('2022102'),
      sourceUrl: SC_RESOLVED_URL,
      documentId: expect.stringMatching(/^[0-9a-f]{40}$/),
    });
    expect(await storedText(ctx, first?.textSha256 ?? '')).toContain(
      'The Commission finds that Fixture Member One violated a fixture rule.',
    );
    expect(read.counts).toMatchObject({ fetched: 2, scanned: 1, offHost: 1, noDocument: 1 });
    // The organisation's case and the off-host link are never requested.
    expect(asked()).not.toContain(scDoc('2023005'));
    expect(asked().filter((url) => url === scDoc('2023001'))).toHaveLength(1);
  });

  it('a refusal returns nothing with the fault, and a page without the table is a changed layout', async () => {
    const refused = await readWith(readScOrders, {
      ...(await scAnswers()),
      [scDoc('2023001')]: { kind: 'challenge', status: 403 },
    });
    expect(refused.read.documents).toEqual([]);
    expect(refused.read.faults).toEqual(['refused']);
    const changed = await readWith(readScOrders, {
      [SC_RESOLVED_URL]: html('<main><p>Moved.</p></main>'),
    });
    expect(changed.read.faults).toEqual(['layout_changed:sc-ethics-orders']);
    expect(changed.read.listings).toHaveLength(1);
  });

  it('a document is not read when the caller declines its text', async () => {
    const { read, asked } = await readWith(readScOrders, await scAnswers(), {
      readText: (doc) => doc.namedPersons.includes('FIXTURE MEMBER ONE'),
    });
    expect(asked()).toEqual([SC_RESOLVED_URL, scDoc('2022102')]);
    expect(read.counts.textNotRead).toBe(2);
  });
});

// ---- Oklahoma ----------------------------------------------------------------------------------

const okDoc = (file: string) =>
  `https://oklahoma.gov/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/${file}.pdf`;

const accordion = (year: string, items: string) => `
<div class="accordion panelcontainer"><div class="cmp-accordion" data-cmp-is="accordion">
<div class="cmp-accordion__item"><h3 class="cmp-accordion__header"><button class="cmp-accordion__button" type="button"><span class="cmp-accordion__title">${year}</span></button></h3>
<div class="cmp-accordion__panel cmp-accordion__panel--hidden" role="region"><div class="text"><div class="cmp-text"><ul>${items}</ul></div></div></div>
</div></div></div>`;

const OK_PAGE = `
<header class="cmp-global-header"><a href="/">Oklahoma.gov Home</a></header>
<div class="title"><div class="cmp-title"><h2 class="cmp-title__text">Enforcement</h2></div></div>
<div class="title"><div class="cmp-title"><h2 class="cmp-title__text">Publication of Information in the Public Interest</h2></div></div>
${accordion(
  '2026',
  `<li><a href="/content/dam/ok/en/ethics/documents/resources/enforcement/public-notice/Case2026-13_PublicNotice.pdf">Case No. 2026-13</a>, <a href="/content/dam/ok/en/ethics/documents/resources/enforcement/public-notice/Case%202026-13%20Public%20Reprimand.pdf">Public Reprimand</a></li>`,
)}
<div id="settlement-agreements" class="cmp-container"><div class="title"><div class="cmp-title"><h2 class="cmp-title__text">Settlement Agreements</h2></div></div></div>
${accordion(
  '2026',
  `<li><a title="Settlement, Case No. 2026-19" href="/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/Settlement_CaseNo2026-19.pdf">Case No. 2026-19. In re Fixture Member Two</a></li>
<li><a href="/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/Settlement_CaseNo2026-09.pdf">Case No. 2026-09, In the Matter of Fixture Member Three, Treasurer and Chair, Fixture Families Political Action Committee</a></li>
<li><a href="/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/2020-02-Settlement.pdf">Case No. 2020-02. Fixture Senatorial Committee</a></li>
<li><a href="/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/blank.pdf"></a></li>`,
)}
${accordion(
  '2018',
  `<li><a href="/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/2018-11-Settlement-Agreement.pdf">Case No. 2018-11. In re Fixture Five 2016; Fixture Member Six, Treasurer and Fixture Member Five, Candidate</a></li>`,
)}
<div class="title"><div class="cmp-title"><h2 class="cmp-title__text">Contact the Commission</h2></div></div>
${accordion(
  'Office',
  `<li><a href="/content/dam/ok/en/ethics/documents/resources/enforcement/settlement-agreements/stray.pdf">In re Fixture Member Seven</a></li>`,
)}
<footer><p>2300 N. Fixture Blvd., G-27</p><p>Local: (405) 555-0100</p></footer>`;

async function okAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [OK_ENFORCEMENT_URL]: html(OK_PAGE),
    [okDoc('Settlement_CaseNo2026-19')]: pdf(
      await textPdf([
        'SETTLEMENT AGREEMENT',
        'This Settlement Agreement is between the Commission and Fixture Member Two.',
      ]),
    ),
    [okDoc('Settlement_CaseNo2026-09')]: pdf(
      await textPdf([
        'SETTLEMENT AGREEMENT',
        'Fixture Member Three admits that the reports were filed late.',
      ]),
    ),
    [okDoc('2018-11-Settlement-Agreement')]: pdf(
      await textPdf([
        'SETTLEMENT AGREEMENT',
        'Fixture Member Five and Fixture Member Six agree to pay a fixture fee.',
      ]),
    ),
  };
}

describe('okNames', () => {
  it('keeps the people of a caption and drops committees, roles and suffix-only parts', () => {
    expect(okNames('Case No. 2026-19. In re Fixture Member Two')).toEqual(['Fixture Member Two']);
    expect(
      okNames(
        'Case No. 2026-09, In the Matter of Fixture Member Three, Treasurer and Chair, Fixture Families Political Action Committee',
      ),
    ).toEqual(['Fixture Member Three']);
    expect(
      okNames(
        'Case No. 2019-06 In re Fixturedale for District Judge 2018, a candidate committee, Fixture Q. Fixturedale, individually and as candidate and Chair, Fixture Fixturewell, as treasurer, Fixture E. Fixturestone, Jr., individually, and Fixturestone & Fixturewell, P.C., a professional corporation',
      ),
    ).toEqual(['Fixture Q. Fixturedale', 'Fixture Fixturewell', 'Fixture E. Fixturestone']);
    expect(okNames('Case No. 2024-30. In re Fixture L "Joe" Member')).toEqual(['Fixture L Member']);
    expect(
      okNames('CV-2019-298 (Fixture County) In re Fixture Craig Member and Member for House 2018'),
    ).toEqual(['Fixture Craig Member']);
    expect(
      okNames('Case No. 2017-10. In re Fixture Member - Treasurer of Fixtures for Living'),
    ).toEqual(['Fixture Member']);
    expect(okNames('Case No. 2020-02. Fixture Senatorial Committee')).toEqual([]);
    expect(okNames('Case No. 14-014. In re Stand for Fixtures, Inc.')).toEqual([]);
  });
});

describe('Oklahoma settlement agreements', () => {
  it('reads only the settlement agreements section, every year, and never the public notices', async () => {
    const parsed = parseOkSettlements(OK_PAGE, OK_ENFORCEMENT_URL);
    expect(parsed?.documents.map((d) => [d.names, d.url])).toEqual([
      [['Fixture Member Two'], okDoc('Settlement_CaseNo2026-19')],
      [['Fixture Member Three'], okDoc('Settlement_CaseNo2026-09')],
      [['Fixture Member Six', 'Fixture Member Five'], okDoc('2018-11-Settlement-Agreement')],
    ]);
    // Four captions (the empty link is not one); the committee's names no person.
    expect(parsed).toMatchObject({ rows: 4, noDocument: 1 });
    const { ctx, read, asked } = await readWith(readOkOrders, await okAnswers());
    expect(read.faults).toEqual([]);
    expect(read.documents).toHaveLength(3);
    expect(read.documents[1]).toMatchObject({
      publisher: 'ok-ethics-settlements',
      kind: 'state_final_order',
      title: OK_SETTLEMENT_TITLE,
      disposition: OK_SETTLEMENT_TITLE,
      publishedOn: null,
      documentUrl: okDoc('Settlement_CaseNo2026-09'),
      sourceUrl: OK_ENFORCEMENT_URL,
      namedPersons: ['Fixture Member Three'],
    });
    expect(await storedText(ctx, read.documents[1]?.textSha256 ?? '')).toContain(
      'Fixture Member Three admits that the reports were filed late.',
    );
    for (const url of asked()) {
      expect(url).not.toMatch(/public-notice|stray|2020-02/u);
    }
  });

  it('a page without the section is a changed layout', async () => {
    const { read } = await readWith(readOkOrders, {
      [OK_ENFORCEMENT_URL]: html('<h2 class="cmp-title__text">Enforcement</h2>'),
    });
    expect(read.faults).toEqual(['layout_changed:ok-ethics-settlements']);
  });
});

// ---- Nevada ------------------------------------------------------------------------------------

const nvDoc = (path: string) => `https://www.ethics.nv.gov${path}`;

const nvSection = (title: string, links: string) => `
<div class="overflow-hidden">
  <button class="w-full" data-accordion-trigger data-accordion-open="False"><span class="title-subsection font-sans">${title}</span><span class="flex"><p class="content-link">Show</p></span></button>
  <div class="hidden pt-2 pb-6" data-accordion-content data-accordion-open="False"><div class="content-base RichText">${links}</div></div>
</div>`;

const NV_PAGE = `
<nav><a href="/opinions/">Opinions</a></nav>
<h2 class="title-page">Opinions Database</h2><a href="https://nvcoe.advancedgrc.com/resolve_ui/public/search?entity=Document">Opinions Database</a>
<div class="block full Accordion"><div class="accordion-block" id="recent-ethics-complaint-cases">
<h2>Recent Ethics Complaint Cases</h2><p class="title-content">The Commission or any member of the public may file a complaint.</p>
<div class="flex"><button data-accordion-toggle-all><span class="content-link-all">Show All Sections</span></button></div>
<div>
${nvSection(
  'Commission Final Opinions',
  `<p><a title="In re Fixture Member Two" href="/siteassets/ethics.nv.gov/content/opinions/2026.12.02-final-stipulated-agreement-25-181c-two.pdf" target="_blank"><span><em>In re Fixture Member Two, </em>Comm'n Op. Nos. 25-181C &amp; 25-216C (Fixture County Assessor)</span></a></p>
<p><a href="/uploadedFiles/ethicsnvgov/content/Opinions/Abstract_Opinion_22-059.pdf">In re Public Officer, Comm'n Op. No. 22-059</a></p>`,
)}
${nvSection(
  'Panel Determination - Referral to Commission for Opinion',
  `<p><a href="/siteassets/ethics.nv.gov/content/opinions/referral-26-001c-one.pdf">In re Fixture Member One, Case No. 26-001C (Fixture Board Trustee)</a></p>`,
)}
${nvSection(
  'Panel Determinations - Deferral Recommended',
  `<p><a href="/siteassets/ethics.nv.gov/deferral-25-180c-six.pdf">In re Fixture Member Six, Case No. 25-180C (Fixture School District Trustee)</a></p>`,
)}
${nvSection(
  'Panel Determinations - Dismissals',
  `<p><a href="/siteassets/ethics.nv.gov/content/opinions/26-141-panel-determination-three.pdf">In re Fixture Member "Trey" Three, Comm'n Op. No. 26.141C (Former Director, Fixture Office of Science)</a></p>`,
)}
${nvSection(
  'Panel Determinations - Something New',
  `<p><a href="/siteassets/ethics.nv.gov/new-seven.pdf">In re Fixture Member Seven, Case No. 26-200C (Fixture City Clerk)</a></p>`,
)}
</div></div></div>
<div class="block full Accordion"><div class="accordion-block" id="recent-advisory-opinions">
<h2>Recent Advisory Opinions</h2>
${nvSection(
  'Disclosure and Abstention Opinions',
  `<p><a href="/uploadedFiles/ethicsnvgov/content/Opinions/Opinion_21-054A(Eight).pdf">In re Fixture Member Eight, Comm'n Op. No. 21-054</a></p>`,
)}
</div></div>
<footer><p>704 W. Fixture Lane, Suite 204</p><a href="tel:7755550100">(775) 555-0100</a></footer>`;

async function nvAnswers(): Promise<Record<string, FakeAnswer>> {
  return {
    [NV_OPINIONS_URL]: html(NV_PAGE),
    [nvDoc(
      '/siteassets/ethics.nv.gov/content/opinions/2026.12.02-final-stipulated-agreement-25-181c-two.pdf',
    )]: pdf(
      await textPdf([
        'STIPULATED AGREEMENT',
        'This Agreement resolves the complaint concerning Fixture Member Two and serves as the final opinion.',
      ]),
    ),
    [nvDoc('/siteassets/ethics.nv.gov/content/opinions/26-141-panel-determination-three.pdf')]: pdf(
      await textPdf([
        'PANEL DETERMINATION',
        'The Panel dismisses the complaint against Fixture Member Three in its entirety.',
      ]),
    ),
  };
}

describe('Nevada complaint cases', () => {
  it('lists final opinions and dismissals, counts referrals and deferrals as open, and keeps no office', async () => {
    const parsed = parseNvOpinions(NV_PAGE, NV_OPINIONS_URL);
    expect(parsed).toMatchObject({ rows: 6, open: 2, unknownStatus: 1, noDocument: 1 });
    expect(parsed?.documents).toEqual([
      {
        names: ['Fixture Member Two'],
        title: "In re Fixture Member Two, Comm'n Op. Nos. 25-181C & 25-216C",
        url: nvDoc(
          '/siteassets/ethics.nv.gov/content/opinions/2026.12.02-final-stipulated-agreement-25-181c-two.pdf',
        ),
        disposition: 'Commission Final Opinions',
        publishedOn: null,
      },
      {
        names: ['Fixture Member Three'],
        title: 'In re Fixture Member "Trey" Three, Comm\'n Op. No. 26.141C',
        url: nvDoc(
          '/siteassets/ethics.nv.gov/content/opinions/26-141-panel-determination-three.pdf',
        ),
        disposition: 'Panel Determinations - Dismissals',
        publishedOn: null,
      },
    ]);
    const { read, asked } = await readWith(readNvOrders, await nvAnswers());
    expect(read.faults).toEqual([]);
    expect(read.documents.map((d) => d.namedPersons)).toEqual([
      ['Fixture Member Two'],
      ['Fixture Member Three'],
    ]);
    expect(read.counts).toMatchObject({ rows: 6, open: 2, unknownStatus: 1, fetched: 2 });
    for (const url of asked()) {
      expect(url).not.toMatch(/referral|deferral|new-seven|Eight|22-059/u);
    }
  });

  it('nvName and nvTitle read the caption', () => {
    expect(nvName("In re Fixture Member Two, Comm'n Op. No. 1 (Fixture Clerk)")).toBe(
      'Fixture Member Two',
    );
    expect(nvName("In re Public Employee, Comm'n Op. No. 25-177")).toBeNull();
    expect(nvName('Fixture Member Two')).toBeNull();
    expect(
      nvTitle('In re Fixture Member Two, Case No. 26-029C (Fixture County School District)'),
    ).toBe('In re Fixture Member Two, Case No. 26-029C');
  });

  it('a page without the complaint cases accordion is a changed layout', async () => {
    const { read } = await readWith(readNvOrders, {
      [NV_OPINIONS_URL]: html('<h2>Recent Advisory Opinions</h2>'),
    });
    expect(read.faults).toEqual(['layout_changed:nv-ethics-opinions']);
  });
});

// ---- Kentucky ----------------------------------------------------------------------------------

const kyDoc = (path: string) => `https://klec.ky.gov/Reports/${path}`;

const KY_PAGE = `
<nav><a href="/Forms/Pages/default.aspx">Forms</a><a href="/Reports/Pages/Legislators-and-Candidates.aspx">Legislators and Candidates</a></nav>
<h1 class="pageTitle">Legislators and Candidates</h1>
<div>All Financial Disclosure Statements are filed by Legislators on or before February 15th and cover the prior calendar year. NOTE: Home addresses have been redacted, pursuant to KRS <a href="https&#58;//apps.legislature.ky.gov/law/statutes/statute.aspx?id=54126">61.878(1)(a)</a>.</div>
<h2>Members of the Senate</h2>
<ul><li></li><li><a href="/Reports/Disclosure/TwoFixture.pdf">Fixture Member Two</a></li>
<li><a href="/Reports/Disclosure/threef.pdf">Fixture "Trey" Member Three, Jr.&#8203;</a></li></ul>
<h2>Members of the House of Representatives</h2>
<ul><li><a href="/Reports/Disclosure/Fixture%20Four.pdf">Fixture Member Fo&#8203;&#8203;ur</a></li>
<li><a href="/Reports/Disclosure/blank.pdf">&#8203;</a></li></ul>
<p>Representative-Elect</p><a href="/Reports/Candidates/fivef.pdf">Fixture Member Five </a>
<h2>Candidates</h2><p>Candidates for the Senate</p><p>None at this time</p>
<footer><a href="https://kentucky.gov/policies/Pages/disclaimer.aspx">Disclaimer</a></footer>`;

describe('Kentucky statements', () => {
  it('lists every member and member-elect statement as a link with no year, never requesting it', async () => {
    const parsed = parseKyStatements(KY_PAGE, KY_STATEMENTS_URL);
    expect(parsed.skipped).toBe(1);
    expect(parsed.next).toBeNull();
    expect(parsed.statements.map((s) => [s.filerName, s.documentUrl])).toEqual([
      ['Fixture Member Two', kyDoc('Disclosure/TwoFixture.pdf')],
      ['Fixture Member Three Jr.', kyDoc('Disclosure/threef.pdf')],
      ['Fixture Member Four', kyDoc('Disclosure/Fixture%20Four.pdf')],
      ['Fixture Member Five', kyDoc('Candidates/fivef.pdf')],
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, { [KY_STATEMENTS_URL]: html(KY_PAGE) });
    const read = await readKyStatements(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read.faults).toEqual([]);
    expect(read.statements[0]).toEqual({
      publisher: 'ky-klec-fds',
      kind: 'statement_of_economic_interest',
      documentId: expect.stringMatching(/^[0-9a-f]{40}$/),
      filerName: 'Fixture Member Two',
      title: KY_STATEMENT_TITLE,
      year: null,
      filedOn: null,
      documentUrl: kyDoc('Disclosure/TwoFixture.pdf'),
      sourceUrl: KY_STATEMENTS_URL,
    });
    expect(read.counts).toEqual({ pages: 1, statements: 4, statementsSkipped: 1 });
    expect(fetcher.requests.map((req) => req.url)).toEqual([KY_STATEMENTS_URL]);
  });

  it('kyName drops a nickname and keeps a suffix last', () => {
    expect(kyName('Fixture "Pat" Member Two, Jr.')).toBe('Fixture Member Two Jr.');
    expect(kyName('D. J. Fixture')).toBe('D. J. Fixture');
  });
});

// ---- The reader table and the documents stage ---------------------------------------------------

describe('the reader table', () => {
  it('registers each state with the one reader it has, under the source its state file is kept by', () => {
    expect(DOCUMENT_SCOPES).toEqual(expect.arrayContaining(['SC', 'OK', 'KY', 'NV']));
    expect(STATE_READERS.SC).toBe(SC_READERS);
    expect(STATE_READERS.OK).toBe(OK_READERS);
    expect(STATE_READERS.KY).toBe(KY_READERS);
    expect(STATE_READERS.NV).toBe(NV_READERS);
    expect(SCOPE_STATES.SC).toEqual(['sc-ethics-orders', 'sc-ethics-sei']);
    expect(SCOPE_STATES.OK).toEqual(['ok-ethics-settlements']);
    expect(SCOPE_STATES.KY).toEqual(['ky-klec-fds']);
    expect(SCOPE_STATES.NV).toEqual(['nv-ethics-opinions']);
    expect(SC_READERS.statements?.id).toBe('sc-ethics-sei');
    expect(KY_READERS.ethics).toBeUndefined();
  });
});

const person = (n: number) =>
  `openstates:ocd-person/00000000-0000-4000-8000-${String(800 + n).padStart(12, '0')}`;
const TWO = person(2);
const THREE = person(3);
const FIVE = person(5);
const SIX = person(6);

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

describe('the documents stage reads the second batch through the state reader table', () => {
  it('links by reviewed alias, grounds each quote, writes statement links, and skips an unchanged run', async () => {
    const bucket = createMemoryBucket();
    const table = {
      ...(await scAnswers()),
      ...(await okAnswers()),
      ...(await nvAnswers()),
      [KY_STATEMENTS_URL]: html(KY_PAGE),
    };
    const scSeiAnswers: Record<string, string> = {
      [SC_SEI_POSITIONS_URL]: JSON.stringify([
        { id: 1, officeName: 'SC Senate District 12', governmentEntity: 'SC Senate' },
      ]),
      [SC_SEI_REPORTS_URL]: JSON.stringify({ result: [] }),
    };
    const withScSeiStream = (base: ReturnType<typeof fakeFetcher>): FakeFetcher => ({
      ...base,
      stream: async (req, consume) => {
        base.requests.push(req);
        const bodyText = scSeiAnswers[req.url];
        if (bodyText === undefined) {
          return { kind: 'error' as const, status: null, reason: 'network' as const };
        }
        const bytes = Buffer.byteLength(bodyText, 'utf8');
        const done = await consume(Readable.from([Buffer.from(bodyText, 'utf8')]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes,
        });
        return {
          kind: 'streamed' as const,
          status: 200,
          finalUrl: req.url,
          bytes,
          aborted: done === 'abort',
        };
      },
    });
    const fetcher = withScSeiStream(fakeFetcher(bucket, table));
    const people = [
      [TWO, 'Fixture Member Two', 'Two'],
      [THREE, 'Fixture Member Three', 'Three'],
      [FIVE, 'Fixture Member Five', 'Five'],
      [SIX, 'Fixture Member Six', 'Six'],
    ] as const;
    const aliases: Record<string, { source_name: string; person: string }[]> = {
      SC: [
        { source_name: 'FIXTURE MEMBER TWO', person: TWO },
        { source_name: 'FIXTURE MEMBER THREE JR.', person: THREE },
      ],
      OK: [
        { source_name: 'Fixture Member Five', person: FIVE },
        { source_name: 'Fixture Member Six', person: SIX },
      ],
      NV: [{ source_name: 'Fixture Member Three', person: THREE }],
      KY: [{ source_name: 'Fixture Member Two', person: TWO }],
    };
    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () =>
          Promise.resolve(
            buildPeopleFacts({
              fullVersion: '20261201T020000Z-full',
              people: people.map(([key, name, last]) => ({
                source_key: key,
                name,
                last_name: last,
                party: null,
                website: null,
              })),
              officeholders: [],
              offices: [],
            }),
          ),
        aliases: (state) => aliases[state] ?? [],
        text: (ctx, sha) => storedText(ctx, sha),
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const scopes = ['SC', 'OK', 'KY', 'NV'];
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, scopes, {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);

    const sc = await documentRows(bucket, 'SC');
    // One document names both: each person has a row under a key of their own.
    expect(sc.map((row) => [row.person_key, row.publisher, row.quote])).toEqual([
      [
        TWO,
        'sc-ethics-orders',
        'Fixture Member Two and Fixture Member Three each admit a fixture violation.',
      ],
      [
        THREE,
        'sc-ethics-orders',
        'Fixture Member Two and Fixture Member Three each admit a fixture violation.',
      ],
    ]);
    expect(new Set(sc.map((row) => row.source_key)).size).toBe(2);
    expect(sc[0]).toMatchObject({
      scope: 'SC',
      family: 'ethics',
      kind: 'state_final_order',
      title: '2023-001',
      disposition: 'Complaints Resolved',
      document_url: scDoc('2023001'),
      source_url: SC_RESOLVED_URL,
      match_basis: 'reviewed_alias',
    });

    const ok = await documentRows(bucket, 'OK');
    expect(ok.map((row) => [row.person_key, row.title, row.quote])).toEqual([
      [
        FIVE,
        'Settlement Agreement',
        'Fixture Member Five and Fixture Member Six agree to pay a fixture fee.',
      ],
      [
        SIX,
        'Settlement Agreement',
        'Fixture Member Five and Fixture Member Six agree to pay a fixture fee.',
      ],
    ]);

    const nv = await documentRows(bucket, 'NV');
    expect(nv).toHaveLength(1);
    expect(nv[0]).toMatchObject({
      person_key: THREE,
      publisher: 'nv-ethics-opinions',
      disposition: 'Panel Determinations - Dismissals',
      quote: 'The Panel dismisses the complaint against Fixture Member Three in its entirety.',
    });

    const ky = await documentRows(bucket, 'KY');
    expect(ky).toEqual([
      expect.objectContaining({
        person_key: TWO,
        scope: 'KY',
        family: 'financial_disclosure',
        kind: 'statement_of_economic_interest',
        publisher: 'ky-klec-fds',
        title: 'Financial Disclosure Statement',
        quote: null,
        report_year: null,
        document_url: kyDoc('Disclosure/TwoFixture.pdf'),
        source_url: KY_STATEMENTS_URL,
      }),
    ]);

    // Only linked documents are read: Fixture Member One (South Carolina) has no alias, and
    // Nevada's Fixture Member Two neither.
    const asked = fetcher.requests.map((req) => req.url);
    expect(asked).not.toContain(scDoc('2022102'));
    expect(asked).not.toContain(okDoc('Settlement_CaseNo2026-19'));
    expect(asked.filter((url) => url.includes('klec.ky.gov'))).toEqual([KY_STATEMENTS_URL]);

    // No output holds an address, a phone, an office, a role, a committee or a county (D-084).
    const out = JSON.stringify([sc, ok, nv, ky]);
    for (const word of [
      'Fixture Center Drive',
      'Fixture Blvd',
      'Fixture Lane',
      '555-0100',
      'Treasurer',
      'Chair',
      ', Candidate',
      'Political Action Committee',
      'Democratic Party',
      'Assessor',
      'Director',
      'Trustee',
      'Fixture County',
    ]) {
      expect(out).not.toContain(word);
    }

    // The next day nothing changed: each scope reads only its listing/change-test endpoints and is skipped.
    const again = withScSeiStream(fakeFetcher(bucket, table));
    const later = fixtureContext({
      bucket,
      fetcher: again,
      now: new Date('2026-12-16T12:00:00.000Z'),
    });
    const second = await runStage(makeDocumentsStage(deps, { ifChanged: true }), later, scopes, {
      dryRun: false,
    });
    expect(second.exitCode).toBe(0);
    expect(second.summaries.map((summary) => summary.status)).toEqual([
      'skipped',
      'skipped',
      'skipped',
      'skipped',
    ]);
    expect(again.requests.map((req) => req.url)).toEqual([
      SC_RESOLVED_URL,
      SC_SEI_POSITIONS_URL,
      SC_SEI_REPORTS_URL,
      OK_ENFORCEMENT_URL,
      KY_STATEMENTS_URL,
      NV_OPINIONS_URL,
    ]);
  });
});
