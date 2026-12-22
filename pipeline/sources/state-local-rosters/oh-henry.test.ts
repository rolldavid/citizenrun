import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  HENRY_OH_COMMITTEE,
  combineHenryPages,
  henryDistrict,
  henryPages,
  henryTitle,
  henryUnit,
} from './oh-henry.ts';

const labels = [
  'Napoleon - Precinct 1',
  'Napoleon - Precinct 2',
  'Napoleon - Precinct 3',
  'Napoleon - Precinct 4',
  'Napoleon - Precinct 5',
  'Napoleon - Precinct 6',
  'Deshler - Precinct 7',
  'Bartlow Township - Precinct 8',
  'Damascus - Precinct 9',
  'Flatrock Township - Precinct 10',
  'Freedom Township - Precinct 11',
  'Harrison Township - Precinct 12',
  'Liberty Village - Precinct 13',
  'Liberty Township - Precinct 14',
  'Marion Township Hamler - Precinct 15',
  'Monroe Township - Precinct 16',
  'Napoleon Township - Precinct 17',
  'Napoleon Township - Precinct 18',
  'Holgate - Precinct 19',
  'Pleasant Township New Bavaria - Precinct 20',
  'Richfield Township - Precinct 21',
  'Ridgeville - Precinct 22',
  'Washington Township - Precinct 23',
];

function pageHtml(
  page: (typeof henryPages)[number],
  names: Record<number, string>,
  extra = '',
): string {
  const rows = labels
    .map(
      (label, i) =>
        `<tr><td>${label}</td><td>${names[i] ?? 'Vacant'}</td><td>100 Sample Rd<br>Napoleon, OH 43545</td><td>419-555-0100</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><title>${page.heading} | Henry County, OH</title></head><body>
    <h3>Precinct Members</h3>
    <table>
      <thead><tr><th>${page.firstCol}</th><th>Name</th><th>Address</th><th>Phone</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${extra}
  </body></html>`;
}

describe('Henry County Ohio central committee parser', () => {
  it('reads both party rosters, drops address and phone columns, and maps to census VTDs', () => {
    const [demPage, repPage] = henryPages;
    if (!demPage || !repPage) return;
    const read = combineHenryPages(
      [
        {
          page: demPage,
          html: pageHtml(demPage, { 0: 'Jordan Carter', 15: 'Avery Monroe', 20: 'Taylor Reed' }),
        },
        {
          page: repPage,
          html: pageHtml(repPage, {
            0: 'Morgan Ellis',
            11: 'Quinn\u00a0A. Brooks',
            22: 'Casey Harper',
          }),
        },
      ],
      '2026-12-22',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(6);

    for (const row of read.rows) {
      expect(row.quote).not.toContain('Sample Rd');
      expect(row.quote).not.toContain('419-555-0100');
    }

    const demFirst = read.rows.find(
      (r) => r.party === 'democratic' && r.seat === 'NAPOLEON CITY 1.0',
    );
    expect(demFirst?.holder?.full).toBe('Jordan Carter');
    if (!demFirst?.holder) return;
    expect(henryTitle(demFirst.unit.name, demFirst.officeTitle ?? '', demFirst.seat)).toBe(
      'Henry County Democratic Party County Central Committee Member, Precinct NAPOLEON CITY 1.0',
    );

    const repHarrison = read.rows.find(
      (r) => r.party === 'republican' && r.seat === 'HARRISON TWP 12.0',
    );
    expect(repHarrison?.holder?.full).toBe('Quinn A. Brooks');

    const holder: DirectoryHolder = {
      directory: HENRY_OH_COMMITTEE.key,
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
      source_url: demPage.url,
      quote: demFirst.quote,
      read_on: '2026-12-22',
    };
    expect(henryDistrict(holder)).toBe('tiger:vtd:39069035AAA');
    expect(
      henryUnit(
        holder,
        [
          {
            source_key: 'party:OH:39069:democratic',
            kind: 'party',
            state: 'OH',
            name: 'Henry County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:OH:39069:democratic');
  });

  it('refuses pages with terms links and fails on missing precincts', () => {
    const [demPage, repPage] = henryPages;
    if (!demPage || !repPage) return;
    const refused = combineHenryPages(
      [
        {
          page: demPage,
          html: pageHtml(demPage, { 0: 'Jordan Carter' }, '<a href="/terms">Terms of Use</a>'),
        },
        { page: repPage, html: pageHtml(repPage, { 0: 'Morgan Ellis' }) },
      ],
      '2026-12-22',
    );
    expect(refused.kind).toBe('refused');

    const bad = combineHenryPages(
      [
        {
          page: demPage,
          html: pageHtml(demPage, { 0: 'Jordan Carter' }).replace(
            '<tr><td>Washington Township - Precinct 23</td><td>Vacant</td><td>100 Sample Rd<br>Napoleon, OH 43545</td><td>419-555-0100</td></tr>',
            '',
          ),
        },
        { page: repPage, html: pageHtml(repPage, { 0: 'Morgan Ellis' }) },
      ],
      '2026-12-22',
    );
    expect(bad.kind).toBe('format');
  });
});
