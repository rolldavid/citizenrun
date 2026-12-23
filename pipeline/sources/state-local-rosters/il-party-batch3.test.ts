import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  IL_DEKALB_COMMITTEE,
  IL_LIVINGSTON_COMMITTEE,
  IL_RANDOLPH_COMMITTEE,
  dekalbPdfLinks,
  ilBatch3District,
  ilBatch3Period,
  ilBatch3Title,
  ilBatch3Unit,
  parseDeKalbCommittee,
  parseLivingstonYearbook,
  parseRandolphCommittee,
  randolphPdfLinks,
} from './il-party-batch3.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 10 };
}

function dekalbPartyPage(partyWord: 'DEMOCRATIC' | 'REPUBLICAN', updated: string): PdfItem[] {
  const rows: PdfItem[] = [
    item(60, 740, `DeKalb County ${partyWord} Precinct Committeepersons`),
    item(60, 725, 'March 17, 2026 Primary Election (2026-2028)'),
    item(60, 710, `Updated ${updated}`),
    item(30, 690, 'PRECINCT'),
    item(100, 690, 'FIRST'),
    item(200, 690, 'LAST'),
    item(310, 690, 'A/E'),
    item(380, 690, 'CITY'),
  ];
  const codes = [
    'AF01',
    'CL01',
    'CO01',
    'CO02',
    'CO03',
    'CO04',
    'CO05',
    'DK01',
    'DK02',
    'DK03',
    'DK04',
    'DK05',
    'DK06',
    'DK07',
    'DK08',
    'DK09',
    'DK10',
    'DK11',
    'DK12',
    'DK13',
    'DK14',
    'DK15',
    'DK16',
    'DK17',
    'DK18',
    'DK19',
    'DK20',
    'DK21',
    'DK22',
    'DK23',
    'DK24',
    'DK25',
    'FR01',
    'FR02',
    'GE01',
    'GE02',
    'GE03',
    'KI01',
    'KI02',
    'MA01',
    'MA02',
  ];
  let y = 670;
  for (const [i, code] of codes.entries()) {
    rows.push(item(30, y, code));
    if (i === 0) {
      rows.push(
        item(100, y, partyWord === 'DEMOCRATIC' ? 'Alex' : 'Jordan'),
        item(200, y, partyWord === 'DEMOCRATIC' ? 'Sample' : 'Example'),
        item(310, y, 'E'),
        item(380, y, 'DeKalb 60115'),
      );
    } else if (i === 1) {
      rows.push(
        item(100, y, partyWord === 'DEMOCRATIC' ? 'Taylor' : 'Casey'),
        item(200, y, 'Placeholder'),
        item(310, y, 'A'),
        item(380, y, '123 Main St DeKalb'),
      );
    } else if (i === 2) {
      // Non-incumbent marker is skipped.
      rows.push(item(100, y, 'Vacant'), item(310, y, 'E'), item(380, y, 'Sycamore'));
    }
    y -= 12;
  }
  return rows;
}

describe('Illinois party batch 3 (DeKalb, Livingston, Randolph)', () => {
  it('validates the 2026-2028 term window', () => {
    expect(ilBatch3Period('2026-12-22')).toBe(true);
    expect(ilBatch3Period('2026-03-01')).toBe(false);
    expect(ilBatch3Period('2028-05-01')).toBe(false);
  });

  it('extracts DeKalb PDF links and refuses unexpected terms links', () => {
    const ok = dekalbPdfLinks(
      `<a href="https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/DEM_PCs_2026-2028.pdf">Dem</a>
       <a href="https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/REP_PCs_2026-2028.pdf">Rep</a>`,
    );
    expect(ok).toEqual({
      kind: 'ok',
      democratic:
        'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/DEM_PCs_2026-2028.pdf',
      republican:
        'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/REP_PCs_2026-2028.pdf',
    });
    expect(dekalbPdfLinks('<a href="/terms">Terms of Use</a>')).toEqual({ kind: 'refused' });
    expect(dekalbPdfLinks('<p>No PDF links</p>')).toBeNull();
  });

  it('parses DeKalb Democratic and Republican PDFs with zero contact leakage and placement helpers', () => {
    const demUrl =
      'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/DEM_PCs_2026-2028.pdf';
    const repUrl =
      'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/REP_PCs_2026-2028.pdf';
    const read = parseDeKalbCommittee(
      [dekalbPartyPage('DEMOCRATIC', '10.8.2026')],
      [dekalbPartyPage('REPUBLICAN', '10.23.2026')],
      demUrl,
      repUrl,
      '2026-12-22',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full, r.selection])).toEqual([
      ['democratic', 'AFTON 1', 'Alex Sample', 'elected'],
      ['democratic', 'CLINTON 1', 'Taylor Placeholder', 'appointed'],
      ['republican', 'AFTON 1', 'Jordan Example', 'elected'],
      ['republican', 'CLINTON 1', 'Casey Placeholder', 'appointed'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('Main St');
      expect(row.quote).not.toContain('60115');
    }

    const first = read.rows[0];
    expect(first?.holder).toBeTruthy();
    if (!first?.holder) return;
    expect(ilBatch3Title(first.unit.name, first.officeTitle ?? '', first.seat)).toBe(
      'DeKalb County Democratic Party Precinct Committeeperson, Precinct AFTON 1',
    );
    const holder: DirectoryHolder = {
      directory: IL_DEKALB_COMMITTEE.key,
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
      source_url: demUrl,
      quote: first.quote,
      read_on: '2026-12-22',
    };
    expect(ilBatch3District(holder)).toBe('tiger:vtd:1703700AF01');
    expect(
      ilBatch3Unit(
        holder,
        [
          {
            source_key: 'party:IL:17037:democratic',
            kind: 'party',
            state: 'IL',
            name: 'DeKalb County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:IL:17037:democratic');
  });

  it('parses Livingston County Yearbook pages, drops addresses, and skips vacant em-dash rows', () => {
    const precincts = [
      'Amity',
      'Avoca',
      'Belle Prairie',
      'Broughton',
      'Charlotte',
      'Chatsworth',
      'Dwight 1',
      'Dwight 2',
      'Dwight 3',
      'Dwight 4',
      'Eppards Point',
      'Esmen',
      'Fayette',
      'Forrest 1',
      'Forrest 2',
      'Germanville',
      'Indian Grove 1',
      'Indian Grove 2',
      'Indian Grove 3',
      'Indian Grove 4',
      'Long Point',
      'Nebraska 1',
      'Nebraska 2',
      'Nevada',
      'Newtown',
      'Odell',
      'Owego',
      'Pike',
      'Pleasant Ridge',
      'Pontiac 1',
      'Pontiac 2',
    ];
    const buildPage = (heading: string, firstName: string, lastName: string): PdfItem[] => {
      const items: PdfItem[] = [item(50, 740, heading)];
      let y = 710;
      for (const [i, precinct] of precincts.entries()) {
        items.push(item(50, y, precinct));
        if (i === 0) {
          items.push(
            item(180, y, `${firstName} ${lastName}`),
            item(300, y, '999 Oak Rd Pontiac IL 61764'),
            item(470, y, 'Elected'),
          );
        } else {
          items.push(item(180, y, '—'), item(300, y, '—'));
        }
        y -= 15;
      }
      return items;
    };

    const read = parseLivingstonYearbook(
      [
        buildPage('REPUBLICAN PRECINCT COMMITTEEPERSONS', 'Morgan', 'Fixture'),
        buildPage('DEMOCRATIC PRECINCT COMMITTEE PERSONS', 'Riley', 'Synthetic'),
      ],
      '2026-12-22',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.directory, r.party, r.seat, r.holder?.full])).toEqual([
      [IL_LIVINGSTON_COMMITTEE.key, 'republican', 'AMITY', 'Morgan Fixture'],
      [IL_LIVINGSTON_COMMITTEE.key, 'democratic', 'AMITY', 'Riley Synthetic'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('Oak Rd');
    }
  });

  it('extracts Randolph PDF links and parses both party rosters without leaking phone or address', () => {
    const links = randolphPdfLinks(
      `<a href="/wp-content/uploads/2026/08/2026-PRECOMD.pdf">Dem</a>
       <a href="/wp-content/uploads/2026/08/2026-PRECOMR.pdf">Rep</a>`,
    );
    expect(links).toEqual({
      kind: 'ok',
      democratic: 'https://randolphcountyclerk.com/wp-content/uploads/2026/08/2026-PRECOMD.pdf',
      republican: 'https://randolphcountyclerk.com/wp-content/uploads/2026/08/2026-PRECOMR.pdf',
    });

    const pcts = [
      'Baldwin',
      'Blair',
      'Bremen',
      'Brewerville',
      'Central',
      'Chester 1',
      'Chester 2',
      'Chester 3',
      'Chester 4',
      'Chester 5',
      'Chester 6',
      'Coulterville 1',
      'Coulterville 2',
      'Ellis Grove',
      'Evansville',
      'Kaskaskia',
      'Palestine',
      'Percy',
      'Prairie du Rocher',
      'Red Bud 1',
      'Red Bud 2',
      'Red Bud 3',
      'Rockwood',
      'Ruma',
      'Sparta 1',
      'Sparta 2',
    ];
    const buildRandolphPage = (banner: string, person: string): PdfItem[] => {
      const items: PdfItem[] = [item(50, 740, banner)];
      let y = 710;
      for (const [i, pct] of pcts.entries()) {
        items.push(item(30, y, pct));
        if (i === 0) {
          items.push(
            item(200, y, person),
            item(360, y, '618-555-0100'),
            item(460, y, '456 River Rd'),
          );
        }
        y -= 15;
      }
      return items;
    };

    const read = parseRandolphCommittee(
      [
        buildRandolphPage(
          'RANDOLPH COUNTY PRECINCT COMMITTEEMAN - DEMOCRAT PARTY - 2026',
          'Avery Mock',
        ),
      ],
      [
        buildRandolphPage(
          'RANDOLPH COUNTY PRECINCT COMMITTEEMAN - REPUBLICAN PARTY - 2026',
          'Devon Testperson',
        ),
      ],
      'https://randolphcountyclerk.com/wp-content/uploads/2026/08/2026-PRECOMD.pdf',
      'https://randolphcountyclerk.com/wp-content/uploads/2026/08/2026-PRECOMR.pdf',
      '2026-12-22',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.directory, r.party, r.seat, r.holder?.full])).toEqual([
      [IL_RANDOLPH_COMMITTEE.key, 'democratic', 'BALDWIN', 'Avery Mock'],
      [IL_RANDOLPH_COMMITTEE.key, 'republican', 'BALDWIN', 'Devon Testperson'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('River Rd');
    }

    const outOfPeriod = parseRandolphCommittee([], [], 'https://a', 'https://b', '2029-01-01');
    expect(outOfPeriod.kind).toBe('format');
  });
});
