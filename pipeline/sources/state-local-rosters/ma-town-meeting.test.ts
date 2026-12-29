import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { parseOnBoardGovBoardHtml } from '../onboardgov.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  MA_MILTON_TOWN_MEETING,
  MA_MILTON_TOWN_MEETING_URL,
  MA_WELLESLEY_TOWN_MEETING,
  MA_WELLESLEY_TOWN_MEETING_URL,
  parseMiltonTownMeetingPages,
  parseWellesleyTownMeetingPages,
  readMiltonTownMeeting,
  readWellesleyTownMeeting,
} from './ma-town-meeting.ts';
import type { PdfItem } from './va.ts';

// Strictly made-up first/last names and made-up street addresses only (zero real people or addresses).
const FIRST_NAMES = [
  'Avery',
  'Jordan',
  'Morgan',
  'Taylor',
  'Quinn',
  'Casey',
  'Riley',
  'Devon',
  'Rowan',
  'Parker',
  'Skyler',
  'Jamie',
  'Reese',
  'Finley',
  'Emerson',
  'Dakota',
  'Cameron',
  'Hayden',
  'Sage',
  'Kendall',
  'Peyton',
  'Blake',
  'Ellis',
  'Harper',
  'Logan',
  'Marley',
  'Noel',
  'Robin',
  'Toby',
  'Wren',
  'Sloan',
];

const LAST_NAMES = [
  'Alder',
  'Birch',
  'Cedar',
  'Dune',
  'Elm',
  'Fern',
  'Grove',
  'Heath',
  'Ivy',
  'Juniper',
  'Knoll',
  'Linden',
  'Maple',
  'Nettle',
  'Oak',
  'Pine',
];

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

function makeTownUnit(key: string, name: string): BJurisdiction {
  return {
    source_key: key,
    kind: 'township',
    name,
    state: 'MA',
    census_id: null,
    parent_key: null,
    population: 28000,
    website: `https://${name.split(' ')[0]?.toLowerCase() ?? 'town'}.example.invalid/`,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

function makeStreamingContext(
  urlToBytes: Readonly<Record<string, Uint8Array>>,
  today = '2026-12-28',
): { ctx: RunContext; transientFlags: boolean[] } {
  const transientFlags: boolean[] = [];
  const bucket = createMemoryBucket();
  const base = fixtureContext({
    bucket,
    fetcher: fakeFetcher(bucket, {}),
    now: new Date(`${today}T12:00:00.000Z`),
  });
  const ctx: RunContext = {
    ...base,
    fetcher: {
      ...base.fetcher,
      async stream(req, consume) {
        transientFlags.push(req.transientStream === true);
        const bytes = urlToBytes[req.url];
        if (bytes === undefined) {
          return {
            kind: 'error',
            status: 404,
            reason: 'http_status',
            finalUrl: req.url,
            retryable: false,
          };
        }
        const decision = await consume(Readable.from([Buffer.from(bytes)]), {
          status: 200,
          contentType: 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.byteLength,
          aborted: decision === 'abort',
        };
      },
    },
  };
  return { ctx, transientFlags };
}

describe('Massachusetts Representative Town Meeting readers and placement', () => {
  it('Wellesley: parses 238 members across 8 precincts, drops all vote columns, and places zero members on Select Board', async () => {
    const countsByPrecinct: readonly (readonly [string, number])[] = [
      ['A', 30],
      ['B', 30],
      ['C', 30],
      ['D', 30],
      ['E', 30],
      ['F', 29],
      ['G', 29],
      ['H', 30],
    ];
    const pages: PdfItem[][] = countsByPrecinct.map(([letter, count], pIdx) => {
      const page: PdfItem[] = [
        item(53, 592, 'Precinct'),
        item(96, 592, 'First Name'),
        item(173, 592, 'Last Name'),
        item(262, 604, 'Article 15: Synthetic Motion'),
      ];
      for (let i = 0; i < count; i += 1) {
        const y = 578 - i * 15;
        const first = FIRST_NAMES[i] ?? 'Avery';
        const last = LAST_NAMES[pIdx] ?? 'Alder';
        page.push(
          item(53, y, letter),
          item(96, y, first),
          item(174, y, last),
          // Vote columns MUST be strictly ignored and never retained.
          item(262, y, i % 2 === 0 ? 'Yes' : 'No'),
          item(306, y, 'Abstain'),
          item(370, y, 'Yes'),
        );
      }
      // Footer summary line with no precinct letter must be ignored.
      page.push(item(174, 40, 'Total Yes 180 No 58'));
      return page;
    });

    const parsed = parseWellesleyTownMeetingPages(pages, {
      sourceUrl: MA_WELLESLEY_TOWN_MEETING_URL,
      readOn: '2026-12-28',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(238);
    expect(new Set(parsed?.rows.map((r) => r.seat)).size).toBe(8);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toMatch(/\b(?:Yes|No|Abstain)\b/u);
      expect(row.asOf).toBe('2026-11-16');
    }

    // Streamed orchestrator uses transientStream: true so nothing is cached to disk/bucket.
    const { ctx, transientFlags } = makeStreamingContext({
      [MA_WELLESLEY_TOWN_MEETING_URL]: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });
    const read = await readWellesleyTownMeeting(ctx, { readPdf: () => Promise.resolve(pages) });
    expect(read.kind).toBe('ok');
    expect(transientFlags).toEqual([true]);

    // End-to-end placement: all 238 resolve to Wellesley's 8 precinct offices; Select Board absorbs 0.
    const unit = makeTownUnit('census:166543', 'Wellesley town');
    const selectBoardSlug = 'ma-wellesley-select-board';
    const offices = [
      {
        slug: selectBoardSlug,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'township-board',
        seats: 5,
        label: null,
      },
      ...countsByPrecinct.map(([letter]) => ({
        slug: `ma-wellesley-rtm-precinct-${letter.toLowerCase()}`,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'township-officer',
        seats: 30,
        label: `Precinct ${letter}`,
      })),
    ];
    const records = new Map(
      offices.map((o) => [
        o.slug,
        {
          title:
            o.slug === selectBoardSlug
              ? 'Wellesley town Select Board'
              : `Wellesley town Representative Town Meeting, ${o.label ?? ''}`,
          placeholder: o.slug === selectBoardSlug,
        },
      ]),
    );
    const holders = (parsed?.rows ?? [])
      .map(directoryHolderOf)
      .filter((h): h is NonNullable<typeof h> => h !== null);
    const placed = placeDirectoryRows({
      rows: holders,
      units: [unit],
      offices,
      records,
      outcomes: { [MA_WELLESLEY_TOWN_MEETING.key]: 'ok' },
      checkedAt: '2026-12-28T12:00:00.000Z',
      today: '2026-12-28',
    });

    expect(placed.holdings).toHaveLength(238);
    expect(new Set(placed.holdings.map((h) => h.officeKey)).size).toBe(8);
    expect(placed.holdings.filter((h) => h.officeKey === selectBoardSlug)).toHaveLength(0);
  });

  it('Milton: parses 277 elected members across 10 precincts, drops home addresses, resigned rows, and 8 ex-officio members, and places zero on Select Board', async () => {
    const specs: readonly (readonly [
      word: string,
      sitting: number,
      resigned: number,
      caucusFill: boolean,
      exOfficio: number,
    ])[] = [
      ['ONE', 28, 0, false, 0],
      ['TWO', 30, 1, true, 0],
      ['THREE', 30, 0, false, 0],
      ['FOUR', 29, 0, false, 0],
      ['FIVE', 23, 0, false, 0],
      ['SIX', 29, 0, false, 2],
      ['SEVEN', 26, 1, false, 2],
      ['EIGHT', 31, 0, false, 2],
      ['NINE', 31, 0, false, 2],
      ['TEN', 20, 1, false, 0],
    ];
    const pages: PdfItem[][] = specs.map(
      ([word, sitting, resignedCount, caucusFill, exCount], pIdx) => {
        const page: PdfItem[] = [item(227, 722, `PRECINCT ${word}`)];
        let y = 676;
        const years = ['2027', '2028', '2029'] as const;
        const last = LAST_NAMES[pIdx] ?? 'Alder';
        let idx = 0;
        for (let bucket = 0; bucket < 3; bucket += 1) {
          page.push(item(211, y, `TERM EXPIRES APRIL ${years[bucket] ?? '2027'}`));
          y -= 16;
          const basePerBucket = Math.floor(sitting / 3) + (bucket < sitting % 3 ? 1 : 0);
          for (let j = 0; j < basePerBucket; j += 1) {
            const first = FIRST_NAMES[idx] ?? 'Avery';
            const isCaucus = caucusFill && bucket === 0 && j === 0;
            if (isCaucus) page.push(item(74, y, '**'));
            page.push(
              item(85, y, last),
              item(210, y, first),
              item(272, y, 'M.'),
              // Made-up home street addresses MUST be strictly ignored and never retained.
              item(390, y, String(100 + idx)),
              item(408, y, 'Main St'),
            );
            y -= 14;
            idx += 1;
          }
          if (bucket === 0 && resignedCount > 0) {
            page.push(
              item(78, y, '*'),
              item(85, y, 'Resigned'),
              item(210, y, 'Pat'),
              item(390, y, '123'),
              item(408, y, 'Main St'),
            );
            y -= 14;
          }
        }
        if (exCount > 0) {
          page.push(item(85, y, 'Ex-Officio'));
          y -= 14;
          for (let e = 0; e < exCount; e += 1) {
            page.push(
              item(85, y, 'Official'),
              item(210, y, FIRST_NAMES[e] ?? 'Avery'),
              item(390, y, '456'),
              item(408, y, 'Oak Ave'),
            );
            y -= 14;
          }
        }
        if (resignedCount > 0) {
          page.push(item(78, 90, '*'), item(85, 90, 'Resigned April 2026'));
        }
        if (caucusFill) {
          page.push(
            item(74, 74, '**'),
            item(85, 74, 'Elected at caucus to fill vacancy until April 2027'),
          );
        }
        return page;
      },
    );

    const parsed = parseMiltonTownMeetingPages(pages, {
      sourceUrl: MA_MILTON_TOWN_MEETING_URL,
      readOn: '2026-12-28',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(277);
    expect(parsed?.excludedResigned).toBe(3);
    expect(parsed?.excludedExOfficio).toBe(8);
    expect(new Set(parsed?.rows.map((r) => r.seat)).size).toBe(10);
    for (const row of parsed?.rows ?? []) {
      expect(row.termEnd).toMatch(/^202[789]-04$/u);
      expect(row.quote).not.toMatch(/Main St|Oak Ave|\b123\b|\b456\b/iu);
      expect(row.holder?.full).not.toContain('Resigned');
      expect(row.holder?.full).not.toContain('Official');
    }

    // Streamed orchestrator MUST use transientStream: true so no raw copy with addresses is stored.
    const { ctx, transientFlags } = makeStreamingContext({
      [MA_MILTON_TOWN_MEETING_URL]: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });
    const read = await readMiltonTownMeeting(ctx, { readPdf: () => Promise.resolve(pages) });
    expect(read.kind).toBe('ok');
    expect(transientFlags).toEqual([true]);

    // End-to-end placement: all 277 resolve to Milton's 10 precinct offices; Select Board absorbs 0.
    const unit = makeTownUnit('census:166540', 'Milton town');
    const selectBoardSlug = 'ma-milton-select-board';
    const seatCaps = [28, 30, 30, 29, 23, 29, 27, 31, 31, 21];
    const offices = [
      {
        slug: selectBoardSlug,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'township-board',
        seats: 5,
        label: null,
      },
      ...seatCaps.map((seats, i) => ({
        slug: `ma-milton-rtm-precinct-${String(i + 1)}`,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'township-officer',
        seats,
        label: `Precinct ${String(i + 1)}`,
      })),
    ];
    const records = new Map(
      offices.map((o) => [
        o.slug,
        {
          title:
            o.slug === selectBoardSlug
              ? 'Milton town Select Board'
              : `Milton town Representative Town Meeting, ${o.label ?? ''}`,
          placeholder: o.slug === selectBoardSlug,
        },
      ]),
    );
    const holders = (parsed?.rows ?? [])
      .map(directoryHolderOf)
      .filter((h): h is NonNullable<typeof h> => h !== null);
    const placed = placeDirectoryRows({
      rows: holders,
      units: [unit],
      offices,
      records,
      outcomes: { [MA_MILTON_TOWN_MEETING.key]: 'ok' },
      checkedAt: '2026-12-28T12:00:00.000Z',
      today: '2026-12-28',
    });

    expect(placed.holdings).toHaveLength(277);
    expect(new Set(placed.holdings.map((h) => h.officeKey)).size).toBe(10);
    expect(placed.holdings.filter((h) => h.officeKey === selectBoardSlug)).toHaveLength(0);
  });

  it('Dartmouth OnBoardGOV: routes Town Meeting members by precinct and never onto Select Board', () => {
    const html = `
      <h1>Town Meeting</h1>
      <table>
        <thead>
          <tr><th>Name</th><th>Seat</th><th>Appointed By</th><th>Status</th><th>Term End</th></tr>
        </thead>
        <tbody>
          <tr><td>Avery Birch</td><td>Precinct 1</td><td>Elected</td><td>Active</td><td>04/30/2028</td></tr>
          <tr><td>Jordan Cedar</td><td>Pct. 9</td><td>Elected</td><td>Active</td><td>04/30/2027</td></tr>
        </tbody>
      </table>
    `;
    const parsed = parseOnBoardGovBoardHtml(html, {
      sourceUrl: 'https://onboardgov.dartmouthma.gov/board/100',
      readOn: '2026-12-28',
      unit: { state: 'MA', name: 'Dartmouth', kind: 'town', county: 'Bristol County' },
    });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => [r.officeTitle, r.seat])).toEqual([
      ['Representative Town Meeting Member', 'Precinct 1'],
      ['Representative Town Meeting Member', 'Precinct 9'],
    ]);

    const unit = makeTownUnit('census:166477', 'Dartmouth town');
    const selectBoardSlug = 'ma-dartmouth-select-board';
    const offices = [
      {
        slug: selectBoardSlug,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'township-board',
        seats: 5,
        label: null,
      },
      ...Array.from({ length: 9 }, (_, i) => ({
        slug: `ma-dartmouth-rtm-precinct-${String(i + 1)}`,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'township-officer',
        seats: 34,
        label: `Precinct ${String(i + 1)}`,
      })),
    ];
    const records = new Map(
      offices.map((o) => [
        o.slug,
        {
          title:
            o.slug === selectBoardSlug
              ? 'Dartmouth town Select Board'
              : `Dartmouth town Representative Town Meeting, ${o.label ?? ''}`,
          placeholder: o.slug === selectBoardSlug,
        },
      ]),
    );
    const holders = parsed.rows
      .map(directoryHolderOf)
      .filter((h): h is NonNullable<typeof h> => h !== null);
    const placed = placeDirectoryRows({
      rows: holders,
      units: [unit],
      offices,
      records,
      outcomes: { onboardgov: 'ok' },
      checkedAt: '2026-12-28T12:00:00.000Z',
      today: '2026-12-28',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ma-dartmouth-rtm-precinct-1', 'Avery Birch'],
      ['ma-dartmouth-rtm-precinct-9', 'Jordan Cedar'],
    ]);
    expect(placed.holdings.filter((h) => h.officeKey === selectBoardSlug)).toHaveLength(0);
  });
});
