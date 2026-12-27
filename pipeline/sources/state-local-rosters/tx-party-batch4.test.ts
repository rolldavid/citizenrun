import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  TX_ATASCOSA_REPUBLICAN_CHAIRS,
  TX_GILLESPIE_REPUBLICAN_CHAIRS,
  TX_HAYS_DEMOCRATIC_CHAIRS,
  TX_LUBBOCK_REPUBLICAN_CHAIRS,
  TX_ROCKWALL_REPUBLICAN_CHAIRS,
  parseAtascosaParty,
  parseGillespieParty,
  parseHaysDemParty,
  parseLubbockParty,
  parseRockwallParty,
  txBatch4District,
  txBatch4Fallback,
  txBatch4Period,
  txBatch4Title,
  txBatch4Unit,
} from './tx-party-batch4.ts';

const SYNTHETIC_FIRST = [
  'Alex',
  'Jordan',
  'Taylor',
  'Casey',
  'Morgan',
  'Riley',
  'Avery',
  'Devon',
  'Quinn',
  'Parker',
  'Skyler',
  'Rowan',
  'Emery',
  'Finley',
  'Hayden',
  'Logan',
  'Reese',
  'Sawyer',
  'Kendall',
  'Blake',
  'Drew',
  'Jamie',
  'Kerry',
  'Lane',
  'Noel',
  'Peyton',
  'Robin',
  'Sage',
  'Tatum',
  'Val',
];

describe('Texas party batch 4 (Lubbock, Gillespie, Atascosa, Hays, Rockwall)', () => {
  it('validates the review period and fallback reservation', () => {
    expect(txBatch4Period('2026-12-22')).toBe(true);
    expect(txBatch4Period('2026-12-01')).toBe(false);
    expect(txBatch4Period('2028-01-01')).toBe(false);

    const rows = [
      { officeKey: 'tx-1', proof: { source_url: TX_LUBBOCK_REPUBLICAN_CHAIRS.url } },
      { officeKey: 'tx-2', proof: { source_url: TX_LUBBOCK_REPUBLICAN_CHAIRS.url } },
      { officeKey: 'tx-3', proof: { source_url: TX_HAYS_DEMOCRATIC_CHAIRS.url } },
    ];
    const kept = txBatch4Fallback(
      rows,
      [{ office_key: 'tx-1', until: null }],
      [{ office_key: 'tx-3' }],
    );
    expect(kept.map((r) => r.officeKey)).toEqual(['tx-2']);
  });

  it('parses Lubbock County GOP cards and refuses pages with terms links', () => {
    const cards = Array.from({ length: 22 }, (_, i) => {
      const pct = i + 1;
      const first = SYNTHETIC_FIRST[i] ?? 'Alex';
      const name = i === 2 ? 'Vacant' : `${first} Sample`;
      return `<div><div><h5>Precinct ${String(pct)}</h5></div><div><h4>${name}</h4></div></div>`;
    }).join('');
    const html = `<html><head><title>Precinct Chairs | Lubbock County Republican Party</title></head><body>${cards}</body></html>`;
    const read = parseLubbockParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(TX_LUBBOCK_REPUBLICAN_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.length).toBeGreaterThanOrEqual(1);
    expect(read.rows.some((r) => r.holder?.full === 'Vacant')).toBe(false);

    const refused = parseLubbockParty(
      html.replace('</body>', '<a href="/terms">Terms of Service</a></body>'),
      '2026-12-22',
    );
    expect(refused.kind).toBe('refused');
  });

  it('parses Gillespie County GOP blurbs and drops emails/phones', () => {
    const blurbList: readonly (readonly [string, string])[] = [
      ['Alex Sample', 'Precinct 1 Chair'],
      ['Jordan Example', 'Precinct 2 Chair'],
      ['Taylor Placeholder', 'Precinct 3 Chair'],
      ['Casey Synthetic', 'Precinct 4 Chair'],
      ['Vacant', 'Precinct 5 Chair'],
      ['Morgan Fixture', 'County Chairman'],
    ];
    const blurbs = blurbList
      .map(
        ([name, label]) =>
          `<div class="et_pb_blurb_content"><h4 class="et_pb_module_header">${name}</h4><p>${label}</p><p>chair@example.org 830-555-0199</p></div>`,
      )
      .join('');
    const html = `<html><head><title>About - Gillespie County Republican Party</title></head><body><section id="precinctchairs">${blurbs}</section></body></html>`;
    const read = parseGillespieParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(TX_GILLESPIE_REPUBLICAN_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.length).toBeGreaterThanOrEqual(1);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('555');
    }
  });

  it('parses Atascosa County GOP headings and omits Vacant entries', () => {
    const headings = [
      'Alex Sample - Precinct 1 Chair',
      'Jordan Example - Precinct 2 Chair',
      'Vacant - Precinct 3 Chair',
      'Taylor Placeholder - Precinct 4 Chair',
      'Casey Synthetic - Precinct 5 Chair',
      'Morgan Fixture - Precinct 6 Chair',
      'Riley Dummy - Precinct 7 Chair',
      'Avery Mock - Precinct 8 Chair',
      'Devon Testperson - Precinct 9 Chair',
      'Quinn Demo - Precinct 10 Chair',
      'Parker Specimen - Precinct 11 Chair',
    ]
      .map((h) => `<h3>${h}</h3><p>contact@example.org</p>`)
      .join('');
    const html = `<html><head><title>Atascosa County Republican Party Executive Committee</title></head><body>${headings}</body></html>`;
    const read = parseAtascosaParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(TX_ATASCOSA_REPUBLICAN_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.some((r) => r.holder?.full === 'Vacant')).toBe(false);
  });

  it('parses Hays County Democratic table across actual 2020 VTDs and resolves placement helpers', () => {
    const validCodes = [
      '113',
      '114',
      '115',
      '120',
      '121',
      '122',
      '123',
      '125',
      '126',
      '127',
      '128',
      '129',
      '130',
      '220',
      '221',
      '222',
      '223',
      '224',
      '225',
      '226',
      '227',
      '228',
      '229',
      '230',
      '231',
      '232',
    ];
    const tableRows = [
      '<tr><td></td><td>Alex Sample City: San Marcos Precinct #110</td><td><a href="mailto:a@example.org">Email</a></td></tr>',
      '<tr><td></td><td>Jordan Example City: San Marcos Precinct #111</td><td><a href="mailto:b@example.org">Email</a></td></tr>',
      '<tr><td></td><td>AVAILABLE City: San Marcos Precinct #112</td><td>Email</td></tr>',
      '<tr><td></td><td>Taylor Placeholder City: Kyle Precinct #203</td><td>Email</td></tr>',
      ...validCodes.map((code, idx) => {
        const first = SYNTHETIC_FIRST[idx] ?? 'Alex';
        return `<tr><td></td><td>${first} Synthetic City: Kyle Precinct #${code}</td><td>Email</td></tr>`;
      }),
    ].join('');
    const html = `<html><head><title>Precinct Chair Leads &amp; Precinct Chairs | The Hays County Democratic Party</title></head><body><table><tr><td>Lead</td></tr></table><table>${tableRows}</table></body></html>`;
    const read = parseHaysDemParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(TX_HAYS_DEMOCRATIC_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(28);
    expect(read.rows[0]?.seat).toBe('000110');
    expect(read.rows[0]?.quote).not.toContain('mailto');

    const first = read.rows[0];
    expect(first?.holder).toBeTruthy();
    if (!first?.holder) return;
    expect(txBatch4Title(first.unit.name, first.officeTitle ?? '', first.seat)).toBe(
      'Hays County Democratic Party Precinct Chair, Precinct 000110',
    );
    const holder: DirectoryHolder = {
      directory: TX_HAYS_DEMOCRATIC_CHAIRS.key,
      unit_name: first.unit.name,
      unit_kind: null,
      office_title: first.officeTitle,
      body_name: null,
      seat: first.seat,
      name: first.holder.full,
      first: first.holder.first,
      middle: first.holder.middle,
      last: first.holder.last,
      suffix: first.holder.suffix,
      role: null,
      roster_party: 'democratic',
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: TX_HAYS_DEMOCRATIC_CHAIRS.url,
      quote: first.quote,
      read_on: '2026-12-22',
    };
    expect(txBatch4District(holder)).toBe('tiger:vtd:48209000110');
    const haysUnits = [
      {
        source_key: 'party:TX:48209:democratic',
        kind: 'party' as const,
        state: 'TX',
        name: 'Hays County Democratic Party',
      },
    ];
    expect(txBatch4Unit(holder, haysUnits, '2026-12-22')).toBe('party:TX:48209:democratic');
    expect(txBatch4Unit(holder, haysUnits, '2026-12-29')).toBe('party:TX:48209:democratic');
    expect(txBatch4Unit(holder, haysUnits, '2026-12-30')).toBeNull();
    expect(txBatch4Unit(holder, haysUnits, '2026-12-30', true)).toBe('party:TX:48209:democratic');
    expect(txBatch4Unit(holder, haysUnits, '2027-02-20', true)).toBe('party:TX:48209:democratic');
    expect(txBatch4Unit(holder, haysUnits, '2027-02-21', true)).toBeNull();
  });

  it('parses Rockwall County GOP cards, skips OPEN and post-2020 split precincts', () => {
    const cardList: readonly (readonly [string, string])[] = [
      ['Precinct 1', 'Alex Sample'],
      ['Precinct 1A', 'Jordan Example'],
      ['Precinct 1B', 'OPEN'],
      ['Precinct 1E', 'Taylor Placeholder'], // post-2020 split -> skipped
      ['Precinct 2', 'Casey Synthetic'],
      ['Precinct 2A', 'Morgan Fixture'],
      ['Precinct 2B', 'Riley Dummy'],
      ['Precinct 3', 'Avery Mock'],
      ['Precinct 3A', 'Devon Testperson'],
      ['Precinct 4', 'Quinn Example'],
    ];
    const cards = cardList
      .map(
        ([heading, name]) =>
          `<div class="e-link-in-bio__bio"><div class="e-link-in-bio__heading">${heading}</div><div class="e-link-in-bio__title">${name}</div></div>`,
      )
      .join('');
    const html = `<html><head><title>Precinct Chairs - Republican Party of Rockwall County</title></head><body>${cards}</body></html>`;
    const read = parseRockwallParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(TX_ROCKWALL_REPUBLICAN_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(8);
    expect(read.rows.some((r) => r.seat === '00001E')).toBe(false);
    expect(read.rows.some((r) => r.holder?.full === 'OPEN')).toBe(false);
  });
});
