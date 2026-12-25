import { gunzipSync } from 'node:zlib';
import { estimateExtractionTokens } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { COUNTY_KEY, CRAWL_NOW } from '../__fixtures__/s06/zz-crawl.ts';
import { fixturePdf } from '../__fixtures__/s06/zz-pdf.ts';
import { writeFindings } from '../extract/findings-file.ts';
import { fixtureFindingsFile } from '../extract/queue.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { fixtureContext, quietLog } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { cacheRaw } from './discover.fixtures.ts';
import { textSha256 } from './text-store.ts';
import type { KeptPage } from './units.ts';
import { maxChunkChars, pageText, unitsForPage } from './units.ts';

const URL_HTML = 'https://www.fixturecounty.test/clerk/salaries';
const URL_PDF = 'https://www.fixturecounty.test/docs/notice.pdf';

function kept(rawSha256: string, extra: Partial<KeptPage> = {}): KeptPage {
  return {
    url: URL_HTML,
    state: 'ZZ',
    jurisdictionKey: COUNTY_KEY,
    pageKind: 'site',
    kind: 'html',
    rawSha256,
    refs: [
      {
        ref: 'o1',
        kind: 'office',
        key: 'zz-fixture-county-sheriff',
        label: 'Fixture County Sheriff, Fixture County, 1 seat',
      },
    ],
    fields: ['pay_amount', 'pay_period', 'pay_annual'],
    urgencyDays: 29,
    population: 90_000,
    ...extra,
  };
}

const PAGE = `<html><head><title>Salaries</title><script>var nonce = 1;</script></head><body>
<nav>Home | Departments</nav>
<main><h1>Elected officials</h1><p>The Sheriff receives an annual salary of $98,500.</p></main>
<footer>Fixture County</footer></body></html>`;

function setup() {
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: CRAWL_NOW, log: quietLog() });
  return { bucket, ctx };
}

describe('text units', () => {
  it('a new unit is queued with the page’s refs', async () => {
    const { bucket, ctx } = setup();
    const page = kept(await cacheRaw(bucket, PAGE, 'html'));
    const text = await pageText(bucket, page);
    expect(text).toEqual({
      kind: 'text',
      text: 'Elected officials\nThe Sheriff receives an annual salary of $98,500.',
      textSha256: textSha256(
        'Elected officials\nThe Sheriff receives an annual salary of $98,500.',
      ),
    });
    const result = await unitsForPage(ctx, page, text);
    expect(result.rechecked).toBe(0);
    expect(result.units).toHaveLength(1);
    expect(result.entries).toHaveLength(1);
    const [entry] = result.entries;
    expect(entry).toMatchObject({
      pass: 'A',
      url: URL_HTML,
      state: 'ZZ',
      jurisdiction_keys: [COUNTY_KEY],
      refs: page.refs,
      fields: page.fields,
      urgency_days: 29,
      population: 90_000,
      enqueued_at: CRAWL_NOW.toISOString(),
      content: 'text',
    });
    expect(entry?.est_input_tokens).toBe(
      estimateExtractionTokens({
        url: URL_HTML,
        state: 'ZZ',
        retrievedOn: '2026-06-01',
        content: { kind: 'text', text: text.kind === 'text' ? text.text : '' },
        refs: page.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
        fields: page.fields,
      }),
    );
    // The page text and the unit's text are stored; this exact string is what is sent.
    const stored = await bucket.getBytes(bucketKeys.textCache(entry?.text_sha256 ?? ''));
    expect(gunzipSync(stored ?? new Uint8Array()).toString('utf8')).toContain('$98,500');
  });

  it('a unit with pass A findings is not queued and counts as rechecked', async () => {
    const { bucket, ctx } = setup();
    const page = kept(await cacheRaw(bucket, PAGE, 'html'));
    const text = await pageText(bucket, page);
    const first = await unitsForPage(ctx, page, text);
    const entry = first.entries[0];
    if (entry === undefined) throw new Error('no entry');
    await writeFindings(bucket, fixtureFindingsFile(entry));
    const second = await unitsForPage(ctx, page, text);
    expect(second.entries).toEqual([]);
    expect(second.rechecked).toBe(1);
    expect(second.units).toEqual(first.units);
  });

  it('a native PDF is one unit keyed by its raw hash with content pdf', async () => {
    const { bucket, ctx } = setup();
    const raw = await cacheRaw(bucket, fixturePdf(['', '', '']), 'pdf');
    const page = kept(raw, { url: URL_PDF, kind: 'pdf', pageKind: 'notice' });
    const text = await pageText(bucket, page);
    expect(text).toEqual({ kind: 'pdf_native', pages: 3, rawSha256: raw });
    const result = await unitsForPage(ctx, page, text);
    expect(result.units).toEqual([
      {
        unit_sha256: raw,
        page_text_sha256: raw,
        url: URL_PDF,
        jurisdiction_key: COUNTY_KEY,
        page_kind: 'notice',
        content: 'pdf',
        part: 1,
        parts: 1,
      },
    ]);
    expect(result.entries.map((e) => [e.text_sha256, e.content])).toEqual([[raw, 'pdf']]);
    // Nine pages with no text layer are skipped.
    const long = await cacheRaw(bucket, fixturePdf(Array.from({ length: 9 }, () => '')), 'pdf');
    expect(await pageText(bucket, kept(long, { kind: 'pdf' }))).toEqual({
      kind: 'skip',
      reason: 'scanned_too_long',
    });
    // A mixed 12-page PDF with 1 text cover (2,100 chars) and 11 blank scanned pages is caught
    // per-page instead of passing on its >174 chars/page file average.
    const coverText = Array.from({ length: 35 }, () => 'A'.repeat(60)).join('\n');
    const mixedLong = await cacheRaw(
      bucket,
      fixturePdf([coverText, ...Array.from({ length: 11 }, () => '')]),
      'pdf',
    );
    expect(await pageText(bucket, kept(mixedLong, { kind: 'pdf' }))).toEqual({
      kind: 'skip',
      reason: 'scanned_too_long',
    });
    // A mixed 3-page PDF with 1 text cover and 2 scanned pages routes as native PDF.
    const shortCover = Array.from({ length: 10 }, () => 'A'.repeat(60)).join('\n');
    const mixedShort = await cacheRaw(bucket, fixturePdf([shortCover, '', '']), 'pdf');
    expect(await pageText(bucket, kept(mixedShort, { kind: 'pdf' }))).toEqual({
      kind: 'pdf_native',
      pages: 3,
      rawSha256: mixedShort,
    });
    const broken = await cacheRaw(bucket, 'not a pdf at all', 'pdf');
    expect(await pageText(bucket, kept(broken, { kind: 'pdf' }))).toEqual({
      kind: 'skip',
      reason: 'pdf_unreadable',
    });
  });

  it('chunks are stored and each becomes a unit and an entry', async () => {
    const { bucket, ctx } = setup();
    const page = kept('b'.repeat(64));
    const maxChars = maxChunkChars(ctx, page);
    // Four lines each a little over a third of the allowance: two lines a chunk.
    const line = 'The clerk files the notice. '
      .repeat(Math.ceil(maxChars / 3 / 28))
      .slice(0, Math.floor(maxChars / 3) + 10);
    const full = [
      line,
      line.replace('clerk', 'board'),
      line.replace('clerk', 'mayor'),
      line.replace('clerk', 'judge'),
    ].join('\n');
    const text = { kind: 'text' as const, text: full, textSha256: textSha256(full) };
    const result = await unitsForPage(ctx, page, text);
    expect(result.units.length).toBeGreaterThan(1);
    expect(result.units.map((u) => [u.part, u.parts])).toEqual(
      result.units.map((_, i) => [i + 1, result.units.length]),
    );
    expect(result.entries.map((e) => e.text_sha256)).toEqual(
      result.units.map((u) => u.unit_sha256),
    );
    for (const unit of result.units) {
      expect(unit.page_text_sha256).toBe(textSha256(full));
      expect(await bucket.head(bucketKeys.textCache(unit.unit_sha256))).not.toBeNull();
    }
    for (const entry of result.entries) {
      expect(entry.est_input_tokens).toBeLessThanOrEqual(55_000);
    }
  });

  it('a page whose window keeps nothing gives no unit', async () => {
    const { ctx } = setup();
    const pdfText = Array.from(
      { length: 25 },
      (_, i) => `Page ${String(i)} of the annual report.`,
    ).join('\f');
    const result = await unitsForPage(ctx, kept('c'.repeat(64), { kind: 'pdf' }), {
      kind: 'text',
      text: pdfText,
      textSha256: textSha256(pdfText),
    });
    expect(result).toEqual({ units: [], entries: [], rechecked: 0, windowEmpty: true });
  });
});
