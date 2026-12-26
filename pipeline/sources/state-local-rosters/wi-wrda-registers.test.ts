import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  WI_COUNTIES,
  parseWrdaCountyPage,
  readWiWrdaRegisters,
  selectWrdaDailyBatch,
  wrdaCountyUrl,
} from './wi-wrda-registers.ts';

const ADAMS_HTML = `<!doctype html><html><body>
  <main>
    <h1>Adams County Register of Deeds</h1>
    <p>Register of Deeds: Jodi Helgeson</p>
    <p>Serving since: 2017</p>
    <p>Cell Phone: (608) 555-0192</p>
    <p>Office Phone: (608) 555-0100</p>
    <p>Email: jodi.private@example.com</p>
    <p>Address: 402 Main St, Friendship, WI 53934</p>
  </main>
</body></html>`;

const DANE_HTML = `<!doctype html><html><body>
  <main>
    <h2>Kristi Chlebowski, Register of Deeds</h2>
    <div>Serving since 2013</div>
    <a href="tel:6085550177">(608) 555-0177</a>
    <a href="mailto:rod@dane.example">rod@dane.example</a>
  </main>
</body></html>`;

describe('Wisconsin WRDA Register of Deeds county roster reader', () => {
  it('covers all 72 Wisconsin counties and splits daily batches to <=36 (strictly under the 60/day cap)', () => {
    expect(WI_COUNTIES).toHaveLength(72);
    expect(wrdaCountyUrl('Fond du Lac')).toBe(
      'https://wrdaonline.org/find-your-rod/fond-du-lac-county',
    );
    expect(wrdaCountyUrl('St. Croix')).toBe('https://wrdaonline.org/find-your-rod/st-croix-county');

    const day1 = selectWrdaDailyBatch('2026-12-24');
    const day2 = selectWrdaDailyBatch('2026-12-25');
    expect(day1.length).toBeLessThanOrEqual(36);
    expect(day2.length).toBeLessThanOrEqual(36);
    expect(new Set([...day1, ...day2]).size).toBe(72);
  });

  it('extracts Register of Deeds name and Serving since year while stripping private cell phones, emails, and addresses', () => {
    const adams = parseWrdaCountyPage(ADAMS_HTML, 'Adams', '2026-12-24');
    expect(adams.kind).toBe('ok');
    if (adams.kind !== 'ok') return;

    expect(adams.row.unit.name).toBe('Adams County');
    expect(adams.row.officeTitle).toBe('Register of Deeds');
    expect(adams.row.holder?.full).toBe('Jodi Helgeson');
    expect(adams.row.termStart).toBe('2017');
    expect(adams.row.quote).toBe(
      'Adams County | Register of Deeds | Jodi Helgeson (Serving since 2017)',
    );

    const dane = parseWrdaCountyPage(DANE_HTML, 'Dane', '2026-12-24');
    expect(dane.kind).toBe('ok');
    if (dane.kind === 'ok') {
      expect(dane.row.holder?.full).toBe('Kristi Chlebowski');
      expect(dane.row.termStart).toBe('2013');
    }

    const serialized = JSON.stringify([adams.row, dane.kind === 'ok' ? dane.row : null]);
    expect(serialized).not.toMatch(
      /555-0192|555-0100|555-0177|example\.com|dane\.example|402 Main|53934/iu,
    );
    expect(cleanRows([adams.row]).droppedContact).toBe(0);
    expect(rowCarriesContact(adams.row)).toBe(false);
  });

  it('refuses pages whose only name line contains personal contact data', () => {
    const piiOnlyHtml = `<html><body><p>Register of Deeds: cell@example.com</p></body></html>`;
    const res = parseWrdaCountyPage(piiOnlyHtml, 'Brown', '2026-12-24');
    expect(res.kind).toBe('format');
  });

  it('preserves last-good county rows across failed counties and off-batch counties with per-county hashes', async () => {
    const bucket = createMemoryBucket();
    const ctx1 = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [wrdaCountyUrl('Adams')]: { body: ADAMS_HTML, contentType: 'text/html' },
        [wrdaCountyUrl('Dane')]: { body: DANE_HTML, contentType: 'text/html' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });

    const first = await readWiWrdaRegisters(ctx1, { counties: ['Adams', 'Dane'] });
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.rows).toHaveLength(2);
    expect(first.hashesByCounty?.['Adams County']).toMatch(/^[0-9a-f]{64}$/u);

    const prevMap = Object.fromEntries(first.rows.map((r) => [r.unit.name, r]));

    // Second run: Dane fails with 503; last-good Dane row is preserved alongside fresh Adams row!
    const ctx2 = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [wrdaCountyUrl('Adams')]: { body: ADAMS_HTML, contentType: 'text/html' },
        [wrdaCountyUrl('Dane')]: { kind: 'error', status: 503, reason: 'http_status' },
      }),
      now: new Date('2026-12-25T12:00:00Z'),
    });
    const second = await readWiWrdaRegisters(ctx2, {
      counties: ['Adams', 'Dane'],
      previousRowsByCounty: prevMap,
    });
    expect(second.kind).toBe('ok');
    if (second.kind !== 'ok') return;
    expect(second.rows).toHaveLength(2);
    expect(second.preservedCounties).toEqual(['Dane County']);
  });
});
