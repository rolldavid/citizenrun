import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IL_SBE_COUNTY_PDF_URL,
  IL_SBE_JUDICIAL_PDF_URL,
  IL_SBE_OFFICIALS,
  IL_SBE_PARTY_PDF_URL,
  parseIlSbeCountyPages,
  parseIlSbeJudicialPages,
  parseIlSbePartyPages,
  readIlSbeOfficials,
} from './il-sbe-officials.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function linesToPage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    str,
    x: 40,
    y: 720 - idx * 16,
    width: str.length * 5,
  }));
}

describe('Illinois State Board of Elections PDF readers', () => {
  it('parses party officials preserving county, precinct, ward, and township labels while stripping home PII', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'Party Officials as of July 15, 2026',
        'Adams County',
        'Democratic Central Committee',
        'County Chair: Laura Bennett',
        '412 Oak Street',
        'Quincy, IL 62301',
        'laura.private@example.com (217) 555-0144',
        'Precinct Committeepersons',
        'Marcus Vance Precinct: Quincy 12',
        '880 Elm Ave, Quincy, IL 62301',
        'Vacant Precinct: Quincy 13',
        'No Information Precinct: Quincy 14',
        'Republican Central Committee',
        'Ward Committeepersons',
        'Elena Novak Ward: 4',
        'Township Committeepersons',
        'David Kim Township: Melrose',
      ]),
    ];

    const parsed = parseIlSbePartyPages(pages, {
      sourceUrl: IL_SBE_PARTY_PDF_URL,
      readOn: '2026-12-24',
    });

    expect(parsed.asOf).toBe('2026-07-15');
    expect(parsed.vacant).toBe(2);
    expect(parsed.rows).toHaveLength(4);

    expect(
      parsed.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.party,
      ]),
    ).toEqual([
      [
        'Adams County Democratic Party',
        'Adams County',
        'County Party Chair',
        null,
        'Laura Bennett',
        'Democratic',
      ],
      [
        'Adams County Democratic Party',
        'Adams County',
        'Precinct Committeeperson, Precinct Quincy 12',
        'Precinct Quincy 12',
        'Marcus Vance',
        'Democratic',
      ],
      [
        'Adams County Republican Party',
        'Adams County',
        'Ward Committeeperson, Ward 4',
        'Ward 4',
        'Elena Novak',
        'Republican',
      ],
      [
        'Adams County Republican Party',
        'Adams County',
        'Township Committeeperson, Melrose Township',
        'Melrose Township',
        'David Kim',
        'Republican',
      ],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/Oak Street|Elm Ave|62301|555-0144|example\.com/iu);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses county officers and enforces December 2026 edition turnover rules', () => {
    const preTurnoverPages = [
      linesToPage([
        'County Officers - December 15, 2025',
        'Peoria County',
        'County Clerk: Rachel Outgoing (D)',
        'County Treasurer: Tom Outgoing (R)',
        'County Auditor: Jessica Current (D)',
        'Recorder of Deeds: Nathan Current (R)',
        'Coroner: Priya Current (D)',
        'Circuit Clerk: Samuel Current (R)',
        "State's Attorney: Jodi Current (D)",
        'clerk@peoriacounty.example (309) 555-0111',
      ]),
    ];

    const afterTurnover = parseIlSbeCountyPages(preTurnoverPages, {
      sourceUrl: IL_SBE_COUNTY_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(afterTurnover.asOf).toBe('2025-12-15');
    // Clerk and Treasurer expired Dec 2026 in a Dec 2025 edition and must be withheld
    expect(afterTurnover.rows.map((r) => r.officeTitle)).toEqual([
      'County Auditor',
      'Recorder of Deeds',
      'Coroner',
      'Circuit Clerk',
      "State's Attorney",
    ]);

    // A fresh post-December-2026 edition emits all county offices including Clerk and Treasurer
    const freshPages = [
      linesToPage([
        'County Officers - December 15, 2026',
        'Peoria County',
        'County Clerk: Rachel Renewed (D)',
        'County Treasurer: Tom Renewed (R)',
        'County Auditor: Jessica Current (D)',
      ]),
    ];
    const fresh = parseIlSbeCountyPages(freshPages, {
      sourceUrl: IL_SBE_COUNTY_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(fresh.asOf).toBe('2026-12-15');
    expect(fresh.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['County Clerk', 'Rachel Renewed'],
      ['County Treasurer', 'Tom Renewed'],
      ['County Auditor', 'Jessica Current'],
    ]);
  });

  it('holds the judicial book and emits zero judicial rows until circuit headings and status tags are fixed', () => {
    const pages = [
      linesToPage([
        'Judicial Officers Amended April 21, 2026',
        'SUPREME COURT',
        'Mary Jane Theis (D) Term Ends 2032',
        'TWENTY-THIRD JUDICIAL CIRCUIT',
        'Kendall County',
        'COOK COUNTY',
        'Doe, Jane (D) (Retired) Term Ends 2028',
      ]),
    ];

    const parsed = parseIlSbeJudicialPages(pages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(parsed.asOf).toBe('2026-04-21');
    expect(parsed.rows).toEqual([]);
    expect(parsed.unread.some((line) => line.includes('judicialofficers.pdf held'))).toBe(true);
  });

  it('recognizes 21st-24th judicial circuits and Cook County headings, flips Last-First names, and drops retired/deceased judges when allowHeld is set', () => {
    const pages = [
      linesToPage([
        'Judicial Officers Amended April 21, 2026',
        'TWENTY-THIRD JUDICIAL CIRCUIT',
        'Kendall County',
        'Pilmer, Robert P. (R) Term Ends 2028',
        'TWENTY-FOURTH JUDICIAL CIRCUIT',
        'Perry County',
        'Retired Judge Example (Retired) (R) Term Ends 2028',
        'Deceased Judge Example (Deceased) (D) Term Ends 2030',
        'Moved Judge Example (Appointed to Appellate Court) (D) Term Ends 2030',
        'COOK COUNTY',
        'At Large',
        'Evans, Timothy C. (D) Term Ends 2028',
      ]),
    ];

    const parsed = parseIlSbeJudicialPages(pages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-24',
      allowHeld: true,
    });

    expect(parsed.vacant).toBe(3);
    expect(
      parsed.rows.map((r) => [r.unit.name, r.bodyName, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      [
        'Kendall County',
        'Twenty-Third Judicial Circuit',
        'Resident Circuit Judge, Twenty-Third Judicial Circuit, Kendall County',
        'Robert P. Pilmer',
        '2028',
      ],
      [
        'Cook County',
        'Circuit Court of Cook County',
        'Resident Circuit Judge, Circuit Court of Cook County, Cook County',
        'Timothy C. Evans',
        '2028',
      ],
    ]);
    expect(JSON.stringify(parsed.rows)).not.toMatch(/Retired|Deceased|Moved/iu);
  });

  it('skips the held judicial book by default, handles refused books, and handles empty input', async () => {
    const ctx = { today: '2026-12-24', now: new Date('2026-12-24T12:00:00Z') } as RunContext;
    const requestedUrls: string[] = [];
    const result = await readIlSbeOfficials(ctx, {
      readPages: (url) => {
        requestedUrls.push(url);
        if (url === IL_SBE_COUNTY_PDF_URL) {
          return Promise.resolve({
            kind: 'error',
            failure: { kind: 'refused', url, status: 403 },
          });
        }
        if (url === IL_SBE_PARTY_PDF_URL) {
          return Promise.resolve({
            kind: 'ok',
            finalUrl: url,
            pages: [linesToPage(['Adams County', 'Democratic', 'Marcus Vance Precinct: Quincy 1'])],
          });
        }
        return Promise.resolve({
          kind: 'ok',
          finalUrl: url,
          pages: [
            linesToPage(['SEVENTH JUDICIAL CIRCUIT', 'At Large', 'Karen Tharp (R) Term Ends 2030']),
          ],
        });
      },
    });

    expect(requestedUrls).toEqual([IL_SBE_PARTY_PDF_URL, IL_SBE_COUNTY_PDF_URL]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(IL_SBE_OFFICIALS.key);
    expect(result.rows).toHaveLength(1);
    expect(result.refused).toEqual([IL_SBE_COUNTY_PDF_URL]);

    const empty = await readIlSbeOfficials(ctx, {
      books: ['party'],
      readPages: (url) => Promise.resolve({ kind: 'ok', finalUrl: url, pages: [] }),
    });
    expect(empty.kind).toBe('format');
  });

  it('preserves Democratic party when ISBE page headings say Democrat instead of Democratic', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'Party Officials as of July 15, 2026',
        'Adams County',
        'Republican',
        'Elena Novak Precinct: Quincy 1',
        'Democrat',
        'Marcus Vance Precinct: Quincy 2',
        'Democrat Central Committee',
        'Laura Bennett Precinct: Quincy 3',
        'Republican',
        'David Kim Precinct: Quincy 4',
      ]),
    ];

    const parsed = parseIlSbePartyPages(pages, {
      sourceUrl: IL_SBE_PARTY_PDF_URL,
      readOn: '2026-12-24',
    });

    expect(parsed.rows.map((r) => [r.holder?.full, r.party, r.unit.name])).toEqual([
      ['Elena Novak', 'Republican', 'Adams County Republican Party'],
      ['Marcus Vance', 'Democratic', 'Adams County Democratic Party'],
      ['Laura Bennett', 'Democratic', 'Adams County Democratic Party'],
      ['David Kim', 'Republican', 'Adams County Republican Party'],
    ]);
  });

  it('parses multi-line county party officer blocks, reads two-line footer dates, and refuses single-party multi-county books', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'Adams County',
        'Democrat',
        'County Central Committee Officers',
        'Chairman',
        'Quincy, Il 62301',
        'Laura Bennett Precinct: Quincy 12',
        'Secretary',
        ',',
        'Vacant',
        'Treasurer',
        'Quincy, Illinois 62301',
        'Samuel Ortega',
        'Republican',
        'Chairman',
        'Quincy, IL 62301',
        'Elena Novak',
        'July 15,',
        '2026',
      ]),
    ];

    const parsed = parseIlSbePartyPages(pages, {
      sourceUrl: IL_SBE_PARTY_PDF_URL,
      readOn: '2026-12-25',
    });

    expect(parsed.asOf).toBe('2026-07-15');
    expect(parsed.vacant).toBe(1);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Adams County Democratic Party', 'County Party Chair', 'Laura Bennett', 'Democratic'],
      ['Adams County Democratic Party', 'Treasurer', 'Samuel Ortega', 'Democratic'],
      ['Adams County Republican Party', 'County Party Chair', 'Elena Novak', 'Republican'],
    ]);

    // A multi-county book that yields only one party must be refused (never publish mislabeled parties)
    const singlePartyMultiCounty = parseIlSbePartyPages(
      [
        linesToPage([
          'Adams County',
          'Republican',
          'Elena Novak Precinct: Quincy 1',
          'Sangamon County',
          'Republican',
          'David Kim Precinct: Capital 2',
        ]),
      ],
      { sourceUrl: IL_SBE_PARTY_PDF_URL, readOn: '2026-12-25' },
    );
    expect(singlePartyMultiCounty.rows).toEqual([]);
    expect(singlePartyMultiCounty.unread.some((u) => u.includes('single_party_book_refused'))).toBe(
      true,
    );
  });
});
