import { describe, expect, it } from 'vitest';
import {
  NJ_DEMOCRATIC_COUNTY_CHAIRS,
  NJ_DEMOCRATIC_STATE_COMMITTEE,
  NJ_REPUBLICAN_COUNTY_CHAIRS,
  SOURCE_IDS,
  njPartyBatch4Period,
  parseNjDemocraticCountyChairs,
  parseNjDemocraticStateCommittee,
  parseNjRepublicanCountyChairs,
} from './nj-party-batch4.ts';

const COUNTIES_16 = [
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
];

describe('New Jersey party batch 4 (Dem County Chairs, Dem State Committee, GOP County Chairs)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual([
      'nj-democratic-county-chairs',
      'nj-democratic-state-committee',
      'nj-republican-county-chairs',
    ]);
    expect(njPartyBatch4Period('2026-12-23')).toBe(true);
    expect(njPartyBatch4Period('2025-12-31')).toBe(false);
    expect(njPartyBatch4Period('2028-07-01')).toBe(false);
  });

  it('parses NJ Democratic County Chairs and strips mailto email addresses', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic'];
    const cards = COUNTIES_16.map((county, i) => {
      const name = `${firsts[i % 4] ?? ''} ${lasts[Math.floor(i / 4)] ?? ''}`;
      return `<div class="card"><h4>${county}</h4><div data-field="individualDescription"><h6>Chair</h6><p>${name}<br><a href="mailto:chair@example.test">chair@example.test</a></p></div></div>`;
    }).join('');
    const html = `<html><head><title>County Parties — New Jersey Democratic Party</title></head><body>${cards}</body></html>`;

    const read = parseNjDemocraticCountyChairs(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(NJ_DEMOCRATIC_COUNTY_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(16);
    expect(read.rows[0]?.unit.name).toBe('Atlantic County Democratic Party');
    expect(read.rows.some((r) => r.quote.includes('@'))).toBe(false);
  });

  it('parses NJ Democratic State Committee members across counties', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey', 'Morgan', 'Riley', 'Avery', 'Devon'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic', 'Demo', 'Mock', 'Specimen'];
    let idx = 0;
    const sections = COUNTIES_16.slice(0, 14)
      .map((county) => {
        const lis: string[] = [];
        for (let j = 0; j < 4; j++) {
          const name = `${firsts[idx % firsts.length] ?? ''} ${lasts[Math.floor(idx / firsts.length)] ?? ''}`;
          idx++;
          lis.push(`<li><p>${name}</p></li>`);
        }
        return `<div><div data-field="title"><h5>${county} County</h5></div><div data-field="value"><ul>${lis.join('')}</ul></div></div>`;
      })
      .join('');
    const html = `<html><head><title>State Committee Members — New Jersey Democratic Party</title></head><body>${sections}</body></html>`;

    const read = parseNjDemocraticStateCommittee(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(NJ_DEMOCRATIC_STATE_COMMITTEE.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(56);
    expect(read.rows[0]?.officeTitle).toBe('Democratic State Committee Member, Atlantic County');
  });

  it('parses NJ Republican County Chairs and strips Hon. honorifics', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic'];
    const cols = COUNTIES_16.map((county, i) => {
      const name = `${firsts[i % 4] ?? ''} ${lasts[Math.floor(i / 4)] ?? ''}`;
      return `<div class="wp-block-column"><h4>${county}</h4><p><strong>Hon. ${name}</strong><br>Chairman</p></div>`;
    }).join('');
    const html = `<html><head><title>County Leadership – New Jersey Republican Party</title></head><body>${cols}</body></html>`;

    const read = parseNjRepublicanCountyChairs(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(NJ_REPUBLICAN_COUNTY_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(16);
    expect(read.rows[0]?.holder?.full).toBe('Alex Sample');
    expect(read.rows[0]?.party).toBe('republican');
  });
});
