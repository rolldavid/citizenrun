// Hawaii's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (HRS § 8-1), and the state brief's cases through the composed module.
// Every expected date is written by hand from the cited sections, the charters and the Office of
// Elections' published Candidate's Manuals, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { HONOLULU_PROSECUTOR, MAUI_MAYOR } from '../__fixtures__/hi/counties/offices.ts';
import { HI_FIXTURES, HI_STATEWIDE_FIXTURES } from '../__fixtures__/hi/index.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { hiRules } from './hi.ts';
import { hiCountiesPart } from './hi/counties.ts';
import { hiCourtsPart } from './hi/courts.ts';
import { hiHolidays } from './hi/holidays.ts';
import { hiMunicipalPart } from './hi/municipal.ts';
import { hiPartyPart } from './hi/party.ts';
import { hiSchoolsPart } from './hi/schools.ts';
import { hiSpecialDistrictsPart } from './hi/special-districts.ts';
import { hiStatewidePart } from './hi/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  hiStatewidePart,
  hiCountiesPart,
  hiMunicipalPart,
  hiSchoolsPart,
  hiSpecialDistrictsPart,
  hiCourtsPart,
  hiPartyPart,
] as const;

const NEVER_ROLLS_NOMINATION =
  'The nomination paper is due on the first Tuesday in June, 1 to 7 June. No state holiday of HRS § 8-1 can fall on those days: Memorial Day is the last Monday in May (25 to 31 May) and King Kamehameha I Day, 11 June, is observed on 10 to 12 June; no other holiday is in late May or June, and a Tuesday is never a weekend day';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: the nomination paper's first Tuesday in June never meets a holiday or a weekend.
  {
    id: 'hi.hi_partisan.party_primary',
    trackSet: 'hi_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_NOMINATION },
  },
  {
    id: 'hi.hi_partisan.independent',
    trackSet: 'hi_partisan',
    track: 'independent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_NOMINATION },
  },
  {
    id: 'hi.hi_nonpartisan.nonpartisan',
    trackSet: 'hi_nonpartisan',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_NOMINATION },
  },
  // Counties and the City and County of Honolulu: the papers are issued from the first working
  // day of February (HRS § 12-2.5); 1 February 2026 was a Sunday, and the 2026 manual opens them
  // on Monday, 2 February.
  {
    id: 'hi.hi_county_nonpartisan.nonpartisan',
    trackSet: 'hi_county_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      caseId: 'hi-2026-primary-hawaii-county-council',
      field: 'opensOn',
      unrolled: '2026-02-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'hi.hi_muni_nonpartisan.nonpartisan',
    trackSet: 'hi_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      caseId: 'hi-2026-muni-nomination-council-ii',
      field: 'opensOn',
      unrolled: '2026-02-01',
      direction: 'next_business_day',
    },
  },
];

describe('every family’s fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'HI',
    rules: hiRules,
    fixtures: HI_FIXTURES,
    declaredRules,
    // The Office of Elections, the Legislative Reference Bureau (the Constitution), the
    // Legislature's statute host and the City and County of Honolulu.
    officialHosts: ['elections.hawaii.gov', 'lrb.hawaii.gov', 'capitol.hawaii.gov', 'honolulu.gov'],
    // Nominated at the party primaries or by a nonpartisan candidate's nomination paper (HRS
    // § 12-41); every county, city and trustee office is nonpartisan.
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
    ],
    partyPrimaryExempt: false,
  });
});

function stateOffice(officeTypeId: string, over: Partial<OfficeRef> = {}): OfficeRef {
  return {
    state: 'HI',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: 'hi_primary_general',
    trackSet: 'hi_partisan',
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...over,
  };
}

const HOUSE = stateOffice('state-house', { termYears: 2 });
const TRUSTEE = stateOffice('statewide-executive-other', {
  templateKey: 'oha-trustee-oahu-resident',
  partisan: false,
  schedule: 'hi_oha',
  trackSet: 'hi_nonpartisan',
});
const PENSION = stateOffice('pension-board', {
  templateKey: 'ers-member-trustee',
  partisan: null,
  schedule: 'hi_pension_board',
  trackSet: 'hi_pension_board',
});
const COUNCIL_II: OfficeRef = {
  ...stateOffice('city-council'),
  templateKey: 'honolulu-council-district-ii',
  jurisdictionKind: 'city',
  countyGeoid: '15003',
  partisan: false,
  schedule: 'hi_muni_council_even',
  trackSet: 'hi_muni_nonpartisan',
  termYears: 4,
};

const listed = (office: OfficeRef, year: number) =>
  hiRules
    .contests({ office, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

function track(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = hiRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

describe('Hawaii composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(hiRules.state).toBe('HI');
    expect(hiRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(hiRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(hiRules.holidays(2026)).toEqual(hiHolidays(2026));
  });

  it("the state's holidays move none of the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a day where the
    // federal list and HRS § 8-1 agree, so each case gives the same tracks through the composed
    // module as through its own part alone on the federal list.
    await eachZone(() => {
      let checked = 0;
      for (const fixture of HI_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('HI', fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [
              t.track,
              t.opensOn?.value ?? null,
              t.closesOn.value,
              t.closesTime?.value ?? null,
            ]);
          expect(
            dates(hiRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              partRulesForTest('HI', part).filingTracks({ office, contest: fixtureCase.contest }),
            ),
          );
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of HI_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = hiRules
            .filingTracks({
              office: fixtureOffice('HI', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const office = fixtureOffice('HI', contest.office, contest.id);
          for (const out of hiRules.contests({ office, year: contest.year })) {
            const kinds = hiRules
              .filingTracks({
                office,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
          }
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('the August primary', async () => {
    await eachZone(() => {
      // HRS § 12-2: the second Saturday of August (10 August 2024, 8 August 2026), one primary per
      // party the year's manual lists, and the general on the Tuesday after the first Monday of
      // November (Haw. Const. art. II, § 8).
      expect(listed(HOUSE, 2024)).toEqual([
        '2024-08-10 primary democratic',
        '2024-08-10 primary libertarian',
        '2024-08-10 primary republican',
        '2024-11-05 general',
      ]);
      expect(listed(HOUSE, 2026)).toEqual([
        '2026-08-08 primary democratic',
        '2026-08-08 primary libertarian',
        '2026-08-08 primary republican',
        '2026-11-03 general',
      ]);
    });
  });

  it('a county primary can elect', async () => {
    await eachZone(() => {
      // Revised Charter of Honolulu § 13-116(2)(c): a candidate with a majority at the first
      // special election (held with the primary) is elected; council district II in 2026.
      const contests = hiRules.contests({ office: COUNCIL_II, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        ['2026-08-08', 'primary', null, true],
        ['2026-11-03', 'general', null, false],
      ]);
      const [primary] = contests;
      expect(primary?.dateCitation.citation.length).toBeGreaterThan(0);
      // Maui's charter states no such rule: a plain nonpartisan primary and general.
      const maui = fixtureOffice('HI', MAUI_MAYOR, 'maui-mayor');
      expect(
        hiRules.contests({ office: maui, year: 2026 }).map((c) => [c.kind, c.electsOutright]),
      ).toEqual([
        ['primary', false],
        ['general', false],
      ]);
    });
  });

  it('trustees run nonpartisan', async () => {
    await eachZone(() => {
      // HRS § 13D-4, as the 2026 manual states it: a nonpartisan primary that elects a candidate
      // with a majority, and the general; the nomination paper is the one track, on the primary.
      const contests = hiRules.contests({ office: TRUSTEE, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        ['2026-08-08', 'primary', null, true],
        ['2026-11-03', 'general', null, false],
      ]);
      const paper = track(
        TRUSTEE,
        { date: '2026-08-08', kind: 'primary', party: null },
        'nonpartisan',
      );
      expect([paper.closesOn.value, paper.closesTime?.value]).toEqual(['2026-06-02', '16:30']);
      expect(paper.closesOn.citation.quote.length).toBeGreaterThan(0);
      expect(
        hiRules.filingTracks({
          office: TRUSTEE,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('an unaffiliated filer for a partisan office', async () => {
    await eachZone(() => {
      // HRS § 12-41(b): a nonpartisan candidate for a partisan office files the same paper by the
      // same day and reaches the general through the primary's nonpartisan ballot.
      const general2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const independent = track(HOUSE, general2026, 'independent');
      const fixtureCase = HI_STATEWIDE_FIXTURES.flatMap((f) => f.cases).find(
        (c) => c.id === 'hi-statewide-2026-general-state-house',
      );
      const [expected] = fixtureCase?.expect ?? [];
      expect(expected?.track).toBe('independent');
      expect([independent.closesOn.value, independent.closesTime?.value]).toEqual([
        expected?.closesOn,
        expected?.closesTime,
      ]);
      expect(independent.closesOn.citation.citation.length).toBeGreaterThan(0);
      expect(hiRules.filingTracks({ office: HOUSE, contest: general2026 })).toHaveLength(1);
    });
  });

  it('the nomination deadline hour', async () => {
    await eachZone(() => {
      // Every 2026 primary case of the fixtures: 4:30 p.m., as each case states it.
      const cases = HI_FIXTURES.flatMap((f) => f.cases).filter(
        (c) => c.contest.kind === 'primary' && c.contest.date.startsWith('2026-'),
      );
      expect(cases.length).toBeGreaterThan(5);
      for (const fixtureCase of cases) {
        const office = fixtureOffice('HI', fixtureCase.office, fixtureCase.id);
        for (const expected of fixtureCase.expect) {
          const out = hiRules
            .filingTracks({ office, contest: fixtureCase.contest })
            .find((t) => t.track === expected.track);
          expect(out?.closesTime?.value, fixtureCase.id).toBe('16:30');
          expect(out?.closesTime?.citation.quote.length, fixtureCase.id).toBeGreaterThan(0);
        }
      }
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = hiRules.holidays(2026).holidays;
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
      // The state's own days (HRS § 8-1): Prince Jonah Kuhio Kalanianaole Day (26 March), King
      // Kamehameha I Day (11 June) and Statehood Day (the third Friday in August, 21 August 2026).
      const dates = holidays.map((h) => h.date);
      for (const date of ['2026-03-26', '2026-06-11', '2026-08-21']) {
        expect(dates, date).toContain(date);
      }
    });
  });

  it('pension trustees have no contest', () => {
    // The Employees' Retirement System's board holds its member trustees' elections.
    for (const year of [2024, 2026, 2028]) {
      expect(hiRules.contests({ office: PENSION, year }), String(year)).toEqual([]);
    }
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('HI', part, hiHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = hiRules.runPlan(officeTypeId, kind, '2026-03-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-03-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'HI');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(10);
      expect(hiRules.runPlan('school-board', 'nonpartisan', '2026-03-01')).toBeNull();
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = hiRules.runPlan('state-house', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no party_primary run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'HI');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
  });

  it('run plan for a nonpartisan county filer', () => {
    const plan = hiRules.runPlan('county-commission', 'nonpartisan', '2026-03-01');
    if (plan === null) {
      throw new Error('no nonpartisan run plan for county-commission');
    }
    assertRunPlanTemplate(plan, 'HI');
    // The signatures are on the nomination paper filed by the deadline (HRS § 12-6(a)), so
    // collect_signatures is anchored on closes_on with that note; the committee registration
    // (HRS § 11-321(d)) follows the declaration.
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'closes_on', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toMatch(
      /12-6/,
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml has no Hawaii row, and no 2028 date is published yet: no
    // fixture's contest or case is dated after 2026.
    for (const fixture of HI_FIXTURES) {
      for (const contest of fixture.contests) {
        expect(contest.year, contest.id).toBeLessThanOrEqual(2026);
        for (const out of contest.expect) {
          expect(out.date < '2027-01-01', contest.id).toBe(true);
        }
      }
      for (const fixtureCase of fixture.cases) {
        expect(fixtureCase.contest.date < '2027-01-01', fixtureCase.id).toBe(true);
      }
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a cited cycle wins over a derived one', async () => {
    await eachZone(() => {
      // Every Hawaii office's years are cited (the Constitution, the charters, the manuals), so a
      // derived cycle never changes them.
      const years = [2024, 2026, 2028, 2030];
      for (const office of [
        HOUSE,
        TRUSTEE,
        COUNCIL_II,
        fixtureOffice('HI', MAUI_MAYOR, 'maui-mayor'),
        fixtureOffice('HI', HONOLULU_PROSECUTOR, 'honolulu-prosecutor'),
      ]) {
        expect(generalYears(hiRules, office, years).length, office.templateKey).toBeGreaterThan(0);
        for (const cycle of PROBE_CYCLES) {
          expect(
            contestsByYear(hiRules, withDerivedCycle(office, cycle), years),
            office.templateKey,
          ).toEqual(contestsByYear(hiRules, office, years));
        }
      }
    });
  });
});
