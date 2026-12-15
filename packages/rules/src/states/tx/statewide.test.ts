// Texas's statewide family: the fixtures of the offices its fragment adds, run through the base
// module composed with the family's part on the state's holidays (the part adds no schedule or
// track set, so alone it answers nothing). Every expected value is worked by hand from the cited
// sections and the published calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TX_STATEWIDE_FIXTURES } from '../../__fixtures__/tx/statewide/index.ts';
import {
  AGRICULTURE_COMMISSIONER,
  RAILROAD_COMMISSIONER,
} from '../../__fixtures__/tx/statewide/offices.ts';
import type { FixtureOfficeRef } from '../../__fixtures__/tx/statewide/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { txBaseRules } from './base.ts';
import { txHolidays } from './holidays.ts';
import { TX_STATEWIDE_RUN_PLAN_TYPES, txStatewidePart } from './statewide.ts';

const alone = partRulesForTest('TX', txStatewidePart, txHolidays);
const rules = composeStateRules({
  state: 'TX',
  holidays: txHolidays,
  parts: [txStatewidePart],
  base: txBaseRules,
});

// The two (track set, track) pairs the fixtures exercise, declared as the state's test declares
// them: §§ 172.023(a) and 142.006 put every rolled field on a weekday no holiday of § 1.006 reaches.
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tx.tx_partisan.party_primary',
    trackSet: 'tx_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Election Code § 172.023(a) closes the filing on the second Monday in December (8 to 14 December), a day no holiday of § 1.006 reaches',
    },
  },
  {
    id: 'tx.tx_partisan.independent',
    trackSet: 'tx_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'the declaration closes on the second Monday in December (§§ 142.002, 172.023) and the petition is due the 30th day after the fourth Tuesday in May, a Thursday from 21 to 27 June (§ 142.006): no holiday of § 1.006 falls on either',
    },
  },
];

runStateRulesSuite({
  state: 'TX',
  rules,
  fixtures: TX_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.texas.gov'],
  partisanOfficeTypes: ['statewide-executive-other', 'oil-gas-land-commission'],
  partyPrimaryExempt: false,
});

function office(ref: FixtureOfficeRef): OfficeRef {
  return {
    state: 'TX',
    countyGeoid: null,
    partisan: false,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    jurisdictionKind: 'state',
    ...ref,
  };
}

const AGRICULTURE = office(AGRICULTURE_COMMISSIONER);
const RAILROAD = office(RAILROAD_COMMISSIONER);
/** The elected trustees of the Employees Retirement System's board (Gov't Code § 815.003). */
const ERS_TRUSTEE = office({
  templateKey: 'ers-elected-trustee',
  officeTypeId: 'pension-board',
  jurisdictionKind: 'state',
  schedule: 'tx_no_public_election',
  trackSet: 'tx_local',
});

const primary = (date: string): ContestRef => ({ date, kind: 'primary', party: 'republican' });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function contestDates(of: OfficeRef, year: number): readonly string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${c.party ?? '-'}`);
}

describe('TX statewide part', () => {
  it('ids carry the family prefix', () => {
    // The part declares no id: every schedule and track set its fragment names is one of these
    // base ids (that the fragment names only them is checked by the family's expansion test).
    expect(txStatewidePart.schedules).toEqual([]);
    expect(txStatewidePart.trackSets).toEqual([]);
    for (const id of ['tx_state_general', 'tx_no_public_election']) {
      expect(id).toMatch(/^tx_[a-z0-9_]+$/);
      expect(txBaseRules.schedules).toContain(id);
    }
    for (const id of ['tx_partisan', 'tx_local']) {
      expect(id).toMatch(/^tx_[a-z0-9_]+$/);
      expect(txBaseRules.trackSets).toContain(id);
    }
    expect(rules.schedules).toEqual(txBaseRules.schedules);
    expect(rules.trackSets).toEqual(txBaseRules.trackSets);
  });

  it('alone the part answers nothing', async () => {
    await eachZone(() => {
      expect(alone.contests({ office: RAILROAD, year: 2026 })).toEqual([]);
      expect(alone.filingTracks({ office: RAILROAD, contest: primary('2026-03-03') })).toEqual([]);
      expect(
        alone.certificationDate({ office: RAILROAD, contest: general('2026-11-03') }),
      ).toBeNull();
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = TX_STATEWIDE_FIXTURES.flatMap((fixture) => [
        ...fixture.contests.flatMap((c) =>
          rules
            .contests({ office: office(c.office), year: c.year })
            .map((out) => ({ ref: office(c.office), contest: out })),
        ),
        ...fixture.cases.map((c) => ({ ref: office(c.office), contest: c.contest })),
      ]);
      expect(contests.length).toBeGreaterThan(0);
      for (const { ref, contest } of contests) {
        const kinds = rules.filingTracks({ office: ref, contest }).map((t) => t.track);
        expect(new Set(kinds).size, `${ref.templateKey} ${contest.date}`).toBe(kinds.length);
      }
    });
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = ['party_primary', 'independent', null];
    // The part answers `pension-board` with no state template.
    expect(TX_STATEWIDE_RUN_PLAN_TYPES).toEqual(['pension-board']);
    for (const track of tracks) {
      expect(rules.runPlan('pension-board', track, '2027-03-01')).toBeNull();
    }
    // The executive types the fragment adds keep the base's templates, which pass the check.
    for (const type of ['statewide-executive-other', 'oil-gas-land-commission']) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2025-11-15');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'TX');
          }).not.toThrow();
          expect(plan).toEqual(txBaseRules.runPlan(type, track, '2025-11-15'));
        }
      }
    }
  });

  it('the new offices are elected at the general election for state officers', async () => {
    await eachZone(() => {
      // § 41.007(a), (b) and § 41.002: the first Tuesday in March, the fourth Tuesday in May and
      // the first Tuesday after the first Monday in November of the even year. Which even years an
      // office is up in is its stagger group's (the pipeline's filter); no contest in an odd year.
      const cycle2030 = [
        '2030-03-05 primary democratic',
        '2030-03-05 primary republican',
        '2030-05-28 primary_runoff democratic',
        '2030-05-28 primary_runoff republican',
        '2030-11-05 general -',
      ];
      expect(contestDates(AGRICULTURE, 2030)).toEqual(cycle2030);
      expect(contestDates(RAILROAD, 2030)).toEqual(cycle2030);
      expect(contestDates(AGRICULTURE, 2027)).toEqual([]);
      expect(contestDates(RAILROAD, 2029)).toEqual([]);
      expect(rules.contests({ office: RAILROAD, year: 2030 }).map((c) => c.electsOutright)).toEqual(
        [false, false, false, false, false],
      );
    });
  });

  it('statewide offices file with the state chair at the statewide fee', async () => {
    await eachZone(() => {
      for (const ref of [AGRICULTURE, RAILROAD]) {
        const [party] = rules.filingTracks({ office: ref, contest: primary('2026-03-03') });
        // § 172.024(a)(2): $3,750 for an office elected statewide; § 172.025(1): 5,000 signatures
        // in lieu of the fee; § 172.022(a)(1): the state chair, for a statewide office.
        expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 375_000 });
        expect(party?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
          ['petition_in_lieu_of_fee', { kind: 'fixed', count: 5_000 }],
        ]);
        expect(party?.whereToFile?.value).toBe('the state chair');
        const [independent] = rules.filingTracks({ office: ref, contest: general('2026-11-03') });
        // § 142.007(1): one percent of the votes for governor at the last gubernatorial election;
        // § 142.005(1): the secretary of state, for a statewide office.
        expect(independent?.signatures?.value).toEqual({
          kind: 'percent_of_votes',
          percent: 1,
          base: 'last_governor',
        });
        expect(independent?.whereToFile?.value).toBe('the secretary of state');
      }
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      // § 815.003(d): the board holds the trustees' elections before August 31 of each odd year,
      // on a day the statute leaves to the board (D-330): no contest, so no track is ever asked
      // for, and no certification.
      for (let year = 2022; year <= 2032; year += 1) {
        expect(rules.contests({ office: ERS_TRUSTEE, year }), String(year)).toEqual([]);
      }
      expect(
        rules.certificationDate({ office: ERS_TRUSTEE, contest: general('2027-08-01') }),
      ).toBeNull();
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of TX_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: office(fixtureCase.office),
            contest: fixtureCase.contest,
          });
          for (const track of tracks) {
            if (track.closesTime === null) {
              continue;
            }
            expect(track.closesTime.value, fixtureCase.id).toBe('18:00');
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('6 p.m.');
          }
        }
      }
    });
  });

  it('the holidays are the base module’s', () => {
    for (const year of [2022, 2026, 2028, 2060]) {
      expect(txHolidays(year)).toEqual(txBaseRules.holidays(year));
    }
    // Two the national list lacks: Texas Independence Day and the Friday after Thanksgiving.
    expect(txHolidays(2026).holidays.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2026-03-02', '2026-11-27']),
    );
  });
});
