// South Dakota's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 12-2-2 and 38-8-39.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { PETITIONS_2024 } from '../../__fixtures__/sd/special-districts/2024-general.fixtures.ts';
import { SD_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/sd/special-districts/index.ts';
import { CONSERVATION_DISTRICT_SUPERVISOR } from '../../__fixtures__/sd/special-districts/offices.ts';
import { SATURDAY, SUNDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  SD_DISTRICT_CONSERVATION,
  SD_DISTRICT_GENERAL,
  sdSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('SD', sdSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sd.sd_district_conservation.nonpartisan',
    trackSet: SD_DISTRICT_CONSERVATION,
    track: 'nonpartisan',
    rolled: {
      calendarFixed: true,
      fields: ['closesOn'],
      monthDay: '07-01',
      source: {
        url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
        quote: 'On or before July 1',
      },
      reason:
        '38-8-39 fixes the filing day, "on or before July first", not a period that 12-1-17 computes; the 2024 calendar marks the day "On or before July 1", and the 2018 calendar printed Sunday 1 July 2018 as the last day, unmoved',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'SD',
  rules,
  fixtures: SD_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'www.scstatehouse.gov'],
  // Conservation district supervisors are elected on a nonpartisan ballot (38-8-39).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const SUPERVISOR: OfficeRef = fixtureOffice('SD', CONSERVATION_DISTRICT_SUPERVISOR, 'hand');

describe('SD special-district rules', () => {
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
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...sdSpecialDistrictsPart.schedules, ...sdSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([SD_DISTRICT_GENERAL, SD_DISTRICT_CONSERVATION]);
    for (const id of ids) {
      expect(id.startsWith('sd_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of SD_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('SD', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('no write-in track', () => {
    for (const fixture of SD_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('SD', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).not.toContain('write_in');
      }
    }
  });

  it('supervisors are elected at the general election of each even year', () => {
    // 12-2-2: 2028's first Monday in November is the 6th, so the election is Tuesday 7 November;
    // 2030's is the 4th, so Tuesday 5 November. No contest in an odd year.
    expect(rules.contests({ office: SUPERVISOR, year: 2028 })).toMatchObject([
      { date: '2028-11-07', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: SUPERVISOR, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
    ]);
    expect(rules.contests({ office: SUPERVISOR, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: SUPERVISOR, year: 2028 })[0]?.dateCitation.citation).toBe(
      'SDCL 12-2-2',
    );
  });

  it('the petition is due on July first even on a weekend', () => {
    // 1 July 2029 is a Sunday; 38-8-39 names the day, and the calendar never moves it.
    expect(weekdayOf('2029-07-01')).toBe(SUNDAY);
    expect(weekdayOf('2028-07-01')).toBe(SATURDAY);
    const contest: ContestRef = { date: '2030-11-05', kind: 'general', party: null };
    const [track] = rules.filingTracks({ office: SUPERVISOR, contest });
    expect(track?.closesOn.value).toBe('2030-07-01');
    expect(
      rules
        .filingTracks({
          office: SUPERVISOR,
          contest: { date: '2028-11-07', kind: 'general', party: null },
        })
        .map((t) => t.closesOn.value),
    ).toEqual(['2028-07-01']);
  });

  it('the petition track carries its signatures, filing officer and citation', () => {
    const [track] = rules.filingTracks({
      office: SUPERVISOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.petitionDue?.value).toBe('2026-07-01');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(track?.whereToFile?.value).toBe(
      'the county auditor, or the Secretary of State where the district lies in more than one county',
    );
    expect(track?.closesOn.citation.quote).toContain('on or before July first');
    expect(track?.closesTime).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(
      rules.filingTracks({
        office: SUPERVISOR,
        contest: { date: '2026-06-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    const on = '2026-01-05';
    for (const officeTypeId of sdSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'SD');
          }).not.toThrow();
          expect(template.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          const signatures = template.steps.find((s) => s.id === 'collect_signatures');
          expect(signatures?.anchor).toBe('closes_on');
          expect(signatures?.note?.quote).toContain('on or before July first');
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
    }
    expect(rules.runPlan('fire-district-board', 'nonpartisan', on)).toBeNull();
    expect(rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('the 2024 calendar marks the fixed day', () => {
    expect(PETITIONS_2024.startsWith('On or before July 1 ')).toBe(true);
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(SD_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2027-|2028-/);
  });
});
