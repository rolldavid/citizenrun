import { describe, expect, it } from 'vitest';
import {
  buildMoMergerGuard,
  classifyMoSubdistrictDisposition,
  extractPrintedMoDocumentDate,
  isMoBlockedHostJoin,
  moPwsdAprilElectionAndTermStart,
  parseMoSpecialDistrictHtml,
  parseMoSubdistrictLabel,
  resolveMoCapacityWithSignatoryProof,
} from './mo-special-districts.ts';

describe('Missouri special-district rosters and numbered subdistrict guards', () => {
  it('parses subdistrict tables while preserving cell boundaries, ignoring staff/placeholders/predecessors, and keeping vacancies', () => {
    const html = `
      <html><body>
        <div class="banner">2026 Rate Notice</div>
        <div class="staff-column">
          <div class="director-card"><h3>Pat Staffperson</h3><span class="role">General Manager</span></div>
        </div>
        <table class="board-directors">
          <tbody>
            <tr><td>Subdistrict 1</td><td>Placeholder</td><td></td></tr>
            <tr><td>Subdistrict 1 - President</td><td>Alex Rivera</td><td>Serving since 2018; Term ends April 2027</td></tr>
            <tr><td>Subdistrict II</td><td>Jordan Chen</td><td>2025-2028</td></tr>
            <tr><td>Subdistrict 3</td><td>Morgan</td><td>2026-2029</td></tr>
            <tr><td>Subdistrict 4</td><td>Casey Nguyen</td><td>Term expires April 2029</td></tr>
            <tr><td>Subdistrict 5</td><td>Vacant</td><td>2026-2029</td></tr>
            <tr><td>District Clerk</td><td>Taylor Brooks</td><td>Staff</td></tr>
            <tr><td>Advisory Director</td><td>Sam Helper</td><td>Nonvoting</td></tr>
          </tbody>
        </table>
        <div class="biography-predecessor">
          <div class="director-card"><h3>Former Predecessor</h3><span class="district">Subdistrict 1</span></div>
        </div>
      </body></html>
    `;

    const parsed = parseMoSpecialDistrictHtml(html, {
      districtName: 'Fixture County Public Water Supply District 1',
      county: 'Boone',
      unitKey: 'census:150922',
      sourceUrl: 'https://www.waterdistrict2.com/board-meetings',
      readOn: '2026-12-30',
      rosterAsOf: '2024-07-15',
      bodySize: 5,
    });

    expect(parsed.blockedByHostConflict).toBe(false);
    // Excludes staff column, Placeholder row, first-name-only "Morgan", District Clerk, Advisory Director,
    // and biography predecessor; keeps Subdistricts 1, 2, 4 named + Subdistrict 5 explicit vacancy.
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows.map((r) => [r.seat, r.holder?.full ?? 'VACANT', r.termEnd, r.asOf])).toEqual(
      [
        ['Subdistrict 1', 'Alex Rivera', '2027-04', '2024-07-15'],
        ['Subdistrict 2', 'Jordan Chen', '2028', '2024-07-15'],
        ['Subdistrict 4', 'Casey Nguyen', '2029-04', '2024-07-15'],
        ['Subdistrict 5', 'VACANT', '2029', '2024-07-15'],
      ],
    );
    expect(parsed.rows[3]?.vacant).toBe(true);
    // Service-since year (2018) never overrides termEnd or termStart.
    expect(parsed.rows[0]?.termStart).toBeNull();
  });

  it('blocks cross-county host conflict (Vernon #2 on St. Charles #2 host) and held owner-only districts', () => {
    expect(
      isMoBlockedHostJoin('census:202084', 'https://www.waterdistrict2.com/board-meetings'),
    ).toBe(true);
    expect(
      isMoBlockedHostJoin('census:150922', 'https://www.waterdistrict2.com/board-meetings'),
    ).toBe(false);
    expect(
      isMoBlockedHostJoin(
        null,
        'https://pwsd5camdencountymo.com/wp-content/uploads/2026/09/news.pdf',
      ),
    ).toBe(true);

    const blocked = parseMoSpecialDistrictHtml(
      '<table><tbody><tr><td>Subdistrict 1</td><td>Alex Rivera</td></tr></tbody></table>',
      {
        districtName: 'Vernon County PWSD 2',
        county: 'Vernon',
        unitKey: 'census:202084',
        sourceUrl: 'https://www.waterdistrict2.com/board-meetings',
        readOn: '2026-12-30',
      },
    );
    expect(blocked.blockedByHostConflict).toBe(true);
    expect(blocked.rows).toEqual([]);
  });

  it('enforces heading-over-photo-alias priority, signatory capacity override, merger guard, and WordPress folder-date rejection', () => {
    const ambulanceHtml = `
      <div class="director-card">
        <img alt="Photo Alias Nickname" />
        <h3>Alex Rivera</h3>
        <span class="district">District 1</span>
        <span class="term">Term ends April 2027</span>
      </div>
      <div class="director-card">
        <h3>Jordan Chen</h3>
        <span class="role">Non-Elected Secretary</span>
      </div>
    `;
    const parsed = parseMoSpecialDistrictHtml(ambulanceHtml, {
      districtName: 'St. Charles County Ambulance District',
      county: 'St. Charles',
      unitKey: 'census:186315',
      sourceUrl: 'https://www.sccad.com/about/command-structure/board-of-directors/',
      readOn: '2026-12-30',
      bodySize: 6,
    });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[0]?.termEnd).toBe('2027-04');

    // Central Taney Fire signatory motion (5 directors) overrides 3-seat generic description.
    expect(
      resolveMoCapacityWithSignatoryProof({
        boilerplateSeatCount: 3,
        signatoryDirectorCount: 5,
        minutesDate: '2025-04-14',
      }),
    ).toEqual({ verifiedSeats: 5, overridesBoilerplate: true });

    // Audrain consolidated PWSD merger guard never inherits predecessor holders.
    expect(
      buildMoMergerGuard({
        successorName: 'Consolidated Public Water Supply District No. 1 of Audrain County',
        predecessorKeys: ['census:186278', 'census:129700'],
        finalOrderEffectiveDate: null,
      }),
    ).toEqual({
      successorName: 'Consolidated Public Water Supply District No. 1 of Audrain County',
      predecessorKeys: ['census:129700', 'census:186278'],
      mergerEffectiveDate: null,
      inheritPredecessorHolders: false,
      holdMergerDateUntilFinalOrder: true,
    });

    // Rejects WordPress 2022/09 upload folder date in favor of the printed April 7, 2026 inside text.
    expect(
      extractPrintedMoDocumentDate(
        'Notice of Non-Election Ballot April 7, 2026',
        'https://www.daviesscountymo.gov/wp-content/uploads/2022/09/Non-Election-Ballot-April-7-2026.pdf',
      ),
    ).toBe('2026-04-07');
    expect(
      extractPrintedMoDocumentDate(
        'Undated heading only',
        'https://www.daviesscountymo.gov/wp-content/uploads/2022/09/file.pdf',
      ),
    ).toBeNull();
  });

  it('distinguishes RSMo 247.180 election day vs 247.060.4 term start and subdistrict dispositions', () => {
    // April 1 vs April 8 regression in 2025 and 2031; same day (April 6) in 2027.
    expect(moPwsdAprilElectionAndTermStart(2025)).toEqual({
      electionDay: '2025-04-08',
      statutoryTermStart: '2025-04-01',
      datesDiffer: true,
    });
    expect(moPwsdAprilElectionAndTermStart(2027)).toEqual({
      electionDay: '2027-04-06',
      statutoryTermStart: '2027-04-06',
      datesDiffer: false,
    });
    expect(moPwsdAprilElectionAndTermStart(2031)).toEqual({
      electionDay: '2031-04-08',
      statutoryTermStart: '2031-04-01',
      datesDiffer: true,
    });

    expect(parseMoSubdistrictLabel('Subdistrict IV')).toBe('Subdistrict 4');

    expect(
      classifyMoSubdistrictDisposition({
        subdistrict: 1,
        authoritativeListRead: true,
        validFilerCount: 1,
      }),
    ).toEqual({
      subdistrict: 1,
      outcome: 'unopposed_assumed_elected',
      statute: 'RSMo 247.180',
    });
    expect(
      classifyMoSubdistrictDisposition({
        subdistrict: 2,
        authoritativeListRead: true,
        validFilerCount: 0,
      }),
    ).toEqual({
      subdistrict: 2,
      outcome: 'vacant_appointment_required',
      statute: 'RSMo 247.060',
    });
    expect(
      classifyMoSubdistrictDisposition({
        subdistrict: 3,
        authoritativeListRead: true,
        validFilerCount: 2,
      }),
    ).toEqual({
      subdistrict: 3,
      outcome: 'contested_ballot',
      statute: 'RSMo 247.180',
    });
    // Missing list MUST stay unknown, never inferred as zero filers.
    expect(
      classifyMoSubdistrictDisposition({
        subdistrict: 4,
        authoritativeListRead: false,
        validFilerCount: 0,
      }),
    ).toEqual({
      subdistrict: 4,
      outcome: 'unknown_missing_list',
      statute: null,
    });
  });
});
