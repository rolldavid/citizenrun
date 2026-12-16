// Rhode Island's municipal family part, run alone on Rhode Island's legal holidays: the Department
// of State's published 2024 and 2026 election calendar guides and its 2022 press releases through
// the shared fixture checker, and cases whose expected dates are worked by hand from R.I. Gen. Laws
// §§ 17-1-7, 17-12-4, 17-14-1, 17-14-4, 17-14-7, 17-14-11, 17-14-13, 17-14-15, 17-15-1 (with
// P.L. 2026, ch. 13), 17-15-7 and 17-18-5 and the holidays of § 25-1-1, never read from the
// module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { RI_MUNICIPAL_FIXTURES } from '../../__fixtures__/ri/municipal/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { riHolidays } from './holidays.ts';
import {
  RI_MUNI_CITY_NONPARTISAN,
  RI_MUNI_CITY_PARTISAN,
  RI_MUNI_NEWPORT_NONPARTISAN,
  RI_MUNI_NONPARTISAN,
  RI_MUNI_NONPARTISAN_2022,
  RI_MUNI_NONPARTISAN_2024,
  RI_MUNI_NONPARTISAN_TRACKS,
  RI_MUNI_PARTISAN,
  RI_MUNI_PARTISAN_2022,
  RI_MUNI_PARTISAN_2024,
  RI_MUNI_PARTISAN_TRACKS,
  RI_MUNI_PROVIDENCE_PARTISAN,
  RI_MUNI_RUN_PLAN_OFFICE_TYPES,
  RI_MUNI_WOONSOCKET_NONPARTISAN,
  riMuniPrimaryDate,
  riMunicipalPart,
} from './municipal.ts';

// The family test runs on Rhode Island's own holidays (§ 25-1-1, the statewide family's list): the
// never-roll proofs walk the module to 2060 over them.
const rules = partRulesForTest('RI', riMunicipalPart, riHolidays);

const NEVER_ROLLS_DECLARATION =
  '§ 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); § 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of § 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so § 17-1-7 never moves either day';

function declare(trackSet: string, track: TrackKind): RuleDeclaration {
  return {
    id: `ri.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  };
}

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  declare(RI_MUNI_PARTISAN_TRACKS, 'party_primary'),
  declare(RI_MUNI_PARTISAN_TRACKS, 'independent'),
  declare(RI_MUNI_CITY_PARTISAN, 'party_primary'),
  declare(RI_MUNI_CITY_PARTISAN, 'independent'),
  declare(RI_MUNI_PROVIDENCE_PARTISAN, 'party_primary'),
  declare(RI_MUNI_PROVIDENCE_PARTISAN, 'independent'),
  declare(RI_MUNI_NONPARTISAN_TRACKS, 'nonpartisan'),
  declare(RI_MUNI_CITY_NONPARTISAN, 'nonpartisan'),
  declare(RI_MUNI_NEWPORT_NONPARTISAN, 'nonpartisan'),
  declare(RI_MUNI_WOONSOCKET_NONPARTISAN, 'nonpartisan'),
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'RI',
    rules,
    fixtures: RI_MUNICIPAL_FIXTURES,
    declaredRules,
    // The state portal (the Department of State's press releases), the City of Providence (its
    // copies of the Department's calendar guides), the Department's and the Board's own hosts,
    // and the General Assembly's statutes.
    officialHosts: [
      'www.ri.gov',
      'providenceri.gov',
      'vote.sos.ri.gov',
      'elections.ri.gov',
      'webserver.rilegislature.gov',
    ],
    partisanOfficeTypes: ['mayor', 'city-council', 'township-board', 'township-officer'],
    partyPrimaryExempt: false,
  });
});

function office(
  officeTypeId: string,
  schedule: string,
  trackSet: string,
  partisan: boolean,
  jurisdictionKind: 'city' | 'township' = 'city',
): OfficeRef {
  return {
    state: 'RI',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind,
    countyGeoid: '44007',
    partisan,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const TOWN_COUNCIL = office(
  'township-board',
  RI_MUNI_PARTISAN,
  RI_MUNI_PARTISAN_TRACKS,
  true,
  'township',
);
const CRANSTON_MAYOR = office('mayor', RI_MUNI_PARTISAN_2024, RI_MUNI_CITY_PARTISAN, true);
const PROVIDENCE_MAYOR = office('mayor', RI_MUNI_PARTISAN_2022, RI_MUNI_PROVIDENCE_PARTISAN, true);
const CITY_AT_LARGE = office('city-council', RI_MUNI_PARTISAN, RI_MUNI_CITY_PARTISAN, true);
const WARD = office('city-council', RI_MUNI_PARTISAN, RI_MUNI_PARTISAN_TRACKS, true);
const NONPARTISAN_TOWN = office(
  'township-board',
  RI_MUNI_NONPARTISAN,
  RI_MUNI_NONPARTISAN_TRACKS,
  false,
  'township',
);
const CENTRAL_FALLS_MAYOR = office(
  'mayor',
  RI_MUNI_NONPARTISAN_2024,
  RI_MUNI_CITY_NONPARTISAN,
  false,
);
const EAST_PROVIDENCE_MAYOR = office(
  'mayor',
  RI_MUNI_NONPARTISAN_2022,
  RI_MUNI_CITY_NONPARTISAN,
  false,
);
const NEWPORT_AT_LARGE = office(
  'city-council',
  RI_MUNI_NONPARTISAN,
  RI_MUNI_NEWPORT_NONPARTISAN,
  false,
);
const WOONSOCKET_MAYOR = office(
  'mayor',
  RI_MUNI_NONPARTISAN,
  RI_MUNI_WOONSOCKET_NONPARTISAN,
  false,
);

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  expect(tracks.map((t) => t.track)).toEqual([kind]);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return track;
}

const dates = (t: TrackOut) => ({
  opensOn: t.opensOn?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
  petitionOpens: t.petitionOpens?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  withdrawal: t.withdrawalDeadline?.value ?? null,
});

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

const PARTISAN_2026 = [
  '2026-09-09 primary democratic',
  '2026-09-09 primary republican',
  '2026-11-03 general',
];
const PARTISAN_2024 = [
  '2024-09-10 primary democratic',
  '2024-09-10 primary republican',
  '2024-11-05 general',
];

describe('RI municipal part', () => {
  it('ids carry the family prefix', () => {
    expect(riMunicipalPart.family).toBe('municipal');
    // The family expansion test checks that the fragment names each of them.
    expect(riMunicipalPart.schedules).toEqual([
      'ri_muni_partisan',
      'ri_muni_partisan_2022',
      'ri_muni_partisan_2024',
      'ri_muni_nonpartisan',
      'ri_muni_nonpartisan_2022',
      'ri_muni_nonpartisan_2024',
    ]);
    expect(riMunicipalPart.trackSets).toEqual([
      'ri_muni_partisan',
      'ri_muni_city_partisan',
      'ri_muni_providence_partisan',
      'ri_muni_nonpartisan',
      'ri_muni_city_nonpartisan',
      'ri_muni_newport_nonpartisan',
      'ri_muni_woonsocket_nonpartisan',
    ]);
    for (const id of [...riMunicipalPart.schedules, ...riMunicipalPart.trackSets]) {
      expect(id.startsWith('ri_muni_'), id).toBe(true);
    }
  });

  it('municipal offices on the charter cycle', async () => {
    await eachZone(() => {
      // § 17-18-5: the biennial November election of the even years; § 17-15-7: mayors, councils
      // and other city and town officials nominated at the September primary.
      expect(contestsOf(TOWN_COUNCIL, 2024)).toEqual(PARTISAN_2024);
      expect(contestsOf(TOWN_COUNCIL, 2025)).toEqual([]);
      expect(contestsOf(TOWN_COUNCIL, 2026)).toEqual(PARTISAN_2026);
      // Providence: 1982 and each fourth year (Charter § 202), so 2022, 2026 and 2030.
      expect(contestsOf(PROVIDENCE_MAYOR, 2024)).toEqual([]);
      expect(contestsOf(PROVIDENCE_MAYOR, 2026)).toEqual(PARTISAN_2026);
      expect(contestsOf(PROVIDENCE_MAYOR, 2028)).toEqual([]);
      expect(contestsOf(PROVIDENCE_MAYOR, 2030)).toEqual([
        '2030-09-10 primary democratic',
        '2030-09-10 primary republican',
        '2030-11-05 general',
      ]);
      // Cranston's mayor in 2024 and 2028.
      expect(contestsOf(CRANSTON_MAYOR, 2024)).toEqual(PARTISAN_2024);
      expect(contestsOf(CRANSTON_MAYOR, 2026)).toEqual([]);
      expect(contestsOf(CRANSTON_MAYOR, 2028)).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
      // Nonpartisan offices: the November election only.
      expect(contestsOf(NONPARTISAN_TOWN, 2026)).toEqual(['2026-11-03 general']);
      expect(contestsOf(EAST_PROVIDENCE_MAYOR, 2024)).toEqual([]);
      expect(contestsOf(EAST_PROVIDENCE_MAYOR, 2026)).toEqual(['2026-11-03 general']);
      expect(contestsOf(CENTRAL_FALLS_MAYOR, 2026)).toEqual([]);
      expect(contestsOf(CENTRAL_FALLS_MAYOR, 2028)).toEqual(['2028-11-07 general']);
      expect(
        rules.contests({ office: TOWN_COUNCIL, year: 2026 }).map((c) => c.dateCitation.citation),
      ).toEqual([
        'R.I. Gen. Laws § 17-15-1',
        'R.I. Gen. Laws § 17-15-1',
        'R.I. Gen. Laws § 17-18-5',
      ]);
      expect(() => rules.contests({ office: TOWN_COUNCIL, year: 2021 })).toThrow(RangeError);
    });
  });

  it('the primary moves to the Wednesday after a Labor Day Tuesday', async () => {
    await eachZone(() => {
      // The eighth Tuesday before the general: 13 September 2022, 10 September 2024, 8 September
      // 2026 (the day after Labor Day: Wednesday 9 September from P.L. 2026, ch. 13), 12 September
      // 2028 and 7 September 2032 (the day after Labor Day: Wednesday 8 September).
      expect([2022, 2024, 2026, 2028, 2032].map(riMuniPrimaryDate)).toEqual([
        '2022-09-13',
        '2024-09-10',
        '2026-09-09',
        '2028-09-12',
        '2032-09-08',
      ]);
    });
  });

  it('the June declaration period and the local papers', async () => {
    await eachZone(() => {
      // 2026: the last Monday, Tuesday and Wednesday in June are 22 to 24 June; papers prepared
      // within two business days of the endorsements on Friday 26 June: Tuesday 30 June; due on the
      // 60th day before Tuesday 8 September: Friday 10 July; a local candidate withdraws by the
      // next business day after it (§§ 17-14-13, 17-14-15): Monday 13 July.
      const party = only(
        rules.filingTracks({ office: TOWN_COUNCIL, contest: primary('2026-09-09') }),
        'party_primary',
      );
      expect(dates(party)).toEqual({
        opensOn: '2026-06-22',
        closesOn: '2026-06-24',
        closesTime: '16:00',
        petitionOpens: '2026-06-30',
        petitionDue: '2026-07-10',
        withdrawal: '2026-07-13',
      });
      const independent = only(
        rules.filingTracks({ office: TOWN_COUNCIL, contest: general('2026-11-03') }),
        'independent',
      );
      expect(dates(independent)).toEqual(dates(party));
      const nonpartisan = only(
        rules.filingTracks({ office: NONPARTISAN_TOWN, contest: general('2026-11-03') }),
        'nonpartisan',
      );
      expect(dates(nonpartisan)).toEqual(dates(party));
      expect(party.whereToFile?.value).toBe(
        'The local board of canvassers of the city or town where the candidate is registered to vote',
      );
      expect(party.withdrawalDeadline?.citation.citation).toBe('R.I. Gen. Laws § 17-14-15');
      expect(party.fee).toBeNull();
      // 2024: 24 to 26 June; papers due Friday 12 July; withdrawals Monday 15 July; no § 17-14-4
      // day before P.L. 2024, ch. 122 took effect.
      expect(
        dates(
          only(
            rules.filingTracks({ office: WARD, contest: primary('2024-09-10') }),
            'party_primary',
          ),
        ),
      ).toEqual({
        opensOn: '2024-06-24',
        closesOn: '2024-06-26',
        closesTime: '16:00',
        petitionOpens: null,
        petitionDue: '2024-07-12',
        withdrawal: '2024-07-15',
      });
      // No track for a nonpartisan office at a primary, nor for a partisan one at another kind.
      expect(
        rules.filingTracks({ office: NONPARTISAN_TOWN, contest: primary('2026-09-09') }),
      ).toEqual([]);
    });
  });

  it('signers by city and office', async () => {
    await eachZone(() => {
      const sig = (o: OfficeRef, contest: ContestRef) =>
        rules
          .filingTracks({ office: o, contest })
          .map((t) => [t.track, t.signatures?.value ?? null]);
      // § 17-14-7(h): 50 for a party nomination to a town office or a ward seat; no count for an
      // independent or nonpartisan town candidate.
      expect(sig(TOWN_COUNCIL, primary('2026-09-09'))).toEqual([
        ['party_primary', { kind: 'fixed', count: 50 }],
      ]);
      expect(sig(TOWN_COUNCIL, general('2026-11-03'))).toEqual([['independent', null]]);
      expect(sig(NONPARTISAN_TOWN, general('2026-11-03'))).toEqual([['nonpartisan', null]]);
      // § 17-14-7(f): 200 for a city office at large, 500 in Providence, 100 at large in Newport
      // and for a citywide nonpartisan office in Woonsocket.
      expect(sig(CITY_AT_LARGE, general('2026-11-03'))).toEqual([
        ['independent', { kind: 'fixed', count: 200 }],
      ]);
      expect(sig(PROVIDENCE_MAYOR, primary('2026-09-09'))).toEqual([
        ['party_primary', { kind: 'fixed', count: 500 }],
      ]);
      expect(sig(CENTRAL_FALLS_MAYOR, general('2028-11-07'))).toEqual([
        ['nonpartisan', { kind: 'fixed', count: 200 }],
      ]);
      expect(sig(NEWPORT_AT_LARGE, general('2026-11-03'))).toEqual([
        ['nonpartisan', { kind: 'fixed', count: 100 }],
      ]);
      expect(sig(WOONSOCKET_MAYOR, general('2026-11-03'))).toEqual([
        ['nonpartisan', { kind: 'fixed', count: 100 }],
      ]);
      expect(
        rules.filingTracks({ office: PROVIDENCE_MAYOR, contest: primary('2026-09-09') })[0]
          ?.signatures?.citation.citation,
      ).toBe('R.I. Gen. Laws § 17-14-7(f)');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = [
        TOWN_COUNCIL,
        CRANSTON_MAYOR,
        PROVIDENCE_MAYOR,
        CITY_AT_LARGE,
        WARD,
        NONPARTISAN_TOWN,
        CENTRAL_FALLS_MAYOR,
        EAST_PROVIDENCE_MAYOR,
        NEWPORT_AT_LARGE,
        WOONSOCKET_MAYOR,
      ];
      for (const o of all) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = rules.filingTracks({ office: o, contest }).map((t) => t.track);
            expect(kinds, `${o.trackSet} ${contest.date}`).toEqual([
              !o.partisan
                ? 'nonpartisan'
                : contest.kind === 'primary'
                  ? 'party_primary'
                  : 'independent',
            ]);
          }
        }
      }
    });
  });

  it('unknown ids are refused', () => {
    const calendar = (year: number) => riHolidays(year);
    expect(() =>
      riMunicipalPart.contests(
        { office: { ...TOWN_COUNCIL, schedule: 'ri_muni_other' }, year: 2026 },
        calendar,
      ),
    ).toThrow(RangeError);
    expect(() =>
      riMunicipalPart.filingTracks(
        { office: { ...TOWN_COUNCIL, trackSet: 'ri_muni_other' }, contest: general('2026-11-03') },
        calendar,
      ),
    ).toThrow(RangeError);
  });

  it('no certification day', () => {
    expect(
      rules.certificationDate({ office: TOWN_COUNCIL, contest: general('2026-11-03') }),
    ).toBeNull();
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of RI_MUNICIPAL_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: { ...TOWN_COUNCIL, ...fixtureCase.office },
            contest: fixtureCase.contest,
          });
          for (const t of tracks) {
            if (t.closesTime !== null) {
              expect(t.closesTime.citation.citation, fixtureCase.id).toBe(
                'R.I. Gen. Laws § 17-14-1',
              );
              expect(t.closesTime.citation.quote, fixtureCase.id).toContain(
                'four o’clock (4:00) p.m.',
              );
            }
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(riMunicipalPart.runPlanOfficeTypes).toEqual(RI_MUNI_RUN_PLAN_OFFICE_TYPES);
    for (const type of RI_MUNI_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'RI');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'petition_due'],
            ['confirm_on_ballot', null],
          ]);
          expect(plan.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
            'R.I. Gen. Laws § 17-14-11(a)',
          );
        }
      }
      expect(rules.runPlan(type, 'party_primary', '2024-12-31')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-03-01')).toBeNull();
    expect(rules.runPlan('city-officer', 'party_primary', '2026-03-01')).toBeNull();
  });
});
