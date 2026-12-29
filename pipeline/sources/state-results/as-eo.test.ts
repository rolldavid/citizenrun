import { describe, expect, it } from 'vitest';
import { parseAsDelegateResultsText, parseAsHouseResultsText } from './as-eo.ts';

describe('as-eo', () => {
  it('parses multi-seat and single-seat American Samoa House districts and ELECTED winners', () => {
    const sample = `
American Samoa Election Office: 2026 Midterm Election
Official district-by-district vote counts, vote share percentages, and elected representatives.
District No. 1 – Manu'a Total Votes: 876
CANDIDATE VOTES SHARE STATUS
Fixture One Jr. 251 28.7% ELECTED
Fixture Two 211 24.1% ELECTED
Fixture Three 194 22.1% —
Fixture Four 149 17.0% —
Fixture Five 71 8.1% —
District No. 2 – Manu'a Total Votes: 273
CANDIDATE VOTES SHARE STATUS
Fixture Six 169 61.9% ELECTED
Fixture Seven 104 38.1% —
District No. 15 – Tualauta Total Votes: 2,567
CANDIDATE VOTES SHARE STATUS
Fixture Eight 879 34.2% ELECTED
Fixture Nine 633 24.7% ELECTED
Fixture Ten 618 24.1% —
Fixture Eleven 260 10.1% —
Fixture Twelve 177 6.9% —
Source: American Samoa Election Office Data
`;
    const districts = parseAsHouseResultsText(sample);
    expect(districts).toHaveLength(3);
    expect(districts.map((d) => [d.districtNumber, d.districtName, d.totalVotes, d.seats])).toEqual(
      [
        [1, "Manu'a", 876, 2],
        [2, "Manu'a", 273, 1],
        [15, 'Tualauta', 2567, 2],
      ],
    );
    expect(districts[0]?.candidates.filter((c) => c.elected).map((c) => c.name)).toEqual([
      'Fixture One Jr.',
      'Fixture Two',
    ]);
    expect(districts[2]?.candidates.filter((c) => c.elected).map((c) => [c.name, c.votes])).toEqual(
      [
        ['Fixture Eight', 879],
        ['Fixture Nine', 633],
      ],
    );
  });

  it('parses the American Samoa Delegate territorial summary and rejects mismatched totals', () => {
    const sample = `
AMERICAN SAMOA ELECTION OFFICE DATA
TERRITORIAL SUMMARY
Delegate to the U.S. Congress
Dist #1 - Manu'a 285 4 38 159 12 498
Total 4,215 140 108 2,169 316 6,948
Percent 60.7% 2.0% 1.6% 31.2% 4.5% 100.0%
`;
    const names = [
      'Fixture Winner',
      'Fixture Second',
      'Fixture Third',
      'Fixture RunnerUp',
      'Fixture Fifth',
    ];
    const parsed = parseAsDelegateResultsText(sample, names);
    expect(parsed).not.toBeNull();
    expect(parsed?.totalVotes).toBe(6948);
    expect(parsed?.candidates[0]).toEqual({
      name: 'Fixture Winner',
      votes: 4215,
      sharePercent: 60.7,
      elected: true,
    });
    expect(parsed?.candidates.filter((c) => c.elected)).toHaveLength(1);

    // Mismatched total row fails closed.
    const broken = sample.replace('6,948', '7,000');
    expect(parseAsDelegateResultsText(broken, names)).toBeNull();
  });
});
