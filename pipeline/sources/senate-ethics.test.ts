import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { namesIn, storedText, urlPathId } from './house-ethics.ts';
import {
  SENATOR_PATTERN,
  checkSenateEthics,
  letterPdfUrl,
  parseLettersListing,
  readSenateEthics,
} from './senate-ethics.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'senate-ethics');
const NOW = new Date('2026-12-09T12:00:00.000Z');
const HTML = 'text/html; charset=UTF-8';

const LETTERS = 'https://www.ethics.senate.gov/category/letters-to-members/';
const ONE_POST =
  'https://www.ethics.senate.gov/2026/11/10/zz-senator-fixture-member-one-public-letter-of-admonition/';
const ONE_PDF =
  'https://www.ethics.senate.gov/wp-content/uploads/2026/11/zz-senator-fixture-member-one-public-letter-of-admonition.pdf';
const TWO_POST =
  'https://www.ethics.senate.gov/2026/03/23/zz-senator-fixture-member-two-letter-dismissing-complaint/';

const LETTER_LINES = [
  'The Honorable Fixture Member One',
  'United States Senate',
  'Dear Senator Fixture Member One:',
  'The Select Committee on Ethics has completed its inquiry into the matter described below.',
  'The Committee hereby issues this Public Letter of Admonition to Senator Fixture Member One.',
];

async function made(n: number): Promise<string> {
  return readFile(join(DIR, `zz-fixture-senate-ethics-${String(n)}.html`), 'utf8');
}

/** A made-up letter as a one-page PDF with a text layer. */
async function letterPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  LETTER_LINES.forEach((line, i) => {
    page.drawText(line, { x: 50, y: 740 - i * 18, size: 11, font });
  });
  return doc.save();
}

async function answers(): Promise<Record<string, FakeAnswer>> {
  return {
    [LETTERS]: { body: await made(1), contentType: HTML },
    [ONE_POST]: { body: await made(2), contentType: HTML },
    [ONE_PDF]: { body: await letterPdf(), contentType: 'application/pdf' },
    [TWO_POST]: { body: await made(3), contentType: HTML },
  };
}

async function run(table?: Record<string, FakeAnswer>) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table ?? (await answers()));
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  return { ctx, fetcher, read: await readSenateEthics(ctx) };
}

describe('readSenateEthics', () => {
  it('a public letter naming a Senator is listed', async () => {
    const { ctx, read } = await run();
    expect(read.faults).toEqual([]);
    const one = read.documents.find((doc) => doc.documentUrl === ONE_PDF);
    expect(one).toMatchObject({
      publisher: 'senate-ethics',
      documentId: urlPathId(ONE_PDF),
      kind: 'public_letter',
      title: 'Senator Fixture Member One – Public Letter of Admonition',
      publishedOn: '2026-11-10',
      sourceUrl: LETTERS,
      disposition: null,
      namedPersons: ['Fixture Member One'],
    });
    // The text is the letter's, not the post's: the PDF the post's own content links.
    const text = await storedText(ctx, one?.textSha256 ?? '');
    expect(text).toContain(
      'issues this Public Letter of Admonition to Senator Fixture Member One.',
    );
  });

  it('a post that links no letter is the document itself', async () => {
    const { ctx, read } = await run();
    const two = read.documents.find((doc) => doc.documentUrl === TWO_POST);
    expect(two?.title).toBe('Senator Fixture Member Two – Letter Dismissing Complaint');
    expect(two?.publishedOn).toBe('2026-03-23');
    expect(two?.namedPersons).toEqual(['Fixture Member Two']);
    expect(await storedText(ctx, two?.textSha256 ?? '')).toContain(
      'has dismissed the complaint filed against Senator Fixture Member Two.',
    );
    expect(read.documents).toHaveLength(2);
  });

  it('a refusal returns nothing with the fault', async () => {
    const challenged = await run({ [LETTERS]: { kind: 'challenge', status: 403 } });
    expect(challenged.read.documents).toEqual([]);
    expect(challenged.read.faults).toEqual(['refused']);
    const table = await answers();
    table[ONE_PDF] = { kind: 'disallowed', reason: 'blocked_host' };
    const blocked = await run(table);
    expect(blocked.read.documents).toEqual([]);
    expect(blocked.read.faults).toEqual(['refused']);
  });

  it('a second run with the same listing finds no change', async () => {
    const first = await run();
    const fetcher = fakeFetcher(first.ctx.bucket, await answers());
    const ctx = fixtureContext({ bucket: first.ctx.bucket, fetcher, now: NOW });
    const check = await checkSenateEthics(ctx, first.read.listings);
    expect(check).toMatchObject({ changed: false, faults: [] });
    expect(fetcher.requests.map((req) => req.url)).toEqual([LETTERS]);
  });
});

describe('the published letters listing (saved copy)', () => {
  it('parses into dated letters naming Senators, with the next page', async () => {
    const html = Buffer.from(
      (await readSavedSample(join(DIR, 'letters-to-members.html'))).bytes,
    ).toString('utf8');
    const parsed = parseLettersListing(html, LETTERS);
    expect(parsed.next).toBe('https://www.ethics.senate.gov/category/letters-to-members/page/2/');
    expect(parsed.entries).toHaveLength(10);
    expect(parsed.entries[0]).toEqual({
      title: 'Senator James C. Justice – Public Letter of Admonition',
      url: 'https://www.ethics.senate.gov/2026/11/10/senator-james-c-justice-public-letter-of-admonition-c0dc2584/',
      date: '2026-11-10',
    });
    expect(namesIn(parsed.entries[0]?.title ?? '', SENATOR_PATTERN)).toEqual(['James C. Justice']);
    for (const entry of parsed.entries) {
      expect(namesIn(entry.title, SENATOR_PATTERN)).toHaveLength(1);
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("finds the letter in the post's content, not the menu's documents", async () => {
    expect(letterPdfUrl(await made(2), ONE_POST)).toBe(ONE_PDF);
    expect(letterPdfUrl(await made(3), TWO_POST)).toBeNull();
  });
});
