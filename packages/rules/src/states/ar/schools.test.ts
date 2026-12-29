// Arkansas's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holidays (the family gives none of the state's), and its own cases worked by
// hand from Ark. Code §§ 6-14-102, 6-14-111, 6-14-115, 6-14-121 and 7-7-203 as Acts 405 and 503 of
// 2025 left them.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AR_SCHOOLS_FIXTURES } from '../../__fixtures__/ar/schools/index.ts';
import { BOARD_MEMBER } from '../../__fixtures__/ar/schools/offices.ts';
import { MONDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { AR_SCHOOL_BOARD, AR_SCHOOL_PETITION, arSchoolsPart } from './schools.ts';

const rules = partRulesForTest('AR', arSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ar.ar_school_petition.nonpartisan',
    trackSet: AR_SCHOOL_PETITION,
    track: 'nonpartisan',
    // November 11, 2025, the eighth day after the first Monday in November, was Veterans Day.
    rolled: {
      caseId: 'ar-2026-school',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
    years: {
      newRegime: true,
      since: '2023-11-06',
      statute: {
        citation: 'Ark. Code § 7-7-203(c)(1)(B) (Act 462 of 2023)',
        sourceUrl:
          'https://arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2023R%2FPublic%2F&file=462.pdf&ddBienniumSession=2023%2F2023R',
        quote: '12:00 noon on the first Monday in November preceding the general primary',
        validFrom: '2023-11-06',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The eight-day party filing period in which school candidates file (Act 462 of 2023) first governed the 2024 election, whose period opened on November 6, 2023; the 2024 and 2026 calendars are fixtured and no 2028 calendar is published.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AR',
  rules,
  fixtures: AR_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov', 'arkleg.state.ar.us'],
  // School board members run on the nonpartisan ballot.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(): OfficeRef {
  return fixtureOffice('AR', BOARD_MEMBER, 'hand');
}

function tracks(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: office(), contest });
}

const ELECTION_2028: ContestRef = { date: '2028-03-07', kind: 'general', party: null };

describe('AR school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is checked by pipeline/stages/pilots/ar.schools.test.ts.
    for (const id of [...arSchoolsPart.schedules, ...arSchoolsPart.trackSets]) {
      expect(id.startsWith('ar_school_'), id).toBe(true);
    }
    expect([...arSchoolsPart.schedules, ...arSchoolsPart.trackSets]).toEqual([
      'ar_school_board',
      'ar_school_petition',
    ]);
  });

  it('one track of each kind', () => {
    for (const fixture of AR_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('AR', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('school elections fall on their own date', () => {
    // From 2026 a board member is elected at the preferential primary (Act 503 of 2025): March 3,
    // 2026, with the runoff at the November 3 general. In 2024 each district chose March 5 or
    // November 5 by its own policy, so the module gives no 2024 date; odd years elect no member.
    expect(
      rules
        .contests({ office: office(), year: 2026 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([
      ['2026-03-03', 'general', null, false],
      ['2026-11-03', 'general_runoff', null, false],
    ]);
    expect(rules.contests({ office: office(), year: 2024 })).toEqual([]);
    expect(rules.contests({ office: office(), year: 2027 })).toEqual([]);
  });

  it('the 2028 contests and window, worked by hand', () => {
    // The first Monday in March 2028 is March 6, so the preferential primary is Tuesday March 7;
    // the general is November 7. The first Monday in November 2027 is November 1; the eighth day
    // after is Tuesday November 9, a business day; 90 days before it is Wednesday August 11.
    expect(rules.contests({ office: office(), year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-03-07', 'general'],
      ['2028-11-07', 'general_runoff'],
    ]);
    const [track] = tracks(ELECTION_2028);
    expect(track?.opensOn?.value).toBe('2027-11-01');
    expect(weekdayOf('2027-11-01')).toBe(MONDAY);
    expect(track?.closesOn.value).toBe('2027-11-09');
    expect(weekdayOf('2027-11-09')).toBe(TUESDAY);
    expect(track?.petitionOpens?.value).toBe('2027-08-11');
    expect(weekdayOf('2027-08-11')).toBe(WEDNESDAY);
    expect(track?.closesTime?.value).toBe('12:00');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 20 });
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.whereToFile?.citation.citation).toBe('Ark. Code § 6-14-111(a)(1)');
  });

  it('the Veterans Day deadline moves to the next business day', () => {
    const [track] = tracks({ date: '2026-03-03', kind: 'general', party: null });
    expect(track?.closesOn.value).toBe('2025-11-12');
    expect(track?.closesOn.citation.citation).toBe('Ark. Code § 7-1-108');
    expect(track?.petitionOpens?.value).toBe('2025-08-14');
  });

  it('runoffs have no filing tracks', () => {
    for (const contest of rules.contests({ office: office(), year: 2026 })) {
      expect(tracks(contest)).toHaveLength(contest.kind === 'general' ? 1 : 0);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of AR_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracks(fixtureCase.contest)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/noon/);
          }
        }
      }
    }
  });

  it('results are declared by the fifteenth day after the election', () => {
    // March 3, 2026 plus 15 calendar days is March 18; March 5, 2024 plus 15 days is March 20
    // (Ark. Code § 6-14-115(a) — unchanged 15-day deadline across pre-2025 and current cycles).
    expect(
      rules.certificationDate({
        office: office(),
        contest: { date: '2026-03-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-03-18');
    expect(
      rules.certificationDate({
        office: office(),
        contest: { date: '2024-03-05', kind: 'general', party: null },
      })?.value,
    ).toBe('2024-03-20');
  });

  it('run plans pass the shared check', () => {
    expect(arSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2027-11-01');
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    expect(() => {
      assertRunPlanTemplate(template, 'AR');
    }).not.toThrow();
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template.steps[2]?.note?.ruleCitation).toBe('Ark. Code § 6-14-111(e)(1)');
    expect(rules.runPlan('school-board', 'party_primary', '2027-11-01')).toBeNull();
    expect(rules.runPlan('university-regent', 'nonpartisan', '2027-11-01')).toBeNull();
  });

  it('the composed part answers only its own ids', () => {
    expect(rules.schedules).toEqual([AR_SCHOOL_BOARD]);
    expect(rules.trackSets).toEqual([AR_SCHOOL_PETITION]);
  });
});
