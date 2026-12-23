import { describe, expect, it } from 'vitest';
import {
  NC_BUNCOMBE_DEMOCRATIC_COMMITTEE,
  NC_DEMOCRATIC_COUNTY_CHAIRS,
  SOURCE_IDS,
  ncPartyBatch1Period,
  parseBuncombeDemocraticCommittee,
  parseNcDemocraticCountyChairs,
} from './nc-party-batch1.ts';

const NC_SAMPLE_COUNTIES = [
  'Alamance',
  'Alexander',
  'Alleghany',
  'Anson',
  'Ashe',
  'Avery',
  'Beaufort',
  'Bertie',
  'Bladen',
  'Brunswick',
  'Buncombe',
  'Burke',
  'Cabarrus',
  'Caldwell',
  'Camden',
  'Carteret',
  'Caswell',
  'Catawba',
  'Chatham',
  'Cherokee',
  'Chowan',
  'Clay',
  'Cleveland',
  'Columbus',
  'Craven',
  'Cumberland',
  'Currituck',
  'Dare',
  'Davidson',
  'Davie',
  'Duplin',
  'Durham',
  'Edgecombe',
  'Forsyth',
  'Franklin',
  'Gaston',
  'Gates',
  'Graham',
  'Granville',
  'Greene',
  'Guilford',
  'Halifax',
  'Harnett',
  'Haywood',
  'Henderson',
  'Hertford',
  'Hoke',
  'Hyde',
  'Iredell',
  'Jackson',
  'Johnston',
  'Jones',
  'Lee',
  'Lenoir',
  'Lincoln',
  'Macon',
  'Madison',
  'Martin',
  'McDowell',
  'Mecklenburg',
  'Mitchell',
  'Montgomery',
];

describe('North Carolina party batch 1 (NCDP County Chairs, Buncombe County Committee)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual(['nc-democratic-county-chairs', 'nc-buncombe-democratic-committee']);
    expect(ncPartyBatch1Period('2026-12-23')).toBe(true);
    expect(ncPartyBatch1Period('2025-12-31')).toBe(false);
  });

  it('parses NCDP county chairs and skips Contact NCDP vacancies and mailto links', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey', 'Morgan', 'Riley', 'Avery', 'Devon'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic', 'Demo', 'Mock', 'Specimen', 'Test'];
    const cards = NC_SAMPLE_COUNTIES.map((county, i) => {
      const name = `${firsts[i % 8] ?? ''} ${lasts[Math.floor(i / 8)] ?? ''}`;
      return `<div class="locality-item">
        <h3 class="locality-title"><a href="https://example.test">${county}</a></h3>
        <div class="excerpt"><p>${name}, Chair</p></div>
        <div class="icons-wrapper"><a href="mailto:chair@example.test">Email</a></div>
      </div>`;
    }).join('');
    const html = `<html><head><title>County Parties | North Carolina Democratic Party</title></head><body>
      ${cards}
      <div class="locality-item"><h3 class="locality-title"><a>Tyrrell</a></h3><div class="excerpt"><p>Contact NCDP</p></div></div>
    </body></html>`;

    const read = parseNcDemocraticCountyChairs(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(NC_DEMOCRATIC_COUNTY_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(62);
    expect(read.rows.some((r) => r.unit.name.includes('Tyrrell'))).toBe(false);
    expect(read.rows.some((r) => r.quote.includes('@'))).toBe(false);
  });

  it('parses Buncombe County Democratic Officers and State Executive Committee members', () => {
    const officers = [
      {
        title: 'Alex Sample',
        description: '<p>(she/her)<br>CHAIR</p><p>Bio text ignored.</p>',
        button: { buttonLink: 'mailto:chair@example.test' },
      },
      {
        title: 'Jordan Example',
        description: '<p>FIRST VICE CHAIR</p>',
      },
      {
        title: '',
        description: '<p>TREASURER</p>',
      },
    ];
    const clusters = [{ title: 'Downtown', description: '<p>1.1</p><p>Cluster Leader</p>' }];
    const secNames = [
      'Taylor Fixture',
      'Casey Synthetic',
      'Morgan Demo',
      'Riley Mock',
      'Avery Specimen',
      'Devon Test',
      'Quinn Alpha',
      'Parker Beta',
      'Skyler Gamma',
      'Rowan Delta',
      'Harper Epsilon',
      'Sage Zeta',
      'Blair Eta',
      'Drew Theta',
    ];
    const sec = secNames.map((title) => ({ title, description: '' }));
    const esc = (o: unknown) => JSON.stringify(o).replaceAll('"', '&quot;');
    const html = `<html><head><title>Party Leaders — Buncombe Dems</title></head><body>
      <div data-current-context="${esc({ userItems: officers })}"></div>
      <div data-current-context="${esc({ userItems: clusters })}"></div>
      <div data-current-context="${esc({ userItems: sec })}"></div>
    </body></html>`;

    const read = parseBuncombeDemocraticCommittee(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(NC_BUNCOMBE_DEMOCRATIC_COMMITTEE.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(16);
    expect(read.rows[0]?.officeTitle).toBe('Chair');
    expect(read.rows[1]?.officeTitle).toBe('First Vice Chair');
    expect(read.rows[2]?.officeTitle).toBe('State Executive Committee Member');
  });
});
