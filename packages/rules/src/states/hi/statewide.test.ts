// Hawaii's statewide family part, run alone on Hawaii's state holidays: the published Candidate's
// Manuals of 2022, 2024 and 2026 through the shared fixture checker, and cases whose expected
// dates are worked by hand from the manuals, the Office of Elections' 2022 calendar, Haw. Const.
// art. II, § 8 and art. IV, §§ 7 and 8, and the holiday table of HRS § 8-1, never read from the
// module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { HI_STATEWIDE_FIXTURES } from '../../__fixtures__/hi/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { hiHolidays } from './holidays.ts';
import {
  HI_NONPARTISAN,
  HI_OHA,
  HI_PARTISAN,
  HI_PENSION_BOARD,
  HI_PENSION_BOARD_TRACKS,
  HI_PRIMARY_GENERAL,
  HI_RUN_PLAN_OFFICE_TYPES,
  HI_SENATE,
  hiNominationDeadline,
  hiPrimaryDate,
  hiStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('HI', hiStatewidePart, hiHolidays);

const NEVER_ROLLS_NOMINATION =
  'The nomination paper is due on the first Tuesday in June, 1 to 7 June. No state holiday of HRS § 8-1 can fall on those days: Memorial Day is the last Monday in May (25 to 31 May) and King Kamehameha I Day, 11 June, is observed on 10 to 12 June; no other holiday is in late May or June, and a Tuesday is never a weekend day';

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'hi.hi_partisan.party_primary',
    trackSet: HI_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_NOMINATION },
  },
  {
    id: 'hi.hi_partisan.independent',
    trackSet: HI_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_NOMINATION },
  },
  {
    id: 'hi.hi_nonpartisan.nonpartisan',
    trackSet: HI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_NOMINATION },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'HI',
    rules,
    fixtures: HI_STATEWIDE_FIXTURES,
    declaredRules,
    // The Office of Elections' host, and the Legislative Reference Bureau's, which keeps the
    // Constitution.
    officialHosts: ['elections.hawaii.gov', 'lrb.hawaii.gov'],
    // Every partisan office of the family is nominated at the party primaries or by a nonpartisan
    // candidate's nomination paper; the Lieutenant Governor is the partisan
    // statewide-executive-other office (the trustees are nonpartisan).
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

function office(
  officeTypeId: string,
  over: Partial<OfficeRef> = {},
  templateKey: string = officeTypeId,
): OfficeRef {
  return {
    state: 'HI',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: HI_PRIMARY_GENERAL,
    trackSet: HI_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...over,
  };
}

const HOUSE = office('state-house');
const SENATE_A = office('state-senate', { schedule: HI_SENATE, staggerGroup: 'A' });
const SENATE_B = office('state-senate', { schedule: HI_SENATE, staggerGroup: 'B' });
const TRUSTEE = office(
  'statewide-executive-other',
  { partisan: false, schedule: HI_OHA, trackSet: HI_NONPARTISAN },
  'oha-trustee-oahu-resident',
);
const PENSION = office(
  'pension-board',
  { partisan: null, schedule: HI_PENSION_BOARD, trackSet: HI_PENSION_BOARD_TRACKS },
  'ers-member-trustee',
);
const primary = (date: string, party: string | null = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const listed = (office: OfficeRef, year: number) =>
  rules
    .contests({ office, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('HI statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...hiStatewidePart.schedules, ...hiStatewidePart.trackSets]) {
      expect(id).toMatch(/^hi_[a-z0-9_]+$/);
    }
    expect(hiStatewidePart.schedules).toEqual([
      'hi_primary_general',
      'hi_senate',
      'hi_oha',
      'hi_pension_board',
    ]);
    expect(hiStatewidePart.trackSets).toEqual([
      'hi_partisan',
      'hi_nonpartisan',
      'hi_pension_board',
    ]);
    expect(hiStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = hiHolidays(2026);
      expect(calendar.state).toBe('HI');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toMatch(/^HRS § 8-1/);
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/dhrd\.hawaii\.gov\//);
      }
      // The 2026 table of the Department of Human Resources Development, day by day: Independence
      // Day (Saturday 4 July) is observed on Friday 3 July; Good Friday is 3 April (Easter 5 April).
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        '2026-01-01 New Year’s Day',
        '2026-01-19 Dr. Martin Luther King, Jr. Day',
        '2026-02-16 Presidents’ Day',
        '2026-03-26 Prince Jonah Kūhiō Kalanianaʻole Day',
        '2026-04-03 Good Friday',
        '2026-05-25 Memorial Day',
        '2026-06-11 King Kamehameha I Day',
        '2026-07-03 Independence Day',
        '2026-08-21 Statehood Day',
        '2026-09-07 Labor Day',
        '2026-11-03 General Election Day',
        '2026-11-11 Veterans’ Day',
        '2026-11-26 Thanksgiving',
        '2026-12-25 Christmas',
      ]);
      // The 2027 table: no general election; Good Friday and Prince Kuhio Day share 26 March;
      // Independence Day (Sunday) on Monday 5 July; Christmas (Saturday) on Friday 24 December.
      expect(hiHolidays(2027).holidays.map((h) => h.date)).toEqual([
        '2027-01-01',
        '2027-01-18',
        '2027-02-15',
        '2027-03-26',
        '2027-03-26',
        '2027-05-31',
        '2027-06-11',
        '2027-07-05',
        '2027-08-20',
        '2027-09-06',
        '2027-11-11',
        '2027-11-25',
        '2027-12-24',
      ]);
      expect(() => hiHolidays(2020)).toThrow(RangeError);
    });
  });

  it('the August primary', async () => {
    await eachZone(() => {
      // The second Saturday of August, one contest per party the year's manual lists as qualified,
      // and the general on the Tuesday after the first Monday of November (art. II, § 8).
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
      expect(listed(HOUSE, 2022)).toEqual([
        '2022-08-13 primary aloha_aina',
        '2022-08-13 primary constitution',
        '2022-08-13 primary democratic',
        '2022-08-13 primary green',
        '2022-08-13 primary libertarian',
        '2022-08-13 primary republican',
        '2022-11-08 general',
      ]);
      // A later year keeps the 2026 list; odd years have no election.
      expect(listed(HOUSE, 2030)).toEqual([
        '2030-08-10 primary democratic',
        '2030-08-10 primary libertarian',
        '2030-08-10 primary republican',
        '2030-11-05 general',
      ]);
      expect(listed(HOUSE, 2027)).toEqual([]);
      expect([hiPrimaryDate(2022), hiPrimaryDate(2024), hiPrimaryDate(2026)]).toEqual([
        '2022-08-13',
        '2024-08-10',
        '2026-08-08',
      ]);
      const contests = rules.contests({ office: HOUSE, year: 2026 });
      expect(contests.map((c) => c.dateCitation.citation)).toEqual([
        'HRS § 12-2',
        'HRS § 12-2',
        'HRS § 12-2',
        'Haw. Const. art. II, § 8',
      ]);
      expect(contests.every((c) => !c.electsOutright)).toBe(true);
      expect(() => rules.contests({ office: HOUSE, year: 2020 })).toThrow(RangeError);
    });
  });

  it('senate contests follow the rotation', async () => {
    await eachZone(() => {
      // Haw. Const. art. IV, §§ 7 and 8: every seat in 2022; the twelve two-year seats (group B)
      // again in 2024 and 2028; the others (group A) in 2026 and 2030; nothing known after.
      const years = (senate: OfficeRef) =>
        [2022, 2024, 2026, 2028, 2030, 2032].filter(
          (year) => rules.contests({ office: senate, year }).length > 0,
        );
      expect(years(SENATE_A)).toEqual([2022, 2026, 2030]);
      expect(years(SENATE_B)).toEqual([2022, 2024, 2028]);
      expect(rules.contests({ office: { ...SENATE_A, staggerGroup: null }, year: 2026 })).toEqual(
        [],
      );
      const general2026 = rules
        .contests({ office: SENATE_A, year: 2026 })
        .find((c) => c.kind === 'general');
      expect(general2026?.dateCitation.citation).toBe('Haw. Const. art. IV, §§ 7, 8');
    });
  });

  it('trustees run nonpartisan', async () => {
    await eachZone(() => {
      // HRS § 13D-4: a nonpartisan special contest; a primary majority elects (D-329).
      const contests = rules.contests({ office: TRUSTEE, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        ['2026-08-08', 'primary', null, true],
        ['2026-11-03', 'general', null, false],
      ]);
      const tracks = rules.filingTracks({ office: TRUSTEE, contest: primary('2026-08-08', null) });
      const paper = byKind(tracks, 'nonpartisan');
      expect([paper.petitionOpens?.value, paper.closesOn.value, paper.closesTime?.value]).toEqual([
        '2026-02-02',
        '2026-06-02',
        '16:30',
      ]);
      expect(paper.fee?.value).toEqual({ kind: 'fixed', cents: 25_000 });
      expect(paper.fee?.citation.citation).toBe('HRS § 12-6(c)(4)');
      expect(paper.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
      expect(paper.signatures?.citation.citation).toBe('HRS § 12-5(c)');
      expect(paper.alternatives[0]).toMatchObject({
        kind: 'petition_in_lieu_of_fee',
        signatures: { value: { kind: 'percent_of_registered', percent: 0.5 } },
      });
      expect(paper.withdrawalDeadline?.value).toBe('2026-06-03');
      expect(paper.withdrawalDeadline?.citation.citation).toBe('HRS § 11-117(a)');
      expect(rules.filingTracks({ office: TRUSTEE, contest: general('2026-11-03') })).toEqual([]);
    });
  });

  it('filing fees, signatures, petition availability and withdrawal follow HRS §§ 12-2.5, 12-5, 12-6 and 11-117', async () => {
    await eachZone(() => {
      const gov = byKind(
        rules.filingTracks({ office: office('governor'), contest: primary('2026-08-08') }),
        'party_primary',
      );
      expect(gov.opensOn).toBeNull();
      expect(gov.petitionOpens?.value).toBe('2026-02-02');
      expect(gov.petitionOpens?.citation.citation).toBe('HRS § 12-2.5');
      expect(gov.petitionDue).toEqual(gov.closesOn);
      expect(gov.fee?.value).toEqual({ kind: 'fixed', cents: 75_000 });
      expect(gov.fee?.citation.citation).toBe('HRS § 12-6(c)(2)');
      expect(gov.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
      expect(gov.signatures?.citation.citation).toBe('HRS § 12-5(a)');
      expect(gov.withdrawalDeadline?.value).toBe('2026-06-03');

      const lg = byKind(
        rules.filingTracks({
          office: office('statewide-executive-other', { templateKey: 'lieutenant-governor' }),
          contest: primary('2026-08-08'),
        }),
        'party_primary',
      );
      expect(lg.fee?.value).toEqual({ kind: 'fixed', cents: 75_000 });
      expect(lg.signatures?.value).toEqual({ kind: 'fixed', count: 25 });

      const usHouse = byKind(
        rules.filingTracks({ office: office('us-house'), contest: primary('2026-08-08') }),
        'party_primary',
      );
      expect(usHouse.fee?.value).toEqual({ kind: 'fixed', cents: 7_500 });
      expect(usHouse.fee?.citation.citation).toBe('HRS § 12-6(c)(1)');
      expect(usHouse.signatures?.value).toEqual({ kind: 'fixed', count: 25 });

      const house2022 = byKind(
        rules.filingTracks({ office: HOUSE, contest: primary('2022-08-13') }),
        'party_primary',
      );
      // Act 14, SLH 2021 moved 2022 availability to the first working day of March.
      expect(house2022.petitionOpens?.value).toBe('2022-03-01');
      expect(house2022.fee?.value).toEqual({ kind: 'fixed', cents: 25_000 });
      expect(house2022.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
      expect(house2022.signatures?.citation.citation).toBe('HRS § 12-5(b)');
    });
  });

  it('an unaffiliated filer for a partisan office', async () => {
    await eachZone(() => {
      // HRS § 12-41(b): a candidate of no party files the same paper by the same day and reaches
      // the general through the primary; the track sits on the general.
      const tracks = rules.filingTracks({ office: HOUSE, contest: general('2026-11-03') });
      expect(tracks.map((t) => t.track)).toEqual(['independent']);
      const paper = byKind(tracks, 'independent');
      expect([paper.closesOn.value, paper.closesTime?.value]).toEqual(['2026-06-02', '16:30']);
      expect(paper.closesOn.citation.citation).toBe('HRS § 12-6');
      expect(paper.whereToFile?.value).toBe('Office of Elections');
      // A party's candidate files for the primary.
      expect(
        rules
          .filingTracks({ office: HOUSE, contest: primary('2026-08-08', 'republican') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('the nomination deadline hour', async () => {
    await eachZone(() => {
      // The first Tuesday in June at 4:30 p.m., each cycle's hour cited to its manual.
      for (const [contest, closes, source] of [
        ['2022-08-13', '2022-06-07', 'Candidates-Manual.pdf'],
        ['2024-08-10', '2024-06-04', '2024-Candidates-Manual.pdf'],
        ['2026-08-08', '2026-06-02', '2026-Candidates-Manual.pdf'],
      ] as const) {
        const paper = byKind(
          rules.filingTracks({ office: HOUSE, contest: primary(contest) }),
          'party_primary',
        );
        expect(paper.closesOn.value, contest).toBe(closes);
        expect(paper.closesTime?.value).toBe('16:30');
        expect(paper.closesTime?.citation.sourceUrl.endsWith(`/${source}`)).toBe(true);
      }
      expect([hiNominationDeadline(2028), hiNominationDeadline(2030)]).toEqual([
        '2028-06-06',
        '2030-06-04',
      ]);
    });
  });

  it('pension trustees have no contest', () => {
    expect(rules.contests({ office: PENSION, year: 2026 })).toEqual([]);
    expect(rules.filingTracks({ office: PENSION, contest: general('2026-11-03') })).toEqual([]);
    expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const subject of [HOUSE, SENATE_A, SENATE_B, TRUSTEE, office('governor')]) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: subject, year })) {
            const kinds = rules.filingTracks({ office: subject, contest }).map((t) => t.track);
            expect(new Set(kinds).size, `${subject.templateKey} ${contest.date}`).toBe(
              kinds.length,
            );
          }
        }
      }
      // Another family's track set is not this part's.
      expect(
        rules.filingTracks({
          office: { ...HOUSE, trackSet: 'hi_county_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('returns the verified 2026 general certification date and null for other elections', () => {
    const cert2026 = rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') });
    expect(cert2026?.value).toBe('2026-11-24');
    expect(cert2026?.citation.sourceUrl).toBe('https://elections.hawaii.gov/election-results/');
    expect(rules.certificationDate({ office: HOUSE, contest: general('2028-11-07') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(hiStatewidePart.runPlanOfficeTypes).toEqual(HI_RUN_PLAN_OFFICE_TYPES);
    for (const type of HI_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'HI');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
            ['check_eligibility', 'always', null, []],
            ['choose_ballot_line', 'partisan', null, []],
            ['collect_signatures', 'signatures', 'petition_due', ['petition']],
            ['prepare_declaration', 'always', 'closes_on', ['declaration']],
            ['pay_filing_fee', 'fee', 'closes_on', []],
            ['file_paperwork', 'always', 'closes_on', []],
            ['confirm_on_ballot', 'always', null, []],
          ]);
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-03-01')).toBeNull();
  });
});
