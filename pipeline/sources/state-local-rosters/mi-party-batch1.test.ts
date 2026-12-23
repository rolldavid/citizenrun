import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context } from '../../__fixtures__/s09/zz-s09.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MI_CLINTON_DEMOCRATIC_DELEGATES,
  MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES,
  MI_WASHTENAW_DEMOCRATIC_DELEGATES,
  MI_WASHTENAW_REPUBLICAN_DELEGATES,
  SOURCE_IDS,
  clintonDelegateXlsxUrl,
  grandTraverseDelegatePdfUrl,
  parseClintonDelegateRows,
  parseGrandTraverseDelegatePages,
  parseWashtenawDelegatePages,
  readMiClintonDemocraticDelegates,
  readMiGrandTraverseDemocraticDelegates,
  readMiWashtenawDemocraticDelegates,
  readMiWashtenawRepublicanDelegates,
  washtenawDelegatePdfUrl,
} from './mi-party-batch1.ts';
import type { PdfItem } from './va.ts';

const item = (x: number, y: number, str: string): PdfItem => ({ x, y, width: str.length * 5, str });

const WASHTENAW_DEM_PDF =
  'https://content.civicplus.com/api/assets/mi-washtenawcounty/dem-2026.pdf';
const WASHTENAW_REP_PDF =
  'https://content.civicplus.com/api/assets/mi-washtenawcounty/rep-2026.pdf';
const CLINTON_XLSX =
  'https://www.clinton-county.org/DocumentCenter/View/9362/Democratic-Delegates-Elected-August-4-2026-elevated-and-at-Large';
const GT_PDF =
  'https://www.gtcountymi.gov/DocumentCenter/View/25755/Certificate-of-Democrat-Delegates-Elected-2026';

function refusedStreamFetcher(): Fetcher {
  return {
    fetch: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    download: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
  };
}

describe('Michigan 2026 Precinct Delegates batch1', () => {
  it('exports all four Michigan source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      MI_WASHTENAW_DEMOCRATIC_DELEGATES.key,
      MI_WASHTENAW_REPUBLICAN_DELEGATES.key,
      MI_CLINTON_DEMOCRATIC_DELEGATES.key,
      MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES.key,
    ]);
  });

  it('extracts official CivicPlus PDF and XLSX document URLs', () => {
    const wHtml = `<a href="${WASHTENAW_DEM_PDF}">Dem Precinct Delegates August 2026</a>
      <a href="${WASHTENAW_REP_PDF}">Rep Precinct Delegates August 2026</a>`;
    expect(washtenawDelegatePdfUrl(wHtml, 'democratic')).toBe(WASHTENAW_DEM_PDF);
    expect(washtenawDelegatePdfUrl(wHtml, 'republican')).toBe(WASHTENAW_REP_PDF);

    const cHtml = `<a href="/DocumentCenter/View/9362/Democratic-Delegates-Elected-August-4-2026-elevated-and-at-Large">Democratic Party Precinct Delegates Elected 2026</a>`;
    expect(clintonDelegateXlsxUrl(cHtml)).toBe(CLINTON_XLSX);

    const gtHtml = `<a href="/DocumentCenter/View/25755/Certificate-of-Democrat-Delegates-Elected-2026">Certificate of Democrat Delegates Elected 2026</a>`;
    expect(grandTraverseDelegatePdfUrl(gtHtml)).toBe(GT_PDF);
  });

  it('parses Washtenaw Democratic and Republican PDFs and strips mailing addresses', () => {
    const demPages: PdfItem[][] = [
      [
        item(
          40,
          760,
          'OFFICIAL RESULTS OF DEMOCRATIC PRECINCT DELEGATES ELECTED AT AUGUST 4, 2026 PRIMARY ELECTION',
        ),
        item(30, 680, 'Jordan Example'),
        item(225, 680, 'Ann Arbor City'),
        item(320, 680, '1'),
        item(355, 680, '4'),
        item(460, 680, '101 Main St, Ann Arbor, MI 48104'),
        item(30, 660, 'Morgan Sample'),
        item(225, 660, 'Ypsilanti Township'),
        item(355, 660, '2'),
        item(460, 660, '202 Oak Rd, Ypsilanti, MI 48197'),
      ],
    ];
    const dem = parseWashtenawDelegatePages(
      demPages,
      'democratic',
      WASHTENAW_DEM_PDF,
      '2026-12-23',
    );
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Ann Arbor City Ward 1 Precinct 4', 'Jordan Example'],
      ['Ypsilanti Township Precinct 2', 'Morgan Sample'],
    ]);
    expect(dem.counts.droppedContact).toBe(0);
    for (const r of dem.rows) {
      expect(r.quote).not.toMatch(/Main St|Oak Rd|48104|48197/u);
      expect(looksPersonal(r.quote)).toBe(false);
    }

    const repPages: PdfItem[][] = [
      [
        item(
          40,
          760,
          'OFFICIAL RESULTS OF REPUBLICAN PRECINCT DELEGATES ELECTED AT AUGUST 4, 2026 PRIMARY ELECTION',
        ),
        item(30, 680, 'Avery Fixture'),
        item(225, 680, 'Saline City'),
        item(355, 680, '1'),
        item(460, 680, '303 Pine Ln, Saline, MI 48176'),
      ],
    ];
    const rep = parseWashtenawDelegatePages(
      repPages,
      'republican',
      WASHTENAW_REP_PDF,
      '2026-12-23',
    );
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Saline City Precinct 1', 'Avery Fixture'],
    ]);
  });

  it('parses Clinton County XLSX rows and drops address/vacant rows', () => {
    const rows = [
      ['JURISDICTION', 'PRECINCT', 'POSITIONS', 'NAME'],
      ['BATH TOWNSHIP', '1', '2', 'Casey Placeholder'],
      ['DEWITT CITY', '2', '2', 'No Candidates Filed'],
      ['ST JOHNS CITY', '3', '1', 'Riley Mockname'],
    ];
    const read = parseClintonDelegateRows(rows, CLINTON_XLSX, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Bath Township Precinct 1', 'Casey Placeholder'],
      ['St Johns City Precinct 3', 'Riley Mockname'],
    ]);
    expect(read.counts.droppedContact).toBe(0);
    for (const r of read.rows) expect(looksPersonal(r.quote)).toBe(false);
  });

  it('parses Grand Traverse County PDF and drops address column', () => {
    const pages: PdfItem[][] = [
      [
        item(100, 760, 'GRAND TRAVERSE COUNTY'),
        item(100, 740, 'CERTIFICATE OF DEMOCRATIC DELEGATES ELECTED'),
        item(100, 720, 'AUGUST 4, 2026'),
        item(30, 680, 'ACME TOWNSHIP, PRECINCT 1'),
        item(60, 660, 'Taylor Testperson'),
        item(260, 660, '555 Cedar Dr, Traverse City, MI 49686'),
        item(30, 620, 'BLAIR TOWNSHIP, PRECINCT 2'),
        item(60, 600, 'NO CANDIDATES FILED'),
      ],
    ];
    const read = parseGrandTraverseDelegatePages(pages, GT_PDF, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Acme Township Precinct 1', 'Taylor Testperson'],
    ]);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.quote).not.toMatch(/Cedar Dr|49686/u);
    expect(looksPersonal(read.rows[0]?.quote ?? '')).toBe(false);
  });

  it('fails closed on HTTP 403 without writing to bucket', async () => {
    const bucket = createMemoryBucket();
    const ctx = s09Context(bucket, refusedStreamFetcher(), { now: '2026-12-23T03:00:00.000Z' });
    expect((await readMiWashtenawDemocraticDelegates(ctx)).kind).toBe('refused');
    expect((await readMiWashtenawRepublicanDelegates(ctx)).kind).toBe('refused');
    expect((await readMiClintonDemocraticDelegates(ctx)).kind).toBe('refused');
    expect((await readMiGrandTraverseDemocraticDelegates(ctx)).kind).toBe('refused');
    expect(bucket.keys()).toEqual([]);
  });
});
