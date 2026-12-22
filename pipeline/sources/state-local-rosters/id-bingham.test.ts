import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  BINGHAM_COMMITTEE,
  binghamDistrict,
  binghamTitle,
  binghamUnit,
  parseBinghamCommittee,
} from './id-bingham.ts';

const labels = [
  'Blackfoot 1',
  'Blackfoot 2',
  'Blackfoot 3',
  'Blackfoot 4',
  'Blackfoot 5',
  'Blackfoot 6',
  'Firth 7',
  'Firth 8',
  'Groveland 9',
  'Jameston 10',
  'Moreland 11',
  'Rockford 12',
  'Shelley 13',
  'Shelley 14',
  'Aberdeen 15',
  'Springfield/Sterling 16',
  'Riverside 17',
  'Pingree 18',
  'Wapello 19',
  'Fort Hall 20',
  'Shelley 21',
  'Groveland 22',
  'Blackfoot 23',
  'Riverside 24',
  'Moreland 25',
  'Atomic City 26',
  'Bonneville 27',
  'Morgan\u2019s Pasture 28',
];

function page(
  repNames: Record<number, string>,
  demNames: Record<number, string>,
  extra = '',
): string {
  const rows = labels
    .map(
      (label, i) =>
        `<tr><td>${label}</td><td>${repNames[i] ?? 'VACANT'}</td><td></td><td>${label}</td><td>${demNames[i] ?? 'VACANT'}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><title>Bingham County Idaho - Current Precinct Committeeman</title></head><body>
    <table><tbody>
      <tr><td colspan="2">Republican Precinct Committeeman</td><td></td><td colspan="2">Democratic Precinct Committeeman</td></tr>
      ${rows}
    </tbody></table>
    ${extra}
  </body></html>`;
}

describe('Bingham County precinct committeeman parser', () => {
  it('parses both party columns and maps special precinct labels to census VTD names', () => {
    const html = page(
      { 0: 'Jordan Ellis', 15: 'Riley Monroe', 20: 'Quinn Avery', 27: 'Skyler Hayes' },
      { 5: 'Casey Morgan' },
    );
    const read = parseBinghamCommittee(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(5);

    const springfield = read.rows.find((r) => r.seat === 'Springfield-Sterling 16');
    expect(springfield?.holder?.full).toBe('Riley Monroe');
    if (!springfield?.holder) return;
    expect(
      binghamTitle(springfield.unit.name, springfield.officeTitle ?? '', springfield.seat),
    ).toBe(
      'Bingham County Republican Party Precinct Committeeman, Precinct Springfield-Sterling 16',
    );

    const shelleyWest = read.rows.find((r) => r.seat === 'Shelley West 21');
    expect(shelleyWest?.holder?.full).toBe('Quinn Avery');

    const morgan = read.rows.find((r) => r.seat === "Morgan's Pasture 28");
    expect(morgan?.holder?.full).toBe('Skyler Hayes');

    const dem = read.rows.find((r) => r.party === 'democratic');
    expect(dem?.holder?.full).toBe('Casey Morgan');

    const holder: DirectoryHolder = {
      directory: BINGHAM_COMMITTEE.key,
      unit_name: springfield.unit.name,
      unit_kind: null,
      office_title: springfield.officeTitle,
      body_name: null,
      seat: springfield.seat,
      name: springfield.holder.full,
      first: springfield.holder.first,
      middle: springfield.holder.middle,
      last: springfield.holder.last,
      suffix: springfield.holder.suffix,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: BINGHAM_COMMITTEE.url,
      quote: springfield.quote,
      read_on: '2026-12-22',
    };
    expect(binghamDistrict(holder)).toBe('tiger:vtd:16011113116');
    expect(
      binghamUnit(
        holder,
        [
          {
            source_key: 'party:ID:16011:republican',
            kind: 'party',
            state: 'ID',
            name: 'Bingham County Republican Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:ID:16011:republican');
  });

  it('drops contact-bearing entries and refuses pages with terms links', () => {
    const read = parseBinghamCommittee(
      page({ 0: 'Jordan Ellis', 1: 'voter@example.com' }, {}),
      '2026-12-22',
    );
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0]?.holder?.full).toBe('Jordan Ellis');
    }

    const terms = parseBinghamCommittee(
      page({ 0: 'Jordan Ellis' }, {}, '<a href="/terms">Terms of Use</a>'),
      '2026-12-22',
    );
    expect(terms.kind).toBe('refused');
  });
});
