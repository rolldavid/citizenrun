import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';
import {
  WI_CIRCUIT_CLERKS_PDF_URL,
  parseWiCircuitClerksPdfPages,
  readWiCircuitClerksPdf,
  retainWiCircuitClerksOnFailure,
  wiCircuitClerkPdfTitle,
} from './wi-circuit-pdf.ts';

function rowItems(y: number, county: string, clerk: string, address: string): PdfItem[] {
  return [
    { str: county, x: 40, y, width: county.length * 5 },
    { str: clerk, x: 180, y, width: clerk.length * 5 },
    { str: address, x: 360, y, width: address.length * 4 },
  ];
}

describe('Wisconsin Clerks of Circuit Court PDF reader', () => {
  it('parses official county clerk rows, flips Last-First names, strips courthouse contact PII, and maps modeled titles', () => {
    const pages: PdfItem[][] = [
      [
        { str: 'Wisconsin Court System — Clerks of Circuit Court', x: 40, y: 760, width: 220 },
        { str: 'County', x: 40, y: 740, width: 40 },
        { str: 'Clerk', x: 180, y: 740, width: 35 },
        { str: 'Address', x: 360, y: 740, width: 45 },
        ...rowItems(
          720,
          'Wood',
          'Joosten, Kimberly',
          '400 Market St, Wisconsin Rapids, WI 54494 (715) 555-0101',
        ),
        ...rowItems(
          700,
          'Monroe',
          'Larson, Shirley',
          '112 S Court St, Sparta, WI 54656 clerk@example.gov',
        ),
        ...rowItems(680, 'Jackson', 'Janowski, Jan', '307 Main St, Black River Falls, WI 54615'),
        ...rowItems(660, 'Langlade', 'Beck, Marilyn', '800 Clermont St, Antigo, WI 54409'),
        ...rowItems(640, 'St. Croix', 'Kristi Severson', '1101 Carmichael Rd, Hudson, WI 54016'),
        // Deputy row must be excluded
        ...rowItems(
          620,
          'Adams',
          'Deputy Clerk Taylor Sample',
          '402 Main St, Friendship, WI 53934',
        ),
      ],
    ];

    const parsed = parseWiCircuitClerksPdfPages(pages, {
      sourceUrl: WI_CIRCUIT_CLERKS_PDF_URL,
      readOn: '2026-12-25',
    });

    expect(parsed.alarm).toBeNull();
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Jackson County', 'Clerk of Circuit Court', 'Jan Janowski'],
      ['Langlade County', 'Clerk of Circuit Court', 'Marilyn Beck'],
      ['Monroe County', 'Clerk of Circuit Court', 'Shirley Larson'],
      ['St. Croix County', 'Clerk of Circuit Court', 'Kristi Severson'],
      ['Wood County', 'Clerk of Circuit Court', 'Kimberly Joosten'],
    ]);

    // Trace directly to modeled office title in data/templates/wi/counties.yaml
    expect(wiCircuitClerkPdfTitle('Wood County', 'Clerk of Circuit Court')).toBe(
      'Wood County Clerk of Circuit Court',
    );
    expect(wiCircuitClerkPdfTitle('St. Croix County', 'Clerk of Circuit Court')).toBe(
      'St. Croix County Clerk of Circuit Court',
    );
    expect(wiCircuitClerkPdfTitle('NotACounty County', 'Clerk of Circuit Court')).toBeNull();

    // Verify zero contact leakage
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/Market St|54494|555-0101|example\.gov|Carmichael/iu);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('holds mismatched post-turnover rows after January 4, 2027, detects SHA-256 changes, and retains last-good rows on failure', async () => {
    const pages: PdfItem[][] = [
      [
        ...rowItems(720, 'Wood', 'Joosten, Kimberly', '400 Market St, WI 54494'),
        ...rowItems(700, 'Monroe', 'Old, Incumbent', '112 S Court St, WI 54656'),
      ],
    ];

    const postTurnover = parseWiCircuitClerksPdfPages(pages, {
      sourceUrl: WI_CIRCUIT_CLERKS_PDF_URL,
      readOn: '2027-01-05',
      postTurnoverWinners: new Map([
        ['Wood', 'Kimberly Joosten'],
        ['Monroe', 'New Winner'],
      ]),
    });
    expect(postTurnover.rows.map((r) => r.unit.name)).toEqual(['Wood County']);
    expect(postTurnover.unread.some((u) => u.includes('held_turnover_mismatch'))).toBe(true);

    const ctx = { today: '2026-12-25', now: new Date('2026-12-25T12:00:00Z') } as RunContext;
    const first = await readWiCircuitClerksPdf(ctx, {
      readPages: () =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: WI_CIRCUIT_CLERKS_PDF_URL,
          pages,
          etag: '"v1"',
          lastModified: 'Fri, 25 Dec 2026 12:00:00 GMT',
        }),
    });
    expect(first.read.kind).toBe('ok');
    expect(first.change?.changed).toBe(true);
    expect(first.change?.etag).toBe('"v1"');

    const unchanged = await readWiCircuitClerksPdf(ctx, {
      priorHash: first.change?.contentHash ?? null,
      readPages: () =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: WI_CIRCUIT_CLERKS_PDF_URL,
          pages,
        }),
    });
    expect(unchanged.change?.changed).toBe(false);

    if (first.read.kind !== 'ok') throw new Error('expected ok read');
    const failed = await readWiCircuitClerksPdf(ctx, {
      readPages: () => Promise.resolve({ kind: 'error', failure: { kind: 'fetch_error' } }),
    });
    const retained = retainWiCircuitClerksOnFailure(failed.read, first.read.rows);
    expect(retained.retainedPrevious).toBe(true);
    expect(retained.alarm).toContain('retained_last_good');
    expect(retained.read.kind === 'ok' && retained.read.rows).toHaveLength(2);
  });
});
