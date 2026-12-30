import { describe, expect, it } from 'vitest';
import {
  TAGHKANIC_FIRE_DISTRICT_PROVISIONAL,
  parseFireDistrictAnnualNotice,
  parseTownBoardVacancyMinutes,
  resolveInitialFireDistrictStagger,
} from './ny-taghkanic.ts';

describe('NY Taghkanic provisional fire district and town vacancy guards', () => {
  it('keeps Taghkanic Fire District provisional and separate from the Town of Taghkanic', () => {
    expect(TAGHKANIC_FIRE_DISTRICT_PROVISIONAL.censusKey).toBeNull();
    expect(TAGHKANIC_FIRE_DISTRICT_PROVISIONAL.sponsoringTownCensusKey).toBe('census:202211');
    expect(TAGHKANIC_FIRE_DISTRICT_PROVISIONAL.mergeWithTownForbidden).toBe(true);
  });

  it('requires explicit tie-break drawing awards for initial 5/1/2/3/4-year stagger classes and refuses vote sorting on a tie', () => {
    const tiedVotes = [
      { name: 'Jordan Vale', votes: 61 },
      { name: 'Morgan Hale', votes: 55 },
      { name: 'Avery Stone', votes: 55 },
      { name: 'Casey Brook', votes: 55 },
      { name: 'Quinn Park', votes: 55 },
    ] as const;

    const refused = resolveInitialFireDistrictStagger({
      electionYear: 2025,
      votes: tiedVotes,
    });
    expect(refused).toEqual({ ok: false, reason: 'tie_requires_explicit_drawing' });

    const resolved = resolveInitialFireDistrictStagger({
      electionYear: 2025,
      votes: tiedVotes,
      drawingAwards: [
        { name: 'Jordan Vale', termYears: 5 },
        { name: 'Morgan Hale', termYears: 1 },
        { name: 'Avery Stone', termYears: 2 },
        { name: 'Casey Brook', termYears: 3 },
        { name: 'Quinn Park', termYears: 4 },
      ],
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.hadVoteTie).toBe(true);
    expect(resolved.expiringOneYearCommissioner).toBe('Morgan Hale');
    expect(resolved.commissioners.map((c) => [c.name, c.termYears, c.termEnd])).toEqual([
      ['Jordan Vale', 5, '2030-12-31'],
      ['Morgan Hale', 1, '2026-12-31'],
      ['Avery Stone', 2, '2027-12-31'],
      ['Casey Brook', 3, '2028-12-31'],
      ['Quinn Park', 4, '2029-12-31'],
    ]);
  });

  it('suppresses stale prior-year filing dates on annual notices and never fabricates winners', () => {
    const notice = `
      Annual Election for Board Commissioner of the Taghkanic Fire District
      The annual election will be held on December 8, 2026 for one Commissioner
      to serve from January 1, 2027 through December 31, 2031.
      Nominating petitions must be filed with the Secretary by November 18, 2025.
    `;
    const parsed = parseFireDistrictAnnualNotice(notice);
    expect(parsed).toEqual({
      electionDate: '2026-12-08',
      termStart: '2027-01-01',
      termEnd: '2031-12-31',
      filingDeadline: null,
      suppressedStaleFilingDate: '2025-11-18',
      seatsUp: 1,
      winnerFabricated: false,
    });
  });

  it('parses approved Town Board minutes with late arrivals, excludes non-elective boards, and requires explicit vacancy notice', () => {
    const minutesLines = [
      'TOWN OF TAGHKANIC TOWN BOARD MINUTES — APPROVED 12/14/2026',
      'Rowan Cedar Board Member',
      'Taylor Finch Board Member',
      'Devon Crest Board Member, arrived late',
      'Riley Shaw Planning Board Member',
      'Skyler Moss Zoning Board of Appeals',
      'Harper Lane Court Clerk',
    ];
    const withoutVacancy = parseTownBoardVacancyMinutes({
      minutesLines,
      townNoticeText: 'Planning Board vacancy applications due December 10.',
    });
    expect(withoutVacancy.approved).toBe(true);
    expect(withoutVacancy.activeBoardMembers).toEqual([
      'Rowan Cedar',
      'Taylor Finch',
      'Devon Crest',
    ]);
    expect(withoutVacancy.explicitTownBoardVacancy).toBe(false);
    expect(withoutVacancy.excludedNonElectiveMentions).toBe(3);

    const withVacancy = parseTownBoardVacancyMinutes({
      minutesLines,
      townNoticeText: 'TOWN BOARD: One vacant Town Board seat open for appointment.',
    });
    expect(withVacancy.explicitTownBoardVacancy).toBe(true);
    expect(withVacancy.resignationDateInferred).toBe(false);
  });
});
