import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IN_PARTY_FIXTURES, IN_PARTY_STATE_TEST_CASES } from '../../__fixtures__/in/party/index.ts';
import {
  DEMOCRATIC_PRECINCT_COMMITTEEMAN,
  REPUBLICAN_PRECINCT_COMMITTEEMAN,
} from '../../__fixtures__/in/party/offices.ts';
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
import {
  COUNTY_ELECTION_BOARD,
  DECLARATION_WINDOW,
  FIRST_SERVED_YEAR,
  IN_PARTY_DEMOCRATIC_PRECINCT_COMMITTEE,
  IN_PARTY_PRECINCT_COMMITTEE,
  IN_PARTY_REPUBLICAN_PRECINCT_COMMITTEE,
  NO_WRITE_IN,
  PARTY_OFFICE_TYPE,
  PARTY_RULES_QUALIFY,
  inPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('IN', inPartyPart);

const democratic: OfficeRef = fixtureOffice(
  'IN',
  DEMOCRATIC_PRECINCT_COMMITTEEMAN,
  'democratic precinct committeeman',
);
const republican: OfficeRef = fixtureOffice(
  'IN',
  REPUBLICAN_PRECINCT_COMMITTEEMAN,
  'republican precinct committeeman',
);

const declaration: RuleDeclaration = {
  id: 'in.in_party_precinct_committee.party_primary',
  trackSet: IN_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn'],
    reason:
      'The window opens 118 days before a primary on May 2 to 8, a Wednesday from January 4 to 11, and closes 88 days before it, a Friday from February 3 to 10; no legal holiday falls on those days, so the rollover rule never moves them.',
  },
};

const SUITE: StateSuiteInput = {
  state: 'IN',
  rules,
  fixtures: IN_PARTY_FIXTURES,
  declaredRules: [declaration],
  officialHosts: ['www.in.gov', 'www.scstatehouse.gov'],
  // A precinct committeeman is chosen at the party's primary only: no independent filer exists.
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
  return IN_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('IN', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Indiana party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(IN_PARTY_STATE_TEST_CASES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/in/party.yaml names each id.
    expect(inPartyPart.family).toBe('party');
    expect(inPartyPart.schedules).toEqual([
      IN_PARTY_DEMOCRATIC_PRECINCT_COMMITTEE,
      IN_PARTY_REPUBLICAN_PRECINCT_COMMITTEE,
    ]);
    expect(inPartyPart.trackSets).toEqual([IN_PARTY_PRECINCT_COMMITTEE]);
    for (const id of [...inPartyPart.schedules, ...inPartyPart.trackSets]) {
      expect(id).toMatch(/^in_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(inPartyPart.schedules);
    expect(rules.trackSets).toEqual(inPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(3);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('no write-in track', () => {
    // IC 3-8-2-2.5: no write-in candidate for a party office.
    expect(NO_WRITE_IN.quote).toContain('or for a party office, such as precinct committeeman');
    for (const { office, contest } of fixtureContests()) {
      const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
      expect(kinds).not.toContain('write_in');
    }
  });

  it('run plans pass the shared check', () => {
    expect(inPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-01-07');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'IN');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      // Party offices are outside the campaign finance law: no register_committee step.
      expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
        'check_eligibility',
        'prepare_declaration',
      ]);
      expect(plan.steps[0]?.note).toEqual({
        quote: PARTY_RULES_QUALIFY.quote,
        sourceUrl: PARTY_RULES_QUALIFY.sourceUrl,
        ruleCitation: 'IC 3-8-1-32',
      });
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-01-07')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-01-07')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it("each party's precinct committeemen are elected every fourth year, in its own years", async () => {
    // IC 3-10-1-3: the first Tuesday after the first Monday in May. Worked by hand: 1 May 2028 is
    // a Monday, so the primary is 2 May 2028; 1 May 2030 is a Wednesday, so the first Monday is
    // 6 May and the primary 7 May 2030. The Democratic Party elects in 2022, 2026, 2030; the
    // Republican Party in 2024, 2028.
    const democraticYears: Record<number, string> = {
      2022: '2022-05-03',
      2026: '2026-05-05',
      2030: '2030-05-07',
    };
    const republicanYears: Record<number, string> = {
      2024: '2024-05-07',
      2028: '2028-05-02',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        for (const [office, party, years] of [
          [democratic, 'democratic', democraticYears],
          [republican, 'republican', republicanYears],
        ] as const) {
          const date = years[year];
          expect(
            rules
              .contests({ office, year })
              .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
            `${party} ${String(year)}`,
          ).toEqual(date === undefined ? [] : [[date, 'primary', party, true]]);
        }
      }
    });
  });

  it('the 2026 declaration window closes at the stated hour', () => {
    const contest: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'democratic' };
    const [track] = rules.filingTracks({ office: democratic, contest });
    expect(track?.opensOn?.value).toBe('2026-01-07');
    expect(track?.closesOn.value).toBe('2026-02-06');
    expect(track?.closesTime).toEqual({ value: '12:00', citation: DECLARATION_WINDOW });
    expect(DECLARATION_WINDOW.quote).toContain('noon (prevailing local time)');
    expect(track?.whereToFile).toEqual({
      value: 'County election board',
      citation: COUNTY_ELECTION_BOARD,
    });
    expect(track?.withdrawalDeadline?.value).toBe('2026-02-13');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('IC 3-8-2-20');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect([track?.fee?.value, track?.petitionDue]).toEqual([{ kind: 'none' }, null]);
  });

  it('a Central county keeps local dates', async () => {
    // Lake County (18089) is on Central time, Marion County (18097) on Eastern: the 2026 fixture
    // case gives the same local calendar dates and hour in both (00 section 4.3).
    await eachZone(() => {
      const contest: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'democratic' };
      const central = rules.filingTracks({ office: democratic, contest });
      const eastern = rules.filingTracks({
        office: { ...democratic, countyGeoid: '18097' },
        contest,
      });
      expect(democratic.countyGeoid).toBe('18089');
      expect(eastern).toEqual(central);
      expect(central.map((t) => [t.opensOn?.value, t.closesOn.value, t.closesTime?.value])).toEqual(
        [['2026-01-07', '2026-02-06', '12:00']],
      );
    });
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const primary: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'democratic' };
    for (const office of [democratic, republican]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      expect(rules.certificationDate({ office, contest: general })).toBeNull();
      expect(rules.certificationDate({ office, contest: primary })).toBeNull();
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'IN', year, holidays: [] });
    expect(() =>
      inPartyPart.contests(
        { office: { ...democratic, schedule: 'in_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('IN party: unknown schedule in_primary'));
    expect(() =>
      inPartyPart.filingTracks(
        {
          office: { ...democratic, trackSet: 'in_partisan' },
          contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('IN party: unknown track set in_partisan'));
    expect(() => rules.contests({ office: democratic, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: republican, year: 2101 })).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // Indiana's wave-dates row is computed from statute (2028-01-05): never a fixture (D-380).
    const text = JSON.stringify(IN_PARTY_FIXTURES);
    expect(text).not.toContain('2028-01-05');
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
  });
});
