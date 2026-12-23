// Oregon's statewide family part, run alone on the state's holidays (D-950). Every expected date is
// worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OR_STATEWIDE_FIXTURES } from '../../__fixtures__/or/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LABOR_COMMISSIONER,
  SECRETARY_OF_STATE,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
  STATE_TREASURER,
} from '../../__fixtures__/or/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { orHolidays } from './holidays.ts';
import { OR_STATEWIDE_RUN_PLAN_TYPES, orPrimaryDay, orStatewidePart } from './statewide.ts';

const rules = partRulesForTest('OR', orStatewidePart, orHolidays);

/** ORS 260.034, operative January 1, 2026 (2024 Or. Laws ch. 9, § 23(4)). */
const INCUMBENT_STATUTE: Citation = {
  citation: 'ORS 260.034',
  sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors260.html',
  quote:
    'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  validFrom: '2026-01-01',
  validTo: null,
};

/**
 * The primary is the third Tuesday in May (May 15 to 21, ORS 254.056 (2)) and the general the
 * Tuesday from November 2 to 8. A declaration's window runs from the 250th day before the primary
 * (a Thursday, September 7 to 13 of the year before) to the 70th (a Tuesday, March 6 to 12), and an
 * incumbent's closes on the 77th (a Tuesday, February 27 to March 5). A certificate of nomination's
 * window runs from the 15th day after the primary (a Wednesday, May 30 to June 5) to the 70th day
 * before the general (a Tuesday, August 24 to 30), and an incumbent's closes on the 77th (a
 * Tuesday, August 17 to 23). The holidays of ORS 187.010 in those spans are none: Presidents Day is
 * a Monday, Memorial Day a Monday before May 31, Juneteenth June 19 and Labor Day a Monday, and a
 * Saturday holiday moves to a Friday. ORS 246.021 never moves those days.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'or.or_partisan.party_primary',
    trackSet: 'or_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 249.037(1): from the 250th day (a Thursday, September 7 to 13) to the 70th day (a Tuesday, March 6 to 12) before the third Tuesday in May; no holiday of ORS 187.010 falls on those days.',
    },
  },
  {
    id: 'or.or_partisan.independent',
    trackSet: 'or_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'ORS 249.722(1): from the 15th day after the primary (a Wednesday, May 30 to June 5) to the 70th day before the general (a Tuesday, August 24 to 30); no holiday of ORS 187.010 falls on those days.',
    },
  },
  {
    id: 'or.or_partisan.incumbent',
    trackSet: 'or_partisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 260.034: seven days before the 70th day, so the 77th day before the primary (a Tuesday, February 27 to March 5) or the general (a Tuesday, August 17 to 23); no holiday of ORS 187.010 falls on those days.',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: INCUMBENT_STATUTE,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 (2024 Or. Laws ch. 9, § 17b) became operative on January 1, 2026; its first contests are the 2026 primary and general, fixtured from the 2026 State Candidate Manual.',
    },
  },
  {
    id: 'or.or_nonpartisan.nonpartisan',
    trackSet: 'or_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 249.037(1): from the 250th day (a Thursday, September 7 to 13) to the 70th day (a Tuesday, March 6 to 12) before the third Tuesday in May; no holiday of ORS 187.010 falls on those days.',
    },
  },
  {
    id: 'or.or_nonpartisan.incumbent',
    trackSet: 'or_nonpartisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 260.034: the 77th day before the third Tuesday in May, a Tuesday from February 27 to March 5, after a window opened on a Thursday in September; no holiday of ORS 187.010 falls on those days.',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: INCUMBENT_STATUTE,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 (2024 Or. Laws ch. 9, § 17b) became operative on January 1, 2026; the Labor Commissioner is next elected in 2026, fixtured from the 2026 State Candidate Manual.',
    },
  },
];

const PARTISAN_TYPES = [
  'governor',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'OR',
    rules,
    fixtures: OR_STATEWIDE_FIXTURES,
    declaredRules,
    officialHosts: ['oregon.gov', 'oregonlegislature.gov'],
    // Every partisan office of this family is nominated at a major party's primary (ORS 254.056
    // (2)) and may be won by a minor-party or nonaffiliated candidate (249.705).
    partisanOfficeTypes: PARTISAN_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'OR',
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

const representative = office(STATE_REPRESENTATIVE);
const governor = office(GOVERNOR);
const commissioner = office(LABOR_COMMISSIONER);

const primary = (date: string, party: string | null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function dates(of: OfficeRef, year: number): string[] {
  return rules
    .contests({ office: of, year })
    .map((c) => `${c.date} ${c.kind} ${String(c.party)} ${String(c.electsOutright)}`);
}

function years(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

function track(of: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: of, contest }).filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  return found[0];
}

describe('OR statewide part', () => {
  it('the 2026 primary window', async () => {
    await eachZone(() => {
      // The manual: first day September 11, 2025; last day March 10, 2026 (March 3 for an elected
      // incumbent); withdrawal by March 13. Received by 5 p.m. (ORS 246.021 (1)); the fee $25
      // (249.056 (1)(d)); filed with the Secretary of State (249.035 (1)).
      const contest = primary('2026-05-19', 'republican');
      const party = track(representative, contest, 'party_primary');
      expect([
        party?.opensOn?.value,
        party?.closesOn.value,
        party?.closesTime?.value,
        party?.withdrawalDeadline?.value,
      ]).toEqual(['2025-09-11', '2026-03-10', '17:00', '2026-03-13']);
      expect(party?.closesOn.citation.citation).toBe('ORS 249.037(1)');
      expect(party?.closesTime?.citation.citation).toBe('ORS 246.021(1)');
      expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
      expect(party?.whereToFile?.value).toBe('the Secretary of State');
      const incumbent = track(representative, contest, 'incumbent');
      expect(incumbent?.closesOn.value).toBe('2026-03-03');
      expect(incumbent?.closesOn.citation.citation).toBe('ORS 260.034');
      // The 2026 general: certificates from June 3 to August 25 (August 18 for an incumbent).
      const certificate = track(representative, general('2026-11-03'), 'independent');
      expect([
        certificate?.opensOn?.value,
        certificate?.closesOn.value,
        certificate?.petitionDue?.value,
        certificate?.withdrawalDeadline?.value,
      ]).toEqual(['2026-06-03', '2026-08-25', '2026-08-25', '2026-08-28']);
      expect(certificate?.fee?.value).toEqual({ kind: 'none' });
      expect(track(representative, general('2026-11-03'), 'incumbent')?.closesOn.value).toBe(
        '2026-08-18',
      );
    });
  });

  it('no incumbent deadline before 2026', async () => {
    await eachZone(() => {
      // ORS 260.034 became operative on January 1, 2026: the 2024 contests have one track each.
      expect(
        rules
          .filingTracks({ office: representative, contest: primary('2024-05-21', 'democratic') })
          .map((t) => [t.track, t.closesOn.value]),
      ).toEqual([['party_primary', '2024-03-12']]);
      expect(
        rules
          .filingTracks({ office: representative, contest: general('2024-11-05') })
          .map((t) => [t.track, t.closesOn.value]),
      ).toEqual([['independent', '2024-08-27']]);
    });
  });

  it('the fees of ORS 249.056', () => {
    const contest = primary('2026-05-19', 'democratic');
    const feeOf = (of: OfficeRef, kind: TrackKind) =>
      rules.filingTracks({ office: of, contest }).find((t) => t.track === kind)?.fee?.value;
    expect(feeOf(governor, 'party_primary')).toEqual({ kind: 'fixed', cents: 10000 });
    expect(feeOf(office(STATE_SENATOR), 'party_primary')).toEqual({ kind: 'fixed', cents: 2500 });
    expect(feeOf(commissioner, 'nonpartisan')).toEqual({ kind: 'fixed', cents: 10000 });
    expect(
      feeOf(
        office({
          templateKey: 'us-senate',
          officeTypeId: 'us-senate',
          schedule: 'or_federal',
          trackSet: 'or_partisan',
        }),
        'party_primary',
      ),
    ).toEqual({ kind: 'fixed', cents: 15000 });
  });

  it('a majority at the primary can elect the Labor Commissioner', async () => {
    await eachZone(() => {
      // ORS 249.088 (1)(b): a nonpartisan candidate with a majority at the primary is elected; the
      // general is the second contest. 2026's primary is May 19, its general November 3.
      expect(dates(commissioner, 2026)).toEqual([
        '2026-05-19 primary null true',
        '2026-11-03 general null false',
      ]);
      expect(years(commissioner, 2018, 2031)).toEqual([2018, 2022, 2026, 2030]);
      // Candidates file for the primary only: no certificate of nomination at the general.
      expect(rules.filingTracks({ office: commissioner, contest: general('2026-11-03') })).toEqual(
        [],
      );
      const nonpartisan = track(commissioner, primary('2026-05-19', null), 'nonpartisan');
      expect(nonpartisan?.closesOn.value).toBe('2026-03-10');
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // 254.056: the third Tuesday in May (May 19, 2026) with the two major parties' primaries,
      // and the general of November 3.
      expect(dates(representative, 2026)).toEqual([
        '2026-05-19 primary democratic false',
        '2026-05-19 primary republican false',
        '2026-11-03 general null false',
      ]);
      expect(dates(representative, 2027)).toEqual([]);
      // No official page read names the 2024 primary's major parties: the general alone.
      expect(dates(office(STATE_SENATOR), 2024)).toEqual(['2024-11-05 general null false']);
      // The Governor in 2022 and every four years; the other executives in 2024 and every four.
      expect(years(governor, 2018, 2031)).toEqual([2018, 2022, 2026, 2030]);
      for (const executive of [SECRETARY_OF_STATE, STATE_TREASURER, ATTORNEY_GENERAL]) {
        expect(years(office(executive), 2018, 2031)).toEqual([2020, 2024, 2028]);
      }
      expect(orPrimaryDay(2028)).toBe('2028-05-16');
      expect(years(office(STATE_SENATOR), 2022, 2028)).toEqual([2022, 2024, 2026, 2028]);
      expect(() => rules.contests({ office: governor, year: 2017 })).toThrow(RangeError);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixtureCase of OR_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    });
  });

  it('no closing hour without a source', () => {
    for (const fixtureCase of OR_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
      for (const out of rules.filingTracks({
        office: office(fixtureCase.office),
        contest: fixtureCase.contest,
      })) {
        // The hour is ORS 246.021 (1)'s "not later than 5 p.m.".
        expect(out.closesTime?.value, fixtureCase.id).toBe('17:00');
        expect(out.closesTime?.citation.quote).toContain('not later than 5 p.m.');
      }
    }
  });

  it('results are certified by the 37th day', () => {
    // 254.555 (1): June 25, 2026 after the primary and December 10, 2026 after the general, as the
    // 2026 calendar gives them; the Governor's general returns go to the Legislative Assembly.
    expect(
      rules.certificationDate({
        office: representative,
        contest: primary('2026-05-19', 'democratic'),
      })?.value,
    ).toBe('2026-06-25');
    expect(
      rules.certificationDate({ office: representative, contest: general('2026-11-03') })?.value,
    ).toBe('2026-12-10');
    expect(
      rules.certificationDate({ office: governor, contest: general('2026-11-03') }),
    ).toBeNull();
    expect(
      rules.certificationDate({ office: representative, contest: general('2018-11-06') }),
    ).toBe(null);
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = orHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('ORS 187.010(1)');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // July 4, 2026 is a Saturday: the preceding Friday (187.010 (2)).
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // Juneteenth from 2022 (2021 Or. Laws ch. 201, effective September 25, 2021).
      expect(orHolidays(2021).holidays.map((h) => h.name)).not.toContain('Juneteenth');
      expect(orHolidays(2022).holidays.map((h) => h.date)).toContain('2022-06-20');
      // New Year's Day 2028 is a Saturday: Friday December 31, 2027.
      expect(orHolidays(2027).holidays.map((h) => h.date)).toContain('2027-12-31');
      expect(() => orHolidays(2015)).toThrow(RangeError);
    });
  });

  it('run plans for a party-primary filer, an independent filer and a nonpartisan filer', () => {
    const expected = [
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', 'closes_on', ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ];
    const calls: [string, TrackKind][] = [
      ['state-house', 'party_primary'],
      ['state-house', 'independent'],
      ['labor-commissioner', 'nonpartisan'],
    ];
    for (const [type, kind] of calls) {
      const plan = rules.runPlan(type, kind, '2026-02-01');
      expect(plan, `${type} ${kind}`).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'OR');
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(expected);
        expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
          'ORS 260.039(6)',
        );
      }
    }
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'nonpartisan',
      'independent',
      'write_in',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of OR_STATEWIDE_RUN_PLAN_TYPES) {
      for (const kind of tracks) {
        const plan = rules.runPlan(officeTypeId, kind, '2026-02-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'OR');
          }).not.toThrow();
        }
      }
    }
    // Six partisan types with party_primary, independent, incumbent and no track; the Labor
    // Commissioner with nonpartisan, incumbent and no track.
    expect(checked).toBe(6 * 4 + 3);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'nonpartisan', '2026-02-01')).toBeNull();
    expect(rules.runPlan('labor-commissioner', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2017-12-31')).toBeNull();
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is asserted where the fragment is read:
    // `pipeline/stages/pilots/or.statewide.test.ts` (this package reads no file).
    expect([...orStatewidePart.schedules, ...orStatewidePart.trackSets]).toEqual([
      'or_governor',
      'or_executive',
      'or_labor_commissioner',
      'or_legislature',
      'or_federal',
      'or_partisan',
      'or_nonpartisan',
    ]);
    for (const id of [...orStatewidePart.schedules, ...orStatewidePart.trackSets]) {
      expect(id).toMatch(/^or_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^or_(county|muni|school|district|court|party)_/);
    }
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(OR_STATEWIDE_FIXTURES);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
