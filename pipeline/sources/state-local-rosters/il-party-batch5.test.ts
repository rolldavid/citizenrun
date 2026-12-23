import { describe, expect, it } from 'vitest';
import {
  IL_DEMOCRATIC_COUNTY_CHAIRS,
  IL_LASALLE_PRECINCT_COMMITTEEPERSONS,
  SOURCE_IDS,
  extractLaSallePdfLinks,
  ilPartyBatch5Period,
  parseIlDemocraticCountyChairs,
  parseLaSalleCommitteepersons,
} from './il-party-batch5.ts';
import type { PdfItem } from './va.ts';

function buildIdccaFixture(): string {
  const rows: readonly (readonly [string, string])[] = Array.from({ length: 22 }, (_, i) => [
    `County${String.fromCharCode(65 + i)}`,
    `Alice${String.fromCharCode(65 + i)} Example`,
  ]);
  const cards = rows.map(([c, n]) => `<div><h4>${n}</h4><p>${c} County</p></div>`).join('\n');
  return `<!doctype html><html><head><title>COUNTY CHAIRS - IDCCA</title></head><body>${cards}</body></html>`;
}

function buildLaSallePdfPages(party: 'DEMOCRATIC' | 'REPUBLICAN'): PdfItem[][] {
  const items: PdfItem[] = [
    { str: `PRECINCT COMMITTEEPERSONS -- ${party}`, x: 200, y: 862, width: 200 },
    { str: 'September 15, 2026', x: 236, y: 841, width: 100 },
    { str: 'PRECINCT', x: 24, y: 823, width: 50 },
    { str: 'NAME', x: 154, y: 823, width: 50 },
    { str: 'ADDRESS', x: 283, y: 823, width: 50 },
    { str: 'CITY', x: 418, y: 823, width: 40 },
    { str: 'PHONE #', x: 502, y: 823, width: 50 },
    { str: 'EMAIL', x: 586, y: 823, width: 50 },
  ];
  const people = [
    ['ADAMS 1 (59)', 'A', 'ALICE EXAMPLE', '100 MAIN ST', 'EARLVILLE', '555-0101', 'a@example.org'],
    ['ADAMS 2 (74)', '', '', '', '', '', ''],
    ['ALLEN (29)', '', 'BOB SAMPLE', '200 OAK RD', 'RANSOM', '555-0102', 'b@example.org'],
    ['BRUCE 1 (36)', '', 'CAROL TESTER', '300 ELM ST', 'STREATOR', '555-0103', ''],
    ['BRUCE 2 (47)', 'A', 'DAVID MOCK', '400 PINE ST', 'STREATOR', '555-0104', ''],
    ['BRUCE 3 (38)', '', 'EVE FIXTURE', '500 MAPLE ST', 'STREATOR', '555-0105', ''],
  ] as const;

  let y = 808;
  for (const [prec, appt, name, addr, city, phone, email] of people) {
    items.push({ str: prec, x: 24, y, width: 60 });
    if (appt) items.push({ str: appt, x: 95, y, width: 10 });
    if (name) items.push({ str: name, x: 154, y, width: 90 });
    if (addr) items.push({ str: addr, x: 283, y, width: 100 });
    if (city) items.push({ str: city, x: 418, y, width: 60 });
    if (phone) items.push({ str: phone, x: 502, y, width: 60 });
    if (email) items.push({ str: email, x: 586, y, width: 90 });
    y -= 16;
  }
  return [items];
}

describe('il-party-batch5', () => {
  it('declares both Illinois source IDs and validates term period', () => {
    expect(SOURCE_IDS).toEqual(['il-lasalle-precinct-committeepersons']);
    expect(ilPartyBatch5Period('2026-12-23')).toBe(true);
    expect(ilPartyBatch5Period('2025-01-01')).toBe(false);
  });

  it('parses IDCCA Democratic county chairs cleanly', () => {
    const res = parseIlDemocraticCountyChairs(buildIdccaFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(IL_DEMOCRATIC_COUNTY_CHAIRS.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.unit.name).toBe('CountyA County Democratic Party');
  });

  it('extracts LaSalle County Clerk Democratic and Republican PDF links', () => {
    const html = `
      <a href="/DocumentCenter/View/470/County-Precinct-Committeemen---Democratic-PDF">Dem</a>
      <a href="/DocumentCenter/View/471/County-Precinct-Committeemen---Republican-PDF">Rep</a>
    `;
    expect(extractLaSallePdfLinks(html)).toEqual({
      democratic:
        'https://lasallecountyil.gov/DocumentCenter/View/470/County-Precinct-Committeemen---Democratic-PDF',
      republican:
        'https://lasallecountyil.gov/DocumentCenter/View/471/County-Precinct-Committeemen---Republican-PDF',
    });
  });

  it('parses LaSalle County Democratic and Republican PC PDFs while dropping PII columns', () => {
    const res = parseLaSalleCommitteepersons(
      buildLaSallePdfPages('DEMOCRATIC'),
      buildLaSallePdfPages('REPUBLICAN'),
      'https://lasallecountyil.gov/DocumentCenter/View/470/County-Precinct-Committeemen---Democratic-PDF',
      'https://lasallecountyil.gov/DocumentCenter/View/471/County-Precinct-Committeemen---Republican-PDF',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(IL_LASALLE_PRECINCT_COMMITTEEPERSONS.key);
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    const alice = res.rows.find((r) => r.party === 'democratic' && r.seat === 'ADAMS 1');
    expect(alice?.holder?.full).toBe('Alice Example');
    expect(alice?.selection).toBe('appointed');
    expect(alice?.asOf).toBe('2026-09-15');
    expect(res.rows.every((r) => !/MAIN ST|555-|@example/i.test(r.quote))).toBe(true);
  });
});
