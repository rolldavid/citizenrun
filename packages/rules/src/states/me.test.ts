// Maine's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (4 M.R.S. 1051), and the state brief's cases through the composed
// module. Every expected date is written by hand from the cited sections and the published
// candidate's guides, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CUMBERLAND_OFFICES } from '../__fixtures__/me/counties/offices.ts';
import { ME_FIXTURES } from '../__fixtures__/me/index.ts';
import { evaluateSignatures } from '../evaluate.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { meRules } from './me.ts';
import { meCountiesPart } from './me/counties.ts';
import { meCourtsPart } from './me/courts.ts';
import { meHolidays } from './me/holidays.ts';
import { meMunicipalPart } from './me/municipal.ts';
import { mePartyPart } from './me/party.ts';
import { meSchoolsPart } from './me/schools.ts';
import { meSpecialDistrictsPart } from './me/special-districts.ts';
import { meStatewidePart } from './me/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  meStatewidePart,
  meCountiesPart,
  meMunicipalPart,
  meSchoolsPart,
  meSpecialDistrictsPart,
  meCourtsPart,
  mePartyPart,
] as const;

/** 21-A M.R.S. 6 moves a last day on a Sunday or a legal holiday to the next business day. */
function rolled(trackSet: string, track: TrackKind, caseId: string, unrolled: string) {
  return {
    id: `me.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { caseId, field: 'closesOn', unrolled, direction: 'next_business_day' },
  } as const satisfies RuleDeclaration;
}

const WRITE_IN =
  "21-A M.R.S. 722-A: the 60th day (to 25 June 2023) before a Tuesday election is a Friday, 9 to 15 April or 3 to 9 September; the 70th day (from 26 June 2023) is a Tuesday, 30 March to 5 April or 24 to 30 August. No legal holiday of 4 M.R.S. 1051 falls on those days: Patriot's Day and Labor Day are Mondays, and no other holiday is in those ranges";

function writeInNeverRolls(trackSet: string): RuleDeclaration {
  return {
    id: `me.${trackSet}.write_in`,
    trackSet,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN },
  };
}

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: 15 March 2026 a Sunday (filed 16 March); 1 June 2024 a Saturday (filed 3 June).
  rolled('me_nomination', 'party_primary', 'me-statewide-2026-primary-state-house', '2026-03-15'),
  rolled('me_nomination', 'independent', 'me-statewide-2024-general-state-house', '2024-06-01'),
  writeInNeverRolls('me_nomination'),
  // Counties.
  rolled('me_county_partisan', 'party_primary', 'me-2026-primary-sheriff', '2026-03-15'),
  rolled('me_county_partisan', 'independent', 'me-2024-general-sheriff', '2024-06-01'),
  writeInNeverRolls('me_county_partisan'),
  rolled(
    'me_county_nonpartisan',
    'nonpartisan',
    'me-2024-general-somerset-commissioner',
    '2024-06-01',
  ),
  writeInNeverRolls('me_county_nonpartisan'),
  // Courts (judges of probate).
  rolled('me_court_probate', 'party_primary', 'me-2026-primary-cumberland', '2026-03-15'),
  rolled('me_court_probate', 'independent', 'me-2024-general-york', '2024-06-01'),
  rolled('me_court_probate', 'nonpartisan', 'me-2024-general-somerset', '2024-06-01'),
  writeInNeverRolls('me_court_probate'),
];

runStateRulesSuite({
  state: 'ME',
  rules: meRules,
  fixtures: ME_FIXTURES,
  declaredRules,
  // The Legislature's statute host, its law library (which keeps the Secretary of State's
  // candidate's guides) and the Secretary of State's host.
  officialHosts: ['legislature.maine.gov', 'lldc.mainelegislature.org', 'maine.gov'],
  // Nominated at the party primaries or by a non-party petition (21-A M.R.S. 331(1)); Somerset
  // County's officers are non-partisan by its charter and carry no party type of their own.
  partisanOfficeTypes: [
    'governor',
    'us-senate',
    'us-house',
    'state-senate',
    'state-house',
    ...new Set(CUMBERLAND_OFFICES.map((office) => office.officeTypeId)),
    'trial-judge',
  ],
  partyPrimaryExempt: false,
});

function stateOffice(officeTypeId: string): OfficeRef {
  return {
    state: 'ME',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: 'me_primary_general',
    trackSet: 'me_nomination',
    staggerGroup: null,
    termYears: officeTypeId === 'governor' ? 4 : 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = stateOffice('state-house');
const GOVERNOR = stateOffice('governor');
const SELECT_BOARD: OfficeRef = {
  ...stateOffice('township-board'),
  templateKey: 'town-select-board',
  jurisdictionKind: 'township',
  partisan: null,
  schedule: 'me_muni_local_date',
  trackSet: 'me_muni_local_filing',
  termYears: 1,
};

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function track(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = meRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

describe('Maine composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(meRules.state).toBe('ME');
    expect(meRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(meRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(meRules.holidays(2026)).toEqual(meHolidays(2026));
  });

  it("the state's holidays move none of the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a day where the
    // federal list and 4 M.R.S. 1051 agree, so each case gives the same tracks through the composed
    // module as through its own part alone on the federal list.
    await eachZone(() => {
      let checked = 0;
      for (const fixture of ME_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('ME', fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [
              t.track,
              t.opensOn?.value,
              t.closesOn.value,
              t.petitionDue?.value ?? null,
            ]);
          expect(
            dates(meRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              partRulesForTest('ME', part).filingTracks({ office, contest: fixtureCase.contest }),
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
      for (const fixture of ME_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = meRules
            .filingTracks({
              office: fixtureOffice('ME', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const office = fixtureOffice('ME', contest.office, contest.id);
          for (const out of meRules.contests({ office, year: contest.year })) {
            const kinds = meRules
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

  it('the 2026 party petition deadline', async () => {
    await eachZone(() => {
      // The 2026 guide: "on or before 5 p.m. on March 16, 2026" (15 March was a Sunday).
      const party = track(HOUSE, primary('2026-06-09'), 'party_primary');
      expect([party.closesOn.value, party.closesTime?.value]).toEqual(['2026-03-16', '17:00']);
      // 21-A M.R.S. 335(5)(G): 25 to 40 signers for a State Representative.
      expect(party.signatures?.value).toEqual({ kind: 'range', min: 25, max: 40 });
    });
  });

  it('the 2026 non-party petition deadline', async () => {
    await eachZone(() => {
      // 21-A M.R.S. 354(8-A): 1 June 2026, a Monday; to the registrar by 25 May, Memorial Day,
      // so the next business day, 26 May.
      const independent = track(HOUSE, general('2026-11-03'), 'independent');
      expect([independent.closesOn.value, independent.petitionDue?.value]).toEqual([
        '2026-06-01',
        '2026-05-26',
      ]);
      // 2024: 1 June a Saturday, filed Monday 3 June.
      expect(track(HOUSE, general('2024-11-05'), 'independent').closesOn.value).toBe('2024-06-03');
    });
  });

  it('write-in declarations are a track', async () => {
    await eachZone(() => {
      // The 70th day before 3 November 2026 is Tuesday 25 August.
      const writeIn = track(HOUSE, general('2026-11-03'), 'write_in');
      expect(writeIn.closesOn.value).toBe('2026-08-25');
      expect(writeIn.closesOn.citation.citation).toBe('21-A M.R.S. § 722-A(1)');
      expect(writeIn.closesOn.citation.quote.length).toBeGreaterThan(0);
    });
  });

  it('the signature range is a range', async () => {
    await eachZone(() => {
      // 21-A M.R.S. 335(5) and 354(5): 2,000 to 2,500 and 4,000 to 5,000 for Governor.
      const party = track(GOVERNOR, primary('2026-06-09'), 'party_primary');
      const independent = track(GOVERNOR, general('2026-11-03'), 'independent');
      expect([party.signatures?.value, independent.signatures?.value]).toEqual([
        { kind: 'range', min: 2000, max: 2500 },
        { kind: 'range', min: 4000, max: 5000 },
      ]);
      expect(
        [party, independent].map(
          (t) => t.signatures && evaluateSignatures(t.signatures.value, { office: GOVERNOR }),
        ),
      ).toEqual([2000, 4000]);
    });
  });

  it('town offices have no computed election', async () => {
    await eachZone(() => {
      // 30-A M.R.S. 2528(3)(A): each town designates its own election day.
      for (const year of [2025, 2026, 2027, 2028]) {
        expect(meRules.contests({ office: SELECT_BOARD, year }), String(year)).toEqual([]);
      }
      expect(
        meRules.filingTracks({ office: SELECT_BOARD, contest: general('2026-11-03') }),
      ).toEqual([]);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = meRules.holidays(2026).holidays;
      // 4 M.R.S. 1051 names eleven days besides Thanksgiving, which it leaves to designation.
      expect(holidays.length).toBe(11);
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('ME', part, meHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = meRules.runPlan(officeTypeId, kind, '2026-03-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-03-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'ME');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
      expect(meRules.runPlan('school-board', 'nonpartisan', '2026-03-01')).toBeNull();
    });
  });

  it('run plan for a party filer and for a non-party filer', () => {
    for (const kind of ['party_primary', 'independent'] as const) {
      const plan = meRules.runPlan('state-house', kind, '2026-03-01');
      if (plan === null) {
        throw new Error(`no ${kind} run plan for state-house`);
      }
      assertRunPlanTemplate(plan, 'ME');
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['register_committee', null],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
    }
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2027 or later date is a published Maine date yet.
    for (const fixture of ME_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(
        /20(2[7-9]|[3-9]\d)-\d\d-\d\d/,
      );
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('ME', {
        templateKey: 'fixture-commissioner-district-1',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        countyGeoid: '23005',
        partisan: true,
        schedule: 'me_county_commission',
        trackSet: 'me_county_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(meRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(meRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of meRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('ME', {
        templateKey: 'york-commissioner-district-1',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        countyGeoid: '23031',
        partisan: true,
        schedule: 'me_county_commission',
        trackSet: 'me_county_partisan',
        termYears: 4,
      });
      const years = [2024, 2026, 2028, 2030];
      expect(generalYears(meRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(meRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(meRules, cited, years),
        );
      }
    });
  });
});

describe('result-derived cycles in the other uncited branches (D-942)', () => {
  it('a county office with no cited years is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('ME', {
        templateKey: 'fixture-register-of-probate',
        officeTypeId: 'county-row-other',
        jurisdictionKind: 'county',
        countyGeoid: '23005',
        partisan: true,
        schedule: 'me_county_term',
        trackSet: 'me_county_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2024, 4));
      expect(generalYears(meRules, office, [2026, 2028])).toEqual([]);
      expect(generalYears(meRules, derived, [2026, 2028])).toEqual([2028]);
    });
  });
});
