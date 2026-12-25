import { describe, expect, it } from 'vitest';
import { loadEnv } from '../env.ts';
import { nyLawRequest } from '../lib/fetch/ny-openleg.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext, quietLog } from './__fixtures__/zz-fake-fetcher.ts';
import type { GroundedMark } from './ground.ts';
import { calendarSource } from './calendar-source.ts';
import { crossCheckNyLaws, nyOpenPdfUrl } from './ny-law.ts';

const now = new Date('2026-12-20T10:00:00.000Z');
const quote = 'The filing fee is $10.50 for a regular election.';
const url = 'https://legislation.nysenate.gov/pdf/laws/ELN6-158/';
const endpoint = nyLawRequest('ELN', '6-158').url;
const item = { path: 'a', node: { source_url: url, quote, citation: 'Fixture 6-158' } };
const control = {
  grounded: true,
  reason: 'grounded',
  checked_at: now.toISOString(),
  text_sha256: '1'.repeat(64),
} as const;
const result = {
  lawId: 'ELN',
  locationId: '6-158',
  docType: 'SECTION',
  activeDate: '2026-01-02',
  text: quote,
};
const page = { success: true, responseType: 'law-doc-info-detail', result };
function setup(data: unknown = page, enabled = true, status?: number) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, {
    [endpoint]:
      status === undefined
        ? { contentType: 'application/json', body: JSON.stringify(data) }
        : { kind: 'error', status, reason: 'http_status' },
  });
  const ctx = fixtureContext({ now, bucket, fetcher });
  const env = loadEnv(
    {
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'https://example.invalid',
      DATA_REGION: 'fixture',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      NY_OPENLEG_API_KEY: enabled ? 'test-only-credential' : '',
    },
    quietLog(),
  );
  const marks: Record<string, GroundedMark> = { a: { ...control } };
  return { ctx: { ...ctx, env }, fetcher, marks };
}
describe('NY Senate comparison', () => {
  it('restricts the printable alternative to exact current ELN and TWN section URLs', () => {
    const host = 'https://www.nysenate.gov/legislation/laws/';
    const old = host + 'ELN/6-158';
    expect(calendarSource('NY', old)).toBe(url);
    expect(calendarSource('NY', host + 'TWN/80')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/TWN80/',
    );
    expect(calendarSource('NJ', old)).toBe(old);
    for (const address of [
      old + '#fragment',
      old + '?year=2022',
      host + 'RPT/33',
      old + '/history',
      old.replace('www.', 'mirror.'),
    ])
      expect(calendarSource('NY', address)).toBe(address);
  });

  it('resolves www.nysenate.gov law citations to open public PDF URLs without an API key', () => {
    expect(nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/ELN/6-110')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/ELN6-110',
    );
    expect(nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/PBO/3')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/PBO3',
    );
    expect(nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/VIL/3-301')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/VIL3-301',
    );
    expect(nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/VIL/3-302')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/VIL3-302',
    );
    expect(nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/ELN/15-108')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/ELN15-108',
    );
    expect(nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/CNS/A9S1')).toBe(
      'https://legislation.nysenate.gov/pdf/laws/CNSA9S1',
    );
    expect(
      nyOpenPdfUrl('https://www.nysenate.gov/legislation/laws/ELN/6-110?year=2022'),
    ).toBeNull();
    expect(nyOpenPdfUrl('https://example.test/legislation/laws/ELN/6-110')).toBeNull();
  });
  it('reads a section once, holds conflicting marks and cannot promote a missing public source', async () => {
    const { ctx, fetcher, marks } = setup();
    marks.b = { ...control };
    const second = { path: 'b', node: { ...item.node, quote: quote.replace('10.50', '10.51') } };
    const checks = await crossCheckNyLaws(
      ctx,
      'NY',
      [item, second, { ...item, path: 'missing' }],
      marks,
    );
    expect(fetcher.requests.map((r) => r.url)).toEqual([endpoint]);
    expect(checks.map((r) => r.result)).toEqual(['agrees', 'differs', 'agrees']);
    expect(checks[0]?.active_on).toBe('2026-01-02');
    expect(checks[0]?.response_sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(marks.a).toEqual(control);
    expect(marks.b.grounded).toBe(false);
    expect(marks.missing).toBeUndefined();
    expect(JSON.stringify(checks)).not.toContain(quote);
  });
  it.each(['\\n', '\\r\\n', '\n', '\r\n'])(
    'compares a printed line across a Senate line break %j and keeps public proof',
    async (wrap) => {
      const text = quote.replaceAll(' ', wrap);
      const { ctx, marks } = setup({ ...page, result: { ...result, text } });
      const [entry] = await crossCheckNyLaws(ctx, 'NY', [item], marks);
      expect(entry?.result).toBe('agrees');
      expect(marks.a).toEqual(control);
    },
  );
  it.each([
    quote.replace(' fee', '\\\\nfee'),
    quote.replace(' fee', '\\tfee'),
    quote.replace('10.50', '10\\n50'),
    quote.replace('10.50', '1050'),
    quote.replace('regular', 'regular or special'),
  ])('keeps a real difference or unsupported escape on hold (%s)', async (text) => {
    const { ctx, marks } = setup({ ...page, result: { ...result, text } });
    const [entry] = await crossCheckNyLaws(ctx, 'NY', [item], marks);
    expect(entry?.result).toBe('differs');
    expect(marks.a?.grounded).toBe(false);
  });
  it('uses no API without a configured key and never contacts it for another state', async () => {
    for (const enabled of [false, true]) {
      const { ctx, fetcher, marks } = setup(page, enabled);
      expect(await crossCheckNyLaws(ctx, enabled ? 'NJ' : 'NY', [item], marks)).toEqual([]);
      expect(fetcher.requests).toHaveLength(0);
    }
  });
  it('rejects other sections, other laws, future versions, invalid dates and articles', async () => {
    for (const response of [
      { ...page, success: false },
      { ...page, responseType: 'law-tree' },
      ...[
        { lawId: 'EDN' },
        { locationId: '6-157' },
        { activeDate: '2026-02-31' },
        { activeDate: '2026-12-21' },
        { text: ' ' },
        { docType: 'ARTICLE' },
      ].map((p) => ({ ...page, result: { ...result, ...p } })),
    ]) {
      const { ctx, marks } = setup(response);
      expect((await crossCheckNyLaws(ctx, 'NY', [item], marks))[0]?.result).toBe('invalid');
      expect(marks.a).toEqual(control);
    }
  });
  it('stops on throttle or credential denial across distinct sections', async () => {
    for (const code of [401, 403, 429]) {
      const { ctx, marks, fetcher } = setup(page, true, code);
      const checks = await crossCheckNyLaws(
        ctx,
        'NY',
        [item, { path: 'b', node: { ...item.node, source_url: url.replace('158', '164') } }],
        marks,
      );
      expect(fetcher.requests).toHaveLength(1);
      expect(checks.map((r) => r.result)).toEqual(
        Array(2).fill(code === 429 ? 'limited' : 'denied'),
      );
      expect(marks.a).toEqual(control);
    }
  });
});
