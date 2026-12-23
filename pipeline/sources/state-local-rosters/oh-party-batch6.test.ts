import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  OH_LAKE_DEMOCRATIC_COMMITTEE,
  OH_LAKE_REPUBLICAN_COMMITTEE,
  lakeOhPdfLinks,
  ohLakeDistrict,
  ohLakePeriod,
  ohLakeTitle,
  ohLakeUnit,
  parseLakeDemocraticPdf,
  parseLakeRepublicanPdf,
} from './oh-party-batch6.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 10 };
}

function fillerSeats(count: number, xPct: number, startY: number): PdfItem[] {
  const out: PdfItem[] = [];
  for (let i = 0; i < count; i++) {
    out.push(item(xPct, startY - i * 4, '9Z'));
  }
  return out;
}

describe('Ohio party batch 6 (Lake County BOE Central Committees)', () => {
  it('validates the 2026-2028 central committee period', () => {
    expect(ohLakePeriod('2026-12-22')).toBe(true);
    expect(ohLakePeriod('2026-04-01')).toBe(false);
    expect(ohLakePeriod('2028-06-01')).toBe(false);
  });

  it('resolves Lake County BOE PDF links and fails closed when missing', () => {
    const html = `
      <a href="https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/2026/07/13103421/7-13-2026-Democratic-Elected-and-Appointed-Central-Committee.pdf">Dem</a>
      <a href="https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/2026/08/05164121/REP-COMMITTEEMEN-Elected-8-4-2026-Copy.pdf">Rep</a>
    `;
    expect(lakeOhPdfLinks(html)).toEqual({
      democratic:
        'https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/2026/07/13103421/7-13-2026-Democratic-Elected-and-Appointed-Central-Committee.pdf',
      republican:
        'https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/2026/08/05164121/REP-COMMITTEEMEN-Elected-8-4-2026-Copy.pdf',
    });
    expect(lakeOhPdfLinks('<p>No links</p>')).toBeNull();
  });

  it('parses Lake Democratic PDF including spaced single-token headings and appointed asterisks, dropping addresses', () => {
    const page: PdfItem[] = [
      item(20, 780, 'LAKE COUNTY DEMOCRATIC CENTRAL COMMITTEE - ELECTED'),
      item(20, 765, 'As of 7/13/2026'),
      item(21, 745, 'E A S T L A K E'),
      item(128, 745, 'C I T Y'),
      item(55, 730, '1A'),
      item(115, 730, '*Alex Sample'),
      item(266, 730, '101 Lake Ave'),
      item(439, 730, 'EASTLAKE, OH'),
      item(558, 730, '44095'),
      item(55, 715, '1B'),
      item(115, 715, 'Jordan Example'),
      item(266, 715, '202 Shore Rd'),
      item(21, 695, 'W I L L O U G H B Y C I T Y'),
      item(55, 680, '1B'),
      item(115, 680, 'Taylor Placeholder'),
      item(266, 680, '303 Elm St'),
      item(21, 660, 'M E N T O R -O N- T H E- L A K E'),
      item(55, 645, '1A'),
      item(115, 645, 'Casey Synthetic'),
      item(266, 645, '404 Oak Ct'),
      item(55, 630, '2A'),
      // Vacant row without member name
      ...fillerSeats(100, 55, 600),
    ];

    const pdfUrl =
      'https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/2026/07/13103421/7-13-2026-Democratic-Elected-and-Appointed-Central-Committee.pdf';
    const read = parseLakeDemocraticPdf([page], pdfUrl, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.selection, r.asOf])).toEqual([
      ['EASTLAKE CITY 1A', 'Alex Sample', 'appointed', '2026-07-13'],
      ['EASTLAKE CITY 1B', 'Jordan Example', 'elected', '2026-07-13'],
      ['WILLOUGHBY CITY 1B', 'Taylor Placeholder', 'elected', '2026-07-13'],
      ['MENTOR-ON-THE-LAKE 1A', 'Casey Synthetic', 'elected', '2026-07-13'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('44095');
      expect(row.quote).not.toContain('Lake Ave');
    }

    const first = read.rows[0];
    expect(first?.holder).toBeTruthy();
    if (!first?.holder) return;
    expect(ohLakeTitle(first.unit.name, first.officeTitle ?? '', first.seat)).toBe(
      'Lake County Democratic Party County Central Committee Member, Precinct EASTLAKE CITY 1A',
    );
    const holder: DirectoryHolder = {
      directory: OH_LAKE_DEMOCRATIC_COMMITTEE.key,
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
      source_url: pdfUrl,
      quote: first.quote,
      read_on: '2026-12-22',
    };
    expect(ohLakeDistrict(holder)).toBe('tiger:vtd:39085043AAA');
    expect(
      ohLakeUnit(
        holder,
        [
          {
            source_key: 'party:OH:39085:democratic',
            kind: 'party',
            state: 'OH',
            name: 'Lake County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:OH:39085:democratic');
  });

  it('parses Lake Republican PDF, skips pre-district officer lines, and drops addresses', () => {
    const page: PdfItem[] = [
      item(40, 780, '2026 - 2028 LAKE COUNTY REPUBLICAN CENTRAL COMMITTEE 8/4/2026'),
      item(125, 760, '1A'),
      item(175, 760, 'Officer Ignored'),
      item(40, 740, 'DISTRICT A'),
      item(40, 725, 'EASTLAKE CITY'),
      item(125, 710, '1A'),
      item(175, 710, 'Morgan Fixture'),
      item(310, 710, '505 Pine Rd Eastlake OH 44095'),
      item(125, 695, '1B'),
      item(175, 695, 'Vacant'),
      ...fillerSeats(100, 125, 660),
    ];

    const pdfUrl =
      'https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/2026/08/05164121/REP-COMMITTEEMEN-Elected-8-4-2026-Copy.pdf';
    const read = parseLakeRepublicanPdf([page], pdfUrl, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(OH_LAKE_REPUBLICAN_COMMITTEE.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Morgan Fixture');
    expect(read.rows[0]?.asOf).toBe('2026-08-04');
    expect(read.rows[0]?.quote).not.toContain('Pine Rd');

    expect(parseLakeRepublicanPdf([page], pdfUrl, '2029-01-01').kind).toBe('format');
  });
});
