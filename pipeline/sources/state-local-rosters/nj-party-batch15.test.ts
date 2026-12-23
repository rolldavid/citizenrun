import { describe, expect, it } from 'vitest';
import {
  NJ_PARTY_BATCH15_SOURCES,
  SOURCE_IDS,
  extractBurlingtonPdfLink,
  extractCamdenPdfLink,
  extractHunterdonPdfLinks,
  njPartyBatch15Period,
  parseBurlingtonCommitteePages,
  parseCamdenCommitteePages,
  parseHunterdonCommitteePages,
} from './nj-party-batch15.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('nj-party-batch15', () => {
  it('declares 4 NJ county committee sources and validates the 2026-2028 cycle window', () => {
    expect(SOURCE_IDS).toHaveLength(4);
    expect(NJ_PARTY_BATCH15_SOURCES).toHaveLength(4);
    expect(njPartyBatch15Period('2026-12-23')).toBe(true);
    expect(njPartyBatch15Period('2026-05-31')).toBe(false);
    expect(njPartyBatch15Period('2028-07-01')).toBe(false);
  });

  it('extracts official PDF links from Hunterdon, Burlington, and Camden pages', () => {
    const huntHtml = `
      <a href="/DocumentCenter/View/20863">Democratic Committee Current Members (PDF)</a>
      <a href="/DocumentCenter/View/429/Republican-Committee---County-Committee-PDF">Republican Committee Current Members (PDF)</a>
    `;
    expect(extractHunterdonPdfLinks(huntHtml)).toEqual({
      democratic: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/20863',
      republican:
        'https://www.co.hunterdon.nj.us/DocumentCenter/View/429/Republican-Committee---County-Committee-PDF',
    });

    const burlHtml = `
      <a href="/DocumentCenter/View/25613/2026-Final-Election-Summary-Report-w-Write-Ins-PDF">June 2, 2026 Final Primary Election Summary Report</a>
    `;
    expect(extractBurlingtonPdfLink(burlHtml)).toBe(
      'https://www.burlingtoncountynj.gov/DocumentCenter/View/25613/2026-Final-Election-Summary-Report-w-Write-Ins-PDF',
    );

    const camdenHtml = `
      <a href="https://www.camdencounty.com/wp-content/elections/primary2026/2026_Primary_Canvasser.pdf">CLICK HERE FOR OFFICIAL RESULTS</a>
    `;
    expect(extractCamdenPdfLink(camdenHtml)).toBe(
      'https://www.camdencounty.com/wp-content/elections/primary2026/2026_Primary_Canvasser.pdf',
    );
  });

  it('parses Hunterdon SVRS PDF by x-coordinate while dropping addresses, gender, and IDs', () => {
    const page1: PdfItem[] = [
      item(11, 769, '11/24/2026'),
      item(257, 766, 'County Committee'),
      item(261, 751, 'Hunterdon County'),
    ];
    const page2: PdfItem[] = [
      item(11, 769, '11/24/2026'),
      item(257, 766, 'County Committee'),
      item(261, 751, 'Hunterdon County'),
      item(12, 711, 'Oakridge Township-00-01'),
      item(12, 693, 'ID'),
      item(85, 693, 'Name'),
      item(169, 693, 'Status Gender Res Addr'),
      item(450, 693, 'MWD'),
      item(567, 693, 'CC/MC'),
      item(525, 688, 'Party'),
      // Active member
      item(12, 675, 'C1234567890'),
      item(85, 670, 'BENNETT,'),
      item(230, 670, '42 ORCHARD LN'),
      item(450, 670, 'Oakridge'),
      item(169, 665, 'A'),
      item(197, 665, 'F'),
      item(525, 665, 'DEM'),
      item(567, 665, 'CC'),
      item(85, 660, 'ELENA M'),
      item(230, 660, 'FLEMINGTON, NJ 08822'),
      item(450, 660, 'Township-00-01'),
      // Municipal Chair only (MC) must be skipped
      item(12, 635, 'C9876543210'),
      item(85, 630, 'PARKER,'),
      item(169, 625, 'A'),
      item(525, 625, 'DEM'),
      item(567, 625, 'MC'),
      item(85, 620, 'OWEN R'),
      item(450, 620, 'Oakridge Township-00-01'),
    ];
    const res = parseHunterdonCommitteePages({
      pages: [page1, page2],
      party: 'democratic',
      bodyPage: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/20863',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('Elena M Bennett');
    expect(res.rows[0]?.seat).toBe('Oakridge Township-00-01');
    expect(res.rows[0]?.asOf).toBe('2026-11-24');
    expect(res.rows[0]?.quote).not.toContain('ORCHARD');
  });

  it('parses Burlington Democratic County Committee winners and omits ties', () => {
    const page1: PdfItem[] = [
      item(20, 763, 'Page: 1 of 10'),
      item(509, 763, '6/11/2026 10:35:50 AM'),
      item(20, 740, 'Election Summary Report'),
      item(20, 725, 'Burlington, NJ'),
      item(20, 680, 'Riverdale Borough 1D - County Committee (Female) (DEM) (Vote for 1)'),
      item(20, 665, 'DEM'),
      item(20, 645, 'Candidate'),
      item(153, 645, 'Party'),
      item(468, 645, 'Total'),
      item(20, 630, 'Nadia S. Flores'),
      item(154, 630, 'DEM'),
      item(475, 630, '58'),
      item(512, 630, '60.42%'),
      item(20, 615, 'Claire T. Novak'),
      item(154, 615, 'DEM'),
      item(475, 615, '38'),
      item(512, 615, '39.58%'),
      item(20, 600, 'Write-in'),
      item(475, 600, '0'),
      item(20, 585, 'Total Votes'),
      item(475, 585, '96'),
      // Tied race omitted
      item(20, 555, 'Riverdale Borough 2D - County Committee (Male) (DEM) (Vote for 1)'),
      item(20, 540, 'Candidate'),
      item(468, 540, 'Total'),
      item(20, 525, 'Marcus E. Chen'),
      item(154, 525, 'DEM'),
      item(475, 525, '22'),
      item(20, 510, 'David L. Ortiz'),
      item(154, 510, 'DEM'),
      item(475, 510, '22'),
      item(20, 495, 'Total Votes'),
      item(475, 495, '44'),
    ];
    const res = parseBurlingtonCommitteePages({
      pages: [page1],
      bodyPage: 'https://www.burlingtoncountynj.gov/DocumentCenter/View/25613/sample',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.holder?.full).toBe('Nadia S. Flores');
    expect(res.rows[0]?.seat).toBe('Riverdale Borough 1D (Female)');
    expect(res.rows[0]?.asOf).toBe('2026-06-11');
  });

  it('parses Camden Republican County Committee summary pages only and ignores district pages', () => {
    const summaryPage: PdfItem[] = [
      item(25, 742, 'Summary Results Report'),
      item(468, 742, 'OFFICIAL RESULTS'),
      item(25, 727, '2026 Primary Election'),
      item(426, 712, 'Camden County, New Jersey'),
      item(25, 682, 'REP Male Members of County Committee - Laurel Springs'),
      item(25, 671, 'Vote For 2'),
      item(170, 662, 'TOTAL'),
      item(25, 642, 'Arthur W. Bennett'),
      item(185, 642, '184'),
      item(25, 629, 'NO PETITION FILED'),
      item(193, 629, '0'),
      item(25, 616, 'Write-In Totals'),
      item(189, 616, '5'),
      item(25, 603, 'Total Votes Cast'),
      item(185, 603, '189'),
      item(26, 40, 'Primary Election Summary - 06/11/2026 09:44AM'),
    ];
    const districtPage: PdfItem[] = [
      item(25, 742, 'District Report'),
      item(468, 742, 'OFFICIAL RESULTS'),
      item(25, 727, '2026 Primary Election'),
      item(426, 712, 'Camden County, New Jersey'),
      item(25, 682, 'REP Male Members of County Committee - Laurel Springs'),
      item(25, 671, 'Vote For 2'),
      item(170, 662, 'TOTAL'),
      item(25, 642, 'Duplicate District Row'),
      item(185, 642, '99'),
    ];
    const res = parseCamdenCommitteePages({
      pages: [summaryPage, districtPage],
      bodyPage:
        'https://www.camdencounty.com/wp-content/elections/primary2026/2026_Primary_Canvasser.pdf',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.holder?.full).toBe('Arthur W. Bennett');
    expect(res.rows[0]?.seat).toBe('Laurel Springs (Male)');
    expect(res.rows[0]?.asOf).toBe('2026-06-11');
  });
});
