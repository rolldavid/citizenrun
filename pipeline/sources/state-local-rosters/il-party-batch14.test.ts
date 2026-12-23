import { describe, expect, it } from 'vitest';
import {
  ilPartyBatch14Period,
  parseIlDemocraticCountyChairs,
  SOURCE_IDS,
} from './il-party-batch14.ts';
import { rowCarriesContact } from './types.ts';

const SAMPLE_COUNTIES = [
  'Adams',
  'Alexander',
  'Bond',
  'Boone',
  'Brown',
  'Bureau',
  'Calhoun',
  'Carroll',
  'Cass',
  'Champaign',
  'Christian',
  'Clark',
  'Clay',
  'Clinton',
  'Coles',
  'Cook',
  'Crawford',
  'Cumberland',
  'DeKalb',
  'DeWitt',
  'Douglas',
  'DuPage',
  'Edgar',
  'Edwards',
  'Effingham',
  'Fayette',
  'Ford',
  'Franklin',
  'Fulton',
  'Gallatin',
  'Greene',
  'Grundy',
  'Hamilton',
  'Hancock',
  'Hardin',
  'Henderson',
  'Henry',
  'Iroquois',
  'Jackson',
  'Jasper',
  'Jefferson',
  'Jersey',
  'Jo Daviess',
  'Johnson',
  'Kane',
  'Kankakee',
  'Kendall',
  'Knox',
  'LaSalle',
  'Lake',
  'Lawrence',
  'Lee',
];

const FIRSTS = [
  'Alex',
  'Jordan',
  'Morgan',
  'Taylor',
  'Casey',
  'Riley',
  'Avery',
  'Skyler',
  'Quinn',
  'Reese',
  'Devon',
  'Cameron',
  'Drew',
];
const LASTS = [
  'Mercer',
  'Vance',
  'Reyes',
  'Brooks',
  'Patel',
  'Novak',
  'Hollis',
  'Sutton',
  'Bauer',
  'Keller',
];

function makeIdccaHtml(): string {
  const cards = SAMPLE_COUNTIES.map((county, idx) => {
    const first = FIRSTS[idx % FIRSTS.length] ?? 'Alex';
    const last = LASTS[Math.floor(idx / FIRSTS.length) % LASTS.length] ?? 'Mercer';
    const prefix = idx === 0 ? 'Dr. ' : '';
    return `<div class="frm8"><div>${prefix}${first} ${last}</div><div>${county} County</div><div></div></div>`;
  }).join('\n');
  const vacant = `<div class="frm8"><div>Vacant Seat</div><div>Logan County</div></div>`;
  return `<!doctype html><html><head><title>COUNTY CHAIRS - IDCCA</title></head><body>${cards}${vacant}</body></html>`;
}

describe('il-party-batch14 (Illinois Democratic County Chairs)', () => {
  it('parses sitting Illinois county chairs and strips honorifics and vacancies', () => {
    const read = parseIlDemocraticCountyChairs(makeIdccaHtml(), '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[0]);
    expect(read.rows.length).toBe(SAMPLE_COUNTIES.length);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.holder?.full).toBe('Alex Mercer');
    expect(read.rows[0]?.unit.name).toBe('Adams County Democratic Party');
    expect(read.rows[0]?.party).toBe('democratic');
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('rejects out-of-period dates and malformed HTML', () => {
    expect(ilPartyBatch14Period('2026-12-23')).toBe(true);
    expect(ilPartyBatch14Period('2025-12-31')).toBe(false);
    expect(parseIlDemocraticCountyChairs('<title>Other</title>', '2026-12-23').kind).toBe('format');
  });
});
