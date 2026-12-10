import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { textSha256 } from '../crawlers/text-store.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  checkHouseEthics,
  houseEthicsKind,
  listingDate,
  listingTitle,
  namesIn,
  HOUSE_MEMBER_PATTERN,
  parseCommitteeListing,
  parseConductListing,
  readHouseEthics,
  storedText,
  urlPathId,
} from './house-ethics.ts';
import type { EthicsDocument, SeenDocument } from './house-ethics.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'house-ethics');
const NOW = new Date('2026-12-09T12:00:00.000Z');
const HTML = 'text/html; charset=UTF-8';

const PRESS = 'https://ethics.house.gov/press-releases/';
const PRESS_2 = 'https://ethics.house.gov/press-releases/page/2/';
const REPORTS = 'https://ethics.house.gov/category/committee-reports/';
const CONDUCT = 'https://conduct.house.gov/reports/investigations';
const ONE = 'https://ethics.house.gov/press-releases/zz-statement-regarding-fixture-member-one/';
const TWO = 'https://ethics.house.gov/press-releases/zz-statement-of-the-committee/';
const RULES = 'https://ethics.house.gov/press-releases/zz-statement-on-the-fixture-rules/';
const THREE =
  'https://ethics.house.gov/committee-reports/zz-in-the-matter-of-allegations-relating-to-fixture-member-three/';
const ACTIVITIES =
  'https://ethics.house.gov/committee-reports/zz-activities-of-the-committee-for-the-fixture-congress/';
const FOUR =
  'https://conduct.house.gov/reports/investigations/zz-occ-referral-regarding-rep-fixture-member-four';
const FIVE =
  'https://conduct.house.gov/sites/default/files/zz-oce-report-regarding-rep-fixture-member-five.pdf';
const SIX = 'https://ethics.house.gov/press-releases/zz-statement-regarding-fixture-member-six/';

async function made(n: number): Promise<string> {
  return readFile(join(DIR, `zz-fixture-house-ethics-${String(n)}.html`), 'utf8');
}

async function saved(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

/** A one-page PDF with an image and no text layer: what a scanner writes. */
async function scannedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 50, y: 50, width: 400, height: 600, color: rgb(0.6, 0.6, 0.6) });
  return doc.save();
}

async function answers(): Promise<Record<string, FakeAnswer>> {
  const html = async (n: number): Promise<FakeAnswer> => ({
    body: await made(n),
    contentType: HTML,
  });
  return {
    [PRESS]: await html(1),
    [PRESS_2]: await html(2),
    [REPORTS]: await html(3),
    [CONDUCT]: await html(4),
    [ONE]: await html(5),
    [TWO]: await html(6),
    [RULES]: await html(7),
    [THREE]: await html(8),
    [ACTIVITIES]: await html(9),
    [FOUR]: await html(10),
    [FIVE]: { body: await scannedPdf(), contentType: 'application/pdf' },
    [SIX]: await html(11),
  };
}

async function run(table?: Record<string, FakeAnswer>) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table ?? (await answers()));
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  return { ctx, fetcher, read: await readHouseEthics(ctx) };
}

function byUrl(documents: readonly EthicsDocument[], url: string): EthicsDocument | undefined {
  return documents.find((doc) => doc.documentUrl === url);
}

describe('readHouseEthics', () => {
  it('a statement naming a Representative is listed as committee_statement with its title and date', async () => {
    const { ctx, read } = await run();
    const doc = byUrl(read.documents, ONE);
    const text = extractHtmlText(await made(5));
    expect(doc).toEqual({
      publisher: 'house-ethics',
      documentId: urlPathId(ONE),
      kind: 'committee_statement',
      title:
        'Statement of the Chairman and Ranking Member of the Committee on Ethics Regarding Representative Fixture Member One',
      publishedOn: '2026-11-23',
      documentUrl: ONE,
      sourceUrl: PRESS,
      textSha256: textSha256(text),
      disposition: null,
      namedPersons: ['Fixture Member One'],
    });
    expect(doc?.documentId).toMatch(/^[0-9a-f]{40}$/);
    // The text the documents stage grounds its quote in is stored by its hash.
    expect(await storedText(ctx, doc?.textSha256 ?? '')).toBe(text);
    expect(text).toContain(
      'the Committee released the attached Report regarding allegations relating to Representative Fixture Member One.',
    );
  });

  it('an Office of Congressional Conduct report is conduct_referral', async () => {
    const { read } = await run();
    const doc = byUrl(read.documents, FOUR);
    expect(doc?.kind).toBe('conduct_referral');
    expect(doc?.title).toBe('OCC Referral Regarding Rep. Fixture Member Four');
    expect(doc?.publishedOn).toBe('2026-11-09');
    expect(doc?.sourceUrl).toBe(CONDUCT);
    expect(doc?.namedPersons).toEqual(['Fixture Member Four']);
  });

  it('a report of the Committee is committee_report', async () => {
    const { read } = await run();
    const doc = byUrl(read.documents, THREE);
    expect(doc?.kind).toBe('committee_report');
    expect(doc?.sourceUrl).toBe(REPORTS);
    expect(doc?.namedPersons).toEqual(['Fixture Member Three']);
  });

  it('an entry naming no Member is skipped', async () => {
    const { read } = await run();
    expect(byUrl(read.documents, RULES)).toBeUndefined();
    expect(byUrl(read.documents, ACTIVITIES)).toBeUndefined();
    expect(read.counts.noMember).toBe(2);
    // Its text was read, so a later run need not fetch it again.
    expect(read.seen.map((seen) => seen.entryUrl)).toContain(RULES);
  });

  it('a scanned PDF is skipped and counted', async () => {
    const { read } = await run();
    expect(byUrl(read.documents, FIVE)).toBeUndefined();
    expect(read.counts.scanned).toBe(1);
    expect(read.seen.map((seen) => seen.entryUrl)).not.toContain(FIVE);
  });

  it('a statement whose title names nobody is listed by the member its first 2,000 characters name', async () => {
    const { read } = await run();
    const doc = byUrl(read.documents, TWO);
    expect(doc?.title).toBe('Statement of the Committee on Ethics');
    expect(doc?.kind).toBe('committee_statement');
    expect(doc?.namedPersons).toEqual(['Fixture Member Two']);
  });

  it('a listing is walked through its next link', async () => {
    const { read } = await run();
    const doc = byUrl(read.documents, SIX);
    expect(doc?.namedPersons).toEqual(['Fixture Member Six']);
    expect(doc?.publishedOn).toBe('2026-08-17');
    expect(read.listings.map((check) => check.url)).toEqual([PRESS, PRESS_2, REPORTS, CONDUCT]);
    expect(read.counts).toMatchObject({
      listingPages: 4,
      entries: 8,
      fetched: 7,
      reused: 0,
      unreadable: 0,
    });
    expect(read.documents).toHaveLength(5);
    expect(read.changed).toBe(true);
    expect(read.faults).toEqual([]);
  });

  it('a refusal returns nothing with the fault', async () => {
    const table = await answers();
    table[CONDUCT] = { kind: 'challenge', status: 403 };
    const { read } = await run(table);
    expect(read.documents).toEqual([]);
    expect(read.faults[0]).toBe('refused');
  });

  it('a document that answers an error is skipped and counted with a fault', async () => {
    const table = await answers();
    table[THREE] = { kind: 'error', status: 404, reason: 'http_status' };
    const { read } = await run(table);
    expect(byUrl(read.documents, THREE)).toBeUndefined();
    expect(read.counts.unreadable).toBe(1);
    expect(read.faults).toContain('documents_unreadable');
    expect(read.documents).toHaveLength(4);
  });

  it('a listing page that lists nothing is a changed layout', async () => {
    const table = await answers();
    table[REPORTS] = {
      body: '<html><body><main><p>Moved</p></main></body></html>',
      contentType: HTML,
    };
    const { read } = await run(table);
    expect(read.faults).toContain('layout_changed:committee-reports');
    expect(byUrl(read.documents, THREE)).toBeUndefined();
  });

  it('a second run reuses the texts it knows and finds no change', async () => {
    const first = await run();
    const known = new Map<string, SeenDocument>(
      first.read.seen.map((seen) => [seen.entryUrl, seen]),
    );
    const fetcher = fakeFetcher(first.ctx.bucket, await answers());
    const ctx = fixtureContext({ bucket: first.ctx.bucket, fetcher, now: NOW });
    const second = await readHouseEthics(ctx, { prior: first.read.listings, known });
    expect(second.changed).toBe(false);
    expect(second.documents).toEqual(first.read.documents);
    // Only the listings and the scan (which has no text to keep) are requested again.
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      PRESS,
      PRESS_2,
      REPORTS,
      CONDUCT,
      FIVE,
    ]);
    expect(second.counts.reused).toBe(7);
  });

  it('no output holds a field beyond the shape', async () => {
    const { read } = await run();
    for (const doc of read.documents) {
      expect(Object.keys(doc).sort()).toEqual(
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
    }
  });
});

describe('checkHouseEthics', () => {
  it('reads only the first page of each listing and reports a changed one', async () => {
    const first = await run();
    const table = await answers();
    table[CONDUCT] = {
      body: (await made(4)).replace('Fixture Member Four', 'Fixture Member Seven'),
      contentType: HTML,
    };
    const fetcher = fakeFetcher(first.ctx.bucket, table);
    const ctx = fixtureContext({ bucket: first.ctx.bucket, fetcher, now: NOW });
    const check = await checkHouseEthics(ctx, first.read.listings);
    expect(fetcher.requests.map((req) => req.url)).toEqual([PRESS, REPORTS, CONDUCT]);
    expect(check.changed).toBe(true);
    const unchanged = await checkHouseEthics(
      fixtureContext({
        bucket: first.ctx.bucket,
        fetcher: fakeFetcher(first.ctx.bucket, await answers()),
        now: NOW,
      }),
      first.read.listings,
    );
    expect(unchanged.changed).toBe(false);
    expect(unchanged.faults).toEqual([]);
  });
});

describe('the published listings (saved excerpts)', () => {
  it("the Committee's press releases parse into titled, dated entries with the next page", async () => {
    const parsed = parseCommitteeListing(await saved('press-releases-excerpt.html'), PRESS);
    expect(parsed.next).toBe('https://ethics.house.gov/press-releases/page/2/');
    expect(parsed.entries).toHaveLength(9);
    expect(parsed.entries[0]).toEqual({
      title:
        'Statement of the Chairman and Ranking Member of the Committee on Ethics Regarding Representative Lance Gooden',
      url: 'https://ethics.house.gov/press-releases/statement-of-the-chairman-and-ranking-member-of-the-committee-on-ethics-regarding-representative-lance-gooden-3/',
      date: '2026-12-04',
    });
    expect(namesIn(parsed.entries[0]?.title ?? '', HOUSE_MEMBER_PATTERN)).toEqual(['Lance Gooden']);
    const general = parsed.entries.filter(
      (entry) => namesIn(entry.title, HOUSE_MEMBER_PATTERN).length === 0,
    );
    expect(general.map((entry) => entry.title)).toContain('Statement of the Committee on Ethics');
  });

  it("the Committee's reports parse, and a matter's report is committee_report", async () => {
    const parsed = parseCommitteeListing(await saved('committee-reports-excerpt.html'), REPORTS);
    expect(parsed.next).toBe('https://ethics.house.gov/category/committee-reports/page/2/');
    const collins = parsed.entries.find((entry) => entry.title.endsWith('Mike Collins'));
    expect(collins).toEqual({
      title: 'In the Matter of Allegations Relating to Representative Mike Collins',
      url: 'https://ethics.house.gov/committee-reports/in-the-matter-of-allegations-relating-to-representative-mike-collins/',
      date: '2026-11-23',
    });
    expect(houseEthicsKind(collins?.title ?? '', 'committee_report')).toBe('committee_report');
  });

  it("the Office's investigations parse with their dates and paging", async () => {
    const parsed = parseConductListing(await saved('conduct-investigations-excerpt.html'), CONDUCT);
    expect(parsed.next).toBe('https://conduct.house.gov/reports/investigations?page=1');
    expect(parsed.entries).toHaveLength(9);
    expect(parsed.entries[0]).toEqual({
      title: 'OCC Referral Regarding Rep. Lance Gooden',
      url: 'https://conduct.house.gov/reports/investigations/occ-referral-regarding-rep-lance-gooden',
      date: '2026-11-09',
    });
    const predecessor = parsed.entries.find((entry) => entry.title.startsWith('OCE Report'));
    expect(predecessor?.title).toBe('OCE Report Regarding Rep. Sheila Cherfilus-McCormick');
    expect(houseEthicsKind(predecessor?.title ?? '', 'conduct_referral')).toBe('conduct_referral');
    expect(namesIn(predecessor?.title ?? '', HOUSE_MEMBER_PATTERN)).toEqual([
      'Sheila Cherfilus-McCormick',
    ]);
  });
});

describe('helpers', () => {
  it('reads the listing date forms', () => {
    expect(listingDate('Dec 04, 2026')).toBe('2026-12-04');
    expect(listingDate('November 9, 2026 ')).toBe('2026-11-09');
    expect(listingDate('On October 7th, 2025, the Office')).toBe('2025-10-07');
    expect(listingDate('Sept 31, 2026')).toBeNull();
    expect(listingDate('February 30, 2026')).toBeNull();
    expect(listingDate('no date')).toBeNull();
  });

  it('names a member once, without a possessive or a full stop', () => {
    expect(
      namesIn(
        "Representative Fixture Member One's statement. Rep. Fixture Member One. Resident Commissioner Fixture Member Two.",
        HOUSE_MEMBER_PATTERN,
      ),
    ).toEqual(['Fixture Member One', 'Fixture Member Two']);
    expect(
      namesIn('the United States House of Representatives regarding staff', HOUSE_MEMBER_PATTERN),
    ).toEqual([]);
  });

  it('a statement of the Committee is committee_statement wherever it is listed', () => {
    expect(houseEthicsKind('Statement of the Committee on Ethics', 'committee_report')).toBe(
      'committee_statement',
    );
    expect(
      houseEthicsKind('Office of Congressional Ethics Report and Findings', 'committee_statement'),
    ).toBe('conduct_referral');
  });

  it('cuts a title over 400 characters at a word boundary', () => {
    const title = listingTitle(`${'Fixture '.repeat(60)}End`);
    expect(title.length).toBeLessThanOrEqual(400);
    expect(title.endsWith('Fixture')).toBe(true);
  });
});
