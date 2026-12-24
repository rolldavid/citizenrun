import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KS_MUNICIPAL_FIXTURES } from '../../__fixtures__/ks/municipal/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KS_MUNI_CITY,
  KS_MUNI_CITY_FILING,
  KS_MUNI_LOCAL_CYCLE,
  KS_MUNI_TOWNSHIP_CLERK,
  KS_MUNI_TOWNSHIP_FILING,
  KS_MUNI_TOWNSHIP_TRUSTEE,
  augustPrimaryDate,
  ksMunicipalPart,
  mondayBeforePrimary,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). Every
// published date of these fixtures that moved, moved over a weekend, so no case is left to the
// state test.
const rules = partRulesForTest('KS', ksMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ks.ks_muni_city_filing.nonpartisan',
    trackSet: KS_MUNI_CITY_FILING,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ks-2025-city-declaration-mayor',
      field: 'closesOn',
      unrolled: '2025-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_muni_township_filing.party_primary',
    trackSet: KS_MUNI_TOWNSHIP_FILING,
    track: 'party_primary',
    rolled: {
      caseId: 'ks-2024-township-party-trustee-democratic',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_muni_township_filing.independent',
    trackSet: KS_MUNI_TOWNSHIP_FILING,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The independent nomination petition is due the Monday preceding the August primary (K.S.A. 25-305(b)), the first Tuesday in August, so a Monday from July 31 to August 6, which no holiday reaches',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'KS',
  rules,
  fixtures: KS_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['finneycounty.org', 'sedgwickcounty.org', 'dgcoks.gov', 'salinecountyks.gov'],
  // Township officers are nominated at the party primary (K.S.A. 25-202); city offices are
  // nonpartisan.
  partisanOfficeTypes: ['township-board', 'township-officer'],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'KS',
    templateKey: 'third-class-city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '20055',
    partisan: false,
    schedule: KS_MUNI_CITY,
    trackSet: KS_MUNI_CITY_FILING,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const TRUSTEE = office({
  templateKey: 'township-trustee',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  partisan: true,
  schedule: KS_MUNI_TOWNSHIP_TRUSTEE,
  trackSet: KS_MUNI_TOWNSHIP_FILING,
  termYears: 4,
});
const CLERK = office({
  templateKey: 'township-clerk',
  officeTypeId: 'township-officer',
  jurisdictionKind: 'township',
  partisan: true,
  schedule: KS_MUNI_TOWNSHIP_CLERK,
  trackSet: KS_MUNI_TOWNSHIP_FILING,
  termYears: 4,
});
const UNIFIED = office({
  templateKey: 'kansas-city-mayor',
  officeTypeId: 'mayor',
  schedule: KS_MUNI_LOCAL_CYCLE,
  termYears: null,
});

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  return tracksOf(target, contest).find((t) => t.track === kind);
}

describe('Kansas municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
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
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/ks.municipal.test.ts (this package reads no file).
    expect(ksMunicipalPart.family).toBe('municipal');
    for (const id of [...ksMunicipalPart.schedules, ...ksMunicipalPart.trackSets]) {
      expect(id.startsWith('ks_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = KS_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    const primary2025: ContestRef = { date: '2025-08-05', kind: 'primary', party: null };
    expect(tracksOf(COUNCIL, primary2025).map((t) => t.track)).toEqual(['nonpartisan']);
    // No paper is filed for the general: write-in candidates for a city of the second or third
    // class file no affidavit (K.S.A. 25-305(h)).
    expect(tracksOf(COUNCIL, { date: '2025-11-04', kind: 'general', party: null })).toEqual([]);
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    expect(tracksOf(TRUSTEE, general2024).map((t) => t.track)).toEqual(['independent']);
    const primary2024: ContestRef = { date: '2024-08-06', kind: 'primary', party: 'republican' };
    expect(tracksOf(TRUSTEE, primary2024).map((t) => t.track)).toEqual(['party_primary']);
  });

  it('run plans pass the shared check', () => {
    expect(ksMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'city-officer',
      'township-board',
      'township-officer',
    ]);
    const kindsOf: Readonly<Record<string, readonly TrackKind[]>> = {
      mayor: ['nonpartisan'],
      'city-council': ['nonpartisan'],
      'city-officer': ['nonpartisan'],
      'township-board': ['party_primary', 'independent'],
      'township-officer': ['party_primary', 'independent'],
    };
    for (const type of ksMunicipalPart.runPlanOfficeTypes) {
      for (const kind of kindsOf[type] ?? []) {
        const t = ksMunicipalPart.runPlan(type, kind, '2026-01-05');
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t === null) continue;
        assertRunPlanTemplate(t, 'KS');
        expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    }
    expect(ksMunicipalPart.runPlan('city-council', 'party_primary', '2026-01-05')).toBeNull();
    expect(ksMunicipalPart.runPlan('township-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(ksMunicipalPart.runPlan('city-council', null, '2026-01-05')).toBeNull();
    expect(ksMunicipalPart.runPlan('county-clerk', 'party_primary', '2026-01-05')).toBeNull();
  });

  it('run plan for a nonpartisan local filer', () => {
    const t = ksMunicipalPart.runPlan('city-council', 'nonpartisan', '2025-03-01');
    expect(t?.state).toBe('KS');
    expect(t?.validFrom).toBe('2019-04-25');
    if (t !== null) assertRunPlanTemplate(t, 'KS');
  });

  it('local offices are elected in odd years', () => {
    // K.S.A. 25-21a01(a): the first Tuesday in August and the Tuesday succeeding the first Monday
    // in November of odd-numbered years.
    expect(contestsOf(COUNCIL, 2025)).toEqual([
      ['2025-08-05', 'primary', null],
      ['2025-11-04', 'general', null],
    ]);
    expect(contestsOf(COUNCIL, 2026)).toEqual([]);
    expect(contestsOf(COUNCIL, 2027)).toEqual([
      ['2027-08-03', 'primary', null],
      ['2027-11-02', 'general', null],
    ]);
    // Before the act, city elections were in the spring: no fall contest is given for them.
    expect(contestsOf(COUNCIL, 2015)).toEqual([]);
  });

  it('township officers are elected every fourth year by office', () => {
    // K.S.A. 25-1601: the trustee and treasurer in 1992 and every fourth year, the clerk in 1994
    // and every fourth year; each nominated at the party primary of the first Tuesday in August.
    expect(contestsOf(TRUSTEE, 2028)).toEqual([
      ['2028-08-01', 'primary', 'democratic'],
      ['2028-08-01', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(contestsOf(TRUSTEE, 2026)).toEqual([]);
    expect(contestsOf(CLERK, 2026)).toEqual([
      ['2026-08-04', 'primary', 'democratic'],
      ['2026-08-04', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contestsOf(CLERK, 2028)).toEqual([]);
    expect(contestsOf(CLERK, 2025)).toEqual([]);
  });

  it('a weekend June 1 moves as the statute says', () => {
    // June 1, 2024 was a Saturday and June 1, 2025 a Sunday: K.S.A. 25-205(a) and 25-21a03(b) move
    // the noon deadline to the next day that is not a Saturday, Sunday or holiday.
    const township = trackOf(
      TRUSTEE,
      { date: '2024-08-06', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([township?.closesOn.value, township?.closesTime?.value]).toEqual([
      '2024-06-03',
      '12:00',
    ]);
    const city = trackOf(
      COUNCIL,
      { date: '2025-08-05', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect([city?.closesOn.value, city?.closesTime?.value]).toEqual(['2025-06-02', '12:00']);
    // June 1, 2026 is a Monday: no move.
    const clerk = trackOf(
      CLERK,
      { date: '2026-08-04', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(clerk?.closesOn.value).toBe('2026-06-01');
  });

  it('no closing hour without a source', () => {
    const tracks = [
      ...tracksOf(COUNCIL, { date: '2025-08-05', kind: 'primary', party: null }),
      ...tracksOf(TRUSTEE, { date: '2024-08-06', kind: 'primary', party: 'republican' }),
      ...tracksOf(TRUSTEE, { date: '2024-11-05', kind: 'general', party: null }),
    ];
    expect(tracks.length).toBe(3);
    for (const t of tracks) {
      expect(t.closesTime?.value).toBe('12:00');
      expect(t.closesTime?.citation.quote).toMatch(/12 noon|12:00 noon/);
    }
  });

  it('fees, petitions and where to file', () => {
    const city = trackOf(
      COUNCIL,
      { date: '2025-08-05', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect(city?.fee?.value).toEqual({ kind: 'fixed', cents: 2000 });
    expect(city?.fee?.citation.citation).toBe('K.S.A. 25-21a01(f)');
    expect(city?.whereToFile?.value).toBe('the county election officer');
    const party = trackOf(
      CLERK,
      { date: '2026-08-04', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 100 });
    expect(party?.whereToFile?.citation.citation).toBe('K.S.A. 25-208');
    const independent = trackOf(
      CLERK,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect(independent?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
    expect(independent?.signatures?.citation.citation).toBe('K.S.A. 25-303(e)');
    // Before L. 2023, ch. 79 the same text was subsection (d), cited to its 2020 print.
    const before = trackOf(
      CLERK,
      { date: '2022-11-08', kind: 'general', party: null },
      'independent',
    );
    expect(before?.signatures?.citation.citation).toBe('K.S.A. 25-303(d)');
    expect(before?.closesOn.citation.sourceUrl).toContain('li_2020');
  });

  it('the independent petition is due the Monday before the primary', () => {
    expect(augustPrimaryDate(2026)).toBe('2026-08-04');
    expect(mondayBeforePrimary(2026)).toBe('2026-08-03');
    expect(mondayBeforePrimary(2024)).toBe('2024-08-05');
    expect(mondayBeforePrimary(2022)).toBe('2022-08-01');
  });

  it("a unified government's years are its plan's", () => {
    for (const year of [2025, 2026, 2027]) {
      expect(contestsOf(UNIFIED, year)).toEqual([]);
    }
  });

  it('no computed date in a fixture', () => {
    // Every date the fixtures hold: none in 2027 or 2028 (D-380).
    const text = JSON.stringify(KS_MUNICIPAL_FIXTURES);
    expect(text.match(/202[78]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });

  it('certification has no fixed day', () => {
    expect(
      rules.certificationDate({
        office: COUNCIL,
        contest: { date: '2025-11-04', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});
