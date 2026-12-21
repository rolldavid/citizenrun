import { describe, expect, it } from 'vitest';
import { MS_COURTS_FIXTURES } from '../../__fixtures__/ms/courts/index.ts';
import { CIRCUIT_FIRST, SUPREME_SECOND } from '../../__fixtures__/ms/courts/offices.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { MS_COURT_NONPARTISAN, THIRD_CHANCERY_PLACE_THREE, msCourtsPart } from './courts.ts';

/** The part alone, with the federal list as the state's holidays (D-951). */
const rules = partRulesForTest('MS', msCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ms.ms_court_nonpartisan.nonpartisan',
    trackSet: MS_COURT_NONPARTISAN,
    track: 'nonpartisan',
    // February 1, 2026 was a Sunday: § 23-15-977 moves the deadline to Monday, February 2.
    rolled: {
      caseId: 'ms-2026-general-circuit',
      field: 'closesOn',
      unrolled: '2026-02-01',
      direction: 'next_business_day',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'MS',
    rules,
    fixtures: MS_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
    // Every judge stands on the nonpartisan ballot (§§ 23-15-974 to 23-15-985).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

const circuit: OfficeRef = fixtureOffice('MS', CIRCUIT_FIRST, 'first circuit');
const supreme: OfficeRef = fixtureOffice('MS', SUPREME_SECOND, 'supreme court');
const office = (over: Partial<OfficeRef>): OfficeRef => ({
  state: 'MS',
  templateKey: 'court-of-appeals-judge-district-2',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  schedule: 'ms_court_appellate',
  trackSet: MS_COURT_NONPARTISAN,
  staggerGroup: null,
  termYears: 8,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
  ...over,
});
const appeals = office({});
const justice = office({
  templateKey: 'justice-court-judge',
  officeTypeId: 'justice-of-the-peace',
  jurisdictionKind: 'county',
  countyGeoid: '28049',
  schedule: 'ms_court_justice',
  termYears: 4,
});
const countyCourt = office({
  templateKey: 'county-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '28049',
  schedule: 'ms_court_trial',
  termYears: 4,
});
const chancellor = (templateKey: string): OfficeRef =>
  office({ templateKey, officeTypeId: 'trial-judge', schedule: 'ms_court_trial', termYears: 4 });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });
const generalYears = (ref: OfficeRef, from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((year) =>
    rules.contests({ office: ref, year }).some((c) => c.kind === 'general'),
  );

describe('Mississippi courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const [track2026] = rules.filingTracks({ office: circuit, contest: general('2026-11-03') });
    expect([
      track2026?.track,
      track2026?.opensOn?.value,
      track2026?.closesOn.value,
      track2026?.closesTime?.value,
    ]).toEqual(['nonpartisan', '2026-01-02', '2026-02-02', '17:00']);
    // The moved deadline cites the sentence that moves it.
    expect(track2026?.closesOn.citation.quote).toMatch(/^candidates shall file their intent/);
    expect(
      rules
        .contests({ office: supreme, year: 2026 })
        .map(({ date, kind, party }) => [date, kind, party]),
    ).toEqual([
      ['2026-11-03', 'general', null],
      ['2026-12-01', 'general_runoff', null],
    ]);
    expect(MS_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '15805eeb2d31e090f3899f3f46e7e67d37d1e42741bf8135860f2cecaf72407d',
      '9ec108a3f4067fe799af7ae40c4f256d38ecc66df9010c3c450eb91f7022dab5',
      '280b2f098e97c27e916bb9b44fadec2a9e8b02f387b7698cab94b86774bbac89',
    ]);
  });

  it('ids carry the family prefix', () => {
    // pipeline/stages/pilots/ms.courts.test.ts checks that data/templates/ms/courts.yaml names each.
    expect(msCourtsPart.family).toBe('courts');
    expect(msCourtsPart.schedules).toEqual([
      'ms_court_appellate',
      'ms_court_trial',
      'ms_court_justice',
    ]);
    expect(msCourtsPart.trackSets).toEqual(['ms_court_nonpartisan']);
    for (const id of [...msCourtsPart.schedules, ...msCourtsPart.trackSets]) {
      expect(id).toMatch(/^ms_court_[a-z0-9_]+$/);
    }
    // The fixtures run on each track set of the part.
    for (const id of msCourtsPart.trackSets) {
      expect(MS_COURTS_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === id))).toBe(
        true,
      );
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MS_COURTS_FIXTURES) {
      for (const contest of fixture.contests) {
        const ref = fixtureOffice('MS', contest.office, contest.id);
        for (const out of rules.contests({ office: ref, year: contest.year })) {
          const kinds = rules
            .filingTracks({
              office: ref,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(out.kind === 'general' ? ['nonpartisan'] : []);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(msCourtsPart.runPlanOfficeTypes).toEqual([
      'state-appellate-judge',
      'trial-judge',
      'justice-of-the-peace',
    ]);
    const tracks: (TrackKind | null)[] = ['nonpartisan', null];
    for (const officeTypeId of msCourtsPart.runPlanOfficeTypes) {
      for (const on of ['2022-01-10', '2024-12-01', '2026-11-01']) {
        for (const track of tracks) {
          const plan = rules.runPlan(officeTypeId, track, on);
          expect(plan, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (plan !== null) {
            expect(() => {
              assertRunPlanTemplate(plan, 'MS');
            }).not.toThrow();
            expect(plan.steps.map((s) => s.id)).toEqual([
              'check_eligibility',
              'choose_ballot_line',
              'collect_signatures',
              'prepare_declaration',
              'pay_filing_fee',
              'file_paperwork',
              'confirm_on_ballot',
            ]);
            expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
              'Miss. Code Ann. § 23-15-977',
            );
          }
        }
      }
      // Judges file no party or independent papers, and the part serves no date before 2021-07-01.
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-01-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', '2026-01-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2021-06-30')).toBeNull();
    }
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-01')).toBeNull();
  });

  it('runoffs have no filing tracks', () => {
    for (const ref of [circuit, supreme, justice]) {
      for (const year of [2026, 2027]) {
        for (const out of rules.contests({ office: ref, year })) {
          if (out.kind === 'general_runoff') {
            expect(rules.filingTracks({ office: ref, contest: out })).toEqual([]);
          }
        }
      }
    }
  });

  it('judicial seats are nonpartisan', () => {
    // A Court of Appeals office: a general with no party and its runoff in each even year.
    const contests = rules.contests({ office: appeals, year: 2024 });
    expect(contests.map(({ date, kind, party }) => [date, kind, party])).toEqual([
      ['2024-11-05', 'general', null],
      ['2024-11-26', 'general_runoff', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('Miss. Code Ann. § 9-4-5(2)(c)');
    const tracks = rules.filingTracks({ office: appeals, contest: general('2024-11-05') });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    expect(tracks.some((t) => t.track === 'party_primary')).toBe(false);
    expect(rules.contests({ office: appeals, year: 2025 })).toEqual([]);
  });

  it('each Court of Appeals district elects its two positions in the years § 9-4-5 gives', () => {
    // § 9-4-5(2)(a): a position whose term ended in January 1999 was elected in 1998, then every
    // eighth year (§ 9-4-5(2)(c)): 2022, 2030; January 2001: 2024, 2032; January 2003: 2026, 2034.
    const years = (district: number) =>
      generalYears(
        office({ templateKey: `court-of-appeals-judge-district-${String(district)}` }),
        2021,
        2034,
      );
    expect(years(1)).toEqual([2022, 2026, 2030, 2034]);
    expect(years(2)).toEqual([2024, 2026, 2032, 2034]);
    expect(years(3)).toEqual([2022, 2024, 2030, 2032]);
    expect(years(4)).toEqual([2022, 2026, 2030, 2034]);
    expect(years(5)).toEqual([2024, 2026, 2032, 2034]);
    // The Supreme Court's schedule stays every even year; its stagger groups say which seats.
    expect(generalYears(supreme, 2021, 2026)).toEqual([2022, 2024, 2026]);
  });

  it('county judges are elected with the circuit judges (§ 9-9-5)', () => {
    const contests = rules.contests({ office: countyCourt, year: 2026 });
    expect(contests.map(({ date, kind }) => [date, kind])).toEqual([
      ['2026-11-03', 'general'],
      ['2026-12-01', 'general_runoff'],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('Miss. Code Ann. § 9-9-5(1)');
    expect(generalYears(countyCourt, 2023, 2031)).toEqual([2026, 2030]);
  });

  it('Place Three of the Third Chancery Court District filed by May 1, 2026', () => {
    const placeThree = chancellor(THIRD_CHANCERY_PLACE_THREE);
    const [track] = rules.filingTracks({ office: placeThree, contest: general('2026-11-03') });
    expect([
      track?.track,
      track?.opensOn,
      track?.closesOn.value,
      track?.closesTime?.value,
      track?.fee?.value,
      track?.whereToFile?.value,
    ]).toEqual([
      'nonpartisan',
      null,
      '2026-05-01',
      '17:00',
      { kind: 'fixed', cents: 10_000 },
      'the State Board of Election Commissioners',
    ]);
    expect(track?.closesOn.citation.citation).toBe('2026 Laws, H.B. 1, § 2');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    // The other places of the district, and Place Three from 2030, file by February 1.
    const [other] = rules.filingTracks({
      office: chancellor('chancellor-district-3'),
      contest: general('2026-11-03'),
    });
    expect([other?.opensOn?.value, other?.closesOn.value]).toEqual(['2026-01-02', '2026-02-02']);
    const [later] = rules.filingTracks({ office: placeThree, contest: general('2030-11-05') });
    expect([later?.opensOn?.value, later?.closesOn.value]).toEqual(['2030-01-02', '2030-02-01']);
  });

  it('the circuit and chancery courts are elected every fourth year', () => {
    const years = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
      (year) => rules.contests({ office: circuit, year }).length > 0,
    );
    expect(years).toEqual([2022, 2026, 2030]);
    // The 2030 runoff is four weeks after the general (§ 23-15-981 as amended from 2025).
    expect(rules.contests({ office: circuit, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
      '2030-12-03',
    ]);
  });

  it('justice court judges stand on the nonpartisan ballot from 2027', () => {
    expect(rules.contests({ office: justice, year: 2023 })).toEqual([]);
    expect(rules.contests({ office: justice, year: 2026 })).toEqual([]);
    const contests = rules.contests({ office: justice, year: 2027 });
    expect(contests.map(({ date, kind, party }) => [date, kind, party])).toEqual([
      ['2027-11-02', 'general', null],
      ['2027-11-30', 'general_runoff', null],
    ]);
    expect(contests[1]?.dateCitation.citation).toBe('Miss. Code Ann. § 23-15-193(3)');
    const [track] = rules.filingTracks({ office: justice, contest: general('2027-11-02') });
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(track?.fee?.citation.citation).toBe('Miss. Code Ann. § 23-15-977(1)(d)');
    expect(track?.whereToFile?.value).toBe('the circuit clerk of the county');
    // A 2023 general had partisan justice court elections, which the part does not serve.
    expect(rules.filingTracks({ office: justice, contest: general('2023-11-07') })).toEqual([]);
  });

  it('fees and places to file follow § 23-15-977 as each act left it', () => {
    const [justiceTrack] = rules.filingTracks({ office: supreme, contest: general('2024-11-05') });
    expect(justiceTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    expect(justiceTrack?.whereToFile?.value).toBe('the State Board of Election Commissioners');
    const [circuitTrack] = rules.filingTracks({ office: circuit, contest: general('2022-11-08') });
    expect(circuitTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(circuitTrack?.fee?.citation.sourceUrl).toMatch(/HB1048SG/);
    // County judges paid fifteen dollars under the 2021 text and one hundred from 2024-07-01.
    const [county2022] = rules.filingTracks({
      office: countyCourt,
      contest: general('2022-11-08'),
    });
    expect(county2022?.fee?.value).toEqual({ kind: 'fixed', cents: 1_500 });
    expect(county2022?.whereToFile?.value).toBe('the circuit clerk of the county');
    const [county2026] = rules.filingTracks({
      office: countyCourt,
      contest: general('2026-11-03'),
    });
    expect(county2026?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(county2026?.fee?.citation.sourceUrl).toMatch(/HB0001SG/);
  });

  it('a contest before the text read, another track set or another schedule gets nothing', () => {
    expect(rules.contests({ office: circuit, year: 2018 })).toEqual([]);
    expect(rules.filingTracks({ office: circuit, contest: general('2018-11-06') })).toEqual([]);
    expect(() =>
      msCourtsPart.filingTracks(
        { office: office({ trackSet: 'ms_other' }), contest: general('2026-11-03') },
        federalHolidayCalendar('MS'),
      ),
    ).toThrow(RangeError);
    expect(() =>
      msCourtsPart.contests(
        { office: office({ schedule: 'ms_other' }), year: 2026 },
        federalHolidayCalendar('MS'),
      ),
    ).toThrow(RangeError);
    // 23-15-605: thirty days after Tuesday 3 November 2026 is Thursday 3 December.
    expect(
      rules.certificationDate({ office: circuit, contest: general('2026-11-03') })?.value,
    ).toBe('2026-12-03');
  });
});

// Mississippi elects every judge in a contested nonpartisan election (§§ 23-15-974 to 23-15-985)
// and puts none to a yes-or-no retention vote, so the statute pass changes no schedule.
describe('Mississippi courts part, statute pass', () => {
  const kinds = (ref: OfficeRef, year: number) =>
    rules.contests({ office: ref, year }).map(({ date, kind, party }) => [date, kind, party]);

  it('judicial contests follow their cycle', () => {
    // The circuit, chancery and county courts: 2026, every fourth year (§§ 23-15-1015, 9-9-5).
    for (const ref of [circuit, chancellor('chancellor-district-1'), countyCourt]) {
      expect(kinds(ref, 2026), ref.templateKey).toEqual([
        ['2026-11-03', 'general', null],
        ['2026-12-01', 'general_runoff', null],
      ]);
      expect(kinds(ref, 2027), ref.templateKey).toEqual([]);
      expect(kinds(ref, 2028), ref.templateKey).toEqual([]);
    }
    // The Court of Appeals' Third District: 2024 and 2030, not 2026 (§ 9-4-5(2)).
    const third = office({ templateKey: 'court-of-appeals-judge-district-3' });
    expect(kinds(third, 2024)).toEqual([
      ['2024-11-05', 'general', null],
      ['2024-11-26', 'general_runoff', null],
    ]);
    expect(kinds(third, 2026)).toEqual([]);
    // The justice courts: 2027, not 2026.
    expect(kinds(justice, 2026)).toEqual([]);
    expect(kinds(justice, 2027).map(([, kind]) => kind)).toEqual(['general', 'general_runoff']);
  });

  it('no judge stands for retention', () => {
    for (const ref of [circuit, supreme, appeals, countyCourt, justice]) {
      for (let year = 2022; year <= 2034; year++) {
        expect(
          rules.contests({ office: ref, year }).filter((c) => c.kind === 'retention'),
          `${ref.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
  });
});
