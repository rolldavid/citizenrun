import { describe, expect, it } from 'vitest';
import { AR_PARTY_FIXTURES } from '../../__fixtures__/ar/party/index.ts';
import {
  CALHOUN_COMMITTEE_MEMBER,
  PULASKI_COMMITTEE_MEMBER,
} from '../../__fixtures__/ar/party/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AR_PARTY_COMMITTEE,
  AR_PARTY_RUN_PLAN_OFFICE_TYPE,
  COUNTY_COMMITTEE_KEY,
  arPartyPart,
  preferentialPrimary,
} from './party.ts';

const OFFICIAL_HOSTS = ['sos.arkansas.gov', 'sbec.arkansas.gov', 'arkleg.state.ar.us'];

// The family test runs on the federal list (D-951); the state's own holidays are the statewide
// family's. The one moved date, Veterans Day 2025, is on both lists.
const rules = partRulesForTest('AR', arPartyPart);

// The 2026 party filing period ended by statute at noon on the eighth day after Monday November 3,
// 2025: Tuesday November 11, Veterans Day; the handbook moves it to Wednesday November 12 (7-1-108).
const committeeDeclaration: RuleDeclaration = {
  id: 'ar.ar_party_committee.party_primary',
  trackSet: AR_PARTY_COMMITTEE,
  track: 'party_primary',
  rolled: {
    caseId: 'ar-2026-primary-pulaski-committee-republican',
    field: 'closesOn',
    unrolled: '2025-11-11',
    direction: 'next_business_day',
  },
};

runStateRulesSuite({
  state: 'AR',
  rules,
  fixtures: AR_PARTY_FIXTURES,
  declaredRules: [committeeDeclaration],
  officialHosts: OFFICIAL_HOSTS,
  // The committee members are chosen in each party's primary only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
});

const pulaski: OfficeRef = fixtureOffice('AR', PULASKI_COMMITTEE_MEMBER, 'ar party test');
const calhoun: OfficeRef = fixtureOffice('AR', CALHOUN_COMMITTEE_MEMBER, 'ar party test');

describe('Arkansas party part', () => {
  it('ids carry the family prefix', () => {
    expect(arPartyPart.family).toBe('party');
    expect(arPartyPart.schedules).toEqual([AR_PARTY_COMMITTEE]);
    expect(arPartyPart.trackSets).toEqual([AR_PARTY_COMMITTEE]);
    // The pipeline's family test checks that data/templates/ar/party.yaml names each id.
    for (const id of [...arPartyPart.schedules, ...arPartyPart.trackSets]) {
      expect(id.startsWith('ar_party_')).toBe(true);
    }
    for (const id of arPartyPart.schedules) {
      expect(AR_PARTY_FIXTURES.some((f) => f.contests.some((c) => c.office.schedule === id))).toBe(
        true,
      );
    }
    for (const id of arPartyPart.trackSets) {
      expect(AR_PARTY_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === id))).toBe(
        true,
      );
    }
    const keys = AR_PARTY_FIXTURES.flatMap((f) => [...f.contests, ...f.cases]).map(
      (item) => item.office.templateKey,
    );
    expect([...new Set(keys)]).toEqual([COUNTY_COMMITTEE_KEY]);
  });

  it('one track of each kind', () => {
    for (const fixture of AR_PARTY_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('AR', contest.office, contest.id);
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
    expect(arPartyPart.runPlanOfficeTypes).toEqual([AR_PARTY_RUN_PLAN_OFFICE_TYPE]);
    const plan = rules.runPlan(AR_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2025-11-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      expect(() => {
        assertRunPlanTemplate(plan, 'AR');
      }).not.toThrow();
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
        ['check_eligibility', 'always', null],
        ['choose_ballot_line', 'partisan', null],
        ['collect_signatures', 'signatures', 'petition_due'],
        ['prepare_declaration', 'always', 'closes_on'],
        ['pay_filing_fee', 'fee', 'closes_on'],
        ['file_paperwork', 'always', 'closes_on'],
        ['confirm_on_ballot', 'always', null],
      ]);
      const ballot = plan.steps.find((s) => s.id === 'choose_ballot_line');
      expect(ballot?.note?.ruleCitation).toBe('Ark. Code § 7-3-104(a)(2)(B)');
      const fee = plan.steps.find((s) => s.id === 'pay_filing_fee');
      expect(fee?.note?.quote).toContain('set by the county committee');
    }
    // No independent or write-in filer, no other office type, nothing before the served years.
    for (const track of ['independent', 'write_in', 'nonpartisan', null] as (TrackKind | null)[]) {
      expect(rules.runPlan(AR_PARTY_RUN_PLAN_OFFICE_TYPE, track, '2025-11-01')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2025-11-01')).toBeNull();
    expect(rules.runPlan(AR_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('the committees are elected at the preferential primary of every even year', () => {
    // Worked by hand: 2022, four weeks before the third Tuesday in June (21 June), 24 May; 2024, the
    // first Tuesday after the first Monday in March, 5 March; from Act 405 of 2025 every year the
    // same: 3 March 2026, 7 March 2028, 5 March 2030.
    const expected: Record<number, string> = {
      2022: '2022-05-24',
      2024: '2024-03-05',
      2026: '2026-03-03',
      2028: '2028-03-07',
      2030: '2030-03-05',
    };
    for (let year = 2022; year <= 2031; year += 1) {
      const contests = rules.contests({ office: calhoun, year });
      const date = expected[year];
      if (date === undefined) {
        expect(contests, String(year)).toEqual([]);
        continue;
      }
      expect(preferentialPrimary(year).value).toBe(date);
      expect(
        contests.map(({ date: d, kind, party, electsOutright }) => [
          d,
          kind,
          party,
          electsOutright,
        ]),
      ).toEqual([
        [date, 'primary', 'democratic', true],
        [date, 'primary', 'republican', true],
      ]);
    }
  });

  it('the party filing period: opens and closes at noon, the party sets its own fee', () => {
    const contest: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'democratic' };
    for (const office of [pulaski, calhoun]) {
      const tracks = rules.filingTracks({ office, contest });
      expect(tracks).toHaveLength(1);
      const [track] = tracks;
      expect(track?.track).toBe('party_primary');
      expect([track?.opensOn?.value, track?.closesOn.value, track?.closesTime?.value]).toEqual([
        '2025-11-03',
        '2025-11-12',
        '12:00',
      ]);
      expect(track?.closesOn.citation.citation).toBe(
        'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025',
      );
      expect(track?.whereToFile?.citation.citation).toBe('Ark. Code §§ 7-7-203(c)(2), 7-7-301(a)');
      // The county committee sets the fee (§ 7-7-301(a)); no petition is filed.
      expect([track?.fee, track?.signatures?.value, track?.petitionDue]).toEqual([
        null,
        { kind: 'none' },
        null,
      ]);
    }
    // 2028 by hand: the first Monday in November 2027 is the 1st; the eighth day after, Tuesday 9
    // November, is no holiday.
    const [track2028] = rules.filingTracks({
      office: pulaski,
      contest: { date: '2028-03-07', kind: 'primary', party: 'republican' },
    });
    expect([track2028?.opensOn?.value, track2028?.closesOn.value]).toEqual([
      '2027-11-01',
      '2027-11-09',
    ]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of AR_PARTY_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AR', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote).toMatch(/noon/);
          }
        }
      }
    }
  });

  it('only a party primary has a track, and no primary has a certification day', () => {
    expect(
      rules.filingTracks({
        office: pulaski,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: pulaski,
        contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unserved year or an unknown id throws', () => {
    expect(() => rules.contests({ office: pulaski, year: 2021 })).toThrow(RangeError);
    const holidays = (year: number) => ({ state: 'AR', year, holidays: [] });
    expect(() =>
      arPartyPart.contests(
        { office: { ...pulaski, schedule: 'ar_preferential_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    const contest: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'democratic' };
    expect(() =>
      arPartyPart.filingTracks({ office: { ...pulaski, trackSet: 'ar_party' }, contest }, holidays),
    ).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({ office: { ...pulaski, templateKey: 'chair' }, contest }),
    ).toThrow(RangeError);
  });
});
