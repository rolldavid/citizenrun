// South Dakota's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (SDCL 1-5-1), and the state brief's cases through the composed
// module. Every expected date is written by hand from the cited sections and the Secretary of
// State's published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SHERIFF } from '../__fixtures__/sd/counties/offices.ts';
import { CIRCUIT_SECOND, SUPREME_DISTRICT_2 } from '../__fixtures__/sd/courts/offices.ts';
import { SD_FIXTURES } from '../__fixtures__/sd/index.ts';
import { ATTORNEY_GENERAL, GOVERNOR } from '../__fixtures__/sd/statewide/offices.ts';
import { evaluateSignatures } from '../evaluate.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { sdRules } from './sd.ts';
import { sdCountiesPart } from './sd/counties.ts';
import {
  SD_COURT_CIRCUIT,
  SD_COURT_RETENTION,
  SD_COURT_SUPREME_RETENTION,
  sdCourtsPart,
} from './sd/courts.ts';
import { sdHolidays } from './sd/holidays.ts';
import { sdMunicipalPart } from './sd/municipal.ts';
import { sdPartyPart } from './sd/party.ts';
import { sdSchoolsPart } from './sd/schools.ts';
import { sdSpecialDistrictsPart } from './sd/special-districts.ts';
import { sdStatewidePart } from './sd/statewide.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  sdStatewidePart,
  sdCountiesPart,
  sdMunicipalPart,
  sdSchoolsPart,
  sdSpecialDistrictsPart,
  sdCourtsPart,
  sdPartyPart,
] as const;

function neverRolls(
  trackSet: string,
  track: TrackKind,
  fields: readonly ('closesOn' | 'petitionDue')[],
  reason: string,
): RuleDeclaration {
  return {
    id: `sd.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields: [...fields], reason },
  };
}

const MARCH =
  'SDCL 12-6-4 closes the petition on the last Tuesday of March (25 to 31 March) before SL 2026, ch 35 and on the third Tuesday of March (15 to 21 March) after it; no legal holiday of SDCL 1-5-1 falls in March';
const APRIL =
  'SDCL 12-7-1 closes the certificate on the last Tuesday of April (24 to 30 April); no legal holiday of SDCL 1-5-1 falls in April';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  neverRolls('sd_partisan', 'party_primary', ['closesOn'], MARCH),
  neverRolls('sd_partisan', 'independent', ['closesOn'], APRIL),
  neverRolls('sd_convention', 'independent', ['closesOn'], APRIL),
  // Counties.
  neverRolls('sd_county_partisan', 'party_primary', ['closesOn', 'petitionDue'], MARCH),
  neverRolls('sd_county_partisan', 'independent', ['closesOn', 'petitionDue'], APRIL),
  // Municipal.
  neverRolls(
    'sd_muni_nonpartisan',
    'nonpartisan',
    ['closesOn'],
    'Petitions close on the last Friday of February or the last Tuesday of March (to 2025), the Tuesday seventy days before a Tuesday election (first half of 2026), or the third Tuesday of March or August (from July 2026); no South Dakota holiday falls on a Friday in late February or on a Tuesday in March or August',
  ),
  // Special districts: 38-8-39 names the day, which no section moves.
  {
    id: 'sd.sd_district_conservation.nonpartisan',
    trackSet: 'sd_district_conservation',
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
  // Courts.
  neverRolls(
    'sd_court_retention',
    'incumbent',
    ['closesOn'],
    'ARSD 5:02:06:03.02 fixes the request on the first Tuesday in August, 1 to 7 August; no legal holiday of SDCL 1-5-1 falls on a Tuesday in those days',
  ),
  // Party.
  neverRolls(
    'sd_party_precinct_committee',
    'party_primary',
    ['closesOn'],
    'SDCL 12-5-4 closes the statement on the last Tuesday in March, always one of 25 to 31 March; no legal holiday of SDCL 1-5-1 falls on a day from 25 to 31 March',
  ),
  neverRolls('sd_party_convention_delegate', 'party_primary', ['closesOn', 'petitionDue'], MARCH),
];

runStateRulesSuite({
  state: 'SD',
  rules: sdRules,
  fixtures: SD_FIXTURES,
  declaredRules,
  // The Legislature's statute host, the Secretary of State's host, the City of Sioux Falls's host
  // and the Unified Judicial System's host.
  officialHosts: [
    'sdsos.gov',
    'sdlegislature.gov',
    'siouxfalls.gov',
    'sd.gov',
    'www.scstatehouse.gov',
  ],
  // Nominated at the party primaries or by an independent certificate (SDCL 12-6-4, 12-7-1). The
  // convention offices (12-5-21) keep their independent cases and declared rule only
  // (PIPE-rules-fixtures rule 2).
  partisanOfficeTypes: [
    'governor',
    'state-senate',
    'state-house',
    'county-commission',
    'sheriff',
    'county-clerk',
    'county-treasurer',
    'district-attorney',
    'county-row-other',
  ],
  partyPrimaryExempt: false,
});

const governor = fixtureOffice('SD', GOVERNOR, 'hand');
const attorneyGeneral = fixtureOffice('SD', ATTORNEY_GENERAL, 'hand');
const sheriff = fixtureOffice('SD', SHERIFF, 'hand');

function localOffice(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'SD',
    templateKey: 'township-clerk',
    officeTypeId: 'township-officer',
    jurisdictionKind: 'township',
    countyGeoid: null,
    partisan: null,
    schedule: 'sd_muni_township_meeting',
    trackSet: 'sd_muni_meeting',
    staggerGroup: null,
    termYears: 1,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const TOWNSHIP_CLERK = localOffice({});
const SCHOOL_BOARD = localOffice({
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  partisan: false,
  schedule: 'sd_school_board',
  trackSet: 'sd_school_nonpartisan',
  termYears: null,
});

const primary = (date: string, party = 'republican'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function track(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = sdRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SD_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('SD', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: sdRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('SD', contest.office, contest.id);
      for (const found of sdRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: sdRules
            .filingTracks({
              office,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('South Dakota composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(sdRules.state).toBe('SD');
    expect(sdRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(sdRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(sdRules.holidays(2026)).toEqual(sdHolidays(2026));
  });

  it("the state's holidays move none of the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a day where the
    // federal list and SDCL 1-5-1 agree, so each case gives the same tracks through the composed
    // module as through its own part alone on the federal list.
    await eachZone(() => {
      let checked = 0;
      for (const fixture of SD_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('SD', fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [
              t.track,
              t.opensOn?.value ?? null,
              t.closesOn.value,
              t.petitionDue?.value ?? null,
              t.withdrawalDeadline?.value ?? null,
            ]);
          expect(
            dates(sdRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              partRulesForTest('SD', part).filingTracks({ office, contest: fixtureCase.contest }),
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
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(30);
    });
  });

  it('no write-in track', async () => {
    // SDCL 12-20-21.2: "the write - in vote may not be counted".
    await eachZone(() => {
      for (const { id, kinds } of everyTrack()) {
        expect(kinds, id).not.toContain('write_in');
      }
    });
  });

  it('the 2026 party petition window', async () => {
    await eachZone(() => {
      // The 2026 calendar: "March 31 Last day for Primary Election nominating petitions to be
      // filed" (SDCL 12-6-4, the last Tuesday of March before SL 2026, ch 35); circulation after
      // December 31; withdrawal two days later, Thursday 2 April.
      const party = track(sheriff, primary('2026-06-02'), 'party_primary');
      expect([
        party.petitionOpens?.value,
        party.closesOn.value,
        party.closesTime?.value,
        party.withdrawalDeadline?.value,
      ]).toEqual(['2026-01-01', '2026-03-31', '17:00', '2026-04-02']);
      expect(party.closesOn.citation.quote).toContain('by the last Tuesday of March at five p.m.');
      // From 1 July 2026 the third Tuesday of March: 21 March 2028.
      expect(track(sheriff, primary('2028-06-06'), 'party_primary').closesOn.value).toBe(
        '2028-03-21',
      );
    });
  });

  it('signatures are a share of the governor vote', async () => {
    await eachZone(() => {
      // 12-7-1: one percent of the total combined vote cast for Governor at the last certified
      // gubernatorial election; the base is not known here, so no count is evaluated.
      const independent = track(sheriff, general('2026-11-03'), 'independent');
      expect(independent.closesOn.value).toBe('2026-04-28');
      expect(independent.signatures?.value).toMatchObject({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_governor',
      });
      expect(
        independent.signatures &&
          evaluateSignatures(independent.signatures.value, { office: sheriff }),
      ).toBeNull();
      // 12-6-7's lesser of one percent and fifty voters uses the 50-voter statutory cap.
      expect(track(sheriff, primary('2026-06-02'), 'party_primary').signatures?.value).toEqual({
        kind: 'fixed',
        count: 50,
      });
    });
  });

  it('convention offices file no primary papers', async () => {
    await eachZone(() => {
      // 12-5-21: the state convention nominates the attorney general; the general of 3 November
      // 2026 only, with the independent certificate due Tuesday 28 April.
      const contests = sdRules.contests({ office: attorneyGeneral, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-11-03', 'general', null],
      ]);
      expect(
        sdRules
          .filingTracks({ office: attorneyGeneral, contest: general('2026-11-03') })
          .map((t) => [t.track, t.closesOn.value]),
      ).toEqual([['independent', '2026-04-28']]);
    });
  });

  it('the Governor has the three parties, the runoff and the general in 2026', async () => {
    await eachZone(() => {
      // 12-2-1: 2 June; 12-6-51.1: the runoff eight weeks later; 12-2-2: 3 November.
      expect(
        sdRules.contests({ office: governor, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
      ).toEqual([
        ['2026-06-02', 'primary', 'democratic'],
        ['2026-06-02', 'primary', 'libertarian'],
        ['2026-06-02', 'primary', 'republican'],
        ['2026-07-28', 'primary_runoff', 'democratic'],
        ['2026-07-28', 'primary_runoff', 'libertarian'],
        ['2026-07-28', 'primary_runoff', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
    });
  });

  it('township officers are chosen at the meeting', async () => {
    await eachZone(() => {
      // No dated notice of a township meeting is published on an official host (SDCL 8-3-1).
      for (const year of [2025, 2026, 2027, 2028]) {
        expect(sdRules.contests({ office: TOWNSHIP_CLERK, year }), String(year)).toEqual([]);
      }
      expect(
        sdRules.filingTracks({ office: TOWNSHIP_CLERK, contest: general('2026-03-03') }),
      ).toEqual([]);
    });
  });

  it('school boards have no computed election', async () => {
    await eachZone(() => {
      // 13-7-10: each board picks the June or the November day by resolution every year.
      for (const year of [2025, 2026, 2027, 2028]) {
        expect(sdRules.contests({ office: SCHOOL_BOARD, year }), String(year)).toEqual([]);
      }
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = sdRules.holidays(2026).holidays;
      // SDCL 1-5-1's eleven dated holidays; 4 July 2026 is a Saturday, so Friday 3 July.
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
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
        const alone = partRulesForTest('SD', part, sdHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = sdRules.runPlan(officeTypeId, kind, '2026-03-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-03-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'SD');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a convention nominee', () => {
    const plan = sdRules.runPlan('attorney-general', null, '2026-03-01');
    if (plan === null) {
      throw new Error('no convention run plan for attorney-general');
    }
    assertRunPlanTemplate(plan, 'SD');
    expect(plan.steps.map((s) => [s.id, s.when, s.formKinds])).toEqual([
      ['check_eligibility', 'always', []],
      ['choose_ballot_line', 'partisan', []],
      ['collect_signatures', 'signatures', ['petition']],
      ['prepare_declaration', 'always', ['declaration']],
      ['register_committee', 'always', ['finance_registration']],
      ['pay_filing_fee', 'fee', []],
      ['file_paperwork', 'always', []],
      ['confirm_on_ballot', 'always', []],
    ]);
    const ballotLine = plan.steps.find((s) => s.id === 'choose_ballot_line');
    expect(ballotLine?.note?.ruleCitation).toBe('SDCL 12-5-21');
    expect(ballotLine?.note?.quote).toContain(
      'the delegates selected to participate in the state convention shall nominate candidates for attorney general',
    );
    expect(sdRules.runPlan('attorney-general', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const kind of ['party_primary', 'independent'] as const) {
      const plan = sdRules.runPlan('county-commission', kind, '2026-03-01');
      if (plan === null) {
        throw new Error(`no ${kind} run plan for county-commission`);
      }
      assertRunPlanTemplate(plan, 'SD');
      // The county petition carries its own due date (petitionDue, 12-6-4 and 12-7-1), so the
      // signatures step keeps its generic anchor; 12-27-3(2) counts from becoming a candidate.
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
      expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
        'SDCL 12-27-3(2)',
      );
    }
  });

  it('no computed date in a fixture', () => {
    // D-380: the 2027 city and school calendars are published; no 2028 or later date is.
    for (const fixture of SD_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(
        /20(2[8-9]|[3-9]\d)-\d\d-\d\d/,
      );
    }
  });
});

/**
 * The years among `years` in which the module puts the office to a retention question: a Supreme
 * Court seat's only contest (S.D. Const. art. V, sec. 7; O-E).
 */
function retentionYears(rules: typeof sdRules, office: OfficeRef, years: readonly number[]) {
  return years.filter((year) =>
    rules.contests({ office, year }).some((contest) => contest.kind === 'retention'),
  );
}

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('SD', {
        templateKey: 'fixture-supreme-court-district',
        officeTypeId: 'state-appellate-judge',
        jurisdictionKind: 'state',
        schedule: 'sd_court_supreme_retention',
        trackSet: 'sd_court_retention',
        termYears: 8,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      // The seat's contest is a retention question (O-E), never a general.
      expect(retentionYears(sdRules, uncited, [2026, 2028])).toEqual([]);
      expect(retentionYears(sdRules, derived, [2026, 2028])).toEqual([2028]);
      expect(generalYears(sdRules, derived, [2026, 2028])).toEqual([]);
      // The question's date cites the schedule's own day, never the result.
      for (const contest of sdRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('SD', {
        templateKey: 'supreme-court-district-2',
        officeTypeId: 'state-appellate-judge',
        jurisdictionKind: 'state',
        schedule: 'sd_court_supreme_retention',
        trackSet: 'sd_court_retention',
        termYears: 8,
      });
      const years = [2026, 2028, 2030];
      expect(retentionYears(sdRules, cited, years)).toEqual([2030]);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(sdRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(sdRules, cited, years),
        );
      }
    });
  });
});

// The courts part as the statute pass left it (D-942, D-950), through the registered composition:
// each Supreme Court justice is approved or rejected on a nonpolitical ballot at the general
// election (S.D. Const. art. V, sec. 7; SDCL 16-1-2), in the years the seat's last retention
// anchors, after the incumbent's request by the first Tuesday in August (ARSD 5:02:06:03.02);
// circuit judges are elected in 1974 and every eighth year after (SDCL 16-6-3).
describe('South Dakota courts through the composed module, statute pass', () => {
  const justice = (n: number) =>
    fixtureOffice(
      'SD',
      { ...SUPREME_DISTRICT_2, templateKey: `supreme-court-district-${String(n)}` },
      'justice',
    );
  const circuit = fixtureOffice('SD', CIRCUIT_SECOND, 'circuit judge');

  it("the composition exports the courts part's ids", () => {
    expect(sdRules.schedules).toContain(SD_COURT_SUPREME_RETENTION);
    expect(sdRules.schedules).toContain(SD_COURT_CIRCUIT);
    expect(sdRules.trackSets).toContain(SD_COURT_RETENTION);
  });

  it('retention contests are retention', async () => {
    await eachZone(() => {
      // The Second and Third Districts' seats were retained in 2022, the Fourth's in 2020, the
      // Fifth's in 2024; each stands again eight years on. The request falls on the first Tuesday
      // in August: 2 August 2022, 6 August 2024, 1 August 2028.
      const anchored: [number, number, string, string][] = [
        [2, 2022, '2022-11-08', '2022-08-02'],
        [3, 2022, '2022-11-08', '2022-08-02'],
        [5, 2024, '2024-11-05', '2024-08-06'],
        [4, 2028, '2028-11-07', '2028-08-01'],
      ];
      for (const [n, year, date, due] of anchored) {
        const seat = justice(n);
        expect(
          sdRules
            .contests({ office: seat, year })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          `${String(n)} ${String(year)}`,
        ).toEqual([[date, 'retention', null, false]]);
        expect(
          sdRules
            .filingTracks({ office: seat, contest: { date, kind: 'retention', party: null } })
            .map((t) => [t.track, t.closesOn.value, t.whereToFile?.value, t.signatures?.value]),
          `${String(n)} ${String(year)}`,
        ).toEqual([['incumbent', due, 'the Secretary of State', { kind: 'none' }]]);
        // A general contest on the seat's track set files nothing.
        expect(
          sdRules.filingTracks({ office: seat, contest: { date, kind: 'general', party: null } }),
        ).toEqual([]);
      }
    });
  });

  it('no retention without an anchored year', () => {
    // No justice stood in 2026 (the 2026 results list no retention question), and the Fourth
    // District's seat is not up in 2024; the First District's justice was appointed in 2025 and no
    // source anchors the seat's year (D-923).
    for (const n of [1, 2, 3, 4, 5]) {
      expect(sdRules.contests({ office: justice(n), year: 2026 }), String(n)).toEqual([]);
    }
    expect(sdRules.contests({ office: justice(4), year: 2024 })).toEqual([]);
    for (let year = 2018; year <= 2060; year++) {
      expect(sdRules.contests({ office: justice(1), year }), String(year)).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    // 2030 is anchored (1974 and every eighth year); 2026 and 2028 are not.
    expect(
      sdRules.contests({ office: circuit, year: 2030 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2030-06-04', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(sdRules.contests({ office: circuit, year: 2026 })).toEqual([]);
    expect(sdRules.contests({ office: circuit, year: 2028 })).toEqual([]);
  });
});
