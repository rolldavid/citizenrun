// New Mexico's statewide family part, run alone on the state's holidays (D-950). Every expected date
// is worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NM_STATEWIDE_FIXTURES } from '../../__fixtures__/nm/statewide/index.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SENATOR,
  STATE_TREASURER,
  US_REPRESENTATIVE,
} from '../../__fixtures__/nm/statewide/offices.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { nmHolidays } from './holidays.ts';
import { NM_STATEWIDE_RUN_PLAN_TYPES, nmStatewidePart } from './statewide.ts';

const rules = partRulesForTest('NM', nmStatewidePart, nmHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise.
 *
 * NMSA 1978, § 1-1-22 moves an actual deadline off a weekend or state-recognized holiday unless it
 * is expressed as a day of the week. The party filing days are the first Tuesday in February (1 to
 * 7 February) and the second Tuesday of March (8 to 14 March) (1-8-26); the primary write-in day
 * is the third Tuesday in March (15 to 21 March) (1-8-36.1(C)). The independent and general
 * write-in day is the twenty-third day after the primary (1-8-52(A), 1-8-66(A)): the primary falls
 * on 2 to 8 June, a Tuesday, so the day is a Thursday from 25 June to 1 July. No holiday of 12-5-2
 * (New Year's day, the third Mondays of January and February, the last Monday of May, 4 July, the
 * first Monday of September, the second Monday of October, 11 November, the fourth Thursday of
 * November, 25 December, or a Monday after one of them on a Sunday) falls in any of these ranges.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nm.nm_partisan.party_primary',
    trackSet: 'nm_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The filing day is the first Tuesday in February (1 to 7 February) or the second Tuesday of March (8 to 14 March) under 1-8-26; no 12-5-2 holiday falls in either range, and 1-1-22 leaves a deadline expressed as a day of the week where it falls.',
    },
  },
  {
    id: 'nm.nm_partisan.write_in',
    trackSet: 'nm_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The primary write-in day is the third Tuesday in March (15 to 21 March) and the general one the twenty-third day after the primary, a Thursday from 25 June to 1 July; no 12-5-2 holiday falls in either range.',
    },
  },
  {
    id: 'nm.nm_partisan.independent',
    trackSet: 'nm_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The twenty-third day after the primary (2 to 8 June) is a Thursday from 25 June to 1 July, and no 12-5-2 holiday falls in that range.',
    },
  },
];

runStateRulesSuite({
  state: 'NM',
  rules,
  fixtures: NM_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nm.gov', 'santafecountynm.gov', 'berncoclerk.gov', 'nmonesource.com'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'oil-gas-land-commission',
    'state-senate',
    'state-house',
  ],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'NM',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const house = office(REPRESENTATIVE);
const senator = office(SENATOR);
const governor = office(GOVERNOR);
const lieutenant = office(LIEUTENANT_GOVERNOR);
const treasurer = office(STATE_TREASURER);
const usHouse = office(US_REPRESENTATIVE);
const trustee = office({
  templateKey: 'pera-board-state-coverage-plan-members',
  officeTypeId: 'pension-board',
  schedule: 'nm_pension_board',
  trackSet: 'nm_pension_trustee',
  partisan: null,
});

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function tracksOf(of: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: of, contest });
}

function only(of: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(of, contest).filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [one] = found;
  if (one === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return one;
}

function years(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('NM statewide part', () => {
  // The fragment names each id: pipeline/stages/pilots/nm.statewide.test.ts checks it.
  it('ids carry the family prefix', () => {
    const own = [...nmStatewidePart.schedules, ...nmStatewidePart.trackSets];
    for (const id of own) {
      expect(id.startsWith('nm_'), id).toBe(true);
      // Another family's prefix would collide at registration.
      expect(id, id).not.toMatch(/^nm_(county|muni|school|district|court|party)_/);
    }
    expect(new Set(own).size).toBe(own.length);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of NM_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = tracksOf(office(fixtureCase.office), fixtureCase.contest).map(
            (t) => t.track,
          );
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('the 2026 primary windows', async () => {
    await eachZone(() => {
      // 1-8-26(B): the second Tuesday of March 2026 is 10 March; 1-8-36.1(C): the third Tuesday, 17 March.
      const contest = primary('2026-06-02', 'democratic');
      const party = only(house, contest, 'party_primary');
      expect([
        party.opensOn?.value,
        party.closesOn.value,
        party.closesTime?.value,
        party.petitionDue?.value,
      ]).toEqual(['2026-03-10', '2026-03-10', '17:00', '2026-03-10']);
      expect(party.closesOn.citation.citation).toBe('NMSA 1978, § 1-8-26(B)');
      expect(party.whereToFile?.citation.citation).toBe('NMSA 1978, § 1-1-5.9(C)');
      const writeIn = only(house, contest, 'write_in');
      expect([writeIn.closesOn.value, writeIn.closesTime?.value]).toEqual(['2026-03-17', '17:00']);
      expect(writeIn.closesOn.citation.citation).toBe('NMSA 1978, § 1-8-36.1(C)');
      // 1-8-26(A): the first Tuesday in February 2026 is 3 February, filed with the Secretary of State.
      const statewide = only(governor, contest, 'party_primary');
      expect([statewide.closesOn.value, statewide.whereToFile?.value]).toEqual([
        '2026-02-03',
        'Secretary of State',
      ]);
      expect(statewide.closesOn.citation.citation).toBe('NMSA 1978, § 1-8-26(A)');
      // 2028: the first Tuesday in February is 1 February; the second Tuesday of March 14 March.
      expect(
        only(usHouse, primary('2028-06-06', 'republican'), 'party_primary').closesOn.value,
      ).toBe('2028-02-01');
      expect(
        only(senator, primary('2028-06-06', 'republican'), 'party_primary').closesOn.value,
      ).toBe('2028-03-14');
    });
  });

  it('the general election filing day is the twenty-third day after the primary', async () => {
    await eachZone(() => {
      // 2028: the primary is Tuesday 6 June (the first Monday is 5 June); 23 days after is Thursday 29 June.
      const t = only(house, general('2028-11-07'), 'independent');
      expect([
        t.opensOn?.value,
        t.closesOn.value,
        t.closesTime?.value,
        t.petitionDue?.value,
      ]).toEqual(['2028-06-29', '2028-06-29', '17:00', '2028-06-29']);
      expect(only(governor, general('2030-11-05'), 'write_in').closesOn.value).toBe('2030-06-27');
      // Before 16 June 2023 the general write-in text is the 2021 Election Handbook's.
      expect(only(house, general('2022-11-08'), 'write_in').closesOn.citation.sourceUrl).toBe(
        'https://www.sos.nm.gov/wp-content/uploads/2021/10/NM-Election-Handbook-SOS.pdf',
      );
    });
  });

  it('signature percentages evaluate to null', async () => {
    await eachZone(() => {
      const t = only(governor, primary('2026-06-02', 'republican'), 'party_primary');
      expect(t.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 2,
        base: 'last_governor',
      });
      expect(t.signatures?.citation.citation).toBe('NMSA 1978, § 1-8-33(B)');
      expect(t.fee?.value).toEqual({ kind: 'none' });
      expect(t.fee?.citation.quote).toContain('do not pay a filing fee');
      if (t.signatures !== null) {
        expect(evaluateSignatures(t.signatures.value, { office: governor })).toBeNull();
      }
      const legislative = only(house, primary('2026-06-02', 'republican'), 'party_primary');
      expect(legislative.fee?.value).toEqual({ kind: 'none' });
      expect(legislative.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 3,
        base: 'last_governor',
      });
      const indep = only(treasurer, general('2026-11-03'), 'independent');
      expect(indep.fee?.value).toEqual({ kind: 'none' });
      expect([indep.signatures?.value, indep.signatures?.citation.citation]).toEqual([
        { kind: 'percent_of_votes', percent: 2, base: 'last_governor' },
        'NMSA 1978, § 1-8-51(C)',
      ]);
      expect(t.withdrawalDeadline?.value).toBe('2026-04-07');
      expect(t.withdrawalDeadline?.citation.citation).toBe('NMSA 1978, § 1-8-44');
      expect(indep.withdrawalDeadline?.value).toBe('2026-08-25');
      expect(indep.withdrawalDeadline?.citation.citation).toBe('NMSA 1978, § 1-10-6(D)');
      const genWriteIn = only(treasurer, general('2026-11-03'), 'write_in');
      expect(genWriteIn.petitionDue?.value).toBe('2026-06-25');
      expect(genWriteIn.fee?.value).toEqual({ kind: 'none' });
      expect(genWriteIn.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_governor',
      });
      expect(genWriteIn.withdrawalDeadline?.value).toBe('2026-08-25');
      const primWriteIn = only(governor, primary('2026-06-02', 'republican'), 'write_in');
      expect(primWriteIn.withdrawalDeadline?.value).toBe('2026-04-07');
      // The 2023 text is the one read: no signature rule before it.
      expect(
        only(house, primary('2020-06-02', 'democratic'), 'party_primary').signatures,
      ).toBeNull();
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      expect(years(governor, 2020, 2031)).toEqual([2022, 2026, 2030]);
      expect(years(lieutenant, 2020, 2031)).toEqual([2022, 2026, 2030]);
      expect(years(senator, 2020, 2031)).toEqual([2020, 2024, 2028]);
      expect(years(house, 2020, 2027)).toEqual([2020, 2022, 2024, 2026]);
      // The first Tuesday after the first Monday in June (1-8-11); the Libertarian party to 2025.
      expect(
        rules.contests({ office: governor, year: 2022 }).map((c) => [c.date, c.kind, c.party]),
      ).toEqual([
        ['2022-06-07', 'primary', 'democratic'],
        ['2022-06-07', 'primary', 'libertarian'],
        ['2022-06-07', 'primary', 'republican'],
        ['2022-11-08', 'general', null],
      ]);
      expect(rules.contests({ office: governor, year: 2030 }).map((c) => c.party)).toEqual([
        'democratic',
        'republican',
        null,
      ]);
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      // 10-11-130(C): elections are conducted according to rules the retirement board adopts.
      expect(years(trustee, 2020, 2040)).toEqual([]);
      expect(tracksOf(trustee, general('2026-11-03'))).toEqual([]);
      expect(
        rules.certificationDate({ office: trustee, contest: general('2026-11-03') }),
      ).toBeNull();
    });
  });

  it('the state canvass is the third Tuesday after the election', () => {
    // 1-13-15(A): 3 November 2026 + 21 days is Tuesday 24 November; 2 June 2026 + 21 is 23 June.
    expect(
      rules.certificationDate({ office: governor, contest: general('2026-11-03') })?.value,
    ).toBe('2026-11-24');
    expect(
      rules.certificationDate({ office: house, contest: primary('2026-06-02', 'democratic') })
        ?.value,
    ).toBe('2026-06-23');
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of NM_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          for (const t of tracksOf(office(fixtureCase.office), fixtureCase.contest)) {
            if (t.closesTime !== null) {
              expect(t.closesTime.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
            }
          }
        }
      }
    });
  });

  it('no computed 2028 date in a fixture', () => {
    // The NM row of data/wave-dates.yaml: 2028-02-01, computed_from_statute (D-380). No fixture
    // holds any 2028 date.
    expect(JSON.stringify(NM_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('run plans pass the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'independent',
        'write_in',
        null,
      ];
      let checked = 0;
      for (const type of NM_STATEWIDE_RUN_PLAN_TYPES) {
        for (const track of tracks) {
          const plan = rules.runPlan(type, track, '2026-12-01');
          expect(plan, `${type} ${String(track)}`).not.toBeNull();
          if (plan === null) {
            continue;
          }
          assertRunPlanTemplate(plan, 'NM');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          checked += 1;
        }
      }
      expect(checked).toBe(NM_STATEWIDE_RUN_PLAN_TYPES.length * 4);
      // Before the last quoted text came into force, and for a type of another family: none.
      expect(rules.runPlan('state-house', 'party_primary', '2023-06-15')).toBeNull();
      expect(rules.runPlan('county-commission', 'party_primary', '2026-12-01')).toBeNull();
      expect(rules.runPlan('pension-board', null, '2026-12-01')).toBeNull();
    });
  });

  it('run plan for a party-primary filer', () => {
    // A statewide candidate files with the petition and goes to the convention; one not designated
    // may file again with more signatures (1-8-21(A)).
    const statewide = rules.runPlan('governor', 'party_primary', '2026-12-01');
    expect(statewide).not.toBeNull();
    if (statewide !== null) {
      assertRunPlanTemplate(statewide, 'NM');
      const signatures = statewide.steps.find((s) => s.id === 'collect_signatures');
      expect([signatures?.anchor, signatures?.note?.ruleCitation]).toEqual([
        'petition_due',
        'NMSA 1978, § 1-8-21(A)',
      ]);
      expect(signatures?.note?.quote).toContain(
        'Candidates who seek, but do not obtain, preprimary convention designation',
      );
    }
    const legislative = rules.runPlan('state-house', 'party_primary', '2026-12-01');
    expect(legislative).not.toBeNull();
    if (legislative !== null) {
      assertRunPlanTemplate(legislative, 'NM');
      expect(legislative.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
        'NMSA 1978, § 1-8-30(B)',
      );
    }
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('state-senate', 'independent', '2026-12-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'NM');
      expect(plan.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
        'NMSA 1978, § 1-8-48(A)',
      );
      expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
        'NMSA 1978, § 1-8-52(A)',
      );
    }
  });
});

describe('NM holidays', () => {
  it('lists the legal public holidays of 12-5-2 with the Sunday rule', () => {
    const days = (year: number) => nmHolidays(year).holidays.map((h) => h.date);
    // 2026: Independence day a Saturday (not moved); Indigenous Peoples' day 12 October.
    expect(days(2026)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-07-04',
      '2026-09-07',
      '2026-10-12',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // 2023: New Year's day a Sunday, kept on Monday 2 January too (12-5-3(A)).
    expect(days(2023).slice(0, 2)).toEqual(['2023-01-01', '2023-01-02']);
    expect(() => nmHolidays(2018)).toThrow(RangeError);
  });

  it('holidays carry citations', () => {
    for (const holiday of nmHolidays(2026).holidays) {
      expect(holiday.citation.citation, holiday.name).toMatch(/^NMSA 1978, § 12-5-(2|3\(A\))$/);
      expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(10);
    }
  });
});
