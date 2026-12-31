import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  SOURCE_IDS,
  WV_SOS_PARTY_BATCH23_SOURCES,
  parseWvCountyExecutivePages,
  parseWvDistrictExecutiveBundle,
  parseWvStateExecutivePages,
  wvSosPartyBatch23Period,
} from './wv-sos-party-batch23.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__');

function rowItems(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: 10 }));
}

describe('wv-sos-party-batch23 (WV SOS statutory executive committees)', () => {
  it('declares all six WV SOS executive committee sources and period bounds', () => {
    expect(WV_SOS_PARTY_BATCH23_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(wvSosPartyBatch23Period('2026-12-23')).toBe(true);
    expect(wvSosPartyBatch23Period('2030-06-30')).toBe(true);
    expect(wvSosPartyBatch23Period('2026-05-01')).toBe(false);
    expect(wvSosPartyBatch23Period('2030-07-01')).toBe(false);
  });

  it('parses County Executive Committee PDF rows, skips VACANT, and captures Appointed dates', () => {
    const page: PdfItem[] = [
      ...rowItems(720, [
        [62, 'POSITION TYPE'],
        [126, 'PARTY'],
        [166, 'COUNTY'],
        [246, 'DISTRICT'],
        [327, 'GENDER'],
        [404, 'NAME'],
        [469, 'Elected/Appointed'],
        [534, 'Date'],
      ]),
      ...rowItems(700, [
        [72, 'COUNTY'],
        [134, 'D'],
        [164, 'BARBOUR'],
        [249, 'NORTH'],
        [337, 'F'],
        [391, 'ALICE SAMPLE'],
        [485, 'Elected'],
        [528, '5/12/2026'],
      ]),
      ...rowItems(685, [
        [72, 'COUNTY'],
        [134, 'D'],
        [164, 'BARBOUR'],
        [249, 'SOUTH'],
        [337, 'M'],
        [391, 'BOB EXAMPLE'],
        [482, 'Appointed'],
        [528, '8/10/2026'],
      ]),
      ...rowItems(670, [
        [72, 'COUNTY'],
        [134, 'D'],
        [164, 'BARBOUR'],
        [249, 'WEST'],
        [337, 'F'],
        [391, 'VACANT'],
      ]),
    ];

    const res = parseWvCountyExecutivePages([page], 'democratic', '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(1);
    expect(res.rows[0]?.unit.county).toBe('Barbour County');
    expect(res.rows[0]?.holder?.full).toBe('Alice Sample');
    expect(res.rows[0]?.selection).toBe('elected');
    expect(res.rows[0]?.termStart).toBe('2026-07-01');
    expect(res.rows[0]?.termEnd).toBe('2030-06-30');
    expect(res.rows[1]?.holder?.full).toBe('Bob Example');
    expect(res.rows[1]?.selection).toBe('appointed');
    expect(res.rows[1]?.termStart).toBe('2026-08-10');
    expect(res.rows[1]?.termEnd).toBe('2030-06-30');
    expect(res.rows[1]?.asOf).toBe('2026-08-10');
  });

  it('recovers center-aligned wide districts, long names, blank-county state seats, and future-date typos from real PDF geometry', () => {
    const fixture = JSON.parse(
      readFileSync(join(FIXTURES, 'wv-sos-executive-committees.json'), 'utf8'),
    ) as {
      readonly repCountyPage: readonly PdfItem[];
      readonly demCountyPage: readonly PdfItem[];
      readonly demStatePage: readonly PdfItem[];
    };

    const repCounty = parseWvCountyExecutivePages(
      [fixture.repCountyPage],
      'republican',
      '2026-12-27',
    );
    expect(repCounty.kind).toBe('ok');
    if (repCounty.kind !== 'ok') return;
    expect(repCounty.rows).toHaveLength(2);
    expect(repCounty.counts.unread).toBe(1);
    expect(repCounty.rows[0]?.unit.name).toBe('Lewis County Republican Party');
    expect(repCounty.rows[0]?.seat).toBe('Courthouse-Collins Settlement');
    expect(repCounty.rows[0]?.holder?.full).toBe('Alice Sample');
    expect(repCounty.rows[0]?.termStart).toBe('2026-07-01');
    expect(repCounty.rows[0]?.termEnd).toBe('2030-06-30');
    // Future-year clerical typo (10/21/2027) falls back to statutory 2026-07-01 and never poisons asOf.
    expect(repCounty.rows[1]?.holder?.full).toBe('Beth Example');
    expect(repCounty.rows[1]?.termStart).toBe('2026-07-01');
    expect(repCounty.rows[1]?.asOf).toBe('2026-05-12');

    const demCounty = parseWvCountyExecutivePages(
      [fixture.demCountyPage],
      'democratic',
      '2026-12-27',
    );
    expect(demCounty.kind).toBe('ok');
    if (demCounty.kind !== 'ok') return;
    expect(demCounty.rows).toHaveLength(2);
    expect(demCounty.rows[0]?.unit.name).toBe('Monongalia County Democratic Party');
    expect(demCounty.rows[0]?.holder?.full).toBe('Caroline Montgomery Example');
    expect(demCounty.rows[1]?.termStart).toBe('2026-08-10');

    const demState = parseWvStateExecutivePages([fixture.demStatePage], 'democratic', '2026-12-27');
    expect(demState.kind).toBe('ok');
    if (demState.kind !== 'ok') return;
    expect(demState.rows).toHaveLength(1);
    expect(demState.rows[0]?.officeTitle).toBe('State Executive Committee Member, District 3');
    expect(demState.rows[0]?.seat).toBe('District 3');
    expect(demState.rows[0]?.holder?.full).toBe('Elena Sample');
    expect(demState.rows[0]?.termStart).toBe('2026-07-01');
    expect(demState.rows[0]?.termEnd).toBe('2030-06-30');
  });

  it('parses State Executive Committee PDF where DISTRICT precedes COUNTY', () => {
    const page: PdfItem[] = [
      ...rowItems(720, [
        [62, 'POSITION TYPE'],
        [189, 'PARTY'],
        [228, 'DISTRICT'],
        [275, 'GENDER'],
        [320, 'COUNTY'],
        [401, 'NAME'],
        [466, 'Elected/Appointed'],
        [535, 'Date'],
      ]),
      ...rowItems(700, [
        [106, 'STATE'],
        [197, 'R'],
        [240, '3'],
        [285, 'F'],
        [325, 'WOOD'],
        [378, 'CAROL TESTER'],
        [482, 'Elected'],
        [528, '5/12/2026'],
      ]),
    ];

    const res = parseWvStateExecutivePages([page], 'republican', '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.bodyName).toBe('West Virginia Republican State Executive Committee');
    expect(res.rows[0]?.officeTitle).toBe('State Executive Committee Member, District 3');
    expect(res.rows[0]?.seat).toBe('District 3 (Wood County)');
    expect(res.rows[0]?.holder?.full).toBe('Carol Tester');
  });

  it('bundles Congressional, Senatorial, and Delegate district executive committees', () => {
    const header = rowItems(720, [
      [63, 'POSITION TYPE'],
      [131, 'PARTY'],
      [174, 'COUNTY'],
      [222, 'DISTRICT'],
      [270, 'GENDER'],
      [354, 'NAME'],
      [426, 'Elected/Appointed'],
      [514, 'Date'],
    ]);
    const congPage: PdfItem[] = [
      ...header,
      ...rowItems(700, [
        [59, 'CONGRESSIONAL'],
        [140, 'D'],
        [171, 'BERKELEY'],
        [234, '2'],
        [281, 'M'],
        [339, 'DAVID SAMPLE'],
        [443, 'Elected'],
        [507, '5/12/2026'],
      ]),
    ];
    const senPage: PdfItem[] = [
      ...header,
      ...rowItems(700, [
        [59, 'SENATORIAL'],
        [140, 'D'],
        [171, 'OHIO'],
        [234, '1'],
        [281, 'F'],
        [339, 'EVA EXAMPLE'],
        [443, 'Elected'],
        [507, '5/12/2026'],
      ]),
    ];

    const res = parseWvDistrictExecutiveBundle(
      [
        {
          url: 'https://sos.wv.gov/media/515/download?inline',
          type: 'CONGRESSIONAL',
          pages: [congPage],
        },
        {
          url: 'https://sos.wv.gov/media/519/download?inline',
          type: 'SENATORIAL',
          pages: [senPage],
        },
      ],
      'democratic',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.counts.documents).toBe(2);
    expect(res.rows[0]?.officeTitle).toBe('Congressional Executive Committee Member, District 2');
    expect(res.rows[1]?.officeTitle).toBe('Senatorial Executive Committee Member, District 1');
  });
});
