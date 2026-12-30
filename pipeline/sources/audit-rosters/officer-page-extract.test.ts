import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import {
  MAX_OFFICER_PAGES,
  checkOfficerFreshness,
  containsAnyPii,
  extractAsOfDateFromText,
  extractOfficersFromPdfPages,
  extractOfficersFromXlsxBytes,
  extractPrintedStatesFromPage,
  hasPageOneStateMismatch,
  isAppointedBoardText,
  normalizeAuditDate,
  stripInlinePii,
} from './officer-page-extract.ts';

const UNIT = {
  state: 'MO',
  name: 'Pine Ridge Fire Protection District',
  kind: 'special_district' as const,
  county: 'Boone',
};

const SOURCE_URL = 'https://auditor.mo.gov/LocalGov/Reports/pine-ridge-fy2026.pdf';

describe('officer-page-extract', () => {
  it('extracts tabular elected governing board rows from front-matter pages and ignores pages past 30', () => {
    const coverPage = [
      'PINE RIDGE FIRE PROTECTION DISTRICT',
      'ANNUAL FINANCIAL REPORT',
      'For the Fiscal Year Ended June 30, 2026',
    ].join('\n');

    const officerPage = [
      'DIRECTORY OF PRINCIPAL OFFICIALS',
      'Board of Directors',
      'Title                         Name                    Term Expires',
      'President                     Alice M. Nguyen         December 2028',
      'Vice President                Brian Foster            2028-12-31',
      'Secretary                     Carol Hayes             05/31/2029',
      'Treasurer                     Daniel Morris           2027',
      'Director, Seat 5              Elena Rivera            May 2029',
    ].join('\n');

    const fillers = Array.from(
      { length: 29 },
      (_, idx) => `Financial Statement Note ${String(idx + 1)}`,
    );
    const page32 = [
      'LIST OF OFFICIALS',
      'Director                      Late Page Person        2029',
    ].join('\n');

    const result = extractOfficersFromPdfPages([coverPage, officerPage, ...fillers, page32], {
      directory: 'mo-auditor-afr',
      unit: UNIT,
      sourceUrl: SOURCE_URL,
      today: '2026-12-20',
      lastElectionDate: '2026-04-07',
    });

    expect(result.pagesScanned).toBe(MAX_OFFICER_PAGES);
    expect(result.matchedPages).toEqual([2]);
    expect(result.asOfDate).toBe('2026-06-30');
    expect(result.rejectedAppointed).toBe(false);
    expect(result.rejectedReason).toBeNull();
    expect(result.rows).toHaveLength(5);
    expect(result.rows.map((r) => r.holder?.full)).toEqual([
      'Alice M. Nguyen',
      'Brian Foster',
      'Carol Hayes',
      'Daniel Morris',
      'Elena Rivera',
    ]);
    expect(result.rows.map((r) => r.termEnd)).toEqual([
      '2028-12',
      '2028-12-31',
      '2029-05-31',
      '2027',
      '2029-05',
    ]);
    expect(result.rows[4]?.seat).toBe('Seat 5');
    expect(result.rows.every((r) => !looksPersonal(r.quote) && !containsAnyPii(r.quote))).toBe(
      true,
    );
  });

  it('enforces mandatory post-election freshness guard (asOfDate >= lastElectionDate OR explicit termEnd > today)', () => {
    const stalePreElectionPage = [
      'VILLAGE OF OAK CREEK',
      'For the Fiscal Year Ended June 30, 2025',
      'ELECTED OFFICIALS',
      'Mayor                         Hannah Abbott',
      'Trustee                       Martin Ellis            December 2028',
      'Trustee                       Grace Kim               June 2026',
    ].join('\n');

    const result = extractOfficersFromPdfPages([stalePreElectionPage], {
      directory: 'fac-single-audits',
      unit: { state: 'IL', name: 'Oak Creek', kind: 'village', county: null },
      sourceUrl: 'https://app.fac.gov/dissemination/report/pdf/2025-06-GSAFAC-0000001',
      today: '2026-12-20',
      lastElectionDate: '2026-11-03',
    });

    // asOfDate (2025-06-30) < lastElectionDate (2026-11-03), so ONLY Martin Ellis
    // (explicit termEnd 2028-12 > 2026-12-20) passes; Hannah Abbott (no termEnd) and
    // Grace Kim (termEnd 2026-06 <= today) are dropped as stale.
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.holder?.full).toBe('Martin Ellis');
    expect(result.droppedStale).toBe(2);

    // Pure freshness guard checks:
    expect(
      checkOfficerFreshness({
        asOfDate: '2026-11-03',
        lastElectionDate: '2026-11-03',
        termEnd: null,
        today: '2026-12-20',
      }),
    ).toBe('as_of_post_election');
    expect(
      checkOfficerFreshness({
        asOfDate: '2026-11-02',
        lastElectionDate: '2026-11-03',
        termEnd: null,
        today: '2026-12-20',
      }),
    ).toBeNull();
    expect(
      checkOfficerFreshness({
        asOfDate: '2026-11',
        lastElectionDate: '2026-11-03',
        termEnd: null,
        today: '2026-12-20',
      }),
    ).toBeNull();
    expect(
      checkOfficerFreshness({
        asOfDate: '2026-12',
        lastElectionDate: '2026-11-03',
        termEnd: null,
        today: '2026-12-20',
      }),
    ).toBe('as_of_post_election');
    expect(
      checkOfficerFreshness({
        asOfDate: null,
        lastElectionDate: null,
        termEnd: '2027-01-01',
        today: '2026-12-20',
      }),
    ).toBe('term_end_future');
    expect(
      checkOfficerFreshness({
        asOfDate: null,
        lastElectionDate: null,
        termEnd: null,
        today: '2026-12-20',
      }),
    ).toBeNull();
  });

  it('rejects appointed boards ("appointed by", "board of managers", "receiver") completely', () => {
    const appointedByPage = [
      'RIVER VALLEY SEWER AUTHORITY',
      'For the Fiscal Year Ended June 30, 2026',
      'BOARD OF DIRECTORS',
      'The five-member board is appointed by the County Commission.',
      'Chair                         Arthur Pendelton        2028',
      'Secretary                     Betty Vance             2028',
    ].join('\n');

    const managersPage = [
      'COUNTY HOSPITAL DISTRICT',
      'As of December 31, 2026',
      'BOARD OF MANAGERS',
      'President                     Charles Grant           2028',
      'Treasurer                     Diana Ross              2028',
    ].join('\n');

    const receiverPage = [
      'TOWN OF MILLBROOK',
      'As of December 31, 2026',
      'PRINCIPAL OFFICIALS',
      'The municipality operates under a state-appointed receiver.',
      'Supervisor                    Edward Stone            2028',
    ].join('\n');

    for (const page of [appointedByPage, managersPage, receiverPage]) {
      expect(isAppointedBoardText(page)).toBe(true);
      const res = extractOfficersFromPdfPages([page], {
        directory: 'fac-single-audits',
        unit: UNIT,
        sourceUrl: SOURCE_URL,
        today: '2026-12-20',
        lastElectionDate: '2026-04-07',
      });
      expect(res.rejectedAppointed).toBe(true);
      expect(res.rejectedReason).toBe('appointed_board');
      expect(res.rows).toHaveLength(0);
    }
  });

  it('keeps Elected Officials section and drops Appointed Officials / administrative staff on mixed CAFR pages', () => {
    const mixedPage = [
      'CITY OF MAPLETON',
      'For the Fiscal Year Ended June 30, 2026',
      'LIST OF PRINCIPAL OFFICIALS',
      'Elected Officials',
      'Mayor                         Laura Bennett           2028',
      'Council Member, Ward 1        Samuel Ortiz            2028',
      'Council Member, Ward 2        Rachel Cho              2027',
      'Appointed Officials',
      'City Manager                  Victor Morales',
      'Finance Director              Sandra Price',
      'City Attorney                 Kevin Walsh',
      'Fire Chief                    Donald Reed',
    ].join('\n');

    const res = extractOfficersFromPdfPages([mixedPage], {
      directory: 'nc-lgc-audits',
      unit: { state: 'NC', name: 'Mapleton', kind: 'city', county: 'Wake' },
      sourceUrl: 'https://logos.nctreasurer.gov/Audit/StampedAuditFiles/Download/1234',
      today: '2026-12-20',
      lastElectionDate: '2025-11-04',
    });

    expect(res.rejectedAppointed).toBe(false);
    expect(res.rows).toHaveLength(3);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Laura Bennett',
      'Samuel Ortiz',
      'Rachel Cho',
    ]);
    expect(res.droppedAppointedRows).toBeGreaterThanOrEqual(4);
  });

  it('strips all personal emails, phones, home street addresses, PO boxes, DOBs, and voter IDs immediately in memory', () => {
    const dirtyPage = [
      'CEDAR TOWNSHIP',
      'As of December 1, 2026',
      'TOWNSHIP OFFICIALS',
      'Supervisor                    Thomas Baker  tbaker@gmail.com  (573) 555-0192  142 Oak Lane, Cedar, MO 65201  2028',
      'Township Clerk                Linda Brooks  P.O. Box 44, Cedar, MO 65201  573-555-0148  DOB: 04/12/1971  2028',
      'Trustee                       Owen Carter   ocarter@yahoo.com  Voter ID: MO987654  2029',
    ].join('\n');

    const res = extractOfficersFromPdfPages([dirtyPage], {
      directory: 'mo-auditor-afr',
      unit: { state: 'MO', name: 'Cedar Township', kind: 'township', county: 'Boone' },
      sourceUrl: SOURCE_URL,
      today: '2026-12-20',
      lastElectionDate: '2026-11-03',
    });

    expect(res.piiTokensStripped).toBeGreaterThanOrEqual(6);
    expect(res.rows).toHaveLength(3);
    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('555-');
    expect(serialized).not.toContain('142 Oak');
    expect(serialized).not.toContain('Box 44');
    expect(serialized).not.toContain('1971');
    expect(serialized).not.toContain('MO987654');
    for (const row of res.rows) {
      expect(looksPersonal(row.quote)).toBe(false);
      expect(containsAnyPii(row.quote)).toBe(false);
    }

    const stripped = stripInlinePii(
      'Jane Doe jane@home.org 312-555-9900 450 W. Main St. SSN 123-45-6789',
    );
    expect(stripped.cleaned).toBe('Jane Doe SSN');
    expect(stripped.stripped).toBe(4);
  });

  it('extracts officers from roll-call / budget adoption certificate pages and XLSX workbooks without leaking PII columns', async () => {
    const rollCallPage = [
      'CERTIFICATE OF BUDGET ADOPTION',
      'Adopted November 18, 2026',
      'Roll Call: Mayor Claire Adams, Councilmembers Peter Young, Nora Patel, Isaac Reed',
    ].join('\n');

    const rollRes = extractOfficersFromPdfPages([rollCallPage], {
      directory: 'fac-single-audits',
      unit: { state: 'IA', name: 'Clearfield', kind: 'city', county: 'Taylor' },
      sourceUrl: SOURCE_URL,
      today: '2026-12-20',
      lastElectionDate: '2026-11-03',
    });
    expect(rollRes.asOfDate).toBe('2026-11-18');
    expect(rollRes.rows.map((r) => r.holder?.full)).toEqual([
      'Claire Adams',
      'Peter Young',
      'Nora Patel',
      'Isaac Reed',
    ]);

    const xlsxBytes = await writeXlsx([
      {
        name: 'Board Officials',
        rows: [
          ['Fiscal Year Ended June 30, 2026'],
          ['Office', 'Official Name', 'Term End', 'Home Address', 'Email', 'Phone'],
          [
            'President',
            'Arthur Gomez',
            '2028-12-31',
            '900 Pine Rd',
            'art@gmail.com',
            '816-555-0101',
          ],
          ['Secretary', 'Nadia Khan', '2027-12-31', 'PO Box 12', 'nadia@yahoo.com', '816-555-0102'],
          [
            'District Manager',
            'Staff Person',
            '2028-12-31',
            '10 Main St',
            'mgr@dist.org',
            '816-555-0103',
          ],
        ],
      },
    ]);

    const xlsxRes = extractOfficersFromXlsxBytes(xlsxBytes, {
      directory: 'mo-auditor-afr',
      unit: UNIT,
      sourceUrl: 'https://auditor.mo.gov/LocalGov/Reports/pine-ridge-fy2026.xlsx',
      today: '2026-12-20',
      lastElectionDate: '2026-04-07',
    });

    expect(xlsxRes.rows).toHaveLength(2);
    expect(xlsxRes.rows.map((r) => r.holder?.full)).toEqual(['Arthur Gomez', 'Nadia Khan']);
    expect(xlsxRes.droppedAppointedRows).toBe(1);
    const json = JSON.stringify(xlsxRes.rows);
    expect(json).not.toContain('gmail.com');
    expect(json).not.toContain('900 Pine');
    expect(json).not.toContain('816-555');
  });

  it('normalizes audit dates and extracts as-of dates across common formats', () => {
    expect(normalizeAuditDate('June 30, 2026')).toBe('2026-06-30');
    expect(normalizeAuditDate('12/31/26')).toBe('2026-12-31');
    expect(normalizeAuditDate('Dec. 2028')).toBe('2028-12');
    expect(normalizeAuditDate('FY 2027')).toBe('2027');
    expect(extractAsOfDateFromText('For the Fiscal Year Ended September 30, 2026')).toBe(
      '2026-09-30',
    );
  });

  it('refuses lists longer than the known board size (overflow guard)', () => {
    const members = Array.from(
      { length: 10 },
      (_, idx) =>
        `Director                      Person${String.fromCharCode(65 + idx)} Example          December 2028`,
    );
    const page = [
      'BEAVERTON SCHOOL DISTRICT',
      'For the Fiscal Year Ended June 30, 2026',
      'BOARD OF DIRECTORS',
      'Title                         Name                    Term Expires',
      ...members,
    ].join('\n');

    const refused = extractOfficersFromPdfPages([page], {
      directory: 'fac-single-audits',
      unit: {
        state: 'OR',
        name: 'Beaverton School District',
        kind: 'school_district',
        county: null,
      },
      sourceUrl: 'https://app.fac.gov/dissemination/report/pdf/2026-06-GSAFAC-0000999001',
      today: '2026-12-29',
      lastElectionDate: '2025-05-20',
      boardSize: 7,
    });
    expect(refused.rejectedReason).toBe('board_overflow');
    expect(refused.rows).toHaveLength(0);
  });

  it('verifies page-1 printed state and refuses mismatched filings', () => {
    const coverPage = [
      'CITY OF GREENWOOD, SOUTH CAROLINA',
      'ANNUAL COMPREHENSIVE FINANCIAL REPORT',
      'For the Fiscal Year Ended June 30, 2026',
    ].join('\n');
    const officerPage = [
      'ELECTED OFFICIALS',
      'Mayor                         Morgan Example          2028',
      'Council Member                Taylor Sample           2028',
    ].join('\n');

    expect(extractPrintedStatesFromPage(coverPage)).toEqual(['SC']);
    expect(hasPageOneStateMismatch(coverPage, 'IN')).toBe(true);
    expect(hasPageOneStateMismatch(coverPage, 'SC')).toBe(false);

    const mismatched = extractOfficersFromPdfPages([coverPage, officerPage], {
      directory: 'fac-single-audits',
      unit: { state: 'IN', name: 'City of Greenwood', kind: 'city', county: null },
      sourceUrl: 'https://app.fac.gov/dissemination/report/pdf/2026-06-GSAFAC-0000999002',
      today: '2026-12-29',
      lastElectionDate: '2025-11-04',
    });
    expect(mismatched.rejectedReason).toBe('state_mismatch');
    expect(mismatched.rows).toHaveLength(0);
  });

  it('reads back-matter school organization pages with an Office column, drops staff below Administration, and holds lines lacking a current term on terms pages', () => {
    const cover =
      'VALLEY UNIFIED SCHOOL DISTRICT\nCALIFORNIA\nFor the Fiscal Year Ended June 30, 2026';
    const fillers = Array.from({ length: 65 }, (_, idx) => `Financial Note ${String(idx + 1)}`);
    const orgPage = [
      'ORGANIZATION',
      'Governing Board',
      'Name\tOffice\tTerm Expires',
      'Alice Example\tPresident\tDecember 2028',
      'Brian Sample\tClerk\tDecember 2028',
      'Carol Outgoing\tMember\tDecember 2026',
      'David Undated\tMember',
      'Administration',
      'Superintendent\tErin Staff',
      'Assistant Superintendent\tFrank Staff',
    ].join('\n');

    const res = extractOfficersFromPdfPages([cover, ...fillers, orgPage], {
      directory: 'fac-single-audits',
      unit: {
        state: 'CA',
        name: 'Valley Unified School District',
        kind: 'school_district',
        county: null,
      },
      sourceUrl: 'https://app.fac.gov/dissemination/report/pdf/2026-06-GSAFAC-0000999003',
      today: '2026-12-29',
      lastElectionDate: '2024-11-05',
      scanTailPages: true,
      boardSize: 5,
    });

    expect(res.rejectedReason).toBeNull();
    // Only the two members with future terms (December 2028) are kept; Carol Outgoing (Dec 2026)
    // and David Undated (missing term on a terms page) are held, and Administration staff are dropped.
    expect(res.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Alice Example', '2028-12'],
      ['Brian Sample', '2028-12'],
    ]);
    expect(res.droppedStale).toBe(2);
    expect(JSON.stringify(res.rows)).not.toContain('Erin Staff');
    expect(JSON.stringify(res.rows)).not.toContain('Frank Staff');
  });

  it('extracts minutes present/absent roll calls, drops clerks/guests/PII, detects handwriting, and applies annual-meeting replacements', async () => {
    const {
      applyAnnualMeetingElectionReplacements,
      extractMinutesRollCall,
      isLikelyHandwrittenOrGarbled,
    } = await import('./officer-page-extract.ts');

    expect(isLikelyHandwrittenOrGarbled('~~~ ||| ### [handwritten]')).toBe(true);
    expect(isLikelyHandwrittenOrGarbled('Board Members Present: Alex One, Blair Two')).toBe(false);

    const roll = extractMinutesRollCall(`
      BUDGET HEARING MINUTES - September 14, 2026
      Members Present: Chair Morgan Reed (402-555-0122), Taylor Brooks, Casey Palmer, Clerk Dana Stone
      Members Absent: Riley Grant (riley@example.invalid)
      Also present: Pat Guest, Sam CPA
      Election: Avery Foster was elected to replace Casey Palmer.
    `);

    expect(roll.minutesDate).toBe('2026-09-14');
    expect(roll.presentCount).toBe(3);
    expect(roll.absentCount).toBe(1);
    expect(roll.members.map((m) => m.holder.full)).toEqual([
      'Morgan Reed',
      'Taylor Brooks',
      'Casey Palmer',
      'Riley Grant',
    ]);

    const replaced = applyAnnualMeetingElectionReplacements(
      roll.members,
      'Election: Avery Foster was elected to replace Casey Palmer.',
    );
    expect(replaced.replacements).toEqual([{ outgoing: 'Casey Palmer', incoming: 'Avery Foster' }]);
    expect(replaced.members.map((m) => m.holder.full)).toEqual([
      'Morgan Reed',
      'Taylor Brooks',
      'Avery Foster',
      'Riley Grant',
    ]);
  });

  it('extracts Official Roster across all four layouts and stops strictly at administrative/school/employee headings', () => {
    const base = {
      directory: 'nm-osa-rosters',
      unit: { state: 'NM', name: 'Pine Mesa', kind: 'village' as const, county: null },
      sourceUrl: 'https://osaconnect.osa.nm.gov/auditReportSearch.html',
      today: '2026-12-29',
      lastElectionDate: '2025-11-04',
    };

    // Layout 1: Names under board heading without per-row titles; stops at Administrators
    const layout1 = extractOfficersFromPdfPages(
      [
        'For the Fiscal Year Ended June 30, 2026',
        'OFFICIAL ROSTER\nBOARD MEMBERS\nAlex Rivera\nBlair Foster\nAdministrators\nSam Staff',
      ],
      base,
    );
    expect(layout1.rows.map((r) => r.holder?.full)).toEqual(['Alex Rivera', 'Blair Foster']);

    // Layout 2: Dotted leaders between name and title; stops at Principal Employees
    const layout2 = extractOfficersFromPdfPages(
      [
        'For the Fiscal Year Ended June 30, 2026',
        'OFFICIAL ROSTER\nAlex Rivera ............ Mayor\nBlair Foster ........... Councilor\nPrincipal Employees\nSam Staff .............. Village Clerk',
      ],
      base,
    );
    expect(layout2.rows.map((r) => r.holder?.full)).toEqual(['Alex Rivera', 'Blair Foster']);

    // Layout 3: Two-column board left / staff right; stops at School Officials
    const layout3 = extractOfficersFromPdfPages(
      [
        'For the Fiscal Year Ended June 30, 2026',
        [
          'OFFICIAL ROSTER',
          'Board of Education               School Officials',
          'Alex Rivera - President          Sam Staff - Superintendent',
          'Blair Foster - Member            Pat Ledger - Business Manager',
        ].join('\n'),
      ],
      base,
    );
    expect(layout3.rows.map((r) => r.holder?.full)).toEqual(['Alex Rivera', 'Blair Foster']);

    // Layout 4: Name, Title comma layout; stops at Administrative Officials
    const layout4 = extractOfficersFromPdfPages(
      [
        'For the Fiscal Year Ended June 30, 2026',
        'OFFICIAL ROSTER\nAlex Rivera, Chairman\nBlair Foster, Member\nAdministrative Officials\nSam Staff, Finance Director',
      ],
      base,
    );
    expect(layout4.rows.map((r) => r.holder?.full)).toEqual(['Alex Rivera', 'Blair Foster']);
  });

  it('extracts West Virginia Municipal Officials pages with Town Council rows, grouped Council headings, Recorder, and MM/DD/YYYY date ranges', () => {
    const wvAuditPage = `
      TOWN OF SAMPLEVILLE, WEST VIRGINIA
      MUNICIPAL OFFICIALS
      For the Fiscal Year Ended June 30, 2025

      Office                 Name                 Term
      Mayor                  Avery Aldridge       07/01/2023 - 06/30/2027
      Town Recorder          Blair Beaumont       07/01/2023 - 06/30/2027
      Town Council           Casey Caldwell       07/01/2023 - 06/30/2027
                             Devon Delaney        07/01/2023 - 06/30/2027
                             Emery Ellis          07/01/2023 - 06/30/2027
      Town Council           Finley Foster        07/01/2021 - 06/30/2025
    `;

    const result = extractOfficersFromPdfPages([wvAuditPage], {
      directory: 'wv-sao-audits',
      unit: { state: 'WV', name: 'Sampleville town', kind: 'city', county: 'Ritchie County' },
      sourceUrl: 'https://www.wvsao.gov/ChiefInspector/Default',
      today: '2026-12-29',
      lastElectionDate: '2025-06-10',
    });

    expect(result.rejectedReason).toBeNull();
    // Finley Foster's term ended 2025-06-30 (stale!), while Mayor, Recorder, and 3 Council members with 2027-06-30 survive!
    expect(result.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Mayor', 'Avery Aldridge', '2027-06-30'],
      ['Town Recorder', 'Blair Beaumont', '2027-06-30'],
      ['Town Council', 'Casey Caldwell', '2027-06-30'],
      ['Council Member', 'Devon Delaney', '2027-06-30'],
      ['Council Member', 'Emery Ellis', '2027-06-30'],
    ]);
    expect(result.droppedStale).toBe(1);
  });
});
