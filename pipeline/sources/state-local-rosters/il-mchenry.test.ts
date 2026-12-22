import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  MCHENRY_DEMOCRATIC_PCS,
  mchenryTitle,
  mchenryUnit,
  parseMcHenryPages,
} from './il-mchenry.ts';

function directoryPage(
  cards: readonly { readonly name: string; readonly code: string; readonly bio?: string }[],
  maxPage = 1,
  extra = '',
): string {
  const items = cards
    .map(
      (c) => `<div class="people-list"><div class="default-directory">
        <h4 class="headline"><a href="/sample" class="linked-signup-name">${c.name}</a></h4>
        <p><b>${c.code}</b> &bull; ${c.bio ?? '815-555-0199 sample@example.org'}</p>
      </div></div>`,
    )
    .join('');
  const pager =
    maxPage > 1
      ? Array.from(
          { length: maxPage - 1 },
          (_, i) =>
            `<a href="/precinct_committeepersons_all?page=${String(i + 2)}">${String(i + 2)}</a>`,
        ).join('')
      : '';
  return `<!doctype html><html><head><title>Precinct Committeepersons</title></head><body>
    ${items}${pager}${extra}
  </body></html>`;
}

describe('McHenry County Democratic precinct committeeperson parser', () => {
  it('parses reviewed townships, drops expanded townships, duplicates, and contact bios', () => {
    const page1 = directoryPage(
      [
        { name: 'Jordan Rivera', code: 'ALG01', bio: '847-555-0111' },
        { name: 'Taylor Quinn', code: 'NUN14' },
        { name: 'Casey Parker', code: 'GRA06' }, // Grafton expanded after 2020 -> withheld
        { name: 'Alex Morgan', code: 'ALG14' }, // duplicate precinct -> dropped
      ],
      2,
    );
    const page2 = directoryPage([
      { name: 'Devon Brooks', code: 'ALG14' }, // duplicate precinct -> dropped
      { name: 'Avery Ellis', code: 'MCH09' },
      { name: 'Riley Harper', code: 'SEN03' }, // Seneca expanded after 2020 -> withheld
    ]);

    const read = parseMcHenryPages([page1, page2], '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Algonquin 1', 'Jordan Rivera'],
      ['Nunda 14', 'Taylor Quinn'],
      ['McHenry 9', 'Avery Ellis'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('@');
    }

    const first = read.rows[0];
    expect(first?.holder?.full).toBe('Jordan Rivera');
    if (!first?.holder) return;
    expect(mchenryTitle(first.unit.name, first.officeTitle ?? '', first.seat)).toBe(
      'McHenry County Democratic Party Precinct Committeeperson, Precinct Algonquin 1',
    );
    const holder: DirectoryHolder = {
      directory: MCHENRY_DEMOCRATIC_PCS.key,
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
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: MCHENRY_DEMOCRATIC_PCS.url,
      quote: first.quote,
      read_on: '2026-12-22',
    };
    expect(
      mchenryUnit(
        holder,
        [
          {
            source_key: 'party:IL:17111:democratic',
            kind: 'party',
            state: 'IL',
            name: 'McHenry County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:IL:17111:democratic');
  });

  it('refuses pages with terms links', () => {
    const refused = parseMcHenryPages(
      [
        directoryPage(
          [{ name: 'Jordan Rivera', code: 'ALG01' }],
          1,
          '<a href="/terms">Terms of Use</a>',
        ),
      ],
      '2026-12-22',
    );
    expect(refused.kind).toBe('refused');
  });
});
