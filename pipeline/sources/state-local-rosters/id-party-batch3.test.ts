import { describe, expect, it } from 'vitest';
import {
  ID_DEMOCRATIC_COUNTY_OFFICERS,
  ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS,
  SOURCE_IDS,
  idPartyBatch2Period,
  parseIdDemocraticCountyOfficers,
  parseIdDemocraticDistrictChairs,
} from './id-party-batch3.ts';

const ID_SAMPLE_COUNTIES = [
  'Ada',
  'Adams',
  'Bannock',
  'Bear Lake',
  'Benewah',
  'Bingham',
  'Blaine',
  'Boise',
  'Bonner',
  'Bonneville',
  'Boundary',
  'Butte',
  'Camas',
  'Canyon',
  'Caribou',
];

describe('Idaho party batch 2 (Idaho Democratic County Officers & Legislative District Chairs)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual([
      'id-democratic-county-officers',
      'id-democratic-legislative-district-chairs',
    ]);
    expect(idPartyBatch2Period('2026-12-23')).toBe(true);
    expect(idPartyBatch2Period('2025-12-31')).toBe(false);
  });

  it('parses Idaho Democratic County Chairs, State Committeemen, and State Committeewomen', () => {
    const firsts = ['ALEX', 'JORDAN', 'TAYLOR', 'CASEY', 'MORGAN', 'RILEY', 'AVERY', 'DEVON'];
    const lasts = ['SAMPLE', 'EXAMPLE', 'FIXTURE', 'SYNTHETIC', 'DEMO', 'MOCK'];
    let idx = 0;
    const nextName = () => {
      const n = `${firsts[idx % 8] ?? ''} ${lasts[Math.floor(idx / 8) % 6] ?? ''}`;
      idx++;
      return n;
    };
    const cards = ID_SAMPLE_COUNTIES.map((county) => {
      return `<div class="fusion-column-wrapper">
        <h3>${county} County</h3>
        <div class="fusion-text"><p>CHAIR</p></div>
        <div class="fusion-text"><p>${nextName()}</p></div>
        <div class="fusion-text"><p>COMMITTEEMAN</p></div>
        <div class="fusion-text"><p>${nextName()}</p></div>
        <div class="fusion-text"><p>COMMITTEEWOMAN</p></div>
        <div class="fusion-text"><p>${nextName()}</p></div>
        <a href="mailto:chair@example.test">SEND EMAIL</a>
      </div>`;
    }).join('');
    const html = `<html><head><title>Find Your County Party | Idaho Democratic Party</title></head><body>${cards}</body></html>`;

    const read = parseIdDemocraticCountyOfficers(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(ID_DEMOCRATIC_COUNTY_OFFICERS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(45);
    expect(read.rows[0]?.unit.name).toBe('Ada County Democratic Party');
    expect(read.rows[0]?.officeTitle).toBe('County Chair');
    expect(read.rows[1]?.officeTitle).toBe('State Committeeman');
    expect(read.rows[2]?.officeTitle).toBe('State Committeewoman');
  });

  it('parses Idaho Democratic Legislative District Chairs across districts 1-35', () => {
    const firsts = ['ALEX', 'JORDAN', 'TAYLOR', 'CASEY', 'MORGAN', 'RILEY'];
    const lasts = ['SAMPLE', 'EXAMPLE', 'FIXTURE', 'SYNTHETIC', 'DEMO'];
    const cards: string[] = [];
    for (let d = 1; d <= 25; d++) {
      const name = `${firsts[(d - 1) % 6] ?? ''} ${lasts[Math.floor((d - 1) / 6)] ?? ''}`;
      cards.push(`<div class="fusion-column-wrapper">
        <h3>Legislative District ${String(d)}</h3>
        <div class="fusion-text"><p>CHAIR</p></div>
        <div class="fusion-text"><p>${name}</p></div>
        <a href="mailto:ld@example.test">SEND EMAIL</a>
      </div>`);
    }
    const html = `<html><head><title>Find Your District Party | Idaho Democratic Party</title></head><body>${cards.join('')}</body></html>`;

    const read = parseIdDemocraticDistrictChairs(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(25);
    expect(read.rows[0]?.seat).toBe('Legislative District 1');
    expect(read.rows[0]?.officeTitle).toBe('Legislative District Chair, Legislative District 1');
  });
});
