import { describe, expect, it } from 'vitest';
import { classifyDirectoryRole } from '../../stages/local/directory-match.ts';
import {
  MA_RECOUNT_HOLD_DAYS,
  MA_TOWN_RESULTS_RATE_LIMIT_MS,
  aggregateMaRegionalSchoolTallies,
  classifyMaTownOffice,
  extractMaPrintedTermYears,
  extractMaVoteForSeats,
  isMaTownRobotChallenge,
  loadMaTownResultsRegistry,
  maTownContestTargetUnit,
  maTownContestsToTallies,
  parseMaTownResultText,
} from './ma-town-results.ts';

describe('Massachusetts town results registry', () => {
  it('loads and validates all 67 towns, 193 papers, 20 regional school rules, and 97 unopened towns', async () => {
    const registry = await loadMaTownResultsRegistry();
    expect(registry.state).toBe('MA');
    expect(registry.rate_limit_ms).toBe(MA_TOWN_RESULTS_RATE_LIMIT_MS);
    expect(registry.recount_hold_days).toBe(MA_RECOUNT_HOLD_DAYS);
    expect(registry.towns).toHaveLength(67);

    const totalPapers = registry.towns.reduce(
      (sum, town) => sum + Object.keys(town.papers).length,
      0,
    );
    expect(totalPapers).toBe(193);
    expect(registry.regional_school_rules).toHaveLength(20);
    expect(registry.known_unopened_towns).toHaveLength(97);

    const northMiddlesex = registry.regional_school_rules.filter(
      (r) => r.district === 'North Middlesex',
    );
    expect(northMiddlesex.length).toBeGreaterThanOrEqual(2);
    expect(northMiddlesex.every((r) => r.requires_all_member_towns)).toBe(true);
  });
});

describe('parseMaTownResultText', () => {
  it('picks top N candidates by votes (never first N), proves sums, preserves Candidate for Re-election, and computes termEndYear', () => {
    const sample = [
      'OFFICIAL ANNUAL TOWN ELECTION RESULTS - MAY 19, 2026',
      '',
      'Select Board - Three Years (Vote for 2)',
      'Avery Aldridge, Candidate for Re-election\t140\t160\t300',
      'Blair Beaumont\t380\t420\t800',
      'Casey Caldwell, Candidate for Re-election\t320\t350\t670',
      'Write-ins\t10\t20\t30',
      'Blanks\t100\t100\t200',
      'Total\t950\t1050\t2000',
      '',
      'Housing Authority - Five Years (Vote for 1)',
      'Devon Delaney, 123 Maple Lane\t410\t490\t900',
      'Blanks\t40\t60\t100',
      'Total\t450\t550\t1000',
      '',
      'Town Clerk - Three Years (Vote for 1)',
      'Emery Ellis\t430\t470\t900',
      'Blanks\t20\t80\t100',
      'Total\t450\t550\t1000',
    ].join('\n');

    const parsed = parseMaTownResultText(sample, {
      town: 'Groton',
      voteYear: 2026,
      electionDate: '2026-05-19',
      asOfDate: '2026-07-01',
    });

    expect(parsed.official).toBe(true);
    expect(parsed.ballotsCastBase).toBe(1000);
    expect(parsed.contests).toHaveLength(3);

    const selectBoard = parsed.contests[0];
    expect(selectBoard?.officeKey).toBe('town-select-board');
    expect(selectBoard?.proof).toBe('total');
    expect(selectBoard?.termYears).toBe(3);
    expect(selectBoard?.termEndYear).toBe(2029);
    expect(selectBoard?.heldReason).toBeNull();
    // Blair (800) and Casey (670) beat Avery (300) even though Avery was printed first!
    expect(selectBoard?.winners).toEqual(['Blair Beaumont', 'Casey Caldwell']);

    const housing = parsed.contests[1];
    expect(housing).toBeDefined();
    if (housing === undefined) return;
    expect(housing.officeKey).toBe('housing-authority');
    expect(housing.termEndYear).toBe(2031);
    expect(housing.winners).toEqual(['Devon Delaney']);
    // Home address stripped cleanly in memory.
    expect(housing.rows[0]?.name).toBe('Devon Delaney');

    // Housing Authority routes to `<Town> Housing Authority` special district.
    const target = maTownContestTargetUnit('Groton', housing.officeKey);
    expect(target).toEqual({
      unitName: 'Groton Housing Authority',
      unitKind: 'special_district',
    });
    expect(
      classifyDirectoryRole(
        { office_title: 'Housing Authority', body_name: 'Groton Housing Authority', role: null },
        'special_district',
        'MA',
        'Groton Housing Authority',
      ),
    ).toBe('member');
    // Housing Authority must NEVER route onto a town's Select Board.
    expect(
      classifyDirectoryRole(
        { office_title: 'Housing Authority', body_name: 'Housing Authority', role: null },
        'township',
        'MA',
        'Groton town',
      ),
    ).toBeNull();

    const tallies = maTownContestsToTallies(parsed);
    expect(tallies).toHaveLength(3);
    const housingTally = tallies.find((t) => /housing/iu.test(t.contestName));
    expect(housingTally?.jurisdictionText).toBe('Groton Housing Authority');
  });

  it('holds contests when printed Vote for N disagrees with total / ballotsCast (Groton seat-count clash)', () => {
    const sample = [
      'OFFICIAL ELECTION RESULTS',
      'Select Board - 3 Years (Vote for 1)',
      'Finley Foster\t800',
      'Blanks\t200',
      'Total\t1000',
      '',
      'Town Moderator - 1 Year (Vote for 1)',
      'Gray Garrison\t850',
      'Blanks\t150',
      'Total\t1000',
      '',
      'Planning Board - 3 Years (Vote for 2)',
      'Harper Hayes\t450',
      'Indigo Ingram\t350',
      'Blanks\t200',
      'Total\t1000',
    ].join('\n');

    const parsed = parseMaTownResultText(sample, {
      town: 'Groton',
      voteYear: 2026,
      electionDate: '2026-05-19',
      asOfDate: '2026-07-01',
    });
    const planning = parsed.contests.find((c) => c.officeKey === 'town-planning-board');
    expect(planning?.proof).toBe('total');
    expect(planning?.heldReason).toBe('seat_count_clash');
    expect(planning?.clashDetail).toBe('printed 2, total says 1');
    expect(planning?.winners).toEqual([]);
  });

  it('holds close margins (<= 5 votes or <= 1%) for 30 days after election day, then releases', () => {
    const sample = [
      'OFFICIAL ELECTION RESULTS',
      'Select Board - 3 Years (Vote for 1)',
      'Jordan Jensen\t303',
      'Kendall Knight\t300',
      'Blanks\t97',
      'Total\t700',
    ].join('\n');

    const duringRecount = parseMaTownResultText(sample, {
      town: 'Dunstable',
      voteYear: 2026,
      electionDate: '2026-05-19',
      asOfDate: '2026-06-05',
    });
    expect(duringRecount.contests[0]?.heldReason).toBe('recount_window');
    expect(duringRecount.contests[0]?.winners).toEqual([]);

    const afterRecount = parseMaTownResultText(sample, {
      town: 'Dunstable',
      voteYear: 2026,
      electionDate: '2026-05-19',
      asOfDate: '2026-06-25',
    });
    expect(afterRecount.contests[0]?.heldReason).toBeNull();
    expect(afterRecount.contests[0]?.winners).toEqual(['Jordan Jensen']);
  });

  it('ignores ambiguous stars without a legend and holds if a star legend contradicts vote order', () => {
    const noLegend = [
      'OFFICIAL RESULTS',
      'Select Board - 3 Years (Vote for 1)',
      'Logan Lane*\t200',
      'Morgan Mercer\t500',
      'Blanks\t100',
      'Total\t800',
    ].join('\n');

    const parsedNoLegend = parseMaTownResultText(noLegend, {
      town: 'Sharon',
      voteYear: 2026,
      electionDate: '2026-05-12',
      asOfDate: '2026-07-01',
    });
    expect(parsedNoLegend.contests[0]?.heldReason).toBeNull();
    expect(parsedNoLegend.contests[0]?.winners).toEqual(['Morgan Mercer']);

    const clashingLegend = `* = Elected\n${noLegend}`;
    const parsedClash = parseMaTownResultText(clashingLegend, {
      town: 'Belmont',
      voteYear: 2026,
      electionDate: '2026-05-12',
      asOfDate: '2026-07-01',
    });
    expect(parsedClash.contests[0]?.heldReason).toBe('star_vote_clash');
    expect(parsedClash.contests[0]?.winners).toEqual([]);
  });

  it('holds unproved sums, ties, low-vote write-ins, and single-town multi-member regional school tallies', () => {
    const sample = [
      'OFFICIAL RESULTS',
      'Board of Assessors - 3 Years (Vote for 1)',
      'Noah Nolan\t120',
      'Blanks\t50',
      'Total\t500',
      '',
      'Tree Warden - 1 Year (Vote for 1)',
      'Owen Ortiz\t3',
      'Write-ins\t10',
      'Blanks\t487',
      'Total\t500',
      '',
      'North Middlesex Regional School District Committee - 3 Years (Vote for 1)',
      'Parker Price\t310',
      'Quinn Quigley\t140',
      'Blanks\t50',
      'Total\t500',
    ].join('\n');

    const parsed = parseMaTownResultText(sample, {
      town: 'Ashby',
      voteYear: 2026,
      electionDate: '2026-05-12',
      asOfDate: '2026-07-01',
      regionalSchoolRequiresAllMemberTowns: true,
    });
    expect(parsed.contests[0]?.heldReason).toBe('sums_disagree');
    expect(parsed.contests[1]?.heldReason).toBe('low_vote_writein');
    expect(parsed.contests[2]?.heldReason).toBe('requires_all_member_towns');

    // Aggregating across ALL member towns resolves the regional school winner cleanly.
    const pepperellParsed = parseMaTownResultText(
      [
        'OFFICIAL RESULTS',
        'North Middlesex Regional School District Committee - 3 Years (Vote for 1)',
        'Parker Price\t180',
        'Quinn Quigley\t420',
        'Blanks\t100',
        'Total\t700',
      ].join('\n'),
      {
        town: 'Pepperell',
        voteYear: 2026,
        electionDate: '2026-05-12',
        asOfDate: '2026-07-01',
        regionalSchoolRequiresAllMemberTowns: true,
      },
    );

    const ashbyRegional = parsed.contests[2];
    const pepperellRegional = pepperellParsed.contests[0];
    expect(ashbyRegional).toBeDefined();
    expect(pepperellRegional).toBeDefined();
    if (ashbyRegional === undefined || pepperellRegional === undefined) return;

    const partial = aggregateMaRegionalSchoolTallies({
      districtName: 'North Middlesex',
      expectedTowns: ['Ashby', 'Pepperell'],
      townPapers: new Map([['Ashby', ashbyRegional]]),
      seats: 1,
    });
    expect(partial.complete).toBe(false);
    expect(partial.heldReason).toBe('requires_all_member_towns');

    const complete = aggregateMaRegionalSchoolTallies({
      districtName: 'North Middlesex',
      expectedTowns: ['Ashby', 'Pepperell'],
      townPapers: new Map([
        ['Ashby', ashbyRegional],
        ['Pepperell', pepperellRegional],
      ]),
      seats: 1,
    });
    expect(complete.complete).toBe(true);
    expect(complete.heldReason).toBeNull();
    // Quinn wins 560 to 490 once both Ashby and Pepperell are summed!
    expect(complete.winners).toEqual(['Quinn Quigley']);
  });

  it('classifies office helpers, extracts term years & vote-for seats, and detects robot challenges', () => {
    expect(classifyMaTownOffice('Board of Selectmen')).toBe('town-select-board');
    expect(classifyMaTownOffice('Housing Authority (5 Years)')).toBe('housing-authority');
    expect(classifyMaTownOffice('Trustees of Public Library')).toBe('town-library-trustees');
    expect(classifyMaTownOffice('Town Meeting Member Precinct 2')).toBe('town-meeting');
    expect(extractMaPrintedTermYears('Three-Year Term')).toBe(3);
    expect(extractMaVoteForSeats('Vote for not more than TWO')).toBe(2);
    expect(isMaTownRobotChallenge(403, 'Just a moment... cf-browser-verification')).toBe(true);
    expect(isMaTownRobotChallenge(200, 'OFFICIAL ANNUAL TOWN ELECTION RESULTS')).toBe(false);
  });
});
