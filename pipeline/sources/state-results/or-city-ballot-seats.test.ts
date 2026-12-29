import { describe, expect, it } from 'vitest';
import { summarizeOrCityBallots } from './or-city-ballot-seats.ts';

describe('or-city-ballot-seats', () => {
  it('derives council size from two-cycle position unions and adds elected mayor only when printed', () => {
    const summaries = summarizeOrCityBallots([
      // Amity: odd positions 1, 3, 5 in 2024 and even 2, 4, 6 in 2026 + 4-year Mayor -> 6 seats + mayor.
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'Amity, Mayor - 4 Year Term',
        voteFor: 1,
      },
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'Amity, Councilor, Position 1, At-Large',
        voteFor: 1,
      },
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'Amity, Councilor, Position 3, At-Large',
        voteFor: 1,
      },
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'Amity, Councilor, Position 5, At-Large',
        voteFor: 1,
      },
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2026,
        contestTitle: 'Amity, Councilor, Position 2, At-Large',
        voteFor: 1,
      },
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2026,
        contestTitle: 'Amity, Councilor, Position 4, At-Large',
        voteFor: 1,
      },
      {
        city: 'Amity',
        county: 'Yamhill',
        electionYear: 2026,
        contestTitle: 'Amity, Councilor, Position 6, At-Large',
        voteFor: 1,
      },
      // Johnson City: no mayor contest in either year; 3 at-large seats per cycle held for ORS 221.120 check.
      {
        city: 'Johnson City',
        county: 'Clackamas',
        electionYear: 2024,
        contestTitle: 'Johnson City, Councilor - Vote for three',
        voteFor: 3,
      },
      {
        city: 'Johnson City',
        county: 'Clackamas',
        electionYear: 2026,
        contestTitle: 'Johnson City, Councilor - Vote for three',
        voteFor: 3,
      },
      // Detroit: mixed 4-year/2-year term contest and no mayor contest.
      {
        city: 'Detroit',
        county: 'Marion',
        electionYear: 2024,
        contestTitle: 'Detroit, Councilor Three 4-Year Terms/One 2-Year Term',
        voteFor: 4,
      },
      {
        city: 'Detroit',
        county: 'Marion',
        electionYear: 2026,
        contestTitle: 'Detroit, Councilor Three 4-Year Terms/One 2-Year Term',
        voteFor: 4,
      },
      // Florence: 2 at-large seats per cycle + 2-year mayor -> 4 councilors + mayor.
      {
        city: 'Florence',
        county: 'Lane',
        electionYear: 2024,
        contestTitle: 'Florence Mayor',
        voteFor: 1,
      },
      {
        city: 'Florence',
        county: 'Lane',
        electionYear: 2024,
        contestTitle: 'Florence Councilors',
        voteFor: 2,
      },
      {
        city: 'Florence',
        county: 'Lane',
        electionYear: 2026,
        contestTitle: 'Florence Mayor',
        voteFor: 1,
      },
      {
        city: 'Florence',
        county: 'Lane',
        electionYear: 2026,
        contestTitle: 'Florence Councilors',
        voteFor: 2,
      },
      // McMinnville: Wards 1-3 appear in both 2024 and 2026 (2 seats per ward = 6 councilors).
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'McMinnville, Mayor - 4 Year Term',
        voteFor: 1,
      },
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'McMinnville, Councilor, Ward 1',
        voteFor: 1,
      },
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'McMinnville, Councilor, Ward 2',
        voteFor: 1,
      },
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2024,
        contestTitle: 'McMinnville, Councilor, Ward 3',
        voteFor: 1,
      },
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2026,
        contestTitle: 'McMinnville, Councilor, Ward 1',
        voteFor: 1,
      },
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2026,
        contestTitle: 'McMinnville, Councilor, Ward 2',
        voteFor: 1,
      },
      {
        city: 'McMinnville',
        county: 'Yamhill',
        electionYear: 2026,
        contestTitle: 'McMinnville, Councilor, Ward 3',
        voteFor: 1,
      },
      // Lake Oswego: spans Clackamas & Multnomah + has unexpired seat that must not inflate count.
      {
        city: 'Lake Oswego',
        county: 'Clackamas',
        electionYear: 2024,
        contestTitle: 'Lake Oswego, Mayor',
        voteFor: 1,
      },
      {
        city: 'Lake Oswego',
        county: 'Multnomah',
        electionYear: 2024,
        contestTitle: 'Lake Oswego, Mayor',
        voteFor: 1,
      },
      {
        city: 'Lake Oswego',
        county: 'Clackamas',
        electionYear: 2024,
        contestTitle: 'Lake Oswego, Councilor - Vote for three',
        voteFor: 3,
      },
      {
        city: 'Lake Oswego',
        county: 'Multnomah',
        electionYear: 2024,
        contestTitle: 'Lake Oswego, Councilor - Vote for three',
        voteFor: 3,
      },
      {
        city: 'Lake Oswego',
        county: 'Clackamas',
        electionYear: 2024,
        contestTitle: 'Lake Oswego, Councilor - 2 Year Unexpired Term',
        voteFor: 1,
      },
      {
        city: 'Lake Oswego',
        county: 'Clackamas',
        electionYear: 2026,
        contestTitle: 'Lake Oswego, Councilor - Vote for three',
        voteFor: 3,
      },
    ]);

    const byCity = new Map(summaries.map((s) => [s.city, s]));
    expect(byCity.get('Amity')).toMatchObject({
      hasElectedMayor: true,
      mayorTermYears: 4,
      councilSize: 6,
      councilSizeMethod: 'position_union',
    });
    expect(byCity.get('Johnson City')).toMatchObject({
      hasElectedMayor: false,
      councilSize: null,
      councilSizeMethod: 'held_general_law_or_incomplete',
    });
    expect(byCity.get('Detroit')).toMatchObject({
      hasElectedMayor: false,
      councilSize: null,
    });
    expect(byCity.get('Florence')).toMatchObject({
      hasElectedMayor: true,
      mayorTermYears: 2,
      councilSize: 4,
      councilSizeMethod: 'at_large_sum',
    });
    expect(byCity.get('McMinnville')).toMatchObject({
      hasElectedMayor: true,
      councilSize: 6,
      councilSizeMethod: 'position_union',
    });
    expect(byCity.get('Lake Oswego')).toMatchObject({
      counties: ['Clackamas', 'Multnomah'],
      hasElectedMayor: true,
      skippedUnexpiredContests: 1,
      councilSize: null,
    });
  });
});
