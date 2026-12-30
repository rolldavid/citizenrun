import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WV_MUNICIPAL_FIXTURES } from '../../__fixtures__/wv/municipal/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput, SuiteProblem } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WV_MUNI_CHARLESTON_GENERAL,
  WV_MUNI_LOCAL_DATE,
  WV_MUNI_LOCAL_FILING,
  WV_MUNI_MORGANTOWN,
  WV_MUNI_MORGANTOWN_FILING,
  WV_MUNI_RUN_PLAN_FROM,
  WV_MUNI_RUN_PLAN_TYPES,
  morgantownFilingPeriod,
  wvMunicipalFilingPeriod,
  wvMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('WV', wvMunicipalPart);

const suite: StateSuiteInput = {
  state: 'WV',
  rules,
  fixtures: WV_MUNICIPAL_FIXTURES,
  // No (track set, track) pair is exercised: the track set gives no track (rule 7).
  declaredRules: [],
  officialHosts: ['code.wvlegislature.gov', 'sos.wv.gov'],
  // Whether a municipality's offices are partisan is its charter's or ordinance's choice (the
  // Secretary of State's Municipal Elections Guide, "Nomination of Candidates"); the fragment leaves
  // `partisan` not known.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'WV',
    templateKey: 'municipal-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: '54039',
    partisan: null,
    schedule: WV_MUNI_LOCAL_DATE,
    trackSet: WV_MUNI_LOCAL_FILING,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: 46482,
    derivedCycle: null,
    ...overrides,
  };
}

const MAYOR = office({});
const RECORDER = office({ templateKey: 'municipal-recorder', officeTypeId: 'city-officer' });
const COUNCIL = office({ templateKey: 'municipal-council', officeTypeId: 'city-council' });
const OFFICES = [MAYOR, RECORDER, COUNCIL];

describe('West Virginia municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    it('has no fixture, because no contest is computed', () => {
      expect(WV_MUNICIPAL_FIXTURES).toEqual([]);
    });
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
    expect(wvMunicipalPart.family).toBe('municipal');
    for (const id of [...wvMunicipalPart.schedules, ...wvMunicipalPart.trackSets]) {
      expect(id.startsWith('wv_muni_'), id).toBe(true);
    }
    // That each id is named by an entry of the fragment is the expansion test's case.
  });

  it('municipal offices have no computed election except Charleston quadrennial November elections', () => {
    // Each municipality sets its election day with its county commission, concurrent with a
    // statewide primary or general election (8-5-5(a), 3-1-31(a)), or by its charter until the
    // charter conforms (8-5-5(b)): no contest in any year for generic municipalities (D-330).
    for (const target of OFFICES) {
      for (let year = 2022; year <= 2032; year += 1) {
        expect(
          rules.contests({ office: target, year }),
          `${target.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
    // Charleston holds quadrennial municipal elections concurrently with the November general
    // election (2018, 2022, 2026, 2030) under Charleston City Charter § 35.
    const charlestonMayor = office({
      templateKey: 'charleston-mayor',
      schedule: WV_MUNI_CHARLESTON_GENERAL,
      partisan: true,
      termYears: 4,
    });
    expect(
      rules.contests({ office: charlestonMayor, year: 2026 }).map((c) => [c.date, c.kind]),
    ).toEqual([['2026-11-03', 'general']]);
    expect(
      rules.contests({ office: charlestonMayor, year: 2030 }).map((c) => [c.date, c.kind]),
    ).toEqual([['2030-11-05', 'general']]);
    expect(rules.contests({ office: charlestonMayor, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: charlestonMayor, year: 2028 })).toEqual([]);
  });

  it('computes Morgantown odd wards on 27 April 2027 with petitions opening 4 January and closing 8 February', () => {
    expect(morgantownFilingPeriod(2027)).toEqual({ opens: '2027-01-04', closes: '2027-02-08' });
    for (const ward of [1, 3, 5, 7]) {
      const wardOffice = office({
        templateKey: 'morgantown-council-ward',
        officeTypeId: 'city-council',
        districtKey: `ward:census:225856:ward-${String(ward)}`,
        schedule: WV_MUNI_MORGANTOWN,
        trackSet: WV_MUNI_MORGANTOWN_FILING,
        partisan: false,
      });
      const contests2027 = rules.contests({ office: wardOffice, year: 2027 });
      expect(contests2027.map((c) => [c.date, c.kind, c.electsOutright])).toEqual([
        ['2027-04-27', 'general', true],
      ]);
      expect(rules.contests({ office: wardOffice, year: 2029 })).toEqual([]);
      const tracks = rules.filingTracks({
        office: wardOffice,
        contest: { date: '2027-04-27', kind: 'general', party: null },
      });
      expect(tracks).toHaveLength(1);
      expect(tracks[0]?.opensOn?.value).toBe('2027-01-04');
      expect(tracks[0]?.closesOn.value).toBe('2027-02-08');
      expect(tracks[0]?.petitionOpens?.value).toBe('2027-01-04');
      expect(tracks[0]?.petitionDue?.value).toBe('2027-02-08');
      expect(tracks[0]?.whereToFile?.value).toBe('Morgantown City Clerk');
    }
    for (const ward of [2, 4, 6]) {
      const wardOffice = office({
        templateKey: 'morgantown-council-ward',
        officeTypeId: 'city-council',
        districtKey: `ward:census:225856:ward-${String(ward)}`,
        schedule: WV_MUNI_MORGANTOWN,
        trackSet: WV_MUNI_MORGANTOWN_FILING,
        partisan: false,
      });
      expect(rules.contests({ office: wardOffice, year: 2027 })).toEqual([]);
      expect(
        rules.contests({ office: wardOffice, year: 2029 }).map((c) => [c.date, c.kind]),
      ).toEqual([['2029-04-24', 'general']]);
    }
  });

  it('computes the January general-law filing window for spring and June municipal elections', () => {
    expect(wvMunicipalFilingPeriod(2027)).toEqual({ opens: '2027-01-11', closes: '2027-01-30' });
    const springContests: readonly ContestRef[] = [
      { date: '2026-05-12', kind: 'primary', party: null },
      { date: '2027-05-11', kind: 'general', party: null },
      { date: '2027-06-01', kind: 'general', party: null },
      { date: '2027-06-08', kind: 'general', party: null },
    ];
    for (const target of OFFICES) {
      for (const contest of springContests) {
        const tracks = rules.filingTracks({ office: target, contest });
        const kinds = tracks.map((t) => t.track);
        expect(kinds).toEqual(['nonpartisan']);
        expect(new Set(kinds).size).toBe(kinds.length);
        const [track] = tracks;
        if (contest.date.startsWith('2027-')) {
          expect(track?.opensOn?.value).toBe('2027-01-11');
          expect(track?.closesOn.value).toBe('2027-01-30');
        }
        expect(track?.closesTime?.value).toBe('23:59');
        expect(track?.opensOn?.citation.citation).toBe('W. Va. Code § 3-5-7(c)');
        expect(track?.whereToFile?.value).toContain('check with your town recorder');
        expect(track?.whereToFile?.citation.citation).toBe('W. Va. Code § 8-5-6');
        const cert = rules.certificationDate({ office: target, contest });
        if (contest.kind === 'general') {
          expect(cert?.value).toBe(`${contest.date.slice(0, 4)}-07-01`);
          expect(cert?.citation.citation).toBe('W. Va. Code §§ 8-4-10, 8-5-9, 8-5-17, 3-6-9');
        } else {
          expect(cert).toBeNull();
        }
      }
      // Charter municipalities voting in March (Belington, Elkins), April (Logan), July (Kimball),
      // or November must NOT receive the May/June general-law January filing window.
      for (const nonMayJune of ['2026-11-03', '2027-03-02', '2027-04-06', '2027-07-13'] as const) {
        expect(
          rules.filingTracks({
            office: target,
            contest: { date: nonMayJune, kind: 'general', party: null },
          }),
          `${target.templateKey} ${nonMayJune}`,
        ).toEqual([]);
      }
      expect(
        rules.filingTracks({
          office: target,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
      expect(
        rules.certificationDate({
          office: target,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        })?.value,
      ).toBe('2027-07-01');
    }
  });

  it('unknown ids are refused', () => {
    const holidays = (year: number) => ({ state: 'WV', year, holidays: [] });
    expect(() =>
      wvMunicipalPart.contests(
        { office: office({ schedule: 'wv_muni_other' }), year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      wvMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'wv_muni_other' }),
          contest: { date: '2026-11-03', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [
      null,
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
    ];
    for (const type of WV_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-12-07');
        expect(plan, `${type} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'WV');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          // Every step keeps its generic anchor.
          expect(plan.steps.map((s) => s.anchor)).toEqual([
            null,
            null,
            'petition_due',
            'closes_on',
            'closes_on',
            'closes_on',
            null,
          ]);
        }
      }
    }
    // Before the quoted text was in force, and for a type the part does not answer: no plan.
    expect(WV_MUNI_RUN_PLAN_FROM).toBe('2014-06-06');
    expect(rules.runPlan('mayor', null, '2014-06-05')).toBeNull();
    expect(rules.runPlan('mayor', null, '2014-06-06')).not.toBeNull();
    expect(rules.runPlan('county-commission', null, '2026-12-07')).toBeNull();
  });

  it("a municipality's run plan quotes the residence rule and the general filing law", () => {
    const plan = rules.runPlan('city-council', 'nonpartisan', '2026-12-07');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: 'W. Va. Code § 8-5-7(c)',
      choose_ballot_line: null,
      collect_signatures: null,
      prepare_declaration: 'W. Va. Code § 3-5-7(c)',
      pay_filing_fee: null,
      file_paperwork: 'W. Va. Code § 8-5-6',
      confirm_on_ballot: null,
    });
    const declaration = plan?.steps.find((s) => s.id === 'prepare_declaration')?.note;
    expect(declaration?.quote).toContain('second Monday in January');
    expect(declaration?.sourceUrl).toBe('https://code.wvlegislature.gov/3-5-7/');
    const filing = plan?.steps.find((s) => s.id === 'file_paperwork')?.note;
    expect(filing?.quote).toContain('the filing of certificates of candidacy');
    expect(filing?.sourceUrl).toBe('https://code.wvlegislature.gov/8-5-6/');
    const eligibility = plan?.steps.find((s) => s.id === 'check_eligibility')?.note;
    expect(eligibility?.quote).toContain('must be residents of the municipality');
  });
});
