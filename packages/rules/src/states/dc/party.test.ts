import { describe, expect, it } from 'vitest';
import { DC_PARTY_FIXTURES } from '../../__fixtures__/dc/party/index.ts';
import { DEMOCRATIC_COMMITTEE, REPUBLICAN_COMMITTEE } from '../../__fixtures__/dc/party/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DC_PARTY_DEMOCRATIC_COMMITTEE,
  DC_PARTY_KEYS,
  DC_PARTY_PRIMARY,
  DC_PARTY_REPUBLICAN_COMMITTEE,
  DC_PARTY_RUN_PLAN_OFFICE_TYPE,
  PARTY_REQUESTS,
  dcPartyPart,
  regularPrimary,
} from './party.ts';

const OFFICIAL_HOSTS = [
  'dcboe.org',
  'www.dcboe.org',
  'electionresults.dcboe.org',
  'code.dccouncil.gov',
];

/** The part composed alone with the federal holidays (a family other than statewide gives none). */
const rules = partRulesForTest('DC', dcPartyPart);

const committeeDeclaration: RuleDeclaration = {
  id: 'dc.dc_party_primary.party_primary',
  trackSet: DC_PARTY_PRIMARY,
  track: 'party_primary',
  // 115 days before a Tuesday primary is always a Saturday, so every calendar moves the first
  // filing day to the Monday after (D.C. Code 1-1021.01); the 2026 calendar shows it.
  rolled: {
    caseId: 'dc-2026-primary-democratic-committee',
    field: 'opensOn',
    unrolled: '2026-02-21',
    direction: 'next_business_day',
  },
};

runStateRulesSuite({
  state: 'DC',
  rules,
  fixtures: DC_PARTY_FIXTURES,
  declaredRules: [committeeDeclaration],
  officialHosts: OFFICIAL_HOSTS,
  // A party's committee is elected on its primary ballot only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
});

const democratic: OfficeRef = fixtureOffice('DC', DEMOCRATIC_COMMITTEE, 'dc party test');
const republican: OfficeRef = fixtureOffice('DC', REPUBLICAN_COMMITTEE, 'dc party test');

/** data/wave-dates.yaml's District row, `basis: computed_from_statute`. */
const COMPUTED_2028_WINDOW = '2028-02-12';

describe('District of Columbia party part', () => {
  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/dc/party.yaml names each id.
    expect(dcPartyPart.family).toBe('party');
    expect(dcPartyPart.schedules).toEqual([
      DC_PARTY_DEMOCRATIC_COMMITTEE,
      DC_PARTY_REPUBLICAN_COMMITTEE,
    ]);
    expect(dcPartyPart.trackSets).toEqual([DC_PARTY_PRIMARY]);
    for (const id of [...dcPartyPart.schedules, ...dcPartyPart.trackSets]) {
      expect(id.startsWith('dc_party_')).toBe(true);
    }
    for (const id of dcPartyPart.schedules) {
      expect(DC_PARTY_FIXTURES.some((f) => f.contests.some((c) => c.office.schedule === id))).toBe(
        true,
      );
    }
    expect(
      DC_PARTY_FIXTURES.flatMap((f) => [...f.contests, ...f.cases]).every((item) =>
        (DC_PARTY_KEYS as readonly string[]).includes(item.office.templateKey),
      ),
    ).toBe(true);
  });

  it('one track of each kind', () => {
    for (const fixture of DC_PARTY_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('DC', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['party_primary']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(dcPartyPart.runPlanOfficeTypes).toEqual([DC_PARTY_RUN_PLAN_OFFICE_TYPE]);
    const tracks: (TrackKind | null)[] = ['party_primary', null];
    for (const track of tracks) {
      const plan = rules.runPlan(DC_PARTY_RUN_PLAN_OFFICE_TYPE, track, '2026-01-15');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        expect(() => {
          assertRunPlanTemplate(plan, 'DC');
        }).not.toThrow();
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
          ['check_eligibility', 'always', null, []],
          ['choose_ballot_line', 'partisan', null, []],
          ['collect_signatures', 'signatures', 'closes_on', ['petition']],
          ['prepare_declaration', 'always', 'closes_on', ['declaration']],
          ['pay_filing_fee', 'fee', 'closes_on', []],
          ['file_paperwork', 'always', 'closes_on', []],
          ['confirm_on_ballot', 'always', null, []],
        ]);
        // The nominating petition is the filing: the anchor's note quotes the Code.
        const collect = plan.steps.find((s) => s.id === 'collect_signatures');
        expect(collect?.note?.quote).toContain('not later than the 90th day before');
      }
    }
    expect(rules.runPlan(DC_PARTY_RUN_PLAN_OFFICE_TYPE, 'independent', '2026-01-15')).toBeNull();
    expect(rules.runPlan(DC_PARTY_RUN_PLAN_OFFICE_TYPE, 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('party-precinct-committee', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan(DC_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('the regular primary is the 1st Tuesday in June of a presidential year, else the 3rd', () => {
    // By hand: 1 June 2028 is a Thursday, so the 1st Tuesday is 6 June; 1 June 2030 is a Saturday,
    // so the 3rd Tuesday is 18 June.
    expect(regularPrimary(2022)).toBe('2022-06-21');
    expect(regularPrimary(2024)).toBe('2024-06-04');
    expect(regularPrimary(2026)).toBe('2026-06-16');
    expect(regularPrimary(2028)).toBe('2028-06-06');
    expect(regularPrimary(2030)).toBe('2030-06-18');
  });

  it('each party has a contest only at a primary its request is published for', () => {
    const years = (office: OfficeRef) =>
      [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2030].flatMap((year) =>
        rules
          .contests({ office, year })
          .map(({ date, kind, party, electsOutright }) => [date, kind, party, electsOutright]),
      );
    expect(years(democratic)).toEqual([
      ['2022-06-21', 'primary', 'democratic', true],
      ['2026-06-16', 'primary', 'democratic', true],
    ]);
    expect(years(republican)).toEqual([
      ['2022-06-21', 'primary', 'republican', true],
      ['2024-06-04', 'primary', 'republican', true],
      ['2026-06-16', 'primary', 'republican', true],
    ]);
    // Each contest cites the Board's own publication of the party's request.
    for (const requests of Object.values(PARTY_REQUESTS)) {
      for (const { evidence } of requests) {
        expect(new URL(evidence.sourceUrl).hostname.endsWith('dcboe.org')).toBe(true);
      }
    }
  });

  it('the filing dates count back from the primary, the first filing day moved to a business day', () => {
    const track = (office: OfficeRef, contest: ContestRef) => {
      const [only, ...rest] = rules.filingTracks({ office, contest });
      expect(rest).toEqual([]);
      return only;
    };
    // 2030 by hand (a primary no published request reaches yet, run for the arithmetic only):
    // 18 June 2030 less 144 days is Friday 25 January; less 115 is Saturday 23 February, so the
    // Monday after, 25 February; less 90 is Wednesday 20 March; less 54 is Thursday 25 April.
    const out = track(democratic, { date: '2030-06-18', kind: 'primary', party: 'democratic' });
    expect([
      out?.petitionOpens?.value,
      out?.opensOn?.value,
      out?.closesOn.value,
      out?.closesTime?.value,
      out?.withdrawalDeadline?.value,
    ]).toEqual(['2030-01-25', '2030-02-25', '2030-03-20', '17:00', '2030-04-25']);
    // 2034, by hand: 20 June 2034 less 115 days is Saturday 25 February; Washington's Birthday is
    // Monday 20 February, so the Monday after is a business day, 27 February.
    const later = track(republican, { date: '2034-06-20', kind: 'primary', party: 'republican' });
    expect(later?.opensOn?.value).toBe('2034-02-27');
    // 2038, by hand: 15 June 2038 less 115 days is Saturday 20 February; Monday 22 February is
    // not Washington's Birthday (the third Monday is 15 February), so 22 February.
    const third = track(republican, { date: '2038-06-15', kind: 'primary', party: 'republican' });
    expect(third?.opensOn?.value).toBe('2038-02-22');
    expect(out?.whereToFile?.value).toBe('the District of Columbia Board of Elections');
    expect([out?.fee?.value, out?.signatures?.value, out?.petitionDue?.value]).toEqual([
      { kind: 'none' },
      { kind: 'range', min: 100, max: 500 },
      '2030-03-20',
    ]);
  });

  it('only a party primary has a track, and no primary has a certification day', () => {
    expect(
      rules.filingTracks({
        office: democratic,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: democratic,
        contest: { date: '2026-06-16', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unserved year or an unknown id throws', () => {
    expect(() => rules.contests({ office: democratic, year: 2021 })).toThrow(RangeError);
    expect(() =>
      dcPartyPart.contests(
        { office: { ...democratic, schedule: 'dc_primary' }, year: 2026 },
        federalHolidayCalendar('DC'),
      ),
    ).toThrow(RangeError);
    expect(() =>
      dcPartyPart.filingTracks(
        {
          office: { ...democratic, trackSet: 'dc_partisan' },
          contest: { date: '2026-06-16', kind: 'primary', party: 'democratic' },
        },
        federalHolidayCalendar('DC'),
      ),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    for (const fixture of DC_PARTY_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes(COMPUTED_2028_WINDOW), fixture.source.title).toBe(false);
      expect(/\b2028-\d\d-\d\d\b/.test(text), fixture.source.title).toBe(false);
    }
  });
});
