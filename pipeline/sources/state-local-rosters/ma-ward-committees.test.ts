import { join } from 'node:path';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { MA_WARD_COMMITTEE_2024 } from '../../stages/expand/ma-ct-party.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  BOSTON_DEMOCRATIC_WARD_PDF_URL,
  BOSTON_REPUBLICAN_WARD_PDF_URL,
  CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL,
  MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES,
  MA_BOSTON_REPUBLICAN_WARD_COMMITTEES,
  MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES,
  MA_WARD_COMMITTEE_SOURCES,
  maWardCommitteePeriod,
  parseMaWardCommitteePages,
} from './ma-ward-committees.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-27';

function rowItems(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: 40 }));
}

function makeBostonWardPage(
  party: 'DEMOCRATIC' | 'REPUBLICAN',
  ward: number,
  seatLimit: number,
  candidates: readonly {
    readonly name: string;
    readonly votes: readonly number[];
    readonly nameOffsetY?: number;
  }[],
): PdfItem[] {
  const items: PdfItem[] = [
    ...rowItems(582, [
      [
        232,
        `CITY OF BOSTON - WARD COMMITTEE - VOTE FOR UP TO ${String(seatLimit)} - WARD ${String(ward)}`,
      ],
    ]),
    ...rowItems(570, [[266, `${party} PRESIDENTIAL PRIMARY - MARCH 5, 2024`]]),
    ...rowItems(544, [
      [47, 'CANDIDATES'],
      [162, '1'],
      [201, '2'],
      [731, 'TOTAL'],
    ]),
  ];
  let y = 532;
  for (const cand of candidates) {
    const total = cand.votes.reduce((a, b) => a + b, 0);
    items.push({ x: 20, y: y + (cand.nameOffsetY ?? 0), str: cand.name, width: 120 });
    items.push({ x: 170, y, str: String(cand.votes[0] ?? 0), width: 30 });
    items.push({ x: 213, y, str: String(cand.votes[1] ?? 0), width: 30 });
    items.push({ x: 754, y, str: String(total), width: 40 });
    y -= 14;
  }
  items.push(
    ...rowItems(y, [
      [20, 'ALL OTHERS'],
      [170, '5'],
      [213, '3'],
      [754, '8'],
    ]),
  );
  items.push(
    ...rowItems(y - 14, [
      [20, 'BLANKS'],
      [170, '10'],
      [213, '12'],
      [754, '22'],
    ]),
  );
  return items;
}

describe('Boston and Cambridge ward committee PDF reader', () => {
  it('registers all three official PDF sources in data/sources.yaml', async () => {
    const sources = await loadSources();
    expect(MA_WARD_COMMITTEE_SOURCES).toHaveLength(3);
    for (const s of MA_WARD_COMMITTEE_SOURCES) {
      expect(sources.find((row) => row.id === s.key)).toMatchObject({
        state: 'MA',
        url: s.url,
        cadence: 'monthly',
      });
    }
    expect(MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES.url).toBe(BOSTON_DEMOCRATIC_WARD_PDF_URL);
    expect(MA_BOSTON_REPUBLICAN_WARD_COMMITTEES.url).toBe(BOSTON_REPUBLICAN_WARD_PDF_URL);
    expect(MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES.url).toBe(CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL);
  });

  it('strictly caps Boston winners at printed VOTE FOR UP TO N seats, handles baseline offsets, drops write-in/GROUP lines, and omits cutoff ties', () => {
    const pages: PdfItem[][] = [];
    for (let ward = 1; ward <= 22; ward++) {
      if (ward === 1) {
        // 3 candidates for 2 seats -> strictly top 2 win; includes 2pt baseline offset and (write-in) row.
        pages.push(
          makeBostonWardPage('DEMOCRATIC', ward, 2, [
            { name: 'ALICE BEACON', votes: [100, 120] },
            { name: 'BOB CHARLES', votes: [90, 95], nameOffsetY: -2 },
            { name: 'CAROL RUNNERUP', votes: [50, 40] },
            { name: 'DONNA WRITEIN (write-in)', votes: [200, 200] },
            { name: 'GROUP 1', votes: [500, 500] },
          ]),
        );
      } else if (ward === 2) {
        // Cutoff tie at seat 2 (100 vs 100) -> only rank #1 (200) is seated, never exceeding 2 seats.
        pages.push(
          makeBostonWardPage('DEMOCRATIC', ward, 2, [
            { name: 'DANA LEADER', votes: [120, 80] },
            { name: 'EVE TIED', votes: [60, 40] },
            { name: 'FRANK TIED', votes: [50, 50] },
          ]),
        );
      } else {
        const tag = String.fromCharCode(65 + (ward % 26));
        pages.push(
          makeBostonWardPage('DEMOCRATIC', ward, 21, [
            { name: `MEMBER${tag} SAMPLE${tag}`, votes: [40, 35] },
          ]),
        );
      }
    }

    const read = parseMaWardCommitteePages('ma-boston-democratic-ward-committees', pages, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    const ward1 = read.rows.filter((r) => r.seat === 'Ward 1');
    expect(ward1.map((r) => r.holder?.full)).toEqual(['Alice Beacon', 'Bob Charles']);
    expect(ward1[0]?.bodySize).toBe(2);

    const ward2 = read.rows.filter((r) => r.seat === 'Ward 2');
    expect(ward2.map((r) => r.holder?.full)).toEqual(['Dana Leader']);

    // Total: 2 (Ward 1) + 1 (Ward 2) + 20 (Wards 3..22) = 23.
    expect(read.rows).toHaveLength(23);
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.officeTitle).toBe('Ward Committee Member');
      expect(row.termEnd).toBe('2028-04-06');
      expect(row.asOf).toBe('2024-03-05');
    }
  });

  it('parses Cambridge ward sections including certified WI - write-in rows and places onto MA ward party units', () => {
    const items: PdfItem[] = [
      ...rowItems(746, [[235, 'Democratic Presidential Primary']]),
      ...rowItems(744, [
        [55, 'Cambridge, Massachusetts'],
        [510, 'Page 1 of 1'],
      ]),
      ...rowItems(730, [[275, 'March 5, 2024']]),
      ...rowItems(714, [[254, 'Ward Committee Totals']]),
    ];
    let y = 660;
    for (let ward = 1; ward <= 11; ward++) {
      items.push(...rowItems(y, [[56, `WARD ${String(ward)} (elect 35)`]]));
      y -= 14;
      if (ward === 10) {
        items.push(
          ...rowItems(y, [
            [88, 'Write-in (all others)'],
            [280, '10'],
            [373, '5'],
            [537, '15'],
          ]),
        );
        y -= 14;
        items.push(
          ...rowItems(y, [
            [88, 'WI - GRACE HARVARD'],
            [285, '14'],
            [367, '16'],
            [537, '30'],
          ]),
        );
      } else {
        const tag = String.fromCharCode(65 + (ward % 26));
        items.push(
          ...rowItems(y, [
            [88, `CAMBRIDGE${tag} VOTER${tag}`],
            [274, '100'],
            [367, '50'],
            [532, '150'],
          ]),
        );
      }
      y -= 20;
    }

    const read = parseMaWardCommitteePages('ma-cambridge-democratic-ward-committees', [items], DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(11);
    const ward10Row = read.rows.find((r) => r.seat === 'Ward 10');
    expect(ward10Row?.holder?.full).toBe('Grace Harvard');
    expect(ward10Row?.unit.name).toBe('Cambridge Ward 10 Democratic Ward Committee');

    // Verify real placement onto ward party units (member office, NOT chair office).
    const unit = BJurisdictionSchema.parse({
      source_key: 'party:MA:ward:2511000:w10:democratic',
      kind: 'party',
      name: 'Cambridge Ward 10 Democratic Ward Committee',
      state: 'MA',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: 'America/New_York',
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const holder = ward10Row ? directoryHolderOf(ward10Row) : null;
    expect(holder).not.toBeNull();
    if (!holder) return;

    const placed = placeDirectoryRows({
      rows: [holder],
      units: [unit],
      offices: [
        {
          slug: 'ma-cambridge-w10-dem-member',
          jurisdictionKey: unit.source_key,
          officeTypeId: 'party-precinct-committee',
          seats: 35,
          label: null,
        },
        {
          slug: 'ma-cambridge-w10-dem-chair',
          jurisdictionKey: unit.source_key,
          officeTypeId: 'party-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'ma-cambridge-w10-dem-member',
          {
            title: 'Cambridge Ward 10 Democratic Ward Committee Member',
            placeholder: false,
            partisan: true,
          },
        ],
        [
          'ma-cambridge-w10-dem-chair',
          {
            title: 'Cambridge Ward 10 Democratic Ward Committee Chair',
            placeholder: true,
            partisan: true,
          },
        ],
      ]),
      today: DAY,
      checkedAt: `${DAY}T12:00:00.000Z`,
      outcomes: { 'ma-cambridge-democratic-ward-committees': 'ok' },
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ma-cambridge-w10-dem-member', 'Grace Harvard'],
    ]);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: new Map([['ma-cambridge-w10-dem-member', 35]]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(1);

    expect(maWardCommitteePeriod('2024-04-03')).toBe(false);
    expect(maWardCommitteePeriod('2026-12-27')).toBe(true);
    expect(maWardCommitteePeriod('2028-04-06')).toBe(false);
  });

  it('parses the saved official Boston and Cambridge PDF item fixtures and seats all 680 winners onto ward party units within printed limits', async () => {
    const fixtureDir = join(import.meta.dirname, '__fixtures__');
    const cases = [
      {
        key: 'ma-boston-democratic-ward-committees' as const,
        file: 'ma-boston-democratic-ward-committees.json',
        city: 'Boston' as const,
        placeGeoid: '2507000',
        party: 'democratic' as const,
        seatsByWard: MA_WARD_COMMITTEE_2024.boston.democratic.seatsByWard,
        expectedRows: 518,
      },
      {
        key: 'ma-boston-republican-ward-committees' as const,
        file: 'ma-boston-republican-ward-committees.json',
        city: 'Boston' as const,
        placeGeoid: '2507000',
        party: 'republican' as const,
        seatsByWard: MA_WARD_COMMITTEE_2024.boston.republican.seatsByWard,
        expectedRows: 26,
      },
      {
        key: 'ma-cambridge-democratic-ward-committees' as const,
        file: 'ma-cambridge-democratic-ward-committees.json',
        city: 'Cambridge' as const,
        placeGeoid: '2511000',
        party: 'democratic' as const,
        seatsByWard: MA_WARD_COMMITTEE_2024.cambridge.democratic.seatsByWard,
        expectedRows: 136,
      },
    ];

    let totalSeated = 0;
    for (const spec of cases) {
      const { bytes } = await readSavedSample(join(fixtureDir, spec.file));
      const pages = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as PdfItem[][];
      const read = parseMaWardCommitteePages(spec.key, pages, DAY);
      expect(read.kind, spec.key).toBe('ok');
      if (read.kind !== 'ok') continue;
      expect(read.rows, spec.key).toHaveLength(spec.expectedRows);

      const perWard = new Map<string, number>();
      for (const row of read.rows) {
        expect(rowCarriesContact(row)).toBe(false);
        const seat = row.seat ?? '';
        const next = (perWard.get(seat) ?? 0) + 1;
        perWard.set(seat, next);
        expect(next, `${spec.key} ${seat}`).toBeLessThanOrEqual(row.bodySize ?? 0);
      }
      if (spec.key === 'ma-boston-democratic-ward-committees') {
        expect(perWard.get('Ward 13')).toBe(35);
        expect(perWard.get('Ward 22')).toBe(21);
      }

      const partyLabel = spec.party === 'democratic' ? 'Democratic' : 'Republican';
      const units = Object.keys(spec.seatsByWard).map((wStr) => {
        const w = Number(wStr);
        const wTag = `w${String(w).padStart(2, '0')}`;
        return BJurisdictionSchema.parse({
          source_key: `party:MA:ward:${spec.placeGeoid}:${wTag}:${spec.party}`,
          kind: 'party',
          name: `${spec.city} Ward ${String(w)} ${partyLabel} Ward Committee`,
          state: 'MA',
          census_id: null,
          parent_key: null,
          population: null,
          website: null,
          timezone: 'America/New_York',
          budget_cents: null,
          budget_year: null,
          census_active: null,
          label_lng: null,
          label_lat: null,
          field_meta: {},
        });
      });
      const offices = Object.entries(spec.seatsByWard).flatMap(([wStr, seats]) => {
        const w = Number(wStr);
        const wTag = `w${String(w).padStart(2, '0')}`;
        const uKey = `party:MA:ward:${spec.placeGeoid}:${wTag}:${spec.party}`;
        return [
          {
            slug: `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-member`,
            jurisdictionKey: uKey,
            officeTypeId: 'party-precinct-committee',
            seats,
            label: null,
          },
          {
            slug: `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-chair`,
            jurisdictionKey: uKey,
            officeTypeId: 'party-committee',
            seats: 1,
            label: null,
          },
        ];
      });
      const records = new Map<string, { title: string; placeholder: boolean; partisan: boolean }>(
        Object.keys(spec.seatsByWard).flatMap((wStr) => {
          const w = Number(wStr);
          const uName = `${spec.city} Ward ${String(w)} ${partyLabel} Ward Committee`;
          return [
            [
              `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-member`,
              { title: `${uName} Member`, placeholder: false, partisan: true },
            ] as const,
            [
              `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-chair`,
              { title: `${uName} Chair`, placeholder: true, partisan: true },
            ] as const,
          ];
        }),
      );
      const holders = read.rows
        .map((r) => directoryHolderOf(r))
        .filter((h): h is NonNullable<typeof h> => h !== null);
      const placed = placeDirectoryRows({
        rows: holders,
        units,
        offices,
        records,
        today: DAY,
        checkedAt: `${DAY}T12:00:00.000Z`,
        outcomes: { [spec.key]: 'ok' },
      });
      const merged = mergeRosterHolders({
        people: [],
        officeholders: [],
        holdings: placed.holdings,
        seats: new Map(offices.map((o) => [o.slug, o.seats])),
        derived: [],
      });
      expect(merged.counts.roster_over_seats, spec.key).toBe(0);
      expect(merged.officeholders, spec.key).toHaveLength(spec.expectedRows);
      totalSeated += merged.officeholders.length;
    }
    expect(totalSeated).toBe(680);
  });
});
