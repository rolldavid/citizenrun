import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { resolveOffice as resolveNyOffice } from './contest-maps/ny.ts';
import {
  WESTCHESTER_CANVASS_BOOKS,
  WESTCHESTER_MAX_PAGES,
  WESTCHESTER_RESULTS_INDEX_URL,
  attachWestchesterVoteFor,
  extractCanvassBookPages,
  nyWestchesterCanvassResults,
  parseWestchesterCanvassLinks,
  parseWestchesterCanvassPages,
  parseWestchesterCanvassPdf,
  parseWestchesterOfficesToBeElected,
} from './ny-westchester-canvass.ts';
import { ResultsFormatError } from './types.ts';

async function buildLargeMultiPagePdf(totalPages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= totalPages; p += 1) {
    const page = doc.addPage([612, 792]);
    if (p === 1) {
      page.drawText('Westchester County Board of Elections Official Canvass 2025', {
        x: 40,
        y: 750,
        size: 10,
        font,
      });
      page.drawText('Town of Bedford Supervisor', { x: 40, y: 730, size: 10, font });
      page.drawText('Alex Rivera (DEM) 2100', { x: 40, y: 710, size: 10, font });
      page.drawText('Alex Rivera (WFP) 340', { x: 40, y: 695, size: 10, font });
      page.drawText('Pat Sterling (REP) 1850', { x: 40, y: 680, size: 10, font });
    } else if (p === totalPages) {
      // Contest located well past page 400 (proves no 400-page truncation).
      page.drawText('City of Yonkers City Council District 5', { x: 40, y: 730, size: 10, font });
      page.drawText('Samira Patel (DEM) 3400', { x: 40, y: 710, size: 10, font });
      page.drawText('Samira Patel (WFP) 420', { x: 40, y: 695, size: 10, font });
      page.drawText('Evan Brooks (REP) 2900', { x: 40, y: 680, size: 10, font });
    } else {
      page.drawText(`Page ${String(p)}`, { x: 40, y: 750, size: 9, font });
    }
  }
  return new Uint8Array(await doc.save());
}

describe('ny-westchester-canvass', () => {
  it('registers as a county-scoped NY export source with maxPages >= 1000', () => {
    expect(WESTCHESTER_MAX_PAGES).toBeGreaterThanOrEqual(1000);
    expect(nyWestchesterCanvassResults).toMatchObject({
      id: 'ny-westchester-canvass',
      state: 'NY',
      status: 'export',
      resolver: 'inventory',
      countyScoped: true,
      backfillListedDates: true,
    });
    expect(Object.keys(WESTCHESTER_CANVASS_BOOKS).sort()).toEqual(['2023-11-07', '2025-11-04']);
  });

  it('parses page-per-contest ED tables, sums fusion party lines (DEM + WFP + CON), and takes vote-for from offices-to-be-elected', () => {
    const officesToBeElected = [
      'MUNICIPALITY\tOFFICE\tVOTE FOR',
      'Town of Bedford\tCouncil Member\t2',
      'Town of Cortlandt\tCouncil Member\t2',
      'City of White Plains\tCommon Council\t3',
      'City of Mount Vernon\tCity Council Ward 2\t1',
      'City of New Rochelle\tCity Council District 3\t1',
      'City of Yonkers\tCity Council District 1\t1',
    ].join('\n');

    const voteForMap = parseWestchesterOfficesToBeElected(officesToBeElected);

    const pages = [
      // Page 1: Town of Bedford Council Member (ED table with fusion lines, NO vote-for printed in book)
      [
        'Westchester County Board of Elections',
        'Official Statement of Canvass - November 4, 2025',
        'Town of Bedford Council Member',
        'Election District\tAlex Rivera (DEM)\tAlex Rivera (WFP)\tAlex Rivera (CON)\tJordan Ellis (DEM)\tMorgan Hale (REP)\tWrite-In',
        'Bedford 1\t410\t70\t20\t390\t350\t4',
        'Bedford 2\t520\t90\t30\t480\t410\t6',
        'Total\t930\t160\t50\t870\t760\t10',
      ].join('\n'),
      // Page 2: City of Mount Vernon ward contest (separate Ward subheading)
      [
        'City of Mount Vernon City Council',
        'Ward 2',
        'Election District\tCasey Rowan (DEM)\tCasey Rowan (WFP)\tDevon Pike (REP)',
        'Mount Vernon 10\t310\t45\t120',
        'Mount Vernon 11\t290\t55\t130',
        'Total\t600\t100\t250',
      ].join('\n'),
      // Page 3: City of New Rochelle council district contest
      [
        'City of New Rochelle City Council',
        'Council District 3',
        'Election District\tTaylor Quinn (DEM)\tTaylor Quinn (WFP)\tRiley Shaw (REP)',
        'New Rochelle 1\t650\t120\t400',
        'Total\t650\t120\t400',
      ].join('\n'),
      // Page 4: City of Yonkers council district contest (sums ED rows when no Total row is printed)
      [
        'City of Yonkers City Council District 1',
        'Election District\tDana Mercer (DEM)\tDana Mercer (CON)\tDrew Parker (REP)',
        'Yonkers 1-1\t500\t40\t310',
        'Yonkers 1-2\t460\t35\t290',
      ].join('\n'),
      // Page 5: Ballot proposition (must be skipped)
      ['Proposal Number One - County Charter Amendment', 'Yes\t50000', 'No\t30000'].join('\n'),
    ];

    const parsed = parseWestchesterCanvassPages(pages, {
      electionDate: '2025-11-04',
      voteForByContest: voteForMap,
    });
    expect(parsed.official).toBe(true);
    expect(parsed.pagesProcessed).toBe(5);
    expect(parsed.tallies).toHaveLength(4);

    const bedford = parsed.tallies.find((t) => t.contestName.includes('Bedford'));
    expect(bedford).toMatchObject({
      jurisdictionText: 'Westchester County',
      magnitude: 2,
      writeInTotal: 10,
      candidates: [
        // DEM (930) + WFP (160) + CON (50) = 1,140 under major party DEM
        { name: 'Alex Rivera', partyText: 'DEM', votes: 1140, writeIn: false },
        { name: 'Jordan Ellis', partyText: 'DEM', votes: 870, writeIn: false },
        { name: 'Morgan Hale', partyText: 'REP', votes: 760, writeIn: false },
      ],
    });

    const mountVernon = parsed.tallies.find((t) => t.contestName.includes('Mount Vernon'));
    expect(mountVernon).toMatchObject({
      contestName: 'City of Mount Vernon City Council - Ward 2',
      districtText: 'Ward 2',
      magnitude: 1,
      candidates: [
        { name: 'Casey Rowan', partyText: 'DEM', votes: 700, writeIn: false },
        { name: 'Devon Pike', partyText: 'REP', votes: 250, writeIn: false },
      ],
    });

    const newRochelle = parsed.tallies.find((t) => t.contestName.includes('New Rochelle'));
    expect(newRochelle).toMatchObject({
      contestName: 'City of New Rochelle City Council - District 3',
      districtText: 'District 3',
      magnitude: 1,
    });

    const yonkers = parsed.tallies.find((t) => t.contestName.includes('Yonkers'));
    expect(yonkers).toMatchObject({
      contestName: 'City of Yonkers City Council District 1',
      districtText: 'District 1',
      magnitude: 1,
      candidates: [
        { name: 'Dana Mercer', partyText: 'DEM', votes: 1035, writeIn: false },
        { name: 'Drew Parker', partyText: 'REP', votes: 600, writeIn: false },
      ],
    });

    // Without offices-to-be-elected, multi-seat boards keep magnitude null (never guessed),
    // and attachWestchesterVoteFor fills them accurately afterward.
    const withoutVoteFor = parseWestchesterCanvassPages(pages, { electionDate: '2025-11-04' });
    expect(
      withoutVoteFor.tallies.find((t) => t.contestName.includes('Bedford'))?.magnitude,
    ).toBeNull();
    const attached = attachWestchesterVoteFor(withoutVoteFor.tallies, voteForMap);
    expect(attached.find((t) => t.contestName.includes('Bedford'))?.magnitude).toBe(2);
  });

  it('resolves Mount Vernon, New Rochelle, and Yonkers ward/district contests via NY contest map', () => {
    const parse: ParseContext = {
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00Z',
      state: 'NY',
      jurisdictions: [
        { key: 'state:NY', kind: 'state', name: 'New York', parentKey: null },
        { key: 'census:194486', kind: 'county', name: 'Westchester County', parentKey: null },
        {
          key: 'census:186665',
          kind: 'city',
          name: 'Mount Vernon city',
          parentKey: 'census:194486',
        },
        {
          key: 'census:170680',
          kind: 'city',
          name: 'New Rochelle city',
          parentKey: 'census:194486',
        },
        { key: 'census:194487', kind: 'city', name: 'Yonkers city', parentKey: 'census:194486' },
      ],
      districts: [],
      offices: [
        {
          slug: 'ny-mount-vernon-city-council-ward-2',
          title: 'Mount Vernon city Council Member, Ward 2',
          jurisdictionKey: 'census:186665',
          districtKey: 'ward:3649121:ward-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-new-rochelle-city-council-district-3',
          title: 'New Rochelle city Council Member, District 3',
          jurisdictionKey: 'census:170680',
          districtKey: 'ward:3650617:district-3',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-yonkers-city-council-district-1',
          title: 'Yonkers city City Council Member, District 1',
          jurisdictionKey: 'census:194487',
          districtKey: 'ward:3684000:district-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    const makeRow = (officeText: string, districtText: string | null): AllowedFilingRow => ({
      name: 'Fixture Candidate',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: officeText,
      district_text: districtText,
      jurisdiction_text: 'Westchester County',
      party: null,
      filed_on: null,
      status: 'filed',
      election_date: '2025-11-04',
      source_url: WESTCHESTER_CANVASS_BOOKS['2025-11-04']?.canvassUrl ?? '',
    });

    expect(
      resolveNyOffice(makeRow('City of Mount Vernon City Council - Ward 2', 'Ward 2'), parse),
    ).toBe('ny-mount-vernon-city-council-ward-2');
    expect(
      resolveNyOffice(
        makeRow('City of New Rochelle City Council - District 3', 'District 3'),
        parse,
      ),
    ).toBe('ny-new-rochelle-city-council-district-3');
    expect(
      resolveNyOffice(makeRow('City of Yonkers City Council District 1', 'District 1'), parse),
    ).toBe('ny-yonkers-city-council-district-1');
  });

  it('reads canvass book PDFs beyond 400 pages (never silently truncating pages 401-739)', async () => {
    const pdf450 = await buildLargeMultiPagePdf(450);
    const extracted = await extractCanvassBookPages(pdf450);
    expect(extracted.totalPages).toBe(450);
    expect(extracted.pagesRead).toBe(450);

    const parsed = await parseWestchesterCanvassPdf(pdf450, { electionDate: '2025-11-04' });
    expect(parsed.pagesProcessed).toBe(450);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'City of Yonkers City Council District 5',
      'Town of Bedford Supervisor',
    ]);
    const yonkers5 = parsed.tallies.find((t) => t.contestName.includes('District 5'));
    expect(yonkers5).toMatchObject({
      districtText: 'District 5',
      candidates: [
        { name: 'Evan Brooks', partyText: 'REP', votes: 2900, writeIn: false },
        { name: 'Samira Patel', partyText: 'DEM', votes: 3820, writeIn: false },
      ],
    });

    // If a PDF ever exceeds maxPages, fail loudly instead of silently truncating.
    await expect(extractCanvassBookPages(pdf450, { maxPages: 400 })).rejects.toThrow(
      ResultsFormatError,
    );
  });

  it('discovers official canvass book links and rejects unofficial files', () => {
    const html = `<html><body>
      <a href="/images/stories/pdfs/2025/unofficial-canvass.pdf">Unofficial Canvass 2025</a>
      <a href="/images/stories/pdfs/2025/2025-general-election-canvass.pdf">2025 General Election Canvass</a>
    </body></html>`;
    const links = parseWestchesterCanvassLinks(html, WESTCHESTER_RESULTS_INDEX_URL);
    expect(links.get('2023-11-07')).toContain('gencanvasbook2023.pdf');
    expect(links.get('2025-11-04')).toContain('2025-general-election-canvass.pdf');
  });
});
