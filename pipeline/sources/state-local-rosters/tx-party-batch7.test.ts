import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context } from '../../__fixtures__/s09/zz-s09.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SOURCE_IDS,
  TX_DENTON_DEMOCRATIC_CHAIRS,
  TX_WILLIAMSON_DEMOCRATIC_CHAIRS,
  dentonDemCsvUrlFromHtml,
  parseDentonDemCsv,
  parseWilliamsonDemHtml,
  readTxDentonDemocraticChairs,
  readTxWilliamsonDemocraticChairs,
} from './tx-party-batch7.ts';

const DENTON_SHEET =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vR9CM74EYRLzycQVZUhXrXBxo8QY3B-h9BsNpIxxiZueIAngEV0QT3jqqc71MVjoOQIFMTI-UFxw_QJ/';

function refusedStreamFetcher(): Fetcher {
  return {
    fetch: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    download: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
  };
}

function buildWilliamsonHtml(extra = ''): string {
  const rows: string[] = [];
  rows.push(
    '<tr><td>Pct. 0116</td><td><a href="mailto:chair@example.org">Jordan Example</a></td></tr>',
  );
  rows.push('<tr><td>Pct. 0117</td><td>Morgan Sample (512) 555-0199</td></tr>');
  rows.push('<tr><td>Pct. 0118</td><td>Vacant</td></tr>');
  for (let i = 200; i < 252; i++) {
    rows.push(`<tr><td>Pct. 0${String(i)}</td><td>Vacant</td></tr>`);
  }
  return `<!doctype html><html><head><title>Precinct Chairs and Officers | Williamson County Democratic Party</title></head><body>
    <table><tbody>${rows.join('')}</tbody></table>
    ${extra}
  </body></html>`;
}

describe('Texas Democratic Precinct Chairs batch7', () => {
  it('exports both Texas Democratic source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      TX_DENTON_DEMOCRATIC_CHAIRS.key,
      TX_WILLIAMSON_DEMOCRATIC_CHAIRS.key,
    ]);
  });

  it('extracts published Google Sheets CSV URL from Denton HTML', () => {
    const html = `<iframe src="${DENTON_SHEET}pubhtml?widget=true"></iframe>`;
    expect(dentonDemCsvUrlFromHtml(html)).toBe(`${DENTON_SHEET}pub?gid=0&single=true&output=csv`);
    expect(dentonDemCsvUrlFromHtml('<iframe src="https://example.org/other"></iframe>')).toBeNull();
  });

  it('parses Denton Democratic CSV, validates precinct keys, and skips vacancies/PII', () => {
    const csv = [
      'HD,Precinct,First,Last,Email,Phone',
      '64,1001,Jordan,Example,jordan@example.org,940-555-0100',
      '64,1003,Morgan,Sample,morgan@example.org,940-555-0101',
      '64,1005,Vacant,,,',
      '64,INVALID,Avery,Fixture,avery@example.org,940-555-0102',
    ].join('\n');
    const read = parseDentonDemCsv(csv, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['1001', 'Jordan Example'],
      ['1003', 'Morgan Sample'],
    ]);
    expect(read.counts.droppedContact).toBe(0);
    for (const r of read.rows) {
      expect(r.quote).not.toMatch(/@|555-/u);
      expect(looksPersonal(r.quote)).toBe(false);
    }
  });

  it('parses Williamson Democratic HTML tables, drops mailto/phone, keeps explicit Vacant rows with dated quotes, and refuses unexpected Terms', () => {
    const read = parseWilliamsonDemHtml(buildWilliamsonHtml(), '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    const filled = read.rows.filter((r) => r.holder !== null);
    const vacant = read.rows.filter((r) => r.holder === null && r.role === 'Vacant');
    expect(filled.map((r) => [r.seat, r.holder?.full])).toEqual([['0116', 'Jordan Example']]);
    expect(vacant).toHaveLength(53);
    expect(vacant[0]).toMatchObject({
      seat: '0118',
      holder: null,
      role: 'Vacant',
      quote:
        'Precinct Chairs - Williamson County Democratic Party … Precinct 0118 … Vacant … 2026-12-23',
    });
    expect(read.counts.holders).toBe(1);
    expect(read.counts.droppedContact).toBe(0);
    for (const r of read.rows) {
      expect(looksPersonal(r.quote)).toBe(false);
    }

    const refused = parseWilliamsonDemHtml(
      buildWilliamsonHtml('<a href="/terms-of-service">Terms of Service</a>'),
      '2026-12-23',
    );
    expect(refused.kind).toBe('refused');
  });

  it('fails closed on HTTP 403 without writing to bucket', async () => {
    const bucket = createMemoryBucket();
    const ctx = s09Context(bucket, refusedStreamFetcher(), { now: '2026-12-23T03:00:00.000Z' });
    expect((await readTxDentonDemocraticChairs(ctx)).kind).toBe('refused');
    expect((await readTxWilliamsonDemocraticChairs(ctx)).kind).toBe('refused');
    expect(bucket.keys()).toEqual([]);
  });
});
