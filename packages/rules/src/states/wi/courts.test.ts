// Wisconsin's courts part alone (D-950): its fixtures through the shared checker with the federal
// holiday list, and its own cases worked by hand from Wis. Stat. 5.02, 7.70, 8.10 and 8.11.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WI_COURTS_FIXTURES } from '../../__fixtures__/wi/courts/index.ts';
import {
  APPEALS_JUDGE_DISTRICT_3,
  CLARK_CIRCUIT_JUDGE,
  MILWAUKEE_CIRCUIT_JUDGE,
  ST_CROIX_CIRCUIT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/wi/courts/offices.ts';
import { TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WI_COURT_SPRING,
  WI_COURT_SPRING_TRACKS,
  filingDeadline,
  springElection,
  wiCourtsPart,
} from './courts.ts';

const rules = partRulesForTest('WI', wiCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wi.wi_court_spring.nonpartisan',
    trackSet: WI_COURT_SPRING_TRACKS,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2024, 2025, 2026],
      // 1 January 2030 is a Tuesday and New Year's Day (Wis. Stat. 995.20 and the federal list).
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason:
        "8.10(2)(a) moves the filing deadline to the next day when the first Tuesday in January is a holiday; New Year's Day is the only holiday it can be, and no calendar of 2024, 2025 or 2026 falls on it",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WI',
  rules,
  fixtures: WI_COURTS_FIXTURES,
  declaredRules,
  officialHosts: ['clarkcountywi.gov', 'sccwi.gov', 'docs.legis.wisconsin.gov'],
  // No party designation appears on the spring ballot (Wis. Stat. 5.60(1)(ar)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

type Office = typeof SUPREME_COURT_JUSTICE;

function tracksFor(office: Office, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('WI', office, 'hand'), contest });
}

function contestsOf(office: Office, year: number) {
  return rules
    .contests({ office: fixtureOffice('WI', office, 'hand'), year })
    .map((c) => [c.date, c.kind, c.party]);
}

function only(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  const [first] = found;
  if (first === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return first;
}

const SPRING_2026: ContestRef = { date: '2026-04-07', kind: 'general', party: null };

describe('WI courts rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
    expect(WI_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '3e3c7ccd5f1edc7474fba0c87450786e18da261a8b637b2a079aeef9b61677b7',
      'edc8b4f5c1b2797287927f4548aa3bad9f0491a6a0dc84e466d4e75f05103349',
      '6edd1349bf26e6714c8fc790940a0523509c1a37b53fe25ef74475d4ee0eb979',
    ]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...wiCourtsPart.schedules, ...wiCourtsPart.trackSets];
    expect(ids).toEqual([WI_COURT_SPRING, WI_COURT_SPRING_TRACKS]);
    for (const id of ids) {
      expect(id.startsWith('wi_court_'), id).toBe(true);
    }
    // Each id is named by an entry of data/templates/wi/courts.yaml: the family's expansion test
    // (pipeline/stages/pilots/wi.courts.test.ts) checks it on the fragment itself.
  });

  it('one track of each kind', () => {
    for (const fixture of WI_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('WI', fixtureCase.office, fixtureCase.id);
        for (const contest of rules.contests({
          office,
          year: Number(fixtureCase.contest.date.slice(0, 4)),
        })) {
          const kinds = rules
            .filingTracks({
              office,
              contest: { date: contest.date, kind: contest.kind, party: contest.party },
            })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['nonpartisan']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(wiCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    for (const officeTypeId of wiCourtsPart.runPlanOfficeTypes) {
      for (const on of ['2024-01-01', '2026-01-01']) {
        const plan = rules.runPlan(officeTypeId, 'nonpartisan', on);
        expect(plan, `${officeTypeId} ${on}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'WI');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
            ['check_eligibility', 'always', null, []],
            ['choose_ballot_line', 'partisan', null, []],
            ['collect_signatures', 'signatures', 'closes_on', ['petition']],
            ['prepare_declaration', 'always', 'closes_on', ['declaration']],
            ['register_committee', 'always', 'closes_on', ['finance_registration']],
            ['pay_filing_fee', 'fee', 'closes_on', []],
            ['file_paperwork', 'always', 'closes_on', []],
            ['confirm_on_ballot', 'always', null, []],
          ]);
          expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
            'Wis. Stat. 8.10(2)(a)',
          );
        }
        // No judge files a party's papers, an independent's papers or a write-in request.
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'independent', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
      }
    }
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2022-06-01')).toBeNull();
  });

  it('nomination papers circulate from December 1', () => {
    const papers = only(tracksFor(ST_CROIX_CIRCUIT_JUDGE, SPRING_2026), 'nonpartisan');
    // The 2026 St. Croix County notice: from Monday 1 December 2025 to 5:00 p.m. Tuesday 6 January.
    expect([papers.petitionOpens?.value, papers.closesOn.value, papers.closesTime?.value]).toEqual([
      '2025-12-01',
      '2026-01-06',
      '17:00',
    ]);
    expect(papers.closesTime?.citation.citation).toBe('Wis. Stat. 8.10(2)(a)');
    expect(papers.closesTime?.citation.quote).toContain('5 p.m.');
    expect(papers.opensOn).toBeNull();
    expect(papers.petitionDue).toBeNull();
    expect(papers.whereToFile?.value).toBe('the office of the elections commission');
    // The 2024 Clark County notice: 1 December 2023 was a Friday, and it does not move.
    const clark = only(
      tracksFor(CLARK_CIRCUIT_JUDGE, { date: '2024-04-02', kind: 'general', party: null }),
      'nonpartisan',
    );
    expect([clark.petitionOpens?.value, clark.closesOn.value]).toEqual([
      '2023-12-01',
      '2024-01-02',
    ]);
  });

  it('signatures are a range', () => {
    const want: readonly (readonly [Office, number, number, string])[] = [
      [SUPREME_COURT_JUSTICE, 2000, 4000, 'Wis. Stat. 8.10(3)(a)'],
      [APPEALS_JUDGE_DISTRICT_3, 1000, 2000, 'Wis. Stat. 8.10(3)(am)'],
      [ST_CROIX_CIRCUIT_JUDGE, 200, 400, 'Wis. Stat. 8.10(3)(b)'],
      [MILWAUKEE_CIRCUIT_JUDGE, 1000, 2000, 'Wis. Stat. 8.10(3)(c)'],
    ];
    for (const [office, min, max, citation] of want) {
      const papers = only(tracksFor(office, SPRING_2026), 'nonpartisan');
      expect(papers.signatures?.value, office.templateKey).toEqual({ kind: 'range', min, max });
      expect(papers.signatures?.citation.citation).toBe(citation);
      if (papers.signatures !== null) {
        expect(
          evaluateSignatures(papers.signatures.value, {
            office: fixtureOffice('WI', office, 'hand'),
          }),
        ).toBe(min);
      }
      // Wisconsin requires nomination papers and no filing fee for judicial offices.
      expect(papers.fee?.value).toEqual({ kind: 'none' });
    }
  });

  it("the deadline on New Year's Day", () => {
    // No published calendar of a year whose first Tuesday in January is New Year's Day was in
    // reach, so the case is worked by hand from 8.10(2)(a): 1 January 2030 is a Tuesday and a
    // holiday, so the papers are due the next day, Wednesday 2 January.
    const spring2030: ContestRef = { date: springElection(2030), kind: 'general', party: null };
    expect(spring2030.date).toBe('2030-04-02');
    const papers = only(tracksFor(SUPREME_COURT_JUSTICE, spring2030), 'nonpartisan');
    expect(papers.closesOn.value).toBe('2030-01-02');
    expect(weekdayOf(papers.closesOn.value)).toBe(WEDNESDAY);
    expect(papers.petitionOpens?.value).toBe('2029-12-01');
    // Every other year from 2027 to 2031 keeps its Tuesday.
    const noHolidays = (year: number) => ({ state: 'WI', year, holidays: [] });
    expect([2027, 2028, 2029, 2031].map((y) => filingDeadline(y, noHolidays))).toEqual([
      '2027-01-05',
      '2028-01-04',
      '2029-01-02',
      '2031-01-07',
    ]);
  });

  it('the spring primary is not a contest', () => {
    // 5.02(21): the first Tuesday in April. 8.11(3): a primary only when more than 2 file.
    expect(contestsOf(ST_CROIX_CIRCUIT_JUDGE, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(SUPREME_COURT_JUSTICE, 2025)).toEqual([['2025-04-01', 'general', null]]);
    expect(contestsOf(APPEALS_JUDGE_DISTRICT_3, 2027)).toEqual([['2027-04-06', 'general', null]]);
    for (const year of [2024, 2025, 2026, 2027, 2028]) {
      expect(weekdayOf(springElection(year))).toBe(TUESDAY);
    }
  });

  it('the 2027 spring circuit court election and January 5 filing deadline', () => {
    const spring2027: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    expect(contestsOf(MILWAUKEE_CIRCUIT_JUDGE, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(ST_CROIX_CIRCUIT_JUDGE, 2027)).toEqual([['2027-04-06', 'general', null]]);
    const milwaukee = only(tracksFor(MILWAUKEE_CIRCUIT_JUDGE, spring2027), 'nonpartisan');
    expect(milwaukee.petitionOpens?.value).toBe('2026-12-01');
    expect(milwaukee.closesOn.value).toBe('2027-01-05');
    expect(milwaukee.closesTime?.value).toBe('17:00');
    expect(milwaukee.signatures?.value).toEqual({ kind: 'range', min: 1000, max: 2000 });
    const stCroix = only(tracksFor(ST_CROIX_CIRCUIT_JUDGE, spring2027), 'nonpartisan');
    expect(stCroix.petitionOpens?.value).toBe('2026-12-01');
    expect(stCroix.closesOn.value).toBe('2027-01-05');
    expect(stCroix.closesTime?.value).toBe('17:00');
    expect(stCroix.signatures?.value).toEqual({ kind: 'range', min: 200, max: 400 });
  });

  it('no closing hour without a source', () => {
    for (const fixture of WI_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: fixtureOffice('WI', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime === null) {
            continue;
          }
          expect(track.closesTime.citation.quote).toMatch(/\b5 p\.m\./);
        }
      }
    }
  });

  it('the state canvass day, and nothing for an unknown id or another kind', () => {
    const office = fixtureOffice('WI', SUPREME_COURT_JUSTICE, 'hand');
    const day = rules.certificationDate({ office, contest: SPRING_2026 });
    expect(day?.value).toBe('2026-05-15');
    expect(day?.citation.citation).toBe('Wis. Stat. 7.70(3)(a)');
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2026-02-17', kind: 'primary', party: null },
      }),
    ).toBeNull();
    expect(
      tracksFor(SUPREME_COURT_JUSTICE, { date: '2026-02-17', kind: 'primary', party: null }),
    ).toEqual([]);
    expect(
      tracksFor(SUPREME_COURT_JUSTICE, { date: '2022-04-05', kind: 'general', party: null }),
    ).toEqual([]);
    const other = fixtureOffice('WI', { ...SUPREME_COURT_JUSTICE, trackSet: 'wi_other' }, 'hand');
    const noHolidays = (year: number) => ({ state: 'WI', year, holidays: [] });
    expect(() =>
      wiCourtsPart.filingTracks({ office: other, contest: SPRING_2026 }, noHolidays),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office, year: 2019 })).toThrow(RangeError);
  });
});
