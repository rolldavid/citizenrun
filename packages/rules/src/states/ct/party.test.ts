// Connecticut's party family part, run alone on Connecticut's legal holidays (the statewide family's
// list). Every expected date is worked by hand from Conn. Gen. Stat. §§ 9-405(a)(1), 9-406 and 9-425,
// or read from the Secretary of the State's published calendars the fixtures reproduce, never from
// the module's output.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CT_PARTY_DECLARED_RULES,
  CT_PARTY_FIXTURES,
  CT_PARTY_STATE_TEST_CASES,
} from '../../__fixtures__/ct/party/index.ts';
import { TOWN_COMMITTEE_MEMBER } from '../../__fixtures__/ct/party/offices.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ctHolidays } from './holidays.ts';
import {
  CANDIDATE_COMMITTEE,
  CAUCUS_ENDORSEMENT,
  CT_PARTY_TOWN_COMMITTEE,
  CT_PARTY_TOWN_COMMITTEE_TRACKS,
  FIRST_SERVED_YEAR,
  PARTY_OFFICE_TYPE,
  PETITION_DAY,
  PETITION_SIGNATURES,
  PRIMARY_DAY,
  ctPartyPart,
} from './party.ts';

const rules = partRulesForTest('CT', ctPartyPart, ctHolidays);

const member: OfficeRef = fixtureOffice('CT', TOWN_COMMITTEE_MEMBER, 'town committee');

const SUITE: StateSuiteInput = {
  state: 'CT',
  rules,
  fixtures: CT_PARTY_FIXTURES,
  declaredRules: CT_PARTY_DECLARED_RULES,
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
  // A town committee member is chosen at the party's primary only: no independent filer.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

/** Every contest the fixtures hold, as the rules give it. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return CT_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('CT', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Connecticut party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(CT_PARTY_STATE_TEST_CASES).toEqual([]);
    expect(CT_PARTY_DECLARED_RULES.map((d) => d.id)).toEqual([
      'ct.ct_party_town_committee.party_primary',
    ]);
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ct/party.yaml names each id.
    expect(ctPartyPart.family).toBe('party');
    expect(ctPartyPart.schedules).toEqual([CT_PARTY_TOWN_COMMITTEE]);
    expect(ctPartyPart.trackSets).toEqual([CT_PARTY_TOWN_COMMITTEE_TRACKS]);
    for (const id of [...ctPartyPart.schedules, ...ctPartyPart.trackSets]) {
      expect(id).toMatch(/^ct_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(ctPartyPart.schedules);
    expect(rules.trackSets).toEqual(ctPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(5);
      for (const { office, contest } of contests) {
        // The pipeline gives each contest its party jurisdiction's party; the tracks are the same.
        for (const party of [null, 'democratic', 'republican']) {
          const kinds = rules
            .filingTracks({ office, contest: { ...contest, party } })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['party_primary']);
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(ctPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2027-11-15');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'CT');
      expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['register_committee', 'always', null, ['finance_registration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      // The caucus endorsement is no track: collect_signatures quotes the section that gives it
      // (P6 item 5); § 9-604(a) names the town committee member's candidate committee.
      expect(
        plan.steps.filter((s) => s.note !== null).map((s) => [s.id, s.note?.ruleCitation]),
      ).toEqual([
        ['collect_signatures', 'Conn. Gen. Stat. § 9-390(c)'],
        ['register_committee', 'Conn. Gen. Stat. § 9-604(a)'],
      ]);
      expect(plan.steps[2]?.note?.quote).toBe(CAUCUS_ENDORSEMENT.quote);
      expect(plan.steps[4]?.note?.quote).toBe(CANDIDATE_COMMITTEE.quote);
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2027-11-15')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2027-11-15')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2017-12-31')).toBeNull();
  });

  it('town committee primaries in March of the even years', async () => {
    // § 9-425: the first Tuesday in March of an even year. Worked by hand for the years after the
    // fixtures: 1 March 2028 is a Wednesday, so 7 March; 1 March 2030 a Friday, so 5 March;
    // 1 March 2032 a Monday, so 2 March. No contest in an odd year.
    const years: Record<number, string> = {
      2018: '2018-03-06',
      2020: '2020-03-03',
      2022: '2022-03-01',
      2024: '2024-03-05',
      2026: '2026-03-03',
      2028: '2028-03-07',
      2030: '2030-03-05',
      2032: '2032-03-02',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2033; year += 1) {
        const date = years[year];
        expect(
          rules
            .contests({ office: member, year })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation]),
          String(year),
        ).toEqual(date === undefined ? [] : [[date, 'primary', null, true, PRIMARY_DAY]]);
      }
    });
  });

  it('town committee primaries file a challenge petition', () => {
    // The 2026 fixture: petitions due at the registrars by 4:00 p.m. on Wednesday, 28 January 2026,
    // the thirty-fourth day before 3 March; five per cent of the party's enrolled members.
    const contest: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'democratic' };
    const tracks = rules.filingTracks({ office: member, contest });
    expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
    const [track] = tracks;
    expect(track?.closesOn).toEqual({ value: '2026-01-28', citation: PETITION_DAY });
    expect(track?.petitionDue).toEqual({ value: '2026-01-28', citation: PETITION_DAY });
    expect(track?.closesTime).toEqual({ value: '16:00', citation: PETITION_DAY });
    expect(track?.signatures).toEqual({
      value: { kind: 'percent_of_registered', percent: 5 },
      citation: PETITION_SIGNATURES,
    });
    expect(track?.whereToFile?.value).toBe('The registrars of voters of the town');
    // The forms open the day after the caucus endorses (§ 9-409(a)), a day the party chooses; no
    // fee is charged for primary petitions, and no withdrawal day was read.
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect([track?.opensOn, track?.petitionOpens, track?.withdrawalDeadline]).toEqual([
      null,
      null,
      null,
    ]);
    expect(tracks.some((t) => t.track === 'independent' || t.track === 'write_in')).toBe(false);
  });

  it('the 2028 petitions are due in February 2028', () => {
    // Worked by hand: thirty-four days before Tuesday 7 March 2028 (a leap year) is Wednesday
    // 2 February 2028. A rule test, not a fixture.
    const contest: ContestRef = { date: '2028-03-07', kind: 'primary', party: 'republican' };
    const [track] = rules.filingTracks({ office: member, contest });
    expect([track?.petitionDue?.value, track?.closesOn.value]).toEqual([
      '2028-02-02',
      '2028-02-02',
    ]);
  });

  it('a contest other than the town committee primary has no track and no certification', () => {
    const statePrimary: ContestRef = { date: '2026-08-11', kind: 'primary', party: 'democratic' };
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const primary: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'democratic' };
    expect(rules.filingTracks({ office: member, contest: statePrimary })).toEqual([]);
    expect(rules.filingTracks({ office: member, contest: general })).toEqual([]);
    expect(
      rules.filingTracks({
        office: member,
        contest: { date: '2025-03-04', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
    expect(rules.certificationDate({ office: member, contest: general })).toBeNull();
    expect(rules.certificationDate({ office: member, contest: primary })).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'CT', year, holidays: [] });
    expect(() =>
      ctPartyPart.contests({ office: { ...member, schedule: 'ct_state' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('CT party: unknown schedule ct_state'));
    expect(() =>
      ctPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ct_state_partisan' },
          contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('CT party: unknown track set ct_state_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // The CT row of data/wave-dates.yaml is computed from statute; no fixture holds a 2028 date (D-380).
    const text = JSON.stringify(CT_PARTY_FIXTURES);
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    expect(text).not.toMatch(/"2027-\d\d-\d\d"/);
  });
});
