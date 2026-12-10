import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { FakeAnswer } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { storedText, urlPathId } from '../house-ethics.ts';
import type { SeenDocument } from '../house-ethics.ts';
import {
  NY_ENFORCEMENT_URL,
  NY_READERS,
  NY_STATEMENTS_URL,
  nyName,
  readNyEnforcement,
  readNyStatements,
} from './ny-ethics.ts';
import type { StateReadOptions } from './ny-ethics.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'ny-ethics');
const NOW = new Date('2026-12-09T12:00:00.000Z');

const ONE_PAGE = 'https://ethics.ny.gov/fixture-member-one-settlement';
const ONE_AGREEMENT = 'https://ethics.ny.gov/24-001-fixture-member-one-settlement-agreement';
const ONE_TAB = 'https://ethics.ny.gov/tab-a-fixture-member-one';
const TWO_PAGE = 'https://ethics.ny.gov/former-assemblymember-fixture-member-two';
const THREE_PAGE = 'https://ethics.ny.gov/fixture-member-three';
const THREE_DECISION = 'https://ethics.ny.gov/fixture-member-three-decision-and-order';
const THREE_NOTICE = 'https://ethics.ny.gov/fixture-member-three-notice-civil-assessment';
const THREE_INDEX = 'https://ethics.ny.gov/fixture-member-three-index-cited-documents';
const LOBBY_PAGE = 'https://ethics.ny.gov/fixture-lobbying-llc';
const STATEMENTS_2 = `${NY_STATEMENTS_URL}?page=1`;

async function fixture(n: number): Promise<string> {
  return readFile(join(DIR, `zz-fixture-ny-ethics-${String(n)}.html`), 'utf8');
}

/** A made-up disposition document: one page with a text layer. */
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

async function answers(): Promise<Record<string, FakeAnswer>> {
  const html = async (n: number): Promise<FakeAnswer> => ({
    body: await fixture(n),
    contentType: 'text/html; charset=utf-8',
  });
  const pdf = (body: Uint8Array): FakeAnswer => ({ body, contentType: 'application/pdf' });
  return {
    [NY_ENFORCEMENT_URL]: await html(1),
    [ONE_PAGE]: await html(2),
    [THREE_PAGE]: await html(3),
    [ONE_AGREEMENT]: pdf(
      await textPdf([
        'FIXTURE STATE COMMISSION ON ETHICS',
        'In the Matter of Fixture Member One',
        'SETTLEMENT AGREEMENT',
        'Fixture Member One agrees that the conduct described here violated a fixture rule.',
      ]),
    ),
    [THREE_DECISION]: pdf(await scannedPdf()),
    [THREE_NOTICE]: pdf(
      await textPdf([
        'FIXTURE STATE COMMISSION ON ETHICS',
        'NOTICE OF CIVIL ASSESSMENT',
        'The Commission assesses Fixture Member Three under a fixture rule.',
      ]),
    ),
    [NY_STATEMENTS_URL]: await html(4),
    [STATEMENTS_2]: await html(5),
  };
}

async function run(table?: Record<string, FakeAnswer>, opts: StateReadOptions = {}) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table ?? (await answers()));
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  const read = await readNyEnforcement(ctx, opts);
  return { ctx, read, asked: () => fetcher.requests.map((req) => req.url) };
}

describe('readNyEnforcement', () => {
  it('a final order is listed with its disposition', async () => {
    const { ctx, read } = await run();
    const doc = read.documents.find((d) => d.documentUrl === ONE_AGREEMENT);
    expect(doc).toEqual({
      publisher: 'ny-ethics-enforcement',
      documentId: urlPathId(ONE_AGREEMENT),
      kind: 'state_final_order',
      title: '24-001 Fixture Member One Settlement Agreement',
      publishedOn: '2026-10-20',
      documentUrl: ONE_AGREEMENT,
      sourceUrl: ONE_PAGE,
      textSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      disposition: 'Settled',
      namedPersons: ['Fixture Member One'],
    });
    expect(await storedText(ctx, doc?.textSha256 ?? '')).toContain(
      'Fixture Member One agrees that the conduct described here violated a fixture rule.',
    );
    // A status printed over two lines reads as one disposition.
    expect(read.documents.find((d) => d.documentUrl === THREE_NOTICE)).toMatchObject({
      disposition: 'Decision and Civil Assessment',
      title: 'Fixture Member Three Notice of Civil Assessment',
      namedPersons: ['Fixture Member Three'],
    });
  });

  it('an open matter is skipped', async () => {
    const { read, asked } = await run();
    expect(read.counts.open).toBe(1);
    expect(read.documents.some((d) => d.namedPersons.includes('Fixture Member Two'))).toBe(false);
    expect(asked()).not.toContain(TWO_PAGE);
  });

  it('a status it does not know and a link off the Commission host are skipped and counted', async () => {
    const { read, asked } = await run();
    expect(read.counts).toMatchObject({ rows: 5, open: 1, unknownStatus: 1, offHost: 1 });
    expect(asked()).not.toContain(LOBBY_PAGE);
    expect(asked().some((url) => url.includes('jcope.ny.gov'))).toBe(false);
  });

  it('exhibits are never read; a scan is skipped and counted', async () => {
    const { read, asked } = await run();
    expect(asked()).not.toContain(ONE_TAB);
    expect(asked()).not.toContain(THREE_INDEX);
    expect(read.documents.map((d) => d.documentUrl).sort()).toEqual(
      [ONE_AGREEMENT, THREE_NOTICE].sort(),
    );
    expect(read.counts).toMatchObject({ fetched: 2, scanned: 1, unreadable: 0, noDocument: 0 });
    expect(read.faults).toEqual([]);
    // The listing and the two action pages read are the next run's checks.
    expect(read.listings.map((check) => check.url)).toEqual([
      NY_ENFORCEMENT_URL,
      ONE_PAGE,
      THREE_PAGE,
    ]);
  });

  it("an action's page is not read when the caller declines its text", async () => {
    const { read, asked } = await run(undefined, { readText: () => false });
    expect(asked()).toEqual([NY_ENFORCEMENT_URL]);
    expect(read.counts.textNotRead).toBe(2);
    expect(read.documents.every((d) => d.textSha256 === null)).toBe(true);
  });

  it('a second run reuses the texts it knows', async () => {
    const first = await run();
    const known = new Map<string, SeenDocument>(
      first.read.seen.map((seen) => [seen.documentUrl, seen]),
    );
    const fetcher = fakeFetcher(first.ctx.bucket, await answers());
    const ctx = fixtureContext({ bucket: first.ctx.bucket, fetcher, now: NOW });
    const second = await readNyEnforcement(ctx, { prior: first.read.listings, known });
    expect(second.changed).toBe(false);
    expect(second.counts.reused).toBe(2);
    expect(fetcher.requests.map((req) => req.url)).not.toContain(ONE_AGREEMENT);
    expect(second.documents).toEqual(first.read.documents);
  });

  it('a refusal returns nothing with the fault', async () => {
    const table = await answers();
    table[ONE_AGREEMENT] = { kind: 'challenge', status: 403 };
    const { read } = await run(table);
    expect(read.documents).toEqual([]);
    expect(read.faults).toEqual(['refused']);
  });

  it('a page with no actions table is a changed layout, not an empty list', async () => {
    const table = await answers();
    table[NY_ENFORCEMENT_URL] = {
      body: '<html><body><p>Moved</p></body></html>',
      contentType: 'text/html',
    };
    const { read } = await run(table);
    expect(read.documents).toEqual([]);
    expect(read.faults).toEqual(['layout_changed:ny-ethics-enforcement']);
  });
});

describe('readNyStatements', () => {
  it('each listing item gives a statement link with its year, title and page', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, await answers()), now: NOW });
    const read = await readNyStatements(ctx);
    expect(read.statements).toEqual([
      {
        publisher: 'ny-ethics-fds',
        kind: 'statement_of_economic_interest',
        documentId: '1001',
        filerName: 'Fixture Member Five',
        title: '2025 Financial Disclosure Statement',
        year: 2025,
        filedOn: null,
        documentUrl: 'https://ethics.ny.gov/2025-governor-fixture-member-five',
        sourceUrl: NY_STATEMENTS_URL,
      },
      expect.objectContaining({ documentId: '1002', filerName: 'Fixture Member Six', year: 2025 }),
      expect.objectContaining({
        documentId: '1003',
        filerName: 'Fixture Member Seven Jr.',
        year: 2024,
        sourceUrl: STATEMENTS_2,
      }),
    ]);
    // An item with no id is skipped and counted.
    expect(read.counts).toEqual({ pages: 2, statements: 3, statementsSkipped: 1 });
    expect(read.faults).toEqual([]);
  });

  it('the change test reads the first page only', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, await answers());
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await NY_READERS.statements.read(ctx, { changeTest: true });
    expect(fetcher.requests.map((req) => req.url)).toEqual([NY_STATEMENTS_URL]);
    expect(read.changed).toBe(true);
    expect(read.faults).toEqual([]);
  });
});

describe('no output holds an address', () => {
  it('neither the orders nor the statements carry an address, an amount, an agency or an allegation', async () => {
    const { ctx, read } = await run();
    const statements = await readNyStatements(ctx);
    const out = JSON.stringify([read.documents, statements.statements]);
    for (const word of [
      '540 Fixture Avenue',
      'Testville',
      '00000',
      '$5,000',
      '5,000',
      'Fixture penalty',
      'NYS Assembly',
      'Fixture Agency',
      'POL §',
      'Code of Ethics',
      'Governor',
      'Senate',
    ]) {
      expect(out).not.toContain(word);
    }
  });
});

describe('nyName', () => {
  it('reads the names the listings print as given names then family name', () => {
    expect(nyName('Former Assemblymember Fixture Member Two')).toBe('Fixture Member Two');
    expect(nyName('Assembly Member Fixture Member One')).toBe('Fixture Member One');
    expect(nyName('Former Senator Fixture Member')).toBe('Fixture Member');
    expect(nyName('Seven, Jr., Fixture Member FDS (2024)')).toBe('Fixture Member Seven Jr.');
    expect(nyName('2025 Lieutenant Governor Fixture Member Five')).toBe('Fixture Member Five');
    expect(nyName('Fixture Lobbying LLC')).toBe('Fixture Lobbying LLC');
  });
});
