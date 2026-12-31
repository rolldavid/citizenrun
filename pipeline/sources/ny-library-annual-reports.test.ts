import { describe, expect, it } from 'vitest';
import {
  parseNyLibraryAnnualReport,
  reconcileNyLibraryAnnualReports,
} from './ny-library-annual-reports.ts';

function trusteeBlock(
  pairs: readonly (readonly [string, string, string])[],
  vacantSlot = false,
): string {
  const lines: string[] = ['--- Page 29 ---'];
  pairs.forEach(([first, last, exp], idx) => {
    if (idx === 2) lines.push('--- Page 30 ---');
    lines.push(`First Name: ${first}`);
    lines.push(`Last Name: ${last}`);
    lines.push(`Term Expires: ${exp}`);
    lines.push(`Street Address: 100 Example St`);
    lines.push(`Email: trustee${String(idx)}@example.test`);
  });
  if (vacantSlot) {
    lines.push('First Name: Vacant');
    lines.push('Term Expires: 2027-06-30');
  }
  return lines.join('\n');
}

describe('NY local copies of state library annual reports (CR-86)', () => {
  it('reconciles 11 editions for 8 keys, holds the Canastota appointed case, and preserves 26 label pairs / 29 expiry fields', () => {
    const publicVoteQuestion = (qNum: string) => `
${qNum} Method of Board Member Selection
Note: Please select one response for public libraries.
[X] Public Vote
[ ] Appointed by municipality
`;

    const appointedQuestion = `
2.14 How are the Library Board of Trustees selected?
Instructions: Select one option below.
[ ] Public Vote
[X] Appointed by Village Board
`;

    const editions = [
      // 1. Tupper Lake (5 pairs, 5 expiries)
      parseNyLibraryAnnualReport(
        `2024 NYSL Annual Report\n${publicVoteQuestion('2.13')}\n${trusteeBlock([
          ['Morgan', 'Reid', '2026-06-30'],
          ['Avery', 'Stone', '2027-06-30'],
          ['Riley', 'Quinn', '2028-06-30'],
          ['Jordan', 'Pike', '2029-06-30'],
          ['Casey', 'Brooks', '2030-06-30'],
        ])}`,
        {
          ref: 'f153003a246',
          unitKey: 'census:153003',
          scopeSlug: 'ny-tupper-lake-goff-nelson-memorial-library',
          sourceUrl:
            'https://tupperlakepubliclibrary.org/wp-content/uploads/2025/03/BTCollect_20250313132334214315.pdf',
          reportYear: 2024,
        },
      ),
      // 2. Canastota (APPOINTED -> MUST BE HELD!)
      parseNyLibraryAnnualReport(`2025 NYSL Annual Report\n${appointedQuestion}`, {
        ref: 'f153052a74',
        unitKey: 'census:153052',
        scopeSlug: 'ny-canastota-public-library',
        sourceUrl:
          'https://www.canastotalibrary.org/wp-content/uploads/2026/07/CPL-Annual-Report-NYSL-2025-Website-Copy.pdf',
        reportYear: 2025,
      }),
      // 3. Guilderland (0 name fields -> unobserved, NEVER empty board!)
      parseNyLibraryAnnualReport(`2025 Annual Report\n${publicVoteQuestion('2.14')}`, {
        ref: 'f211942a180',
        unitKey: 'census:211942',
        scopeSlug: 'ny-guilderland-public-library',
        sourceUrl: 'https://guilderlandlibrary.org/wp-content/uploads/2025-Annual-Report.pdf',
        reportYear: 2025,
      }),
      // 4. Louise Adelia Read (0 name fields)
      parseNyLibraryAnnualReport(`2025 Annual Report\n${publicVoteQuestion('2.14')}`, {
        ref: 'f152962a17',
        unitKey: 'census:152962',
        scopeSlug: 'ny-louise-adelia-read-memorial-library',
        sourceUrl:
          'https://libraries.4cls.org/hancock/wp-content/uploads/2026/07/Annual-Report-2025-Re-Submitted-7-26.pdf',
        reportYear: 2025,
      }),
      // 5. Port Washington (0 name fields)
      parseNyLibraryAnnualReport(`2025 Annual Report\n${publicVoteQuestion('2.14')}`, {
        ref: 'g109800a19a197',
        unitKey: 'census:109800',
        scopeSlug: 'ny-port-washington-public-library',
        sourceUrl:
          'https://pwpl.org/wp-content/uploads/Annual-Port-Washington-Public-Library-State-Report-2025.pdf',
        reportYear: 2025,
      }),
      // 6. Dunham (0 name fields)
      parseNyLibraryAnnualReport(`2025 Annual Report\n${publicVoteQuestion('2.14')}`, {
        ref: 'g153115a6a91',
        unitKey: 'census:153115',
        scopeSlug: 'ny-dunham-public-library',
        sourceUrl:
          'https://whitesborolibrary.org/wp-content/uploads/2026/05/NYS-Annual-Report-2025.pdf',
        reportYear: 2025,
      }),
      // 7. Piermont 2025 (0 name fields)
      parseNyLibraryAnnualReport(`2025 Annual Report\n${publicVoteQuestion('2.14')}`, {
        ref: 'g221373a32a186',
        unitKey: 'census:221373',
        scopeSlug: 'ny-piermont-library-district',
        sourceUrl:
          'https://www.piermontlibrary.org/wp-content/uploads/2026/05/Piermont-Library-Annual-Report-2025-1.pdf',
        reportYear: 2025,
      }),
      // 8. Piermont 2024 (9 pairs, 9 expiries)
      parseNyLibraryAnnualReport(
        `2024 Annual Report\n${publicVoteQuestion('2.13')}\n${trusteeBlock([
          ['Morgan', 'Reid', '2025-06-30'],
          ['Avery', 'Stone', '2026-06-30'],
          ['Riley', 'Quinn', '2026-06-30'],
          ['Jordan', 'Pike', '2027-06-30'],
          ['Casey', 'Brooks', '2027-06-30'],
          ['Taylor', 'Shaw', '2028-06-30'],
          ['Devon', 'Park', '2028-06-30'],
          ['Sawyer', 'Bell', '2029-06-30'],
          ['Skyler', 'Frost', '2029-06-30'],
        ])}`,
        {
          ref: 'g221373a32a208',
          unitKey: 'census:221373',
          scopeSlug: 'ny-piermont-library-district',
          sourceUrl:
            'https://www.piermontlibrary.org/wp-content/uploads/2025/07/Annual-Report-2024-Submitted-2.14.2025.pdf',
          reportYear: 2024,
        },
      ),
      // 9-11. Lindenhurst 2022, 2021, 2020 (each 4 pairs, 5 expiries, 1 vacant mention)
      ...[2022, 2021, 2020].map((yr, idx) =>
        parseNyLibraryAnnualReport(
          `${String(yr)} NYS Annual Report\n${publicVoteQuestion('1.14')}\n${trusteeBlock(
            [
              ['Morgan', 'Reid', `${String(yr + 1)}-06-30`],
              ['Avery', 'Stone', `${String(yr + 2)}-06-30`],
              ['Riley', 'Quinn', `${String(yr + 3)}-06-30`],
              ['Jordan', 'Pike', `${String(yr + 4)}-06-30`],
            ],
            true,
          )}`,
          {
            ref: `g202256a104a${String(89 + idx)}`,
            unitKey: 'census:202256',
            scopeSlug: 'ny-lindenhurst-memorial-library',
            sourceUrl: `https://www.lindenhurstlibrary.org/sites/default/files/content/minutes/${String(yr)}%20NYS%20Annual%20Report.pdf`,
            reportYear: yr,
          },
        ),
      ),
    ];

    expect(editions).toHaveLength(11);

    // Tupper Lake strips all street/email contact lines and preserves multi-page trustee records
    const tupper = editions[0];
    expect(tupper?.firstLastLabelPairs).toBe(5);
    expect(tupper?.reportedExpiryFields).toBe(5);
    expect(tupper?.strippedPiiCount).toBe(10);
    expect(tupper?.trustees.map((t) => t.pageNumber)).toEqual([29, 29, 30, 30, 30]);

    // Trap guard: zero name fields in 2025 website copies NEVER implies an empty board
    const guilderland = editions[2];
    expect(guilderland?.firstLastLabelPairs).toBe(0);
    expect(guilderland?.boardOccupancyStatus).toBe('unobserved_in_report');
    expect(guilderland?.emptyBoardInferred).toBe(false);
    expect(guilderland?.requiresLocalRefresh).toBe(true);

    // Canastota appointment case is strictly held with zero elected trustees
    const canastota = editions[1];
    expect(canastota?.selectionMethod).toBe('appointed');
    expect(canastota?.action).toBe('hold_appointed_method');
    expect(canastota?.boardOccupancyStatus).toBe('held_appointed');
    expect(canastota?.trustees).toEqual([]);

    // Reconciled batch counts once per library unit (11 editions -> 8 keys: 7 public_vote + 1 appointed held)
    const batch = reconcileNyLibraryAnnualReports(editions);
    expect(batch.totalEditions).toBe(11);
    expect(batch.uniqueUnitCount).toBe(8);
    expect(batch.publicVoteUnitCount).toBe(7);
    expect(batch.appointedHeldUnitCount).toBe(1);
    expect(batch.unknownUnitCount).toBe(0);
    expect(batch.totalFirstLastLabelPairs).toBe(26);
    expect(batch.totalReportedExpiryFields).toBe(29);

    const lindenhurst = batch.units.find((u) => u.unitKey === 'census:202256');
    expect(lindenhurst?.editionCount).toBe(3);
    expect(lindenhurst?.totalFirstLastLabelPairs).toBe(12);
    expect(lindenhurst?.totalReportedExpiryFields).toBe(15);
    expect(lindenhurst?.totalVacantMentions).toBe(3);

    const piermont = batch.units.find((u) => u.unitKey === 'census:221373');
    expect(piermont?.editionCount).toBe(2);
    expect(piermont?.latestReportYear).toBe(2025);
  });

  it('blocks elected trustees even when an appointed report prints trustee name pairs', () => {
    const appointedWithNames = parseNyLibraryAnnualReport(
      `2025 Annual Report
Selection of Board Members
Selected: Appointed
First Name: Morgan
Last Name: Reid
Term Expires: 2028-06-30`,
      {
        ref: 'test-appt',
        unitKey: 'census:153052',
        scopeSlug: 'ny-canastota-public-library',
        sourceUrl:
          'https://www.canastotalibrary.org/wp-content/uploads/2026/07/CPL-Annual-Report-NYSL-2025-Website-Copy.pdf',
      },
    );

    expect(appointedWithNames.selectionMethod).toBe('appointed');
    expect(appointedWithNames.action).toBe('hold_appointed_method');
    expect(appointedWithNames.trustees).toEqual([]);
  });
});
