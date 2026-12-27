import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { isPublicPartyReader } from './official-affiliation.ts';
import {
  CA_DEM_DELEGATES,
  CA_DEM_DELEGATES_2025_TERM_END,
  CA_DEM_DELEGATES_URL,
  caDemDelegatesPeriod,
  isGreenFill,
  isYellowFill,
  parseAdemCycleMeta,
  parseAdemHolder,
  parseCaDemDelegatesPdfPages,
  readCaDemDelegates,
} from './ca-dem-delegates.ts';
import type { ColoredPdfItem } from './ca-dem-delegates.ts';

const TODAY = '2026-12-27';

function item(str: string, x: number, y: number, fill: string | null = '#ffffff'): ColoredPdfItem {
  return { str, x, y, width: 60, fill };
}

function makeIntroPages(cycleStart = 2025): ColoredPdfItem[][] {
  const cycleEnd = cycleStart + 2;
  return [
    [
      item(`${String(cycleStart)} ADEM Results`, 82.8, 369.1, null),
      item(`Updated March 4, ${String(cycleStart)} w/ Tie Breaker Results`, 153.6, 345.9, null),
    ],
    [
      item(`March 4, ${String(cycleStart)}`, 72, 708.7, null),
      item(
        `All Delegates elected through the ${String(cycleStart)} ADEM Elections will begin the ${String(cycleStart)}-${String(cycleEnd)} term`,
        72,
        288.9,
        '#ffffff',
      ),
      item('at the CADEM Reorganization Convention on May 30 - June 1 in Anaheim.', 72, 275.1),
    ],
  ];
}

function makeDistrictPage(
  adNum: number,
  opts: {
    readonly doubleGreenName?: string;
    readonly yellowTieName?: string;
    readonly extraRunnerUp?: string;
  } = {},
): ColoredPdfItem[] {
  const adPadded = String(adNum).padStart(2, '0');
  const ebWinner = opts.doubleGreenName ?? `Daniela Fernández`;
  const items: ColoredPdfItem[] = [
    item('2025 ADEM Results', 21.6, 761.3, null),
    item(`AD ${adPadded}`, 562.5, 761.3, null),
    item(`Assembly District ${adPadded}`, 209.6, 718.1, '#ffffff'),
    item('OSIF', 114.4, 699.2, '#ffffff'),
    item('SIF', 283.1, 699.2, '#ffffff'),
    item('Executive Board', 424.1, 699.2, '#ffffff'),
    item('Candidate Name', 48.4, 683.1, '#ffffff'),
    item('Votes', 181.9, 683.1, '#ffffff'),
    item('Candidate Name', 222.4, 683.1, '#ffffff'),
    item('Votes', 336.4, 683.1, '#ffffff'),
    item('Candidate Name', 376.9, 683.1, '#ffffff'),
    item('Votes', 536.6, 683.1, '#ffffff'),
  ];

  // 7 green OSIF delegates (column 0) + 7 green SIF delegates (column 1)
  for (let i = 0; i < 7; i += 1) {
    const y = 667.3 - i * 15.7;
    const osifName = i === 0 ? `Frank D Russo (FDR)` : `Alex Osif${String.fromCharCode(65 + i)}`;
    const sifName = i === 0 ? ebWinner : `Dolores (Dee) Sif${String.fromCharCode(65 + i)}`;
    items.push(
      item(osifName, 48.4, y, '#00ff00'),
      item(String(120 - i), 193.3, y, '#00ff00'),
      item(sifName, 222.4, y, '#00ff00'),
      item(String(127 - i), 347.1, y, '#00ff00'),
    );
  }

  // Row 8: yellow losing tie in SIF + non-winning white runner-up in OSIF
  const tieY = 667.3 - 7 * 15.7;
  items.push(
    item(opts.extraRunnerUp ?? 'Runner Up Candidate', 48.4, tieY, '#ffffff'),
    item('40', 193.3, tieY, '#ffffff'),
    item(opts.yellowTieName ?? 'Tied Loser Candidate', 222.4, tieY, '#ffff00'),
    item('80', 347.1, tieY, '#ffff00'),
  );

  // Column 2 (Executive Board): top candidate is green (SAME person as SIF winner -> double green!)
  items.push(
    item(ebWinner, 376.9, 667.3, '#00ff00'),
    item('127', 547.4, 667.3, '#00ff00'),
    item('Frank D Russo (FDR)', 376.9, 651.6, '#ffffff'),
    item('120', 547.4, 651.6, '#ffffff'),
  );

  return items;
}

describe('California Democratic Party ADEM Delegates & Executive Board reader', () => {
  it('excludes ca-dem-delegates from public-office party readers', () => {
    expect(isPublicPartyReader(CA_DEM_DELEGATES.key)).toBe(false);
  });

  it('distinguishes green winner fills from yellow losing ties and white/blue/black fills', () => {
    expect(isGreenFill('#00ff00')).toBe(true);
    expect(isGreenFill('#00e600')).toBe(true);
    expect(isGreenFill('#4caf50')).toBe(true);
    expect(isGreenFill('#ffff00')).toBe(false);
    expect(isGreenFill('#ffffff')).toBe(false);
    expect(isGreenFill('#000000')).toBe(false);
    expect(isGreenFill('#0000ff')).toBe(false);
    expect(isGreenFill('#1155cc')).toBe(false);
    expect(isGreenFill(null)).toBe(false);

    expect(isYellowFill('#ffff00')).toBe(true);
    expect(isYellowFill('#00ff00')).toBe(false);
    expect(isYellowFill('#ffffff')).toBe(false);
  });

  it('parses ADEM names with parenthetical nicknames and diacritics, and rejects single-token handles', () => {
    expect(parseAdemHolder('Daniela Fernández')?.full).toBe('Daniela Fernández');
    expect(parseAdemHolder('Frank D Russo (FDR)')).toMatchObject({
      full: 'Frank D Russo (FDR)',
      first: 'Frank',
      last: 'Russo',
    });
    expect(parseAdemHolder('Dolores (Dee) Olivarez')).toMatchObject({
      full: 'Dolores (Dee) Olivarez',
      first: 'Dolores',
      last: 'Olivarez',
    });
    expect(parseAdemHolder('Victor Aguilar, Jr.')).toMatchObject({
      full: 'Victor Aguilar, Jr.',
      first: 'Victor',
      last: 'Aguilar',
    });
    expect(parseAdemHolder('Ann M . Ravel')).toMatchObject({
      full: 'Ann M. Ravel',
      first: 'Ann',
      last: 'Ravel',
    });
    expect(parseAdemHolder('meganne pryor')).toMatchObject({
      full: 'meganne pryor',
      first: 'Meganne',
      last: 'Pryor',
    });
    expect(parseAdemHolder('PSCook')).toBeNull();
  });

  it('reads green winners across all 3 columns, preserves double-green Delegate + E-Board seats, and excludes yellow ties', () => {
    const pages = [...makeIntroPages(2025), makeDistrictPage(1), makeDistrictPage(80)];
    const read = parseCaDemDelegatesPdfPages(pages, CA_DEM_DELEGATES_URL, TODAY, {
      minDistricts: 2,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    // 2 districts * (14 delegates + 1 executive board) = 30 rows
    expect(read.rows).toHaveLength(30);
    expect(read.counts.droppedContact).toBe(0);

    const ad1Rows = read.rows.filter((r) => r.seat === 'Assembly District 1');
    const ad1Delegates = ad1Rows.filter((r) => r.role === 'Delegate');
    const ad1Board = ad1Rows.filter((r) => r.role === 'Executive Board Member');
    expect(ad1Delegates).toHaveLength(14);
    expect(ad1Board).toHaveLength(1);

    // Critical guard 4: Daniela Fernández is green in BOTH SIF delegate and Executive Board columns.
    const danielaRows = ad1Rows.filter((r) => r.holder?.full === 'Daniela Fernández');
    expect(danielaRows).toHaveLength(2);
    expect(danielaRows.map((r) => r.role).sort()).toEqual(['Delegate', 'Executive Board Member']);
    expect(danielaRows.map((r) => r.bodyName).sort()).toEqual([
      'California Democratic Party Executive Board',
      'California Democratic State Central Committee',
    ]);

    // Every row is tagged as a party post (unit.kind = null), never a public seat.
    for (const row of read.rows) {
      expect(row.unit).toEqual({
        state: 'CA',
        kind: null,
        name: 'California Democratic Party',
        county: null,
      });
      expect(row.party).toBe('democratic');
      expect(row.selection).toBe('elected');
      expect(row.termStart).toBe('2025-05-30');
      expect(row.termEnd).toBe('2027-02');
      expect(row.asOf).toBe('2025-03-04');
    }

    // Yellow losing ties and white non-winners must never be emitted.
    expect(read.rows.some((r) => r.holder?.full === 'Tied Loser Candidate')).toBe(false);
    expect(read.rows.some((r) => r.holder?.full === 'Runner Up Candidate')).toBe(false);
  });

  it('enforces the February 2027 turnover guard and supports reloading a 2027-2029 edition cleanly', async () => {
    expect(caDemDelegatesPeriod('2027-02-21')).toBe(true);
    expect(caDemDelegatesPeriod('2027-02-22')).toBe(false);
    expect(CA_DEM_DELEGATES_2025_TERM_END).toBe('2027-02-21');

    // 2025 PDF is rejected after 2027-02-21.
    const pages2025 = [...makeIntroPages(2025), makeDistrictPage(1)];
    expect(
      parseCaDemDelegatesPdfPages(pages2025, CA_DEM_DELEGATES_URL, '2027-02-22', {
        minDistricts: 1,
      }).kind,
    ).toBe('format');

    // Gated reader refuses to fetch 2025 URL after turnover date.
    const fetcher = {
      fetch: () => Promise.reject(new Error('must not fetch expired cycle')),
      download: () => Promise.reject(new Error('must not download expired cycle')),
      stream: () => Promise.reject(new Error('must not stream expired cycle')),
    } satisfies Fetcher;
    const ctx = fixtureContext({
      fetcher,
      bucket: createMemoryBucket(),
      now: new Date('2027-02-22T12:00:00.000Z'),
    });
    const expired = await readCaDemDelegates(ctx);
    expect(expired.kind).toBe('not_found');

    // A reloaded 2027-2029 PDF derives its own cycle metadata and parses cleanly in 2027!
    const pages2027 = [...makeIntroPages(2027), makeDistrictPage(1)];
    const meta2027 = parseAdemCycleMeta(pages2027);
    expect(meta2027).toEqual({
      cycleStartYear: 2027,
      cycleEndYear: 2029,
      asOf: '2027-03-04',
      termStart: '2027-05-30',
      termEnd: '2029-02',
      validThrough: '2029-02-28',
    });
    const read2027 = parseCaDemDelegatesPdfPages(
      pages2027,
      'https://cadem.org/wp-content/uploads/2027/03/2027-ADEM-Results.pdf',
      '2027-06-15',
      { minDistricts: 1 },
    );
    expect(read2027.kind).toBe('ok');
    if (read2027.kind === 'ok') {
      expect(read2027.rows).toHaveLength(15);
      expect(read2027.rows[0]?.termStart).toBe('2027-05-30');
      expect(read2027.rows[0]?.termEnd).toBe('2029-02');
    }
  });

  it('rejects pages with missing green fills or incomplete district counts', () => {
    // Removing green fills must fail format validation.
    const whitePage = makeDistrictPage(1).map((it) => ({ ...it, fill: '#ffffff' }));
    expect(
      parseCaDemDelegatesPdfPages(
        [...makeIntroPages(2025), whitePage],
        CA_DEM_DELEGATES_URL,
        TODAY,
        {
          minDistricts: 1,
        },
      ).kind,
    ).toBe('format');

    // Default statewide check requires all 80 Assembly Districts.
    expect(
      parseCaDemDelegatesPdfPages(
        [...makeIntroPages(2025), makeDistrictPage(1)],
        CA_DEM_DELEGATES_URL,
        TODAY,
      ).kind,
    ).toBe('format');
  });
});
