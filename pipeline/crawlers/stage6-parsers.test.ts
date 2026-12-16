// Stage 6's parsers on saved pages (D-285): page cleaning, PDF text, windowing, change detection.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COUNTY_KEY, CRAWL_NOW } from '../__fixtures__/s06/zz-crawl.ts';
import { fixturePdf } from '../__fixtures__/s06/zz-pdf.ts';
import type { PageIndexRow, UnitRow } from '../extract/stage6-files.ts';
import type { QueueEntry } from '../extract/queue.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { cacheRaw, fetchedOk } from './discover.fixtures.ts';
import { extractLinks } from './discover.ts';
import { indexRow } from './page-index.ts';
import { extractHtmlText } from './text-html.ts';
import { extractPdfText } from './text-pdf.ts';
import { textSha256 } from './text-store.ts';
import { pageText, unitsForPage } from './units.ts';
import type { KeptPage } from './units.ts';
import { windowText } from './window.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 's06');

async function saved(name: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, name));
  return { bytes, url: meta.url };
}

async function savedText(name: string): Promise<string> {
  return new TextDecoder('utf-8').decode((await saved(name)).bytes);
}

const PAY_SENTENCE =
  "Beginning next year, the chairman's salary will be $138,283 and board members will receive $123,283.";

function kept(url: string, rawSha256: string, kind: 'html' | 'pdf'): KeptPage {
  return {
    url,
    state: 'VA',
    jurisdictionKey: COUNTY_KEY,
    pageKind: 'site',
    kind,
    rawSha256,
    refs: [
      {
        ref: 'o1',
        kind: 'office',
        key: 'zz-fixture-county-board-of-commissioners',
        label: 'Fixture County Board of Commissioners, Fixture County, 5 seats',
      },
    ],
    fields: ['pay_amount', 'pay_period', 'pay_annual'],
    urgencyDays: null,
    population: null,
  };
}

/** Every string inside a row, at any depth. */
function leaves(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(leaves);
  return [];
}

describe('stage 6 parsers', () => {
  it('page cleaning', async () => {
    const text = extractHtmlText(await savedText('pay-page.html'));
    expect(text).toContain(PAY_SENTENCE);
    // The global navigation's menu and the inline scripts are not part of the main text.
    const raw = await savedText('pay-page.html');
    expect(raw).toContain('Courts &amp; Legal');
    expect(raw).toContain('window.dataLayer');
    expect(text).not.toContain('Courts & Legal');
    expect(text).not.toContain('window.dataLayer');
  });

  it('links from county-home.html are resolved, same-domain and unique', async () => {
    const { bytes, url } = await saved('county-home.html');
    const links = extractLinks(new TextDecoder('utf-8').decode(bytes), url);
    expect(links).toHaveLength(238);
    expect(new Set(links.map((l) => l.url)).size).toBe(links.length);
    expect(links).toContainEqual({
      url: 'https://www.fairfaxcounty.gov/bosclerk/',
      anchor: 'Clerk Services',
    });
    expect(links).toContainEqual({
      url: 'https://www.fairfaxcounty.gov/news/newswire/',
      anchor: 'Daily Headlines',
    });
    expect(links).toContainEqual({
      url: 'https://www.fairfaxcounty.gov/topics/animals-and-pets',
      anchor: 'Animals & Pets',
    });
    for (const link of links) {
      expect(new URL(link.url).hostname.endsWith('fairfaxcounty.gov')).toBe(true);
      expect(link.url).not.toContain('#');
    }
  });

  it('PDF text with unpdf', async () => {
    const long = await extractPdfText((await saved('long-budget.pdf')).bytes);
    expect(long.hasTextLayer).toBe(true);
    expect(long.pages).toBe(36);
    expect(long.pages).toBeGreaterThan(20);
    // A PDF of at most 8 pages with no text layer is sent natively. No scanned government PDF
    // is saved yet, so a hand-built two-page PDF with no text stands in for it.
    const bucket = createMemoryBucket();
    const sha = await cacheRaw(bucket, fixturePdf(['', '']), 'pdf');
    const scanned = await pageText(
      bucket,
      kept('https://www.fixturecounty.test/notice.pdf', sha, 'pdf'),
    );
    expect(scanned).toEqual({ kind: 'pdf_native', pages: 2, rawSha256: sha });
  });

  it('keyword windowing', async () => {
    const long = await extractPdfText((await saved('long-budget.pdf')).bytes);
    const pages = long.text.split('\f');
    const windowed = windowText(long.text, 'pdf');
    expect(windowed.windowed).toBe(true);
    // The keyword rule matches pages 3 and 5 to 24 of the ordinance (benefits on page 3); with one
    // page on either side, pages 2 to 25 are kept and pages 1 and 26 to 36 are dropped.
    expect(windowed.text).toBe(pages.slice(1, 25).join('\f'));
    expect(windowed.text.split('\f')).toHaveLength(24);
  });

  it('change detection on normalised text', async () => {
    const raw = await savedText('pay-page.html');
    const base = textSha256(extractHtmlText(raw));
    const reindented = raw
      .replace(
        'window.dataLayer = window.dataLayer',
        'window.dataLayer = /* nonce 7f3a */ window.dataLayer',
      )
      .replaceAll('\n', '\n    ');
    expect(reindented).not.toBe(raw);
    expect(textSha256(extractHtmlText(reindented))).toBe(base);
    const changed = raw.replace('$123,283', '$124,283');
    expect(changed).not.toBe(raw);
    expect(textSha256(extractHtmlText(changed))).not.toBe(base);
  });

  it('a malformed page still gives its text', async () => {
    const text = extractHtmlText(await readFile(join(DIR, 'zz-malformed.fixture.html'), 'utf8'));
    expect(text).toContain('unclosed');
    expect(text.split(/\s+/)).toContain('a');
  });

  it('no street-address pattern in any output row', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: CRAWL_NOW });
    const rows: PageIndexRow[] = [];
    const units: UnitRow[] = [];
    const entries: QueueEntry[] = [];
    for (const [name, kind] of [
      ['pay-page.html', 'html'],
      ['calendar.html', 'html'],
      ['county-home.html', 'html'],
      ['long-budget.pdf', 'pdf'],
    ] as const) {
      const { bytes, url } = await saved(name);
      const sha = await cacheRaw(bucket, bytes, kind);
      const page = kept(url, sha, kind);
      const text = await pageText(bucket, page);
      const result = await unitsForPage(ctx, page, text);
      units.push(...result.units);
      entries.push(...result.entries);
      rows.push(
        indexRow(
          fetchedOk(url, sha, kind),
          undefined,
          COUNTY_KEY,
          result.units.length > 0,
          'keyword:1',
          text.kind === 'text' ? text.textSha256 : null,
          CRAWL_NOW,
        ),
      );
    }
    expect(units.length).toBeGreaterThanOrEqual(4);
    expect(entries.length).toBe(units.length);
    const strings = [...rows, ...units, ...entries].flatMap((row) => leaves(row));
    expect(strings.length).toBeGreaterThan(50);
    for (const s of strings) {
      expect(looksPersonal(s)).toBe(false);
    }
  });
});
