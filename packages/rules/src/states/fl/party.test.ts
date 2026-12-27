import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FL_PARTY_FIXTURES, FL_PARTY_STATE_TEST_CASES } from '../../__fixtures__/fl/party/index.ts';
import { PRECINCT_COMMITTEE, STATE_COMMITTEE } from '../../__fixtures__/fl/party/offices.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { flHolidays } from './holidays.ts';
import {
  COMMITTEES_ELECTED,
  FIRST_SERVED_YEAR,
  FL_PARTY_EXECUTIVE_COMMITTEE,
  OATH,
  PARTY_OFFICE_TYPES,
  PRIMARY_DAY,
  QUALIFYING,
  RESIDENCY,
  flPartyPart,
  flPartyPrimary,
} from './party.ts';

/** The part with Florida's own legal holidays (s. 683.01), as the state module will run it. */
const rules = partRulesForTest('FL', flPartyPart, flHolidays);

const precinct: OfficeRef = fixtureOffice('FL', PRECINCT_COMMITTEE, 'precinct committee');
const stateCommittee: OfficeRef = fixtureOffice('FL', STATE_COMMITTEE, 'state committee');

/**
 * Qualifying ends at noon of the 67th day before the primary (s. 103.091(4)); the primary is a
 * Tuesday, so the day is a Friday from 12 to 18 June. No section moves it off a legal holiday, and
 * the 2024 period ended on Friday 14 June, Flag Day (s. 683.01), unmoved.
 */
const qualifyingDeclaration: RuleDeclaration = {
  id: 'fl.fl_party_executive_committee.party_primary',
  trackSet: FL_PARTY_EXECUTIVE_COMMITTEE,
  track: 'party_primary',
  rolled: {
    fallsWhereItFalls: true,
    fields: ['closesOn'],
    on: { daysBeforeContest: 67 },
    statute: QUALIFYING,
    reason:
      'Party executive committee qualifying ends at noon of the 67th day before the primary (s. 103.091(4)), a Friday from 12 to 18 June. No section of the Election Code moves a qualifying day off a legal holiday, and the 2024 period ended on Friday 14 June, Flag Day (s. 683.01), unmoved.',
  },
};

const SUITE: StateSuiteInput = {
  state: 'FL',
  rules,
  fixtures: FL_PARTY_FIXTURES,
  declaredRules: [qualifyingDeclaration],
  officialHosts: [
    'www.leg.state.fl.us',
    'flsenate.gov',
    'files.floridados.gov',
    'dos.fl.gov',
    'miamidade.gov',
  ],
  // A party office is sought only on the party's own primary ballot: no independent filer exists.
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
  return FL_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('FL', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Florida party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(FL_PARTY_STATE_TEST_CASES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/fl/party.yaml names each id.
    expect(flPartyPart.family).toBe('party');
    expect(flPartyPart.schedules).toEqual([FL_PARTY_EXECUTIVE_COMMITTEE]);
    expect(flPartyPart.trackSets).toEqual([FL_PARTY_EXECUTIVE_COMMITTEE]);
    for (const id of [...flPartyPart.schedules, ...flPartyPart.trackSets]) {
      expect(id).toMatch(/^fl_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(flPartyPart.schedules);
    expect(rules.trackSets).toEqual(flPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // The 2020 and 2024 primaries (2024 twice, once per office), each with a contest per party;
      // 2026 elects no committee member.
      expect(contests).toHaveLength(6);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(flPartyPart.runPlanOfficeTypes).toEqual([...PARTY_OFFICE_TYPES]);
    for (const [officeType, eligibility] of [
      ['party-precinct-committee', RESIDENCY],
      ['party-committee', COMMITTEES_ELECTED],
    ] as const) {
      const plan = rules.runPlan(officeType, 'party_primary', '2026-02-01');
      expect(plan, officeType).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'FL');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
        'check_eligibility',
        'prepare_declaration',
        'file_paperwork',
      ]);
      expect(plan.steps[0]?.note).toEqual({
        quote: eligibility.quote,
        sourceUrl: eligibility.sourceUrl,
        ruleCitation: eligibility.citation,
      });
      expect(plan.steps[3]?.note?.ruleCitation).toBe(`${OATH.citation}; s. 99.021(1)(a)1., F.S.`);
      expect(plan.steps[5]?.note?.quote).toContain('noon of the 67th day');
      for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
        expect(rules.runPlan(officeType, track, '2026-02-01')).toBeNull();
      }
      expect(rules.runPlan(officeType, 'party_primary', '2019-12-31')).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-02-01')).toBeNull();
  });

  it('two offices qualify in the state and county period', async () => {
    // The brief's "two qualifying periods": a party office qualifies in the later one, the 71st to
    // 67th day before the primary, as s. 99.061(2) gives a county office. 2024's fixture dates.
    await eachZone(() => {
      for (const office of [precinct, stateCommittee]) {
        const contest: ContestRef = { date: '2024-08-20', kind: 'primary', party: 'republican' };
        const [track, ...rest] = rules.filingTracks({ office, contest });
        expect(rest).toEqual([]);
        expect(track?.opensOn?.citation.sourceUrl).toBe(
          'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0103/Sections/0103.091.html',
        );
        expect(track?.opensOn).toEqual({ value: '2024-06-10', citation: QUALIFYING });
        expect(track?.closesOn).toEqual({ value: '2024-06-14', citation: QUALIFYING });
        expect(track?.whereToFile?.value).toBe(
          'the supervisor of elections or the Department of State',
        );
        // Section 103.091(4) requires no filing fee or petition for party executive committees.
        expect(track?.fee?.value).toEqual({ kind: 'none' });
        expect(track?.signatures?.value).toEqual({ kind: 'none' });
        expect(track?.alternatives).toEqual([]);
        expect(track?.withdrawalDeadline).toBeNull();
      }
    });
  });

  it('qualifying closes at noon', () => {
    // Every track of the fixture cases: the cited text says "not later than noon of the 67th day".
    expect(QUALIFYING.quote).toContain('or later than noon of the 67th day');
    for (const fixture of FL_PARTY_FIXTURES) {
      for (const c of fixture.cases) {
        const office = fixtureOffice('FL', c.office, c.id);
        for (const t of rules.filingTracks({ office, contest: c.contest })) {
          expect(t.closesTime, c.id).toEqual({ value: '12:00', citation: QUALIFYING });
        }
        expect(c.quote.toLowerCase(), c.id).toContain('noon');
      }
    }
  });

  it('committee members are elected at the primary of every presidential year', async () => {
    // s. 100.061: the Tuesday eleven weeks before the general. Worked by hand: the general of 2028
    // is 7 November, so the primary is 22 August 2028; the general of 2032 is 2 November, so the
    // primary is 17 August 2032. Other years elect no member (s. 103.091(4)).
    const primaries: Record<number, string> = {
      2020: '2020-08-18',
      2024: '2024-08-20',
      2028: '2028-08-22',
      2032: '2032-08-17',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2033; year += 1) {
        const date = primaries[year];
        for (const office of [precinct, stateCommittee]) {
          expect(
            rules
              .contests({ office, year })
              .map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation]),
            `${String(year)} ${office.templateKey}`,
          ).toEqual(
            date === undefined
              ? []
              : [
                  [date, 'primary', 'democratic', true, PRIMARY_DAY],
                  [date, 'primary', 'republican', true, PRIMARY_DAY],
                ],
          );
        }
        if (date !== undefined) {
          expect(flPartyPrimary(year)).toBe(date);
        }
      }
    });
    expect(COMMITTEES_ELECTED.quote).toContain('in each year a presidential election is held');
  });

  it('the 2028 period follows the statute', () => {
    // Worked by hand: 71 days before 22 August 2028 is Monday 12 June; 67 days before is Friday
    // 16 June. Never a fixture (D-380).
    const contest: ContestRef = { date: '2028-08-22', kind: 'primary', party: 'democratic' };
    expect(
      rules
        .filingTracks({ office: precinct, contest })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.closesTime?.value]),
    ).toEqual([['party_primary', '2028-06-12', '2028-06-16', '12:00']]);
  });

  it('a contest other than the committee primary has no track and no certification', () => {
    for (const contest of [
      { date: '2026-08-18', kind: 'primary', party: 'republican' },
      { date: '2024-11-05', kind: 'general', party: null },
      { date: '2024-03-19', kind: 'primary', party: 'republican' },
    ] as const) {
      expect(rules.filingTracks({ office: precinct, contest }), contest.date).toEqual([]);
      expect(rules.certificationDate({ office: precinct, contest })).toBeNull();
    }
    expect(
      rules.certificationDate({
        office: precinct,
        contest: { date: '2024-08-20', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'FL', year, holidays: [] });
    expect(() =>
      flPartyPart.contests(
        { office: { ...precinct, schedule: 'fl_primary' }, year: 2024 },
        holidays,
      ),
    ).toThrow(new RangeError('FL party: unknown schedule fl_primary'));
    expect(() =>
      flPartyPart.filingTracks(
        {
          office: { ...precinct, trackSet: 'fl_state' },
          contest: { date: '2024-08-20', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('FL party: unknown track set fl_state'));
    expect(() => rules.contests({ office: precinct, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: precinct, year: 2101 })).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // No 2028 date is a fixture until the 2028 qualifying information is published (D-380).
    const text = JSON.stringify(FL_PARTY_FIXTURES);
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    expect(text).not.toContain('2027-04-20');
  });
});
