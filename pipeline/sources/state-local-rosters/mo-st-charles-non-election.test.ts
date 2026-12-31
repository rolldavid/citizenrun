import { describe, expect, it } from 'vitest';
import {
  MO_HELD_ELECTION_HOSTS,
  deduplicateMoCallawayHistoricalOcr,
  getMoHeldElectionHost,
  isMoElectionHostHeld,
  normalizeMoElectionHost,
  parseMoStCharlesNonElectionSection,
} from './unopposed-winners.ts';

describe('Missouri St. Charles page-17 non-election binding and Callaway access hold (CR-96)', () => {
  it('binds the three Wentzville R-IV school positions and hard-blocks the PWSD #2 water row', () => {
    const page17Text = `
ORDINARY CONTESTS AND BALLOT MEASURES
City of St. Peters Alderman Ward 1 - Contested

NON-ELECTION SECTION
Wentzville R-IV School District - Board Member (3-Year Term, Vote for 3)
1. Morgan Reid
2. Avery Stone
3. Riley Quinn
Email: clerk-ignore@example.test

St. Charles County Public Water Supply District No. 2 - Director (3-Year Term, Vote for 1)
1. Jordan Pike
`;

    const result = parseMoStCharlesNonElectionSection(page17Text, {
      electionDate: '2026-04-07',
      sourceUrl: 'https://www.sccmo.org/DocumentCenter/View/27552#page=17',
      pageNumber: 17,
    });

    // Exact 3 Wentzville school name rows bound to canonical slug & unit key
    expect(result.winners).toHaveLength(3);
    expect(result.boundSchoolPositions).toHaveLength(3);
    expect(result.boundSchoolPositions.map((r) => r.candidateName)).toEqual([
      'Morgan Reid',
      'Avery Stone',
      'Riley Quinn',
    ]);
    expect(result.boundSchoolPositions.map((r) => r.printedOrder)).toEqual([1, 2, 3]);
    expect(new Set(result.boundSchoolPositions.map((r) => r.permanentSeatNumber))).toEqual(
      new Set([null]),
    );
    expect(
      result.boundSchoolPositions.every(
        (r) =>
          r.targetSlug === 'mo-wentzville-r-iv-school-district-board-of-education' &&
          r.unitKey === 'census:203375' &&
          r.termYears === 3 &&
          r.districtCategory === 'school' &&
          r.electionDate === '2026-04-07',
      ),
    ).toBe(true);
    expect(result.boundSchoolPositions[0]?.locator).toMatch(/^p17 L\d+$/u);
    expect(result.strippedPiiCount).toBeGreaterThanOrEqual(1);

    // Water row is HARD-BLOCKED from winners under owner-only / unresolved subdistrict hold
    expect(result.winners.some((w) => w.candidateName === 'Jordan Pike')).toBe(false);
    expect(result.blockedRows).toHaveLength(1);
    expect(result.blockedRows[0]?.candidateName).toBe('Jordan Pike');
    expect(result.blockedRows[0]?.blockReason).toBe(
      'electorate_and_subdistrict_unresolved_owner_hold',
    );
  });

  it('enforces RSMo 115.124 withdrawal bar when initial filers exceeded open seats', () => {
    const page17Text = `
NON-ELECTION SECTION
Wentzville R-IV School District - Board Member (3-Year Term, Vote for 3)
1. Morgan Reid
2. Avery Stone
3. Riley Quinn
`;
    const result = parseMoStCharlesNonElectionSection(page17Text, {
      electionDate: '2026-04-07',
      sourceUrl: 'https://www.sccmo.org/DocumentCenter/View/27552#page=17',
      initialQualifiedCountsByDistrict: {
        'Wentzville R-IV School District': 4,
      },
    });

    expect(result.winners).toHaveLength(0);
    expect(result.boundSchoolPositions).toHaveLength(0);
    expect(result.blockedRows).toHaveLength(3);
    expect(
      result.blockedRows.every((r) => r.blockReason === 'rsmo_115_124_post_withdrawal_ineligible'),
    ).toBe(true);
  });

  it('blocks any Callaway County request by normalized hostname regardless of county label', () => {
    expect('callawaycountyclerk.com' in MO_HELD_ELECTION_HOSTS).toBe(true);
    expect(
      normalizeMoElectionHost(
        'https://www.CallawayCountyClerk.com/wp-content/uploads/2025/03/BP-70C31_20250411_152941.pdf',
      ),
    ).toBe('callawaycountyclerk.com');
    expect(isMoElectionHostHeld('https://callawaycountyclerk.com/?p=19792')).toBe(true);
    expect(isMoElectionHostHeld('https://www.callawaycountyclerk.com/?p=20745')).toBe(true);
    expect(isMoElectionHostHeld('sub.callawaycountyclerk.com')).toBe(true);
    expect(isMoElectionHostHeld('https://www.sccmo.org/DocumentCenter/View/27552')).toBe(false);

    const hold = getMoHeldElectionHost('https://callawaycountyclerk.com/?p=19792');
    expect(hold?.allowLiveFetch).toBe(false);
    expect(hold?.allowAlternateRoute).toBe(false);

    // Calling the parser with a Callaway URL immediately refuses processing
    const blocked = parseMoStCharlesNonElectionSection(
      'NON-ELECTION SECTION\nWentzville R-IV School District\n1. Morgan Reid',
      {
        electionDate: '2026-04-07',
        sourceUrl:
          'https://callawaycountyclerk.com/wp-content/uploads/2026/04/BP-70C31_20260410_152138.pdf',
      },
    );
    expect(blocked.winners).toHaveLength(0);
    expect(blocked.blockedRows[0]?.blockReason).toBe('held_host_blocked');
  });

  it('deduplicates repeated Callaway physical pages, ignores printer filename timestamps, keeps full/partial terms separate, and flags empty blocks for visual review', () => {
    const deduped = deduplicateMoCallawayHistoricalOcr({
      eventHeadingText: 'Official Results - Municipal Election April 8, 2025',
      filename: 'BP-70C31_20250411_152941.pdf',
      blocks: [
        // Physical page 1 & 2 recur as physical page 3 & 4 for the same logical report page
        {
          physicalPage: 1,
          logicalReportPage: 3,
          side: 'left',
          contestTitle: 'FULTON 58 SCHOOL BOARD MEMBERS THREE YEAR',
          termYears: 3,
          magnitude: 3,
          candidateNames: ['Morgan Reid', 'Avery Stone', 'Riley Quinn'],
        },
        {
          physicalPage: 3,
          logicalReportPage: 3,
          side: 'left',
          contestTitle: 'FULTON 58 SCHOOL BOARD MEMBERS THREE YEAR',
          termYears: 3,
          magnitude: 3,
          candidateNames: ['Morgan Reid', 'Avery Stone', 'Riley Quinn'],
        },
        // Separate 1-year unexpired term on same district stays distinct and never creates extra permanent seats
        {
          physicalPage: 4,
          logicalReportPage: 4,
          side: 'left',
          contestTitle: 'FULTON 58 SCHOOL BOARD MEMBER ONE YEAR TERM',
          termYears: 1,
          magnitude: 1,
          candidateNames: [],
        },
        // Separate 6-year vs 2-year fire district terms stay distinct
        {
          physicalPage: 5,
          logicalReportPage: 5,
          side: 'left',
          contestTitle: 'SOUTH CALLAWAY FPD BOARD MEMBER 6 YEAR TERM',
          termYears: 6,
          magnitude: 2,
          candidateNames: ['Jordan Pike'],
        },
        {
          physicalPage: 5,
          logicalReportPage: 5,
          side: 'left',
          contestTitle: 'SOUTH CALLAWAY FPD BOARD MEMBER 2 YEAR',
          termYears: 2,
          magnitude: 1,
          candidateNames: ['Casey Brooks'],
        },
      ],
    });

    // Event heading date April 8, 2025 used — printer timestamp 20250411 ignored
    expect(deduped.electionDate).toBe('2025-04-08');
    expect(deduped.ignoredPrinterTimestamp).toBe(true);
    expect(deduped.skippedDuplicateBlockCount).toBe(1);
    expect(deduped.contests).toHaveLength(4);
    expect(deduped.emptyBlocksNeedingVisualReview).toBe(1);

    const fultonThree = deduped.contests.find((c) => c.termYears === 3);
    expect(fultonThree?.duplicatePhysicalPagesSkipped).toEqual([3]);
    expect(fultonThree?.candidates).toHaveLength(3);

    const fultonOne = deduped.contests.find((c) => c.termYears === 1);
    expect(fultonOne?.needsVisualReview).toBe(true);
    expect(new Set(deduped.contests.map((c) => c.countySliceOnly))).toEqual(new Set([true]));
    expect(new Set(deduped.contests.map((c) => c.promotableToWinner))).toEqual(new Set([false]));
    expect(new Set(deduped.contests.map((c) => c.createsPermanentExtraBoardSeats))).toEqual(
      new Set([false]),
    );
  });
});
