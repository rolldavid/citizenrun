import { describe, expect, it } from 'vitest';
import {
  FL_BROWARD_DEMOCRATIC_COMMITTEE,
  FL_BROWARD_REPUBLICAN_COMMITTEE,
  browardPdfLinks,
  flBrowardPeriod,
  parseBrowardCommitteePdf,
} from './fl-party-batch1.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 10 };
}

function buildBrowardPage(banner: string, rev: string): PdfItem[] {
  const items: PdfItem[] = [
    item(40, 770, banner),
    item(40, 755, rev),
    item(40, 740, 'CM - Committeeman'),
    item(40, 720, 'Precinct'),
    item(140, 720, 'First Name'),
    item(280, 720, 'Last Name'),
    item(430, 720, 'Office'),
  ];
  const people: readonly [string, string, string, string][] = [
    ['A001', 'Alex', 'Sample', 'CM'],
    ['A002', 'Jordan', 'Example', 'CW'],
    ['A003', 'Taylor', 'Placeholder', 'CM'],
    // Duplicate person across two rows -> dropped
    ['A004', 'Duplicate', 'Holder', 'CW'],
    ['A005', 'Duplicate', 'Holder', 'CW'],
    // Non-incumbent marker -> dropped
    ['A006', 'Vacant', 'Seat', 'CM'],
  ];
  let y = 700;
  for (const [pct, first, last, office] of people) {
    items.push(item(40, y, pct), item(140, y, first), item(280, y, last), item(430, y, office));
    y -= 14;
  }
  // Add 16 additional synthetic precinct rows so totalRows >= 20.
  const firstNames = [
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
  ];
  for (const [i, firstName] of firstNames.entries()) {
    const pct = 'B' + String(i + 1).padStart(3, '0');
    items.push(
      item(40, y, pct),
      item(140, y, firstName),
      item(280, y, 'Synthetic'),
      item(430, y, i % 2 === 0 ? 'CM' : 'CW'),
    );
    y -= 14;
  }
  return items;
}

describe('Florida party batch 1 (Broward County SOE Precinct Committees)', () => {
  it('validates the 2024-2028 term window', () => {
    expect(flBrowardPeriod('2026-12-22')).toBe(true);
    expect(flBrowardPeriod('2024-11-01')).toBe(false);
    expect(flBrowardPeriod('2028-12-01')).toBe(false);
  });

  it('extracts both Broward SOE PDF links from relative or absolute hrefs', () => {
    const html = `
      <a href="/sites/default/files/democratic-party-precinct-committee-members-of-broward-county.pdf">Dem</a>
      <a href="https://browardvotes.gov/sites/default/files/republican-executive-committeemen_committeewomen_7.pdf">Rep</a>
    `;
    expect(browardPdfLinks(html)).toEqual({
      democratic:
        'https://browardvotes.gov/sites/default/files/democratic-party-precinct-committee-members-of-broward-county.pdf',
      republican:
        'https://browardvotes.gov/sites/default/files/republican-executive-committeemen_committeewomen_7.pdf',
    });
    expect(browardPdfLinks('<p>Empty</p>')).toBeNull();
  });

  it('parses Democratic and Republican Broward PDFs with CM/CW titles and drops duplicates/vacancies', () => {
    const demUrl =
      'https://browardvotes.gov/sites/default/files/democratic-party-precinct-committee-members-of-broward-county.pdf';
    const demRead = parseBrowardCommitteePdf(
      [buildBrowardPage('Democratic Precinct Committee', 'Rev. 07/2025')],
      'democratic',
      demUrl,
      '2026-12-22',
    );
    expect(demRead.kind).toBe('ok');
    if (demRead.kind !== 'ok') return;
    expect(demRead.directory).toBe(FL_BROWARD_DEMOCRATIC_COMMITTEE.key);
    expect(demRead.counts.droppedContact).toBe(0);
    expect(demRead.rows).toHaveLength(19);
    expect(demRead.rows[0]).toMatchObject({
      party: 'democratic',
      seat: 'A001',
      officeTitle: 'Precinct Committeeman, Precinct A001',
      asOf: '2025-07-01',
    });
    expect(demRead.rows[1]).toMatchObject({
      seat: 'A002',
      officeTitle: 'Precinct Committeewoman, Precinct A002',
    });
    expect(demRead.rows.some((r) => r.holder?.full === 'Duplicate Holder')).toBe(false);
    expect(demRead.rows.some((r) => r.holder?.full === 'Vacant Seat')).toBe(false);

    const repUrl =
      'https://browardvotes.gov/sites/default/files/republican-executive-committeemen_committeewomen_7.pdf';
    const repRead = parseBrowardCommitteePdf(
      [buildBrowardPage('Republican Precinct Committee', 'Rev. 12/15/2026')],
      'republican',
      repUrl,
      '2026-12-22',
    );
    expect(repRead.kind).toBe('ok');
    if (repRead.kind !== 'ok') return;
    expect(repRead.directory).toBe(FL_BROWARD_REPUBLICAN_COMMITTEE.key);
    expect(repRead.rows[0]?.asOf).toBe('2026-12-15');

    expect(
      parseBrowardCommitteePdf(
        [buildBrowardPage('Wrong Banner', 'Rev. 12/15/2026')],
        'republican',
        repUrl,
        '2026-12-22',
      ).kind,
    ).toBe('format');
  });
});
