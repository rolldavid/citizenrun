import { describe, expect, it } from 'vitest';
import {
  livingstonDelegatePdfUrl,
  miPartyBatch14Period,
  oaklandDelegatePdfUrl,
  parseLivingstonDelegatePages,
  parseOaklandDelegatePages,
  parseSaginawDelegatePages,
  saginawDelegatePdfUrl,
  SOURCE_IDS,
} from './mi-party-batch14.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function pdfItem(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: str.length * 6 };
}

describe('mi-party-batch14 (Oakland, Livingston, Saginaw 2026 Precinct Delegates)', () => {
  it('resolves Oakland PDF links and selects deterministic top-N winners while omitting cutoff ties', () => {
    const html = `
      <a href="https://cdn.oaklandcountymi.gov/docs/dem-2026.pdf">Official Democratic Delegate Results</a>
      <a href="https://cdn.oaklandcountymi.gov/docs/rep-2026.pdf">Official Republican Delegate Results</a>
    `;
    expect(oaklandDelegatePdfUrl(html, 'democratic')).toBe(
      'https://cdn.oaklandcountymi.gov/docs/dem-2026.pdf',
    );
    expect(oaklandDelegatePdfUrl(html, 'republican')).toBe(
      'https://cdn.oaklandcountymi.gov/docs/rep-2026.pdf',
    );

    // Page 1: Vote for not more than 2 with 3 candidates; clear top-2 winners (200, 150 > 90).
    const page1: PdfItem[] = [
      pdfItem('Oakland County, Michigan', 334, 575),
      pdfItem('Official Results', 703, 585),
      pdfItem('Primary Election, Tuesday, August 4, 2026', 305, 540),
      pdfItem(
        'Delegate to County Convention - Democratic Party - Vote for not more than 2',
        15,
        468,
      ),
      pdfItem('Precinct', 15, 331),
      pdfItem('Alex Mercer', 118, 331),
      pdfItem('Jordan Vance', 154, 331),
      pdfItem('Morgan Reyes', 190, 331),
      pdfItem('Cast Votes', 226, 331),
      pdfItem('Sample Township,', 15, 317),
      pdfItem('Precinct 1', 15, 308),
      pdfItem('Totals', 15, 295),
      pdfItem('200', 120, 295),
      pdfItem('150', 156, 295),
      pdfItem('90', 192, 295),
      pdfItem('440', 226, 295),
    ];

    // Page 2: Vote for not more than 1 with a tie at cutoff (100 vs 100) -> omit tied candidates.
    const page2: PdfItem[] = [
      pdfItem('Oakland County, Michigan', 334, 575),
      pdfItem('Official Results', 703, 585),
      pdfItem('Primary Election, Tuesday, August 4, 2026', 305, 540),
      pdfItem(
        'Delegate to County Convention - Democratic Party - Vote for not more than 1',
        15,
        468,
      ),
      pdfItem('Precinct', 15, 331),
      pdfItem('Taylor Quinn', 118, 331),
      pdfItem('Casey Brooks', 154, 331),
      pdfItem('Cast Votes', 190, 331),
      pdfItem('Sample City, Precinct 2', 15, 316),
      pdfItem('Totals', 15, 301),
      pdfItem('100', 120, 301),
      pdfItem('100', 156, 301),
      pdfItem('200', 190, 301),
    ];

    const read = parseOaklandDelegatePages(
      [page1, page2],
      'democratic',
      'https://cdn.oaklandcountymi.gov/docs/dem-2026.pdf',
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[0]);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['Sample Township, Precinct 1', 'Alex Mercer', 'elected'],
      ['Sample Township, Precinct 1', 'Jordan Vance', 'elected'],
    ]);
    for (const row of read.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('resolves Livingston PDF links and parses official primary delegate winners', () => {
    const html = `
      <a href="https://milivcounty.gov/wp-content/uploads/Delegates-to-County-Convention-Democratic-8-4-2026.pdf">Dem</a>
      <a href="https://milivcounty.gov/wp-content/uploads/Delegates-to-County-Convention-Republican-8-4-2026.pdf">Rep</a>
    `;
    expect(livingstonDelegatePdfUrl(html, 'democratic')).toContain('Democratic-8-4-2026.pdf');
    expect(livingstonDelegatePdfUrl(html, 'republican')).toContain('Republican-8-4-2026.pdf');

    const page: PdfItem[] = [
      pdfItem('Livingston County, Michigan', 239, 761),
      pdfItem('Official Results', 520, 761),
      pdfItem('Primary Election, Tuesday, August 4, 2026', 215, 728),
      pdfItem(
        'Delegate to County Convention City of Sample, Precinct 1 - Republican - Vote for not more than 2',
        20,
        642,
      ),
      pdfItem('Choice', 20, 625),
      pdfItem('Total', 570, 625),
      pdfItem('Riley Patel (W)', 20, 609),
      pdfItem('42', 540, 609),
      pdfItem('60.00%', 566, 609),
      pdfItem('Avery Novak', 20, 594),
      pdfItem('28', 540, 594),
      pdfItem('40.00%', 566, 594),
      pdfItem('Cast Votes:', 170, 579),
    ];

    const read = parseLivingstonDelegatePages(
      [page],
      'republican',
      'https://milivcounty.gov/wp-content/uploads/Delegates-to-County-Convention-Republican-8-4-2026.pdf',
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[3]);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.party])).toEqual([
      ['City of Sample, Precinct 1', 'Riley Patel', 'republican'],
      ['City of Sample, Precinct 1', 'Avery Novak', 'republican'],
    ]);
    for (const row of read.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('resolves Saginaw PDF links and strips addresses, phones, emails, and withdrawn rows', () => {
    const html = `
      <a href="/media/dem/official-2026-democratic-delegate-list.pdf">2026 Official Saginaw County Democratic Delegates</a>
      <a href="/media/rep/official-2026-republican-delegate-list.pdf">2026 Official Saginaw County Republican Delegates</a>
    `;
    expect(saginawDelegatePdfUrl(html, 'democratic')).toBe(
      'https://www.saginawcountymi.gov/media/dem/official-2026-democratic-delegate-list.pdf',
    );
    expect(saginawDelegatePdfUrl(html, 'republican')).toBe(
      'https://www.saginawcountymi.gov/media/rep/official-2026-republican-delegate-list.pdf',
    );

    const page: PdfItem[] = [
      pdfItem('Saginaw County', 365, 585),
      pdfItem('Official August 4th 2026', 350, 573),
      pdfItem('Democratic Delegate List', 349, 561),
      pdfItem('Sample Township', 38, 520),
      pdfItem('Precinct 1', 38, 511),
      pdfItem('Vote for not more than 2', 210, 511),
      pdfItem('2 Year Term', 399, 511),
      pdfItem('Skyler Hollis', 63, 491),
      pdfItem('100 Test Rd. Sample, MI 48600', 210, 491),
      pdfItem('555-010-9999', 399, 491),
      pdfItem('skyler@example.invalid', 448, 491),
      pdfItem('5/5/2026', 619, 491),
      pdfItem('Cameron Sutton', 63, 475),
      pdfItem('200 Oak St. Sample, MI 48600', 210, 475),
      pdfItem('5/1/2026', 619, 475),
      pdfItem('5/10/2026', 693, 475),
    ];

    const read = parseSaginawDelegatePages(
      [page],
      'democratic',
      'https://www.saginawcountymi.gov/media/dem/official-2026-democratic-delegate-list.pdf',
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[4]);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Sample Township, Precinct 1', 'Skyler Hollis'],
    ]);
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('555-010');
    }
  });

  it('validates the 2026-2028 delegate term period', () => {
    expect(miPartyBatch14Period('2026-12-23')).toBe(true);
    expect(miPartyBatch14Period('2026-07-01')).toBe(false);
  });
});
