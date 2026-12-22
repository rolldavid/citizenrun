import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  NEZ_PERCE_COMMITTEE,
  nezPerceDistrict,
  nezPerceTitle,
  nezPerceUnit,
  parseNezPerceCommittee,
} from './id-nez-perce.ts';

const labels = [
  'Lewiston \u2013 1',
  'Lewiston \u2013 2',
  'Lewiston \u2013 3',
  'Lewiston \u2013 4',
  'Lewiston \u2013 5',
  'Lewiston \u2013 6',
  'Lewiston \u2013 7',
  'Lewiston \u2013 8',
  'Lewiston \u2013 9',
  'Lewiston \u2013 10',
  'Lewiston \u2013 11',
  'Lewiston \u2013 12',
  'Lewiston \u2013 13',
  'Lewiston \u2013 14',
  'Lewiston \u2013 15',
  'Lewiston \u2013 16',
  'Lewiston \u2013 17',
  'Lewiston \u2013 18',
  'Lewiston \u2013 19',
  'Lewiston \u2013 20',
  'Lewiston \u2013 21',
  'Lewiston \u2013 22',
  'Rimrock \u2013 23',
  'Foothills \u2013 24',
  'Tammany \u2013 25',
  'Lapwai \u2013 26',
  'Leland \u2013 27',
  'Lenore \u2013 28',
  'Peck \u2013 29',
  'Gifford \u2013 30',
  'Culdesac \u2013 31',
  'Webb \u2013 32',
];

function page(
  demNames: Record<number, string>,
  repNames: Record<number, string>,
  extra = '',
): string {
  const rows = (names: Record<number, string>, chair: string) =>
    `<tr><td><strong>NPC Executive Chairman</strong></td><td><strong>${chair}</strong></td></tr>` +
    labels
      .map((label, i) => `<tr><td>${label}</td><td>${names[i] ?? '<em>Vacant</em>'}</td></tr>`)
      .join('');
  return `<!doctype html><html><head><title>Precinct Committeeman | Nez Perce County Elections</title></head><body>
    <div class="et_pb_column">
      <h1>Democratic Committeeman</h1>
      <table><tbody>${rows(demNames, 'Jordan Rivera')}</tbody></table>
      <p>Updated 5/29/2026 per May 2026 Election Results</p>
    </div>
    <div class="et_pb_column">
      <h1>Republican Committeeman</h1>
      <table><tbody>${rows(repNames, 'Morgan Ellis')}</tbody></table>
      <p>Updated 7/29/2026 per Committee</p>
    </div>
    ${extra}
  </body></html>`;
}

describe('Nez Perce County precinct committeeman parser', () => {
  it('parses Democratic and Republican rosters, skips vacancies and chair rows, and matches VTDs', () => {
    const html = page(
      { 0: 'Alex Mercer', 22: 'Taylor Quinn', 31: 'Casey \u201cLee\u201d Parker' },
      { 2: 'Devon Brooks', 23: 'H. Avery Grant, JR' },
    );
    const read = parseNezPerceCommittee(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(5);

    const demFirst = read.rows.find((r) => r.party === 'democratic' && r.seat === 'LEWISTON #1');
    expect(demFirst?.holder?.full).toBe('Alex Mercer');
    expect(demFirst?.asOf).toBe('2026-05-29');
    if (!demFirst?.holder) return;
    expect(nezPerceTitle(demFirst.unit.name, demFirst.officeTitle ?? '', demFirst.seat)).toBe(
      'Nez Perce County Democratic Party Precinct Committeeman, Precinct LEWISTON #1',
    );

    const repJr = read.rows.find((r) => r.party === 'republican' && r.seat === 'FOOTHILLS');
    expect(repJr?.holder?.full).toBe('H. Avery Grant, Jr.');
    expect(repJr?.asOf).toBe('2026-07-29');

    const holder: DirectoryHolder = {
      directory: NEZ_PERCE_COMMITTEE.key,
      unit_name: demFirst.unit.name,
      unit_kind: null,
      office_title: demFirst.officeTitle,
      body_name: null,
      seat: demFirst.seat,
      name: demFirst.holder.full,
      first: demFirst.holder.first,
      middle: demFirst.holder.middle,
      last: demFirst.holder.last,
      suffix: demFirst.holder.suffix,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: NEZ_PERCE_COMMITTEE.url,
      quote: demFirst.quote,
      read_on: '2026-12-22',
      as_of: '2026-05-29',
    };
    expect(nezPerceDistrict(holder)).toBe('tiger:vtd:16069696001');
    expect(
      nezPerceUnit(
        holder,
        [
          {
            source_key: 'party:ID:16069:democratic',
            kind: 'party',
            state: 'ID',
            name: 'Nez Perce County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:ID:16069:democratic');
  });

  it('drops duplicate names within a party and rejects terms links or incomplete precinct sets', () => {
    const dup = parseNezPerceCommittee(
      page({ 0: 'Jordan Rivera', 1: 'Jordan Rivera', 2: 'Sam Harper' }, { 0: 'Drew Foster' }),
      '2026-12-22',
    );
    expect(dup.kind).toBe('ok');
    if (dup.kind === 'ok') {
      expect(dup.rows.map((r) => r.holder?.full)).toEqual(['Sam Harper', 'Drew Foster']);
    }

    const terms = parseNezPerceCommittee(
      page({ 0: 'Alex Mercer' }, { 0: 'Drew Foster' }, '<a href="/terms">Terms of Use</a>'),
      '2026-12-22',
    );
    expect(terms.kind).toBe('refused');

    const truncated = page({ 0: 'Alex Mercer' }, { 0: 'Drew Foster' }).replace(
      '<tr><td>Webb \u2013 32</td><td><em>Vacant</em></td></tr>',
      '',
    );
    expect(parseNezPerceCommittee(truncated, '2026-12-22').kind).toBe('format');
  });
});
