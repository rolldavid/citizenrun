import { describe, expect, it } from 'vitest';
import {
  AK_AML_CITY_SHEETS,
  buildAkAmlMediaUrl,
  parseAkAmlMediaIndexJson,
  parseAkAmlSheetLines,
} from './ak-aml-city-sheets.ts';

describe('Alaska Municipal League municipal profile sheets reader', () => {
  it('builds the WordPress media API query URL and filters municipal PDFs cleanly', () => {
    expect(buildAkAmlMediaUrl(1, 2026)).toBe(
      'https://www.akml.org/wp-json/wp/v2/media?per_page=100&page=1&after=2026-01-01T00:00:00&before=2026-02-28T23:59:59&mime_type=application/pdf&_fields=source_url,date',
    );

    const json = JSON.stringify([
      {
        date: '2026-01-14T10:15:00',
        source_url: 'https://www.akml.org/wp-content/uploads/2026/01/saint-george.pdf',
      },
      {
        date: '2026-01-14T10:16:00',
        source_url: 'https://www.akml.org/wp-content/uploads/2026/01/fort-yukon.pdf',
      },
      {
        date: '2026-02-20T12:00:00',
        source_url:
          'https://www.akml.org/wp-content/uploads/job-manager-uploads/job_description_pdf/2026/02/Fire-Chief-Job-Announcement.pdf',
      },
      {
        date: '2026-02-23T16:26:03',
        source_url:
          'https://www.akml.org/wp-content/uploads/2025/05/Boardroads_assessment_framework_DRAFT.pdf',
      },
    ]);

    const targets = parseAkAmlMediaIndexJson(json);
    expect(targets).toEqual([
      {
        slug: 'fort-yukon',
        unitName: 'Fort Yukon',
        unitKind: 'city',
        pdfUrl: 'https://www.akml.org/wp-content/uploads/2026/01/fort-yukon.pdf',
        editionDate: '2026-01-14',
      },
      {
        slug: 'saint-george',
        unitName: 'St. George',
        unitKind: 'city',
        pdfUrl: 'https://www.akml.org/wp-content/uploads/2026/01/saint-george.pdf',
        editionDate: '2026-01-14',
      },
    ]);
  });

  it('extracts Mayor, Vice Mayor, Council, vacant seats, meeting day, and edition date across two-column Facilities layouts', () => {
    const lines = [
      'CITY OF NORTHPORT                                  Community Profile',
      'Regular Meetings: 2nd Tuesday of each month        Population: 412',
      'Regular Election: October                          Sales Tax: 3%',
      'Mayor: Jordan Avery                                Phone: (555) 111-2222',
      'City Council                                       Facilities',
      'Morgan Ellis, Vice Mayor                           Water System',
      'Casey Mercer                                       Power Plant',
      'Riley Brooks                                       Airport',
      'Facilities',
      'Taylor Quinn                                       Landfill',
      'Avery Parker                                       Health Clinic',
      'Vacant                                             Harbor Dock',
      'Municipal Staff',
      'Pat Clerk                                          City Clerk',
    ];

    const parsed = parseAkAmlSheetLines(
      lines,
      { unitName: 'Northport', unitKind: 'city', editionDate: '2026-01-14' },
      {
        sourceUrl: 'https://www.akml.org/wp-content/uploads/2026/01/northport.pdf',
        readOn: '2026-12-30',
      },
    );

    expect(parsed).not.toBeNull();
    const mayor = parsed?.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.holder?.full).toBe('Jordan Avery');
    expect(mayor?.asOf).toBe('2026-01-14');
    expect(mayor?.meetingSchedule).toBe('2nd Tuesday of each month');
    expect(mayor?.electionMonth).toBe(10);

    const councilHolders = parsed?.rows.filter(
      (r) => r.officeTitle === 'City Council' && r.holder !== null,
    );
    expect(councilHolders?.map((r) => r.holder?.full)).toEqual([
      'Morgan Ellis',
      'Casey Mercer',
      'Riley Brooks',
      'Taylor Quinn',
      'Avery Parker',
    ]);
    expect(councilHolders?.find((r) => r.holder?.full === 'Morgan Ellis')?.role).toBe('Vice Mayor');
    expect(councilHolders?.every((r) => r.bodySize === 6)).toBe(true);
    expect(councilHolders?.every((r) => r.directory === AK_AML_CITY_SHEETS.key)).toBe(true);

    const vacantRows = parsed?.rows.filter((r) => r.vacant === true);
    expect(vacantRows).toHaveLength(1);
    expect(vacantRows?.[0]?.bodySize).toBe(6);
    expect(parsed?.rows.some((r) => r.holder?.full === 'Pat Clerk')).toBe(false);
  });

  it('maps Borough sheets to Mayor and Borough Assembly', () => {
    const lines = [
      'NORTHSLOPE BOROUGH',
      'Assembly Meetings: 1st Monday at 6:00 PM',
      'Mayor: Devon Reed',
      'Borough Assembly',
      'Quinn Harper',
      'Skyler Walsh',
      'Cameron Frost',
    ];
    const parsed = parseAkAmlSheetLines(
      lines,
      { unitName: 'Northslope Borough', unitKind: 'borough', editionDate: '2026-01-15' },
      {
        sourceUrl: 'https://www.akml.org/wp-content/uploads/2026/01/northslope-borough.pdf',
        readOn: '2026-12-30',
      },
    );
    expect(parsed?.rows.filter((r) => r.officeTitle === 'Borough Assembly')).toHaveLength(3);
    expect(parsed?.rows.find((r) => r.officeTitle === 'Mayor')?.holder?.full).toBe('Devon Reed');
    expect(parsed?.rows[0]?.meetingSchedule).toBe('1st Monday at 6:00 PM');
  });
});
