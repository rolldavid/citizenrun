import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  AZ_LAPAZ_DISTRICT_BOARDS,
  AZ_LAPAZ_DISTRICT_BOARDS_URL,
  SOURCE_IDS,
  normalizeLapazBoardName,
  parseAzLapazBoardPages,
  readAzLapazDistrictBoards,
} from './az-lapaz-district-boards.ts';
import type { LapazPdfPage } from './az-lapaz-district-boards.ts';
import { rowCarriesContact } from './types.ts';

const SAMPLE_PAGES: readonly LapazPdfPage[] = [
  // Page 1: asymmetric left (Bouse 3 seats) vs right (Buckskin 5 seats) + standalone headings
  [
    {
      x: 50,
      y: 760,
      text: 'H:\\ELECTIONS 2024\\SPECIAL DISTRICTS\\SPECIAL DIST BOARD MEMBER CHARTS rev 9-2025.xlsx',
    },
    { x: 136, y: 737, text: 'SPECIAL DISTRICT BOARDS 2024 - 2026/ 2028' },
    { x: 268, y: 704, text: 'FIRE DISTRICTS' },
    { x: 105, y: 669, text: 'Bouse Fire District' },
    { x: 271, y: 669, text: 'Term End' },
    { x: 136, y: 651, text: 'Paul Martin' },
    { x: 283, y: 651, text: '2028' },
    { x: 130, y: 636, text: 'John Newman' },
    { x: 283, y: 636, text: '2026' },
    { x: 358, y: 669, text: 'Buckskin Fire District' },
    { x: 534, y: 669, text: 'Term End' },
    { x: 391, y: 651, text: 'Chris Chamber' },
    { x: 548, y: 651, text: '2028' },
    { x: 394, y: 636, text: 'Wayne Posey' },
    { x: 548, y: 636, text: '2028' },
    { x: 368, y: 621, text: 'Pam Wolfe Brady' },
    { x: 463, y: 621, text: '(7/25)' },
    { x: 548, y: 621, text: '2028' },
    { x: 392, y: 606, text: 'John Mihelich' },
    { x: 548, y: 606, text: '2026' },
    { x: 72, y: 275, text: 'LA PAZ COUNTY HOSPITAL DIST.' },
    { x: 272, y: 257, text: 'Term End' },
    { x: 131, y: 240, text: 'Edwin Benson' },
    { x: 283, y: 240, text: '2028' },
    { x: 130, y: 225, text: '* Amber Byrd' },
    { x: 283, y: 225, text: '2028' },
    { x: 137, y: 210, text: 'Lois Moore' },
    { x: 283, y: 210, text: '2026' },
    { x: 63, y: 148, text: '* Amber is contact person. 4-25-25' },
    { x: 341, y: 275, text: 'BUCKSKIN SANITARY DISTRICT' },
    { x: 536, y: 257, text: 'Term End' },
    { x: 401, y: 240, text: 'Jeff Daniel' },
    { x: 548, y: 240, text: '2028' },
  ],
  // Page 2: school districts with Term column, officer roles, and staff lines
  [
    { x: 192, y: 699, text: 'LA PAZ COUNTY SCHOOL DISTRICTS' },
    { x: 71, y: 522, text: 'Term' },
    { x: 115, y: 522, text: 'Parker Unified District #27' },
    { x: 271, y: 522, text: 'Term End' },
    { x: 80, y: 504, text: '4' },
    { x: 152, y: 504, text: 'Kelly McGuire' },
    { x: 283, y: 504, text: '2028' },
    { x: 80, y: 488, text: '4' },
    { x: 131, y: 488, text: 'Marlon Short Jr. (Pres)' },
    { x: 283, y: 488, text: '2026' },
    { x: 141, y: 427, text: 'Brad Sale, (Super.)' },
    { x: 330, y: 522, text: 'Term' },
    { x: 379, y: 522, text: 'Quartzsite Elementary #4' },
    { x: 534, y: 522, text: 'Term End' },
    { x: 340, y: 504, text: '4' },
    { x: 405, y: 504, text: 'Kianie King (Pres)' },
    { x: 548, y: 504, text: '2028' },
    { x: 340, y: 488, text: '4' },
    { x: 390, y: 488, text: 'Roxanne Villarreal' },
    { x: 485, y: 488, text: '(9/25)' },
    { x: 548, y: 488, text: '2028' },
    { x: 377, y: 427, text: 'Sadie Grims (Interim), (Super.)' },
  ],
  // Page 3: DWIDs + landowner-voted irrigation cutoff
  [
    { x: 159, y: 698, text: 'DOMESTIC WATER IMPROVEMENT DISTRICT' },
    { x: 124, y: 678, text: 'Bouse DWID' },
    { x: 271, y: 678, text: 'Term End' },
    { x: 158, y: 660, text: 'Joann Black' },
    { x: 283, y: 660, text: '2028' },
    { x: 154, y: 645, text: 'Cindy Clewell' },
    { x: 283, y: 645, text: '2026' },
    { x: 335, y: 678, text: 'Cibola Water Improvement' },
    { x: 534, y: 678, text: 'Term End' },
    { x: 340, y: 660, text: '4' },
    { x: 424, y: 660, text: 'Jason Berg' },
    { x: 549, y: 660, text: '2028' },
    { x: 418, y: 584, text: 'Sarah Woody' },
    { x: 540, y: 584, text: 'Gen Mgr' },
    { x: 145, y: 238, text: 'WATER DISTRICTS THAT HOLD THEIR OWN ELECTIONS' },
    { x: 63, y: 221, text: 'McMULLEN VALLEY WATER CONS. & DRAINAGE' },
    { x: 63, y: 205, text: 'Div 1' },
    { x: 177, y: 205, text: 'Vince Vasquez' },
  ],
];

function azUnit(
  sourceKey: string,
  kind: 'special_district' | 'school_district',
  name: string,
): BJurisdiction {
  return {
    source_key: sourceKey,
    kind,
    name,
    state: 'AZ',
    census_id: sourceKey.replace('census:', ''),
    parent_key: null,
    population: null,
    website: null,
    timezone: 'America/Phoenix',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

describe('az-lapaz-district-boards', () => {
  it('exports source metadata and normalizes abbreviated La Paz district and school names', () => {
    expect(SOURCE_IDS).toEqual(['az-lapaz-district-boards']);
    expect(normalizeLapazBoardName('LA PAZ COUNTY HOSPITAL DIST.', 'special_district')).toEqual({
      unitName: 'La Paz County Hospital District',
      unitKind: 'special_district',
    });
    expect(normalizeLapazBoardName('Bouse DWID', 'special_district')).toEqual({
      unitName: 'Bouse Domestic Water Improvement District',
      unitKind: 'special_district',
    });
    expect(normalizeLapazBoardName('Quartzsite Elementary #4', 'school_district')).toEqual({
      unitName: 'Quartzsite Elementary School District #4',
      unitKind: 'school_district',
    });
  });

  it('splits two-column PDF pages cleanly, drops 2026 terms, staff, vacancies, and landowner districts', () => {
    const parsed = parseAzLapazBoardPages(SAMPLE_PAGES, {
      sourceUrl: AZ_LAPAZ_DISTRICT_BOARDS_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(12);

    for (const row of parsed?.rows ?? []) {
      expect(row.directory).toBe(AZ_LAPAZ_DISTRICT_BOARDS.key);
      expect(row.unit.state).toBe('AZ');
      expect(row.unit.county).toBe('La Paz');
      expect(row.asOf).toBeNull();
      expect(directoryHolderOf(row)).not.toBeNull();
      expect(rowCarriesContact(row)).toBe(false);
    }

    const names = (parsed?.rows ?? []).map((r) => r.holder?.full);
    expect(names).not.toContain('John Newman');
    expect(names).not.toContain('John Mihelich');
    expect(names).not.toContain('Lois Moore');
    expect(names).not.toContain('Marlon Short Jr.');
    expect(names).not.toContain('Brad Sale');
    expect(names).not.toContain('Sarah Woody');
    expect(names).not.toContain('Vince Vasquez');

    const pam = parsed?.rows.find((r) => r.holder?.full === 'Pam Wolfe Brady');
    expect(pam?.unit.name).toBe('Buckskin Fire District');
    expect(pam?.selection).toBe('appointed');

    const amber = parsed?.rows.find((r) => r.holder?.full === 'Amber Byrd');
    expect(amber?.unit.name).toBe('La Paz County Hospital District');
    expect(amber?.termEnd).toBe('2028');

    const kianie = parsed?.rows.find((r) => r.holder?.full === 'Kianie King');
    expect(kianie?.unit.kind).toBe('school_district');
    expect(kianie?.role).toBe('President');
    expect(kianie?.termEnd).toBe('2028-12-31');
    expect(kianie?.termYears).toBe(4);
  });

  it('refuses HTML responses at the PDF URL and preserves active snapshot rows', async () => {
    const parsed = parseAzLapazBoardPages(SAMPLE_PAGES, {
      sourceUrl: AZ_LAPAZ_DISTRICT_BOARDS_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    const run = scriptedRun((url) =>
      url === AZ_LAPAZ_DISTRICT_BOARDS_URL
        ? {
            kind: 'body',
            contentType: 'text/html; charset=utf-8',
            body: new TextEncoder().encode(
              '<!doctype html><html><body>Access denied</body></html>',
            ),
          }
        : undefined,
    );

    const preserved = await readAzLapazDistrictBoards(
      { ...run.ctx, today: '2027-01-02' },
      { previousRows: parsed.rows },
    );
    expect(preserved.kind).toBe('ok');
    if (preserved.kind === 'ok') {
      expect(preserved.rows).toHaveLength(12);
      expect(preserved.failed).toEqual([AZ_LAPAZ_DISTRICT_BOARDS_URL]);
    }
  });

  it('places La Paz special district and school board rows onto matching units in s09-local', () => {
    const parsed = parseAzLapazBoardPages(SAMPLE_PAGES, {
      sourceUrl: AZ_LAPAZ_DISTRICT_BOARDS_URL,
      readOn: '2026-12-26',
    });
    const holders = (parsed?.rows ?? []).map((r) => directoryHolderOf(r)).filter((r) => r !== null);

    const placed = placeDirectoryRows({
      today: '2027-01-01',
      checkedAt: '2026-12-26T12:00:00.000Z',
      rows: holders,
      units: [
        azUnit('census:141466', 'special_district', 'La Paz County Hospital District'),
        azUnit('census:177998', 'school_district', 'Quartzsite Elementary District'),
      ],
      offices: [
        {
          slug: 'az/la-paz-hospital/board',
          jurisdictionKey: 'census:141466',
          officeTypeId: 'hospital-district-board',
          seats: 5,
          label: null,
        },
        {
          slug: 'az/quartzsite-elem/governing-board',
          jurisdictionKey: 'census:177998',
          officeTypeId: 'school-board',
          seats: 5,
          label: null,
        },
      ],
    });

    expect(placed.holdings.map((h) => `${h.officeKey}:${h.name}`)).toEqual([
      'az/la-paz-hospital/board:Amber Byrd',
      'az/la-paz-hospital/board:Edwin Benson',
      'az/quartzsite-elem/governing-board:Kianie King',
      'az/quartzsite-elem/governing-board:Roxanne Villarreal',
    ]);
  });
});
