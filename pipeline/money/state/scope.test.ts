import { describe, expect, it } from 'vitest';
import type { UsedLink } from './join.ts';
import { ProfileInvalidError, windowDates, windowsFor } from './scope.ts';
import type { Chamber } from './types.ts';

function link(personKey: string, filerId: string, cycle: number): UsedLink {
  return {
    personKey,
    filerId,
    cycle,
    method: 'state_rule',
    reviewedOn: '2026-02-01',
    committeeName: 'Fixture Committee',
  };
}

describe('state windows', () => {
  it('window dates: latest_campaign 2024 is 2023-01-01 to 2024-12-31; two_year_dated 2026 is 2025-01-01 to 2026-12-31; election_cycle_by_chamber with a two-year house term ending 2025 is 2024-01-01 to 2025-12-31 and a four-year senate term ending 2023 is 2020-01-01 to 2023-12-31', () => {
    expect(windowDates('latest_campaign', 2024, null, null)).toEqual({
      from: '2023-01-01',
      to: '2024-12-31',
    });
    expect(windowDates('two_year_dated', 2026, null, null)).toEqual({
      from: '2025-01-01',
      to: '2026-12-31',
    });
    const terms = { house: 2, senate: 4 };
    expect(windowDates('election_cycle_by_chamber', 2025, 'house', terms)).toEqual({
      from: '2024-01-01',
      to: '2025-12-31',
    });
    expect(windowDates('election_cycle_by_chamber', 2023, 'senate', terms)).toEqual({
      from: '2020-01-01',
      to: '2023-12-31',
    });
  });

  it('a profile with election_cycle_by_chamber and no termYears fails with profile_invalid; a two_year_dated cycle is even', () => {
    expect(() => windowDates('election_cycle_by_chamber', 2025, 'house', null)).toThrow(
      ProfileInvalidError,
    );
    expect(() =>
      windowsFor({
        rule: 'election_cycle_by_chamber',
        links: [],
        chamberOf: () => 'house',
        termYears: null,
      }),
    ).toThrow(ProfileInvalidError);
    expect(() => windowDates('two_year_dated', 2025, null, null)).toThrow(RangeError);
  });

  it("windowsFor makes one window per distinct cycle, and per chamber under election_cycle_by_chamber, each with its used links' filer ids ascending and distinct", () => {
    const links = [
      link('openstates:ocd-person/zz-c', 'F30', 2024),
      link('openstates:ocd-person/zz-a', 'F10', 2024),
      link('openstates:ocd-person/zz-b', 'F10', 2024),
      link('openstates:ocd-person/zz-d', 'F02', 2022),
      link('openstates:ocd-person/zz-e', 'F20', 2024),
    ];
    expect(
      windowsFor({ rule: 'latest_campaign', links, chamberOf: () => 'house', termYears: null }),
    ).toEqual([
      {
        rule: 'latest_campaign',
        cycle: 2022,
        from: '2021-01-01',
        to: '2022-12-31',
        chamber: null,
        filerIds: ['F02'],
      },
      {
        rule: 'latest_campaign',
        cycle: 2024,
        from: '2023-01-01',
        to: '2024-12-31',
        chamber: null,
        filerIds: ['F10', 'F20', 'F30'],
      },
    ]);

    const chambers: Readonly<Record<string, Chamber>> = {
      'openstates:ocd-person/zz-a': 'senate',
      'openstates:ocd-person/zz-b': 'senate',
      'openstates:ocd-person/zz-c': 'house',
      'openstates:ocd-person/zz-d': 'house',
      'openstates:ocd-person/zz-e': 'house',
    };
    const byChamber = windowsFor({
      rule: 'election_cycle_by_chamber',
      links,
      chamberOf: (key) => chambers[key] ?? 'house',
      termYears: { house: 2, senate: 4 },
    });
    expect(byChamber.map((w) => [w.cycle, w.chamber, w.from, w.to, w.filerIds])).toEqual([
      [2022, 'house', '2021-01-01', '2022-12-31', ['F02']],
      [2024, 'house', '2023-01-01', '2024-12-31', ['F20', 'F30']],
      [2024, 'senate', '2021-01-01', '2024-12-31', ['F10']],
    ]);
    expect(
      windowsFor({ rule: 'two_year_dated', links: [], chamberOf: () => 'house', termYears: null }),
    ).toEqual([]);
  });
});
