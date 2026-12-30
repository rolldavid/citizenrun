import { describe, expect, it } from 'vitest';
import {
  classifyCoSpecialDistrictFranchise,
  coGroundwaterElectionCalendar,
  detectRepealedDrainageCitation,
  parseGroundwaterDivisionBoardHtml,
  parseRestrictedDistrictRosterEntries,
  parseRestrictedTermEnd,
  reconcileGrandValleyDivision,
} from './co-conservation-irrigation-rosters.ts';

describe('Colorado and nationwide restricted-electorate special district rules and rosters', () => {
  it('separates landowner/taxpaying-elector districts from resident contests and appointed exclusions', () => {
    const soil = classifyCoSpecialDistrictFranchise('Soil Conservation District');
    expect(soil?.elected).toBe(true);
    expect(soil?.franchise).toBe('landowner');
    expect(soil?.includeInGeneralResidentInventory).toBe(false);

    const gw = classifyCoSpecialDistrictFranchise('Ground Water Management District');
    expect(gw?.elected).toBe(true);
    expect(gw?.franchise).toBe('taxpaying_elector');
    expect(gw?.includeInGeneralResidentInventory).toBe(false);

    const irr = classifyCoSpecialDistrictFranchise('Irrigation Districts (Irrigation Drainage)');
    expect(irr?.elected).toBe(true);
    expect(irr?.franchise).toBe('acreage_landowner');
    expect(irr?.includeInGeneralResidentInventory).toBe(false);

    const gv = classifyCoSpecialDistrictFranchise('Drainage Districts', 'census:143878');
    expect(gv?.elected).toBe(true);
    expect(gv?.franchise).toBe('resident');
    expect(gv?.includeInGeneralResidentInventory).toBe(true);

    expect(classifyCoSpecialDistrictFranchise('Cemetery District')?.elected).toBe(false);
    expect(classifyCoSpecialDistrictFranchise('Library District')?.elected).toBe(false);
    expect(classifyCoSpecialDistrictFranchise('Pest Control District')?.elected).toBe(false);
    expect(
      classifyCoSpecialDistrictFranchise('Urban Drainage & Flood Control District', 'census:143591')
        ?.elected,
    ).toBe(false);
  });

  it('computes the 35-day groundwater petition lead date before the first Tuesday in February', () => {
    const cal2027 = coGroundwaterElectionCalendar(2027);
    expect(cal2027).toEqual({
      electionDate: '2027-02-02',
      petitionLeadDate: '2026-12-29',
      petitionMinPercentOfLastDivisionVote: 15,
    });
  });

  it('excludes appointed associates, district managers, ex-officio, and contacts while keeping size open when under 5', () => {
    const result = parseRestrictedDistrictRosterEntries(
      [
        { rawName: 'Elena Brooks', rawRole: 'President', termText: 'May 2029' },
        { rawName: 'Jordan Mercer', rawRole: 'Vice President', termText: 'May 2027' },
        { rawName: 'Sam Rivera', rawRole: 'Secretary/Treasurer', termText: 'May 2029' },
        { rawName: 'Open Position!', rawRole: 'Supervisor', termText: 'May 2027' },
        { rawName: 'Taylor Associate', rawRole: 'Associate Supervisor' },
        { rawName: 'Morgan Staff', rawRole: 'District Manager' },
        { rawName: 'Casey Liaison', rawRole: 'Ex-Officio Member' },
        { rawName: 'director@example.invalid', rawRole: 'Supervisor' },
      ],
      {
        directory: 'co-conservation-rosters',
        state: 'CO',
        districtName: 'Sample Valley Conservation District',
        county: 'Mesa',
        franchise: 'landowner',
        minExpectedSeats: 5,
        sourceUrl: 'https://example.invalid/board',
        readOn: '2026-12-29',
      },
    );

    expect(result.includeInGeneralResidentInventory).toBe(false);
    expect(result.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Elena Brooks', 'President', '2029-05'],
      ['Jordan Mercer', 'Vice President', '2027-05'],
      ['Sam Rivera', 'Secretary/Treasurer', '2029-05'],
    ]);
    expect(result.vacancies).toBe(1);
    expect(result.sizeOpen).toBe(true); // only 4 observed vs 5 statutory minimum
    expect(result.exclusions.map((e) => e.reason)).toEqual([
      'appointed_associate',
      'staff_or_manager',
      'ex_officio',
      'personal_contact',
    ]);
  });

  it('parses groundwater management district division boards with explicit vacancy slots', () => {
    const html = `
      <div class="board">
        <div class="card">Elena Brooks, President - Division 1 - Term Expires: February, 2028</div>
        <div class="card">Jordan Mercer, Vice President - Division 2 - Term Expires: February, 2030</div>
        <div class="card">Vacant - Division 3 - Term Expires: February, 2028</div>
        <div class="card">Avery Patel, Secretary - Division 4 - Term Expires: February, 2030</div>
        <div class="card">Riley Chen, Treasurer - Division 5 - Term Expires: February, 2028</div>
      </div>
    `;
    const parsed = parseGroundwaterDivisionBoardHtml(html, {
      state: 'CO',
      districtName: 'Sample Creek Groundwater Management District',
      county: 'El Paso',
      sourceUrl: 'https://example.invalid/board.php',
      readOn: '2026-12-29',
    });

    expect(parsed.includeInGeneralResidentInventory).toBe(false);
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.vacancies).toBe(1);
    expect(parsed.sizeOpen).toBe(false);
    expect(parsed.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Division 1', 'Elena Brooks', '2028-02'],
      ['Division 2', 'Jordan Mercer', '2030-02'],
      ['Division 4', 'Avery Patel', '2030-02'],
      ['Division 5', 'Riley Chen', '2028-02'],
    ]);
  });

  it('reconciles Grand Valley Drainage Division 2 cancellation over stale board page and flags repealed 32-1-804.1', () => {
    expect(detectRepealedDrainageCitation('Pursuant to C.R.S. 32-1-804.1 (Repealed)')).toBe(true);
    expect(detectRepealedDrainageCitation('Pursuant to C.R.S. 1-13.5-513')).toBe(false);

    const reconciled = reconcileGrandValleyDivision(
      { division: 2, name: 'Morgan Outgoing', termEndMonth: '2026-05', sourceKind: 'board_page' },
      {
        division: 2,
        name: 'Elena M. Brooks',
        termEndMonth: '2029-05',
        sourceKind: 'cancellation_declaration',
      },
      {
        division: 2,
        name: 'Elena Brooks',
        termEndMonth: '2029-05',
        sourceKind: 'transparency_filing',
      },
    );
    expect(reconciled).toEqual({
      division: 2,
      currentName: 'Elena M. Brooks',
      predecessorName: 'Morgan Outgoing',
      termEndMonth: '2029-05',
      requiresOathVerification: true,
      status: 'superseded_by_declaration_and_filing',
    });
    expect(parseRestrictedTermEnd('January 2027')).toBe('2027-01');
  });
});
