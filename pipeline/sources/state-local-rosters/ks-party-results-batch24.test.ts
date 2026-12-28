import { describe, expect, it } from 'vitest';
import {
  KS_RESULTS_BATCH24_SOURCES,
  ksResultsBatch24Period,
  parseCloudKsCommitteeLines,
  parseGearyKsCommitteeLines,
  parseLyonKsCommitteeLines,
  parsePawneeKsCommitteeLines,
  parseRiceKsCommitteeLines,
  parseSewardKsCommitteePages,
  parseWabaunseeKsCommitteePages,
} from './ks-party-results-batch24.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-27';

function item(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: 0 };
}

describe('ks-party-results-batch24 (August 4, 2026 primary results PDFs)', () => {
  it('exposes all seven counties and enforces the 2026-2028 term period', () => {
    expect(KS_RESULTS_BATCH24_SOURCES.map((s) => s.key)).toEqual([
      'ks-lyon-precinct-committee',
      'ks-pawnee-precinct-committee',
      'ks-geary-precinct-committee',
      'ks-seward-precinct-committee',
      'ks-wabaunsee-precinct-committee',
      'ks-rice-precinct-committee',
      'ks-cloud-precinct-committee',
    ]);
    expect(ksResultsBatch24Period('2026-08-04')).toBe(false);
    expect(ksResultsBatch24Period('2026-08-05')).toBe(true);
    expect(ksResultsBatch24Period('2028-08-31')).toBe(true);
    expect(ksResultsBatch24Period('2028-09-01')).toBe(false);
  });

  it('parses Electionware PDFs for Lyon, Pawnee, and Geary and rejects unofficial or 2024 files', () => {
    const lyonLines = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 Primary Election',
      'August 4, 2026 Lyon County',
      'Dem For Precinct Committeeman Emporia 01',
      'Vote For 1',
      'Avery Lyon 28',
      'Write-In Totals 0',
      'Rep For Precinct Committeewoman Americus Township',
      'Vote For 1',
      'Write-In: Jordan Mercer 6',
      'Write-In: Casey TooLow 4',
      'Write-In Totals 10',
    ];
    const lyon = parseLyonKsCommitteeLines(lyonLines, 'https://www.lyoncountyks.gov/test.pdf', DAY);
    expect(lyon.kind).toBe('ok');
    if (lyon.kind === 'ok') {
      expect(lyon.rows).toHaveLength(2);
      expect(lyon.rows.every((r) => !rowCarriesContact(r))).toBe(true);
      expect(lyon.rows.map((r) => [r.party, r.role, r.seat, r.holder?.full])).toEqual([
        ['democratic', 'Precinct Committeeman', 'Emporia 01', 'Avery Lyon'],
        ['republican', 'Precinct Committeewoman', 'Americus Township', 'Jordan Mercer'],
      ]);
    }

    // Unofficial Electionware file must be rejected.
    expect(
      parseLyonKsCommitteeLines(
        ['Summary Results Report UNOFFICIAL RESULTS', 'August 4, 2026 Lyon County'],
        'https://www.lyoncountyks.gov/test.pdf',
        DAY,
      ).kind,
    ).toBe('format');

    const pawneeLines = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 Primary Election August 4, 2026 Pawnee County',
      'REP LARNED WARD 1 COMMITTEEMAN',
      'Vote For 1',
      'Morgan Pawnee 19',
      'Write-In Totals 0',
    ];
    const pawnee = parsePawneeKsCommitteeLines(
      pawneeLines,
      'https://www.pawneecountykansas.com/test.pdf',
      DAY,
    );
    expect(pawnee.kind).toBe('ok');
    if (pawnee.kind === 'ok') {
      expect(pawnee.rows).toHaveLength(1);
      expect(pawnee.rows[0]?.holder?.full).toBe('Morgan Pawnee');
      expect(pawnee.rows[0]?.seat).toBe('Larned Ward 1');
    }

    const gearyLines = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 Primary Election August 4, 2026 Geary County',
      'Dem Pct. Committeewoman Junction City 1-1',
      'Vote For 1',
      'Taylor Geary 31 10 21',
      'Write-In Totals 1 0 1',
    ];
    const geary = parseGearyKsCommitteeLines(
      gearyLines,
      'https://www.gearycounty.gov/test.pdf',
      DAY,
    );
    expect(geary.kind).toBe('ok');
    if (geary.kind === 'ok') {
      expect(geary.rows).toHaveLength(1);
      expect(geary.rows[0]?.holder?.full).toBe('Taylor Geary');
      expect(geary.rows[0]?.party).toBe('democratic');
    }
  });

  it('parses two-column Unisyn PDFs for Seward and Wabaunsee (stripping residence cities)', () => {
    const page: PdfItem[] = [
      // Header across top
      item('Election Summary Report', 220, 760),
      item('Official Totals August 4, 2026 Date: 08/17/2026', 180, 745),
      // Left column (x < 305)
      item('FOR WARD 1 PRECINCT COMMITTEEMAN', 30, 700),
      item('(Republican)', 30, 688),
      item('Vote For 1', 30, 676),
      item('Parker Seward 24 96.00%', 30, 660),
      item('Write-In: 1 4.00%', 30, 648),
      item('Overvote 0', 30, 636),
      // Right column (x >= 305)
      item('FOR ALMA TOWNSHIP PRECINCT COMMITTEEWOMAN', 330, 700),
      item('(Democratic)', 330, 688),
      item('Vote For 1', 330, 676),
      item('Quinn Wabaunsee, Alma 18 100.00%', 330, 660),
      item('Write-In: 0 0.00%', 330, 648),
      item('Overvote 0', 330, 636),
    ];

    const seward = parseSewardKsCommitteePages([page], 'https://sewardcountyks.org/test.pdf', DAY);
    expect(seward.kind).toBe('ok');
    if (seward.kind === 'ok') {
      expect(seward.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
        ['democratic', 'Alma Township', 'Quinn Wabaunsee'],
        ['republican', 'Ward 1', 'Parker Seward'],
      ]);
      expect(seward.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }

    const wabaunsee = parseWabaunseeKsCommitteePages(
      [page],
      'https://www.wbcounty.org/test.pdf',
      DAY,
    );
    expect(wabaunsee.kind).toBe('ok');
    if (wabaunsee.kind === 'ok') {
      expect(wabaunsee.rows).toHaveLength(2);
      expect(wabaunsee.rows[0]?.unit.name).toBe('Wabaunsee County Democratic Party');
    }
  });

  it('parses Rice Dominion RTR and Cloud Official Summary PDFs (with Elected suffix & joke write-in filter)', () => {
    const riceLines = [
      'Election Summary Report',
      'Closed Primary',
      'Rice',
      'August 04, 2026',
      '08/17/2026',
      'Precinct Committeeman for LYONS WARD 1 (REP) (Vote for 1)',
      'Candidate Party Total',
      'Drew Rice 22',
      'Unresolved Write-In 2',
      'Precinct Committeewoman for STERLING (DEM) (Vote for 1)',
      'Candidate Party Total',
      'Unresolved Write-In 3',
    ];
    const rice = parseRiceKsCommitteeLines(riceLines, 'https://www.ricecounty.us/test.pdf', DAY);
    expect(rice.kind).toBe('ok');
    if (rice.kind === 'ok') {
      expect(rice.rows).toHaveLength(1);
      expect(rice.rows[0]?.holder?.full).toBe('Drew Rice');
      expect(rice.rows[0]?.party).toBe('republican');
      expect(rice.rows[0]?.seat).toBe('Lyons Ward 1');
    }

    const cloudLines = [
      'Cloud County Kansas 2026 Primary Official Results',
      'August 4, 2026',
      'Republican - Committeeman Concordia Ward 1',
      'Candidate Votes Vote%',
      'Alex Cloud 15 100.00% Elected',
      'Write-in Votes Vote%',
      'None 8 57.14%',
      'Blank 6 42.86%',
      'Democratic - Committeewoman Concordia Ward 2',
      'Write-in Votes Vote%',
      'Sam Mercer 7 43.75%',
      'Not Sure 9 56.25%',
      'Republican - Committeeman Aurora Township',
      'Write-in Votes Vote%',
      'Low Votes 3 100.00%',
    ];
    const cloud = parseCloudKsCommitteeLines(cloudLines, 'https://cloudcountyks.org/test.pdf', DAY);
    expect(cloud.kind).toBe('ok');
    if (cloud.kind === 'ok') {
      expect(cloud.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
        ['democratic', 'Concordia Ward 2', 'Sam Mercer'],
        ['republican', 'Concordia Ward 1', 'Alex Cloud'],
      ]);
      expect(cloud.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }
  });
});
