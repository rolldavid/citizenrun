import { describe, expect, it } from 'vitest';
import { isPublicPartyReader } from './official-affiliation.ts';
import {
  MO_ST_CHARLES_DEMOCRATIC_COMMITTEE,
  MO_ST_CHARLES_PARTY_SOURCES,
  MO_ST_CHARLES_REPUBLICAN_COMMITTEE,
  SOURCE_IDS,
  parseMoStCharlesCommitteePages,
} from './mo-st-charles-party.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const TODAY = '2026-12-27';

const TOWNSHIPS = [
  '01 - Rivers',
  '02 - 1st Capitol',
  '03 - Frontier',
  '04 - Muegge',
  '05 - St. Peters',
  '06 - Harvester',
  '07 - O’Fallon',
  '08 - Spencer Creek',
  '09 - Dardenne',
  '10 - Cottleville',
  '11 - St. Paul',
  '12 - Wentzville',
  '13 - Lake St. Louis',
  '14 - Boone',
] as const;

function buildStCharlesPdfItems(opts: {
  readonly party: 'republican' | 'democratic';
  readonly asOf: string;
  readonly vacantIndices: ReadonlySet<number>;
}): PdfItem[] {
  const heading =
    opts.party === 'republican'
      ? 'St. Charles County, MO Republican Central Committee (SCCRCC)'
      : 'St. Charles County, MO Democratic Central Committee (SCCDCC)';
  const items: PdfItem[] = [
    { str: heading, x: 46, y: 740, width: 350 },
    { str: 'Officers: Chairman', x: 46, y: 710, width: 100 },
    { str: 'Example', x: 241, y: 710, width: 50 },
    { str: 'Alex', x: 311, y: 710, width: 40 },
    { str: 'chair@example.org', x: 393, y: 710, width: 120 },
    { str: 'Township', x: 46, y: 612, width: 50 },
    { str: 'Position', x: 146, y: 612, width: 50 },
    { str: 'Last Name', x: 241, y: 612, width: 60 },
    { str: 'First Name', x: 311, y: 612, width: 60 },
    { str: 'E-Mail', x: 393, y: 612, width: 40 },
  ];

  let rowIdx = 0;
  for (const twp of TOWNSHIPS) {
    for (const pos of ['Committeeman', 'Committeewoman'] as const) {
      const y = 597 - rowIdx * 15;
      items.push({ str: twp, x: 46, y, width: 90 });
      items.push({ str: pos, x: 146, y, width: 80 });
      if (opts.vacantIndices.has(rowIdx)) {
        // Real PDF emits "VACANT VACANT" as a single text token across Last/First columns.
        items.push({ str: 'VACANT VACANT', x: 241, y, width: 110 });
      } else {
        const suffix =
          String.fromCharCode(65 + Math.floor(rowIdx / 26)) +
          String.fromCharCode(97 + (rowIdx % 26));
        items.push({ str: `Member${suffix}`, x: 241, y, width: 60 });
        items.push({
          str: rowIdx === 3 ? 'Martha “Marty”' : `Jordan${suffix}`,
          x: 311,
          y,
          width: 70,
        });
        items.push({ str: `member${String(rowIdx)}@example.org`, x: 393, y, width: 130 });
      }
      rowIdx++;
    }
  }

  items.push({ str: '636-555-0100', x: 46, y: 120, width: 80 });
  items.push({ str: `as of ${opts.asOf}`, x: 46, y: 100, width: 100 });
  return items;
}

describe('St. Charles County, Missouri central committee rosters', () => {
  it('exports both party sources and excludes both from isPublicPartyReader', () => {
    expect(SOURCE_IDS).toEqual([
      'mo-st-charles-republican-committee',
      'mo-st-charles-democratic-committee',
    ]);
    expect(MO_ST_CHARLES_PARTY_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    for (const key of SOURCE_IDS) {
      expect(isPublicPartyReader(key)).toBe(false);
    }
  });

  it('parses Republican (27 filled + 1 VACANT) and Democratic (20 filled + 8 VACANT) rosters with zero PII', () => {
    const repItems = buildStCharlesPdfItems({
      party: 'republican',
      asOf: '10/31/2026',
      vacantIndices: new Set([14]),
    });
    const repRead = parseMoStCharlesCommitteePages(
      'republican',
      [repItems],
      MO_ST_CHARLES_REPUBLICAN_COMMITTEE.url,
      TODAY,
    );
    expect(repRead.kind).toBe('ok');
    if (repRead.kind !== 'ok') return;
    expect(repRead.rows).toHaveLength(28);
    expect(repRead.counts.holders).toBe(27);
    expect(repRead.counts.droppedContact).toBe(0);
    expect(repRead.rows.filter((r) => r.holder === null && r.role === 'Vacant')).toHaveLength(1);
    expect(repRead.rows[0]?.asOf).toBe('2026-10-31');
    // Preserves St. Peters, St. Paul, and Lake St. Louis townships without false street-address flags.
    expect(repRead.rows.some((r) => r.seat === 'St. Peters Township')).toBe(true);
    expect(repRead.rows.some((r) => r.seat === 'St. Paul Township')).toBe(true);
    expect(repRead.rows.some((r) => r.seat === 'Lake St. Louis Township')).toBe(true);
    expect(JSON.stringify(repRead.rows)).not.toMatch(/@|636-555-0100/u);
    for (const r of repRead.rows) expect(rowCarriesContact(r)).toBe(false);

    const demItems = buildStCharlesPdfItems({
      party: 'democratic',
      asOf: '11/05/2026',
      vacantIndices: new Set([9, 14, 16, 19, 21, 23, 26, 27]),
    });
    // Uses internal PDF date (2026-11-05), ignoring old 2022_9-6-23 upload filename.
    const demRead = parseMoStCharlesCommitteePages(
      'democratic',
      [demItems],
      MO_ST_CHARLES_DEMOCRATIC_COMMITTEE.url,
      TODAY,
    );
    expect(demRead.kind).toBe('ok');
    if (demRead.kind !== 'ok') return;
    expect(demRead.rows).toHaveLength(28);
    expect(demRead.counts.holders).toBe(20);
    expect(demRead.rows.filter((r) => r.holder === null && r.role === 'Vacant')).toHaveLength(8);
    expect(demRead.rows[0]?.asOf).toBe('2026-11-05');
    expect(JSON.stringify(demRead.rows)).not.toMatch(/@|636-555-0100/u);
  });

  it('rejects stale pre-August-2026 lists (e.g. January 2024)', () => {
    const staleItems = buildStCharlesPdfItems({
      party: 'republican',
      asOf: '01/15/2024',
      vacantIndices: new Set([14]),
    });
    expect(
      parseMoStCharlesCommitteePages(
        'republican',
        [staleItems],
        MO_ST_CHARLES_REPUBLICAN_COMMITTEE.url,
        TODAY,
      ).kind,
    ).toBe('format');
  });
});
