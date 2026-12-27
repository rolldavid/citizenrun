// Nevada's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 293.175, 293.12755, 293.177,
// 293.185, 293.202, 293.260, 293.270, 293.387, 318.095 and 548.285.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NV_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/nv/special-districts/index.ts';
import {
  CONSERVATION_SUPERVISOR,
  GID_TRUSTEE,
  GID_WATER_TRUSTEE,
} from '../../__fixtures__/nv/special-districts/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NV_DISTRICT_BIENNIAL,
  NV_DISTRICT_CONSERVATION,
  NV_DISTRICT_NONPARTISAN,
  nvSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('NV', nvSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_district_nonpartisan.nonpartisan',
    trackSet: NV_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Filing opens on the first Monday in March (March 1 to 7) and closes on the second Friday after it (March 12 to 18). No holiday of NRS 236.015 or of the federal list falls in March, so neither date can reach one',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NV',
  rules,
  fixtures: NV_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['leg.state.nv.us', 'cltr.douglascountynv.gov', 'epubs.nsla.nv.gov'],
  // Every board of this part is nonpartisan (318.095(2), 548.285(1)); none is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const GID: OfficeRef = fixtureOffice('NV', GID_TRUSTEE, 'hand');
const WATER: OfficeRef = fixtureOffice('NV', GID_WATER_TRUSTEE, 'hand');
const CONSERVATION: OfficeRef = fixtureOffice('NV', CONSERVATION_SUPERVISOR, 'hand');

function primary(date: string): ContestRef {
  return { date, kind: 'primary', party: null };
}

describe('NV special-district rules', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the 2024 and 2026 cycles are present', checkCyclesPresent],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...nvSpecialDistrictsPart.schedules, ...nvSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([NV_DISTRICT_BIENNIAL, NV_DISTRICT_CONSERVATION, NV_DISTRICT_NONPARTISAN]);
    for (const id of ids) {
      expect(id.startsWith('nv_district_'), id).toBe(true);
    }
    expect(nvSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of NV_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('NV', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('trustees stand at the primary and the general of even years', () => {
    // 2028: June 1 is a Thursday, so the second Tuesday is the 13th; November 6 is the first Monday.
    const contests = rules.contests({ office: GID, year: 2028 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2028-06-13', 'primary', null, true],
      ['2028-11-07', 'general', null, false],
    ]);
    expect(contests.map((c) => c.dateCitation.citation)).toEqual([
      'NRS 293.175(1)',
      'NRS 293.12755',
    ]);
    expect(rules.contests({ office: GID, year: 2027 })).toEqual([]);
    // 2030: June 1 is a Saturday, so the Tuesdays are the 4th and the 11th; November 4 is the first Monday.
    expect(rules.contests({ office: WATER, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-06-11',
      '2030-11-05',
    ]);
  });

  it('a nonpartisan office has no party track', () => {
    for (const year of [2024, 2026, 2028]) {
      const contests = rules.contests({ office: GID, year });
      expect(contests.map((c) => c.party)).toEqual([null, null]);
      for (const contest of contests) {
        const kinds = rules.filingTracks({ office: GID, contest }).map((t) => t.track);
        expect(kinds).not.toContain('party_primary');
        expect(kinds).not.toContain('independent');
      }
    }
  });

  it('the write-in rule as cited', () => {
    // 293.270(2): no person may write in the name of an additional candidate, so no write-in track.
    for (const office of [GID, WATER]) {
      for (const year of [2022, 2024, 2026, 2028]) {
        for (const contest of rules.contests({ office, year })) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(kinds).not.toContain('write_in');
        }
      }
    }
  });

  it('a runoff follows its contest: the code dates none for these boards', () => {
    for (const office of [GID, WATER, CONSERVATION]) {
      for (const year of [2024, 2025, 2026, 2027]) {
        const kinds = rules.contests({ office, year }).map((c) => c.kind);
        expect(kinds).not.toContain('primary_runoff');
        expect(kinds).not.toContain('general_runoff');
      }
    }
  });

  it('the declaration is filed for the primary in the March period', () => {
    // 2028: the first Monday in March is the 6th; the second Friday after it the 17th; seven working
    // days later (March 20 to 24, 27 and 28) is Tuesday the 28th.
    const [track] = rules.filingTracks({ office: GID, contest: primary('2028-06-13') });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.opensOn?.value).toBe('2028-03-06');
    expect(weekdayOf('2028-03-06')).toBe(MONDAY);
    expect(track?.closesOn.value).toBe('2028-03-17');
    expect(weekdayOf('2028-03-17')).toBe(FRIDAY);
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesTime?.citation.citation).toBe('NRS 293.177(1)(b)');
    expect(track?.withdrawalDeadline?.value).toBe('2028-03-28');
    expect(weekdayOf('2028-03-28')).toBe(TUESDAY);
    expect(track?.whereToFile?.value).toBe('the county clerk');
    expect(track?.fee).toBeNull();
    const [paid] = rules.filingTracks({
      office: { ...GID, payAnnualCents: 600_000 },
      contest: primary('2028-06-13'),
    });
    expect(paid?.fee?.value).toEqual({ kind: 'fixed', cents: 3000 });
    expect(paid?.fee?.citation.citation).toBe('NRS 293.193(1)');
    const [unpaid] = rules.filingTracks({
      office: { ...GID, payAnnualCents: 0 },
      contest: primary('2028-06-13'),
    });
    expect(unpaid?.fee?.value).toEqual({ kind: 'none' });
    expect(unpaid?.fee?.citation.citation).toBe('NRS 293.193(2)');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.citation.citation).toBe('NRS 293.177(1)');
    // Nothing is filed for the general election: the primary nominates (293.175(2), 293.260(4)).
    expect(
      rules.filingTracks({ office: GID, contest: { ...primary('2028-11-07'), kind: 'general' } }),
    ).toEqual([]);
  });

  it('the withdrawal deadline counts working days over the holidays it is given', () => {
    // A holiday on Monday 2028-03-20 pushes the seventh working day from the 28th to the 29th.
    const withHoliday = partRulesForTest('NV', nvSpecialDistrictsPart, (year) => ({
      state: 'NV',
      year,
      holidays:
        year === 2028
          ? [
              {
                date: '2028-03-20',
                name: 'test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://www.leg.state.nv.us/NRS/NRS-236.html',
                  quote: 'test',
                  validFrom: '2022-01-01',
                  validTo: null,
                },
              },
            ]
          : [],
    }));
    const [track] = withHoliday.filingTracks({ office: GID, contest: primary('2028-06-13') });
    expect(track?.withdrawalDeadline?.value).toBe('2028-03-29');
  });

  it('no closing hour without a source', () => {
    for (const year of [2022, 2024, 2026]) {
      for (const contest of rules.contests({ office: GID, year })) {
        for (const track of rules.filingTracks({ office: GID, contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote).toContain('5 p.m.');
          }
        }
      }
    }
  });

  it('conservation supervisors have no computed election', () => {
    // 548.285(2): a mass meeting or the general election, as each district holds it.
    for (const year of [2024, 2026, 2028]) {
      expect(rules.contests({ office: CONSERVATION, year })).toEqual([]);
    }
  });

  it('the canvass is completed by the tenth day after the election', () => {
    const certified = rules.certificationDate({
      office: GID,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(certified?.value).toBe('2026-11-13');
    expect(certified?.citation.citation).toBe('NRS 293.387(1)');
    expect(
      rules.certificationDate({ office: CONSERVATION, contest: primary('2026-06-09') }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    for (const on of ['2024-01-08', '2026-01-05']) {
      for (const officeTypeId of nvSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'NV');
            }).not.toThrow();
            expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
              ['check_eligibility', null],
              ['choose_ballot_line', null],
              ['collect_signatures', 'petition_due'],
              ['prepare_declaration', 'closes_on'],
              ['pay_filing_fee', 'closes_on'],
              ['file_paperwork', 'closes_on'],
              ['confirm_on_ballot', null],
            ]);
            const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
            expect(declaration?.note?.ruleCitation).toBe(
              'NRS 293.177(1)(b); NRS 293.256; NRS 293.2565(1)',
            );
          }
        }
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    expect(rules.runPlan('fire-district-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('special-district-other', null, '2021-06-01')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's computed first 2028 window for Nevada, and any 2028 date.
    expect(JSON.stringify(NV_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-/);
  });
});
