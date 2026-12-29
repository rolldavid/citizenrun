import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  IA_MUNICIPAL_EARLIER_FIXTURES,
  IA_MUNICIPAL_FIXTURES,
} from '../../__fixtures__/ia/municipal/index.ts';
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
  IA_MUNI_PETITION,
  IA_MUNI_REGULAR,
  IA_MUNI_TOWNSHIP,
  IA_MUNI_TOWNSHIP_PETITION,
  iaMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('IA', iaMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_muni_petition.nonpartisan',
    trackSet: IA_MUNI_PETITION,
    track: 'nonpartisan',
    // The regular city election is a Tuesday from November 2 to 8. Seventy-one days before it is a
    // Monday from August 23 to 29, and forty-seven days before it a Thursday from September 15 to
    // 21. Labor Day, the only holiday of those weeks, is a Monday from September 1 to 7.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Iowa Code 376.4(1)(a) opens the window 71 days and closes it 47 days before a Tuesday from November 2 to 8: a Monday from August 23 to 29 and a Thursday from September 15 to 21, days no holiday can take',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IA',
  rules,
  fixtures: IA_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: [
    'legis.iowa.gov',
    'sos.iowa.gov',
    'johnsoncountyiowa.gov',
    'poweshiekcounty.iowa.gov',
    'storycountyiowa.gov',
  ],
  // City ballots carry no party designation (376.5).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'IA',
    templateKey: 'city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: IA_MUNI_REGULAR,
    trackSet: IA_MUNI_PETITION,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const DSM_MAYOR = office({
  templateKey: 'des-moines-mayor',
  officeTypeId: 'mayor',
  countyGeoid: '19153',
  termYears: null,
});

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('Iowa municipal family', () => {
  // City offices are elected only in odd-numbered years (376.1): the 2024 and 2026 cycles are the
  // even-year elections of other families, so the cycles check is the state test's.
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
    it('the 2021 calendar matches', async () => {
      // Its roll walk would read the 2020 holiday list, which the federal list lacks; the dates
      // themselves need no holiday (the declared never-roll arithmetic covers them).
      const earlier: StateSuiteInput = { ...suite, fixtures: IA_MUNICIPAL_EARLIER_FIXTURES };
      await eachZone(() => {
        for (const check of [
          checkMatchesCalendar,
          checkCitesStatute,
          checkValidFrom,
          checkOfficialSource,
        ]) {
          expect(check(earlier)).toEqual([]);
        }
      });
      expect(
        IA_MUNICIPAL_EARLIER_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date)),
      ).toEqual(['2021-11-02', '2021-11-02']);
    });
  });

  it('ids carry the family prefix', () => {
    const ids = [...iaMunicipalPart.schedules, ...iaMunicipalPart.trackSets];
    expect(ids).toEqual([
      'ia_muni_regular',
      'ia_muni_township',
      'ia_muni_petition',
      'ia_muni_township_petition',
    ]);
    // Each is named by an entry of data/templates/ia/municipal.yaml: the family's expansion test
    // (pipeline/stages/pilots/ia.municipal.test.ts) checks it, as this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('ia_muni_'), id).toBe(true);
    }
    expect(iaMunicipalPart.family).toBe('municipal');
  });

  it('elected townships vote at the even-year general election with a ten-signature petition', () => {
    const township = office({
      templateKey: 'township-trustees',
      officeTypeId: 'township-board',
      jurisdictionKind: 'township',
      schedule: IA_MUNI_TOWNSHIP,
      trackSet: IA_MUNI_TOWNSHIP_PETITION,
      termYears: 4,
    });
    expect(contestsOf(township, 2025)).toEqual([]);
    expect(contestsOf(township, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(township, 2027)).toEqual([]);
    expect(contestsOf(township, 2028)).toEqual([['2028-11-07', 'general', null]]);
    const [t] = rules.filingTracks({ office: township, contest: general('2026-11-03') });
    expect([
      t?.track,
      t?.opensOn?.value,
      t?.closesOn.value,
      t?.closesTime?.value,
      t?.withdrawalDeadline?.value,
      t?.signatures?.value,
      t?.whereToFile?.value,
    ]).toEqual([
      'nonpartisan',
      '2026-03-02',
      '2026-06-02',
      '17:00',
      '2026-08-21',
      { kind: 'fixed', count: 10 },
      'the county auditor, the county commissioner of elections',
    ]);
    expect(rules.filingTracks({ office: township, contest: general('2024-11-05') })).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of [...IA_MUNICIPAL_EARLIER_FIXTURES, ...IA_MUNICIPAL_FIXTURES]) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('no write-in, party-primary or independent track', () => {
    // 376.5: no party designation; 376.11: write-in votes are counted with no filing before.
    const seen = new Set<TrackKind>();
    for (const year of [2021, 2023, 2025, 2027, 2029]) {
      for (const contest of rules.contests({ office: COUNCIL, year })) {
        for (const t of rules.filingTracks({ office: COUNCIL, contest })) {
          seen.add(t.track);
        }
      }
    }
    expect([...seen]).toEqual(['nonpartisan']);
  });

  it('run plans pass the shared check', () => {
    expect(iaMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of iaMunicipalPart.runPlanOfficeTypes) {
      const t = iaMunicipalPart.runPlan(type, 'nonpartisan', '2026-12-01');
      expect(t, type).not.toBeNull();
      if (t === null) {
        continue;
      }
      assertRunPlanTemplate(t, 'IA');
      expect(t.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'closes_on', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(t.steps[2]?.note?.ruleCitation).toBe('Iowa Code § 376.4(2)(b)');
      expect(iaMunicipalPart.runPlan(type, 'party_primary', '2026-12-01')).toBeNull();
      expect(iaMunicipalPart.runPlan(type, 'nonpartisan', '2016-06-30')).toBeNull();
    }
    expect(iaMunicipalPart.runPlan('township-officer', 'nonpartisan', '2026-12-01')).toBeNull();
  });

  it('city and school offices share the odd-year election', () => {
    // 376.1(1): the first Tuesday after the first Monday in November of each odd-numbered year.
    expect(contestsOf(COUNCIL, 2025)).toEqual([['2025-11-04', 'general', null]]);
    expect(contestsOf(COUNCIL, 2026)).toEqual([]);
    expect(contestsOf(DSM_MAYOR, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(contestsOf(DSM_MAYOR, 2028)).toEqual([]);
    expect(contestsOf(COUNCIL, 2029)).toEqual([['2029-11-06', 'general', null]]);
  });

  it('the petition window, its hour, its signatures and where to file', () => {
    const [t] = rules.filingTracks({ office: COUNCIL, contest: general('2029-11-06') });
    // 71 days before 6 November 2029 is Monday 27 August; 47 days before is Thursday 20
    // September; 42 days before is Tuesday 25 September (44.9(6)).
    expect([
      t?.opensOn?.value,
      t?.closesOn.value,
      t?.closesTime?.value,
      t?.withdrawalDeadline?.value,
      t?.signatures?.value,
      t?.whereToFile?.value,
      t?.fee?.value,
    ]).toEqual([
      '2029-08-27',
      '2029-09-20',
      '17:00',
      '2029-09-25',
      { kind: 'percent_of_votes', percent: 2, base: 'last_same_office' },
      'the county commissioner of elections',
      { kind: 'none' },
    ]);
    expect(t?.closesOn.citation.citation).toBe('Iowa Code § 376.4(1)(a)');
    expect(t?.withdrawalDeadline?.citation.citation).toBe('Iowa Code §§ 376.4(7), 44.9(6)');
  });

  it('anchors current city filing in the commissioner acceptance duty and flags the primary exception', () => {
    const [prior] = rules.filingTracks({ office: COUNCIL, contest: general('2025-11-04') });
    const [current] = rules.filingTracks({ office: COUNCIL, contest: general('2027-11-02') });
    expect(prior?.whereToFile?.citation.citation).toBe('Iowa Code § 376.4(1)(a)');
    expect(current?.whereToFile?.citation.validFrom).toBe('2026-07-01');
    expect(current?.whereToFile?.citation.quote).toContain(
      'The county commissioner shall review each petition',
    );
    expect(current?.whereToFile?.citation.quote).toContain('shall accept the petition for filing');
    for (const type of ['city-council', 'mayor']) {
      const plan = (day: string) => iaMunicipalPart.runPlan(type, 'nonpartisan', day);
      const changed = plan('2026-07-01');
      if (!changed) throw Error('Missing current plan');
      assertRunPlanTemplate(changed, 'IA');
      expect(changed.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
        'greatest taxable base',
      );
      expect(changed.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote).toContain(
        'may be required to hold a primary election',
      );
      expect(plan('2026-06-30')?.steps.find((s) => s.id === 'file_paperwork')?.note).toBeNull();
    }
  });

  it('cites the verified fee independently of the vote-dependent petition', () => {
    for (const office of [COUNCIL, DSM_MAYOR]) {
      const [current] = rules.filingTracks({ office, contest: general('2027-11-02') });
      expect(current?.fee).toMatchObject({
        value: { kind: 'none' },
        citation: {
          sourceUrl: 'https://sos.iowa.gov/iowans/candidate-faq',
          validFrom: '2026-12-20',
        },
      });
      expect(current?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 2,
        base: 'last_same_office',
      });
      expect(current?.signatures?.citation.quote).toContain('not less than ten persons');
      expect(current?.alternatives).toEqual([]);
      expect(rules.filingTracks({ office, contest: general('2025-11-04') })[0]?.fee).toBeNull();
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of [...IA_MUNICIPAL_EARLIER_FIXTURES, ...IA_MUNICIPAL_FIXTURES]) {
      for (const fixtureCase of fixture.cases) {
        for (const t of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          expect(t.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('a contest other than the regular election takes no papers', () => {
    // A runoff or a primary is held only in a city whose ordinance chose it (376.6, 376.9).
    expect(
      rules.filingTracks({
        office: COUNCIL,
        contest: { date: '2025-12-02', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: COUNCIL,
        contest: { date: '2025-10-07', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('municipal certification follows the second Tuesday canvass rule from 1 July 2025', () => {
    const cert = rules.certificationDate({ office: COUNCIL, contest: general('2025-11-04') });
    expect(cert?.value).toBe('2025-11-18');
    expect(cert?.citation.citation).toContain('50.24');
    // Text before the 2025 Acts ch. 122 amendment was not read, so 2023 stays null.
    expect(rules.certificationDate({ office: COUNCIL, contest: general('2023-11-07') })).toBeNull();
  });

  it('holidays come from the federal list in the family test', () => {
    const dates = rules.holidays(2025).holidays.map((h) => h.date);
    expect(dates).toContain('2025-09-01');
  });
});
