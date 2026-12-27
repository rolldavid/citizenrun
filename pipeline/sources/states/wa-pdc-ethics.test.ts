import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../../lib/bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { FakeAnswer } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { storedText, urlPathId } from '../house-ethics.ts';
import type { SeenDocument } from '../house-ethics.ts';
import {
  WA_F1_SOURCE_URL,
  parseWaStatementOffices,
  readWaPdcEnforcement,
  readWaPdcEthics,
  readWaPdcStatements,
  socrataDate,
} from './wa-pdc-ethics.ts';
import type { WaReadOptions } from './wa-pdc-ethics.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'wa-pdc-ethics');
const NOW = new Date('2026-12-09T12:00:00.000Z');

const CASES = 'https://data.wa.gov/resource/a4ma-dq6s.json';
const CASE_DOCUMENTS = 'https://data.wa.gov/resource/ub89-7wbv.json';
const F1 = 'https://data.wa.gov/resource/ehbc-shxw.json';
const S3 = 'https://wapdc-document-images-prod.s3.us-west-2.amazonaws.com/enforcement';
const HAYES_ORDER = `${S3}/9397/196198%20%20Sheri%20Hayes%20Candidate%20C-4%20BAP%20Order.pdf`;
const CHEN_SOU = `${S3}/8996/191267%20Will%20Chen%20SOU.pdf`;
const CHEN_LETTER = `${S3}/8996/191267%20Will%20Chen%20Resolution%20Ltr.pdf`;
const GARBERICH_SOU = `${S3}/9329/Case%20194511%20-%20Shaena%20Garberich%20-%20SOU.pdf`;
const CHEN_COMPLAINT = `${S3}/8996/191267%20Will%20Chen%20Complaint.pdf`;
const HALVORSON_RESPONSE = `${S3}/9481/198843%20Erik%20Halvorson%20Response.pdf`;
const CASE_PAGE = 'https://www.pdc.wa.gov/rules-enforcement/enforcement/enforcement-cases';

async function saved(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

/** A made-up disposition document: one page with a text layer. */
async function orderPdf(lines: readonly string[]): Promise<Uint8Array> {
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

const ORDER_LINES = [
  'STATE OF WASHINGTON FIXTURE PUBLIC DISCLOSURE COMMISSION',
  'In the Matter of Enforcement Action Against Fixture Respondent, Case 196198',
  'FINAL ORDER',
  'The Commission finds that Fixture Respondent failed to timely file a fixture report.',
];

/**
 * The fake fetcher, answering a data.wa.gov query by its dataset whatever its parameters, and
 * keeping every URL asked for.
 */
function waFetcher(
  bucket: DataBucket,
  table: Readonly<Record<string, FakeAnswer>>,
  asked: string[],
): Fetcher {
  const inner = fakeFetcher(bucket, table);
  return {
    fetch(req) {
      asked.push(req.url);
      const url = new URL(req.url);
      return inner.fetch({
        ...req,
        url: url.hostname === 'data.wa.gov' ? `${url.origin}${url.pathname}` : req.url,
      });
    },
    download: inner.download.bind(inner),
    stream: (req, consume) => inner.stream(req, consume),
  };
}

async function answers(): Promise<Record<string, FakeAnswer>> {
  const json = async (name: string): Promise<FakeAnswer> => ({
    body: await saved(name),
    contentType: 'application/json;charset=utf-8',
  });
  const pdf = (body: Uint8Array): FakeAnswer => ({ body, contentType: 'application/pdf' });
  return {
    [CASES]: await json('cases.json'),
    [CASE_DOCUMENTS]: await json('case-documents.json'),
    [F1]: await json('f1-statements.json'),
    [HAYES_ORDER]: pdf(await orderPdf(ORDER_LINES)),
    [CHEN_SOU]: pdf(await scannedPdf()),
    [CHEN_LETTER]: pdf(
      await orderPdf([
        ...ORDER_LINES.slice(0, 2),
        'STATEMENT OF UNDERSTANDING',
        'Fixture Respondent agrees to the facts stated here.',
      ]),
    ),
    [GARBERICH_SOU]: pdf(
      await orderPdf([
        ...ORDER_LINES.slice(0, 2),
        'STIPULATION',
        'Fixture Respondent and staff stipulate to the facts stated here.',
      ]),
    ),
  };
}

async function run(table?: Record<string, FakeAnswer>, opts: WaReadOptions = {}) {
  const bucket = createMemoryBucket();
  const asked: string[] = [];
  const fetcher = waFetcher(bucket, table ?? (await answers()), asked);
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  return { ctx, asked, read: await readWaPdcEthics(ctx, opts) };
}

describe('readWaPdcEthics: final orders', () => {
  it('an open case is skipped', async () => {
    const { read, asked } = await run();
    expect(read.counts.open).toBe(1);
    expect(read.documents.some((doc) => doc.sourceUrl === `${CASE_PAGE}/198843`)).toBe(false);
    expect(read.documents.some((doc) => doc.namedPersons.includes('Erik Halvorson'))).toBe(false);
    expect(asked).not.toContain(HALVORSON_RESPONSE);
  });

  it('a final stipulation is listed with its disposition and document', async () => {
    const { ctx, read } = await run();
    const doc = read.documents.find((d) => d.documentUrl === GARBERICH_SOU);
    expect(doc).toMatchObject({
      publisher: 'wa-pdc-enforcement',
      documentId: urlPathId(GARBERICH_SOU),
      kind: 'state_final_order',
      title: 'Statement of understanding',
      publishedOn: '2026-10-22',
      sourceUrl: `${CASE_PAGE}/194511`,
      disposition: 'Resolved through Statement of Understanding (SOU)',
      namedPersons: ['Shaena Garberich'],
    });
    expect(await storedText(ctx, doc?.textSha256 ?? '')).toContain(
      'stipulate to the facts stated here.',
    );
  });

  it('a commission order is listed with the final status as filed', async () => {
    const { read } = await run();
    const doc = read.documents.find((d) => d.documentUrl === HAYES_ORDER);
    expect(doc).toMatchObject({
      title: 'Commission order',
      disposition: 'Violation Found by Commission',
      publishedOn: '2026-10-22',
      namedPersons: ['Sheri Hayes'],
    });
    expect(doc?.documentId).toMatch(/^[0-9a-f]{40}$/);
  });

  it('a complaint, a response and an untyped attachment are never read; a scan is skipped and counted', async () => {
    const { read, asked } = await run();
    expect(asked).not.toContain(CHEN_COMPLAINT);
    expect(read.documents.map((d) => d.documentUrl).sort()).toEqual(
      [HAYES_ORDER, CHEN_LETTER, GARBERICH_SOU].sort(),
    );
    expect(read.counts).toMatchObject({
      cases: 4,
      open: 1,
      unknownStatus: 0,
      noDocument: 0,
      fetched: 3,
      scanned: 1,
    });
    expect(read.faults).toEqual([]);
  });

  it('asks only for the columns it keeps, and only for disposition documents', async () => {
    const { asked } = await run();
    const queries = asked
      .filter((url) => url.startsWith('https://data.wa.gov/'))
      .map((url) => new URL(url));
    const select = (dataset: string) =>
      queries
        .find((url) => url.pathname === `/resource/${dataset}.json`)
        ?.searchParams.get('$select');
    expect(select('a4ma-dq6s')).toBe('case,closed,respondent,status,url');
    expect(select('ub89-7wbv')).toBe('case,document_type,url,case_url');
    expect(select('ehbc-shxw')).toBe('id,person_id,name,receipt_date,period_end,url,offices');
    const where = queries
      .find((url) => url.pathname === '/resource/ub89-7wbv.json')
      ?.searchParams.get('$where');
    expect(where).toContain("'Commission order'");
    expect(where).toContain("'Stipulation'");
    expect(where).not.toContain('Complaint');
    expect(where).not.toContain('Referral');
  });

  it("a document's text is not read when the caller declines it", async () => {
    const { read, asked } = await run(undefined, {
      readText: (doc) => doc.namedPersons.includes('Sheri Hayes'),
    });
    expect(asked).not.toContain(GARBERICH_SOU);
    expect(read.counts.textNotRead).toBe(3);
    expect(read.documents.find((d) => d.documentUrl === GARBERICH_SOU)?.textSha256).toBeNull();
  });

  it('a refused document host returns no order with the fault', async () => {
    const table = await answers();
    table[HAYES_ORDER] = { kind: 'challenge', status: 403 };
    const { read } = await run(table);
    expect(read.documents).toEqual([]);
    expect(read.faults).toContain('refused');
    // The statement index is another dataset and is still read.
    expect(read.statements.length).toBeGreaterThan(0);
  });

  it('a second run reuses the texts it knows and finds no change', async () => {
    const first = await run();
    const known = new Map<string, SeenDocument>(
      first.read.seen.map((seen) => [seen.entryUrl, seen]),
    );
    const asked: string[] = [];
    const ctx = fixtureContext({
      bucket: first.ctx.bucket,
      fetcher: waFetcher(first.ctx.bucket, await answers(), asked),
      now: NOW,
    });
    const second = await readWaPdcEnforcement(ctx, { prior: first.read.listings, known });
    expect(second.changed).toBe(false);
    expect(second.counts.reused).toBe(3);
    expect(asked).toEqual([
      expect.stringContaining('/resource/a4ma-dq6s.json'),
      expect.stringContaining('/resource/ub89-7wbv.json'),
      CHEN_SOU,
    ]);
    expect(second.documents).toEqual(first.read.documents);
  });
});

describe('readWaPdcEthics: financial affairs statements', () => {
  it('an F-1 index row gives a statement link', async () => {
    const { read } = await run();
    expect(read.statements).toHaveLength(8);
    expect(read.statements[0]).toEqual({
      publisher: 'wa-pdc-f1',
      kind: 'statement_of_economic_interest',
      documentId: '107009',
      filerName: 'Will Chen',
      year: 2021,
      filedOn: '2022-04-15',
      documentUrl: 'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/107009',
      sourceUrl: WA_F1_SOURCE_URL,
    });
  });

  it('no output holds an address', async () => {
    const bucket = createMemoryBucket();
    const body = await readFile(join(DIR, 'zz-fixture-wa-pdc-ethics-1.json'), 'utf8');
    expect(body).toContain('123 Fixture St');
    const fetcher = waFetcher(bucket, { [F1]: { body, contentType: 'application/json' } }, []);
    const read = await readWaPdcStatements(fixtureContext({ bucket, fetcher, now: NOW }));
    const out = JSON.stringify(read.statements);
    for (const word of [
      '123 Fixture St',
      'Testville',
      '00000',
      'candidacies',
      'STATE REPRESENTATIVE',
      'address',
    ]) {
      expect(out).not.toContain(word);
    }
    expect(read.statements.map((s) => [s.documentId, s.filerName, s.year])).toEqual([
      ['1', 'Fixture Member One', 2025],
      ['4', 'Fixture Member Four', null],
    ]);
    // A row with no name and a row whose link is not https are skipped and counted.
    expect(read.counts).toEqual({ statements: 2, statementsSkipped: 2 });
    const orders = await run();
    const keys = new Set(orders.read.documents.flatMap((doc) => Object.keys(doc)));
    expect([...keys].sort()).toEqual(
      [
        'disposition',
        'documentId',
        'documentUrl',
        'kind',
        'namedPersons',
        'publishedOn',
        'publisher',
        'sourceUrl',
        'textSha256',
        'title',
      ].sort(),
    );
  });

  it('retains earlier yearly statements on www.pdc.wa.gov, clamps bad years, extracts seats, and drops all PII', async () => {
    const bucket = createMemoryBucket();
    const payload = JSON.stringify([
      {
        id: '136547',
        person_id: '5987',
        name: 'Jeffrey Hall',
        receipt_date: '2026-12-23T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: { url: 'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/136547' },
        offices: JSON.stringify([
          {
            office: 'PUBLIC UTILITY COMMISSIONER',
            jurisdiction: 'BENTON PUD 01- ELEC',
            position: 'Public Utility Commissioner Position 2',
            address: '2721 West 10th Avenue',
            city: 'Kennewick',
            state: 'WA',
            postcode: '99336',
          },
        ]),
        certification_email: 'private@example.com',
        certification_phone: '509-555-0199',
      },
      {
        id: '8',
        person_id: '5987',
        name: 'HALL JEFFREY',
        receipt_date: '2019-07-08T00:00:00.000',
        period_end: '0999-12-31T00:00:00.000',
        url: { url: 'https://www.pdc.wa.gov/browse/request-agency-records' },
        offices: '[]',
      },
      {
        id: '136483',
        person_id: '25019',
        name: 'Fixture Senator',
        receipt_date: '2026-04-10T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: { url: 'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/136483' },
        offices: JSON.stringify([
          {
            office: 'STATE SENATOR',
            jurisdiction: 'LEG DISTRICT 31 - SENATE',
            position: '',
            address: '99 Private Ln',
          },
          {
            office: 'PROFESSIONAL STAFF',
            jurisdiction: 'GOVERNOR, OFFICE OF',
            position: '',
          },
        ]),
      },
    ]);
    const fetcher = waFetcher(
      bucket,
      { [F1]: { body: payload, contentType: 'application/json' } },
      [],
    );
    const read = await readWaPdcStatements(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read.statements).toHaveLength(3);
    expect(read.statements[0]).toEqual({
      publisher: 'wa-pdc-f1',
      kind: 'statement_of_economic_interest',
      documentId: '136547',
      personId: '5987',
      filerName: 'Jeffrey Hall',
      seats: [
        {
          state: 'WA',
          officeTypeId: 'public-power-board',
          officeTitle: 'Public Utility Commissioner',
          jurisdictionName: 'Benton PUD 01- Elec',
          seatLabel: 'Position 2',
        },
      ],
      year: 2025,
      filedOn: '2026-12-23',
      documentUrl: 'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/136547',
      sourceUrl: WA_F1_SOURCE_URL,
    });
    expect(read.statements[1]).toEqual({
      publisher: 'wa-pdc-f1',
      kind: 'statement_of_economic_interest',
      documentId: '8',
      personId: '5987',
      filerName: 'HALL JEFFREY',
      year: null,
      filedOn: '2019-07-08',
      documentUrl: 'https://www.pdc.wa.gov/browse/request-agency-records',
      sourceUrl: WA_F1_SOURCE_URL,
    });
    expect(read.statements[2]?.seats).toEqual([
      {
        state: 'WA',
        officeTypeId: 'state-senate',
        officeTitle: 'State Senator',
        district: '31',
        seatLabel: null,
      },
    ]);
    // Zero personal contact details survive parsing.
    const serialized = JSON.stringify(read.statements);
    for (const secret of [
      '2721 West 10th Avenue',
      'Kennewick',
      '99336',
      '99 Private Ln',
      'private@example.com',
      '509-555-0199',
      'PROFESSIONAL STAFF',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(parseWaStatementOffices('not-json')).toEqual([]);
  });

  it('a dataset that answers something other than rows is a fault, not an empty list', async () => {
    const table = await answers();
    table[F1] = { body: '{"error":true,"message":"fixture"}', contentType: 'application/json' };
    const { read } = await run(table);
    expect(read.statements).toEqual([]);
    expect(read.faults).toContain('dataset_changed:ehbc-shxw');
  });
});

describe('socrataDate', () => {
  it('reads a floating timestamp and refuses anything else', () => {
    expect(socrataDate('2026-10-22T00:00:00.000')).toBe('2026-10-22');
    expect(socrataDate('2026-10-22')).toBe('2026-10-22');
    expect(socrataDate(undefined)).toBeNull();
    expect(socrataDate('10/22/2026')).toBeNull();
  });
});
