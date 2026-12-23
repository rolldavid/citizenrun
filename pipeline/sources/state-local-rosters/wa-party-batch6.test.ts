import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  WA_REPUBLICAN_COUNTY_OFFICERS,
  parseWaRepublicanCountyOfficers,
  waPartyBatch5Period,
} from './wa-party-batch6.ts';

const WA_SAMPLE_COUNTIES = [
  'Adams',
  'Asotin',
  'Benton',
  'Chelan',
  'Clallam',
  'Clark',
  'Columbia',
  'Cowlitz',
  'Douglas',
  'Ferry',
  'Franklin',
  'Garfield',
  'Grant',
  'Grays Harbor',
  'Island',
  'Jefferson',
  'King',
  'Kitsap',
  'Kittitas',
  'Klickitat',
  'Lewis',
  'Lincoln',
];

describe('Washington party batch 5 (WSRP State Committee & County Chairs)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual(['wa-republican-county-officers']);
    expect(waPartyBatch5Period('2026-12-23')).toBe(true);
    expect(waPartyBatch5Period('2025-12-31')).toBe(false);
  });

  it('parses County Chairmen, State Committeewomen, and State Committeemen and drops mailto links', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey', 'Morgan', 'Riley', 'Avery', 'Devon'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic', 'Demo', 'Mock', 'Specimen', 'Test'];
    let idx = 0;
    const nextName = () => {
      const n = `${firsts[idx % 8] ?? ''} ${lasts[Math.floor(idx / 8) % 8] ?? ''}`;
      idx++;
      return n;
    };
    const blocks = WA_SAMPLE_COUNTIES.map((county) => {
      return `<div class="fusion-text">
        <h2><a href="https://example.test">${county} County</a></h2>
        <ul>
          <li><strong><a href="mailto:chair@example.test">${nextName()}</a></strong>,&nbsp;Chairman</li>
          <li><strong><a href="mailto:scw@example.test">${nextName()}</a></strong>,&nbsp;State Committeewoman</li>
          <li><strong><a href="mailto:scm@example.test">${nextName()}</a></strong>, State Committeeman</li>
        </ul>
      </div>`;
    }).join('');
    const html = `<html><head><title>State Committee &amp; County Parties - Washington State Republican Party</title></head><body>${blocks}</body></html>`;

    const read = parseWaRepublicanCountyOfficers(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(WA_REPUBLICAN_COUNTY_OFFICERS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(66);
    expect(read.rows[0]?.unit.name).toBe('Adams County Republican Party');
    expect(read.rows[0]?.officeTitle).toBe('County Chairman');
    expect(read.rows[1]?.officeTitle).toBe('State Committeewoman');
    expect(read.rows[2]?.officeTitle).toBe('State Committeeman');
    expect(read.rows.some((r) => r.quote.includes('@'))).toBe(false);
  });
});
