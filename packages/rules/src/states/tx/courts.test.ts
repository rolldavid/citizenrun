import { describe, expect, it } from 'vitest';
import { TX_COURTS_FIXTURES } from '../../__fixtures__/tx/courts/index.ts';
import {
  CRIMINAL_APPEALS_JUDGE,
  EIGHTH_COURT_JUSTICE,
  SUPREME_COURT_JUSTICE,
  THIRD_COURT_JUSTICE,
} from '../../__fixtures__/tx/courts/offices.ts';
import type { FixtureOfficeRef } from '../../__fixtures__/tx/courts/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { txBaseRules } from './base.ts';
import {
  TX_COURT_LARGE_APPEALS_DISTRICTS,
  TX_COURT_PARTISAN,
  TX_COURT_RUN_PLAN_OFFICE_TYPES,
  txCourtsPart,
} from './courts.ts';

/** The registered module's holidays (Elec. Code § 1.006; D-951 item 5). */
const holidays = (year: number) => txBaseRules.holidays(year);
/** The part alone, with those holidays. */
const partAlone = partRulesForTest('TX', txCourtsPart, holidays);
/**
 * The part composed with the base whose state general schedule every appellate entry names: the
 * part exports no schedule, so alone it gives the fixture checker no contest to walk the declared
 * rules over. Its tracks are the part's either way.
 */
const rules = composeStateRules({
  state: 'TX',
  holidays,
  parts: [txCourtsPart],
  base: txBaseRules,
});

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tx.tx_court_partisan.party_primary',
    trackSet: TX_COURT_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Election Code § 172.023(a) closes the filing on the second Monday in December (8 to 14 December), a day no holiday of § 1.006 reaches',
    },
  },
  {
    id: 'tx.tx_court_partisan.independent',
    trackSet: TX_COURT_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'the declaration closes on the second Monday in December (§§ 142.002, 172.023) and the petition is due the 30th day after the fourth Tuesday in May, a Thursday from 21 to 27 June (§ 142.006): no holiday of § 1.006 falls on either',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'TX',
    rules,
    fixtures: TX_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.texas.gov', 'legis.texas.gov'],
    // Every appellate judge is a party's nominee chosen at its primary (Elec. Code § 172.001), or
    // an independent candidate (ch. 142).
    partisanOfficeTypes: ['state-appellate-judge'],
    partyPrimaryExempt: false,
  });
});

function office(fixture: FixtureOfficeRef, templateKey = fixture.templateKey): OfficeRef {
  return fixtureOffice('TX', { ...fixture, templateKey }, templateKey);
}

const PRIMARY_2026: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2024: ContestRef = { date: '2024-03-05', kind: 'primary', party: 'democratic' };

function only(o: OfficeRef, contest: ContestRef): TrackOut {
  const tracks = rules.filingTracks({ office: o, contest });
  expect(tracks).toHaveLength(1);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error('no track');
  }
  return track;
}

describe('Texas courts part', () => {
  it('ids carry the family prefix', () => {
    expect(txCourtsPart.family).toBe('courts');
    expect(txCourtsPart.schedules).toEqual([]);
    expect(txCourtsPart.trackSets).toEqual(['tx_court_partisan']);
    // Each id is named by an entry of data/templates/tx/courts.yaml: the pipeline's family test
    // (stages/pilots/tx.courts.test.ts) checks that, since this package reads no template.
    for (const id of [...txCourtsPart.schedules, ...txCourtsPart.trackSets]) {
      expect(id.startsWith('tx_court_')).toBe(true);
    }
    expect(TX_COURT_RUN_PLAN_OFFICE_TYPES).toEqual(['state-appellate-judge']);
  });

  it('composes with the base without a shared id', () => {
    const composed = rules;
    expect(composed.trackSets).toContain('tx_court_partisan');
    expect(composed.schedules).toContain('tx_state_general');
    // The trial courts keep the base's run plans; only the appellate type is the part's.
    expect(composed.runPlan('trial-judge', 'party_primary', '2026-01-15')).toEqual(
      txBaseRules.runPlan('trial-judge', 'party_primary', '2026-01-15'),
    );
    // The contests of an appellate office are the base's state general schedule.
    const supreme = office(SUPREME_COURT_JUSTICE);
    expect(
      composed.contests({ office: supreme, year: 2026 }).map((c) => `${c.date} ${c.kind}`),
    ).toEqual([
      '2026-03-03 primary',
      '2026-03-03 primary',
      '2026-05-26 primary_runoff',
      '2026-05-26 primary_runoff',
      '2026-11-03 general',
    ]);
    expect(
      composed.filingTracks({ office: supreme, contest: PRIMARY_2026 })[0]?.fee?.value,
    ).toEqual({ kind: 'fixed', cents: 375_000 });
  });

  it('one track of each kind', () => {
    for (const fixture of TX_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const tracks = rules.filingTracks({
          office: fixtureOffice('TX', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        });
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('a high court candidate pays the statewide fee and files the judicial petition with it', () => {
    for (const fixture of [SUPREME_COURT_JUSTICE, CRIMINAL_APPEALS_JUDGE]) {
      const track = only(office(fixture), PRIMARY_2026);
      expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 375_000 });
      expect(track.fee?.citation.citation).toBe('Tex. Elec. Code § 172.024(a)(2)');
      // § 172.021(g): 50 signatures from each of the fifteen court of appeals districts.
      expect(track.signatures?.value).toEqual({ kind: 'fixed', count: 750 });
      expect(track.signatures?.citation.citation).toBe('Tex. Elec. Code § 172.021(g)');
      expect(track.alternatives).toEqual([
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: expect.objectContaining({ value: { kind: 'fixed', count: 5_000 } }),
        },
      ]);
      expect(track.whereToFile?.value).toBe('the state chair');
    }
    // Before the fifteenth district (1 September 2024) the total is not the guide's 750.
    expect(only(office(SUPREME_COURT_JUSTICE), PRIMARY_2024).signatures).toBeNull();
    // The chief justice and the presiding judge are high court offices too.
    expect(
      only(office(SUPREME_COURT_JUSTICE, 'supreme-court-chief-justice'), PRIMARY_2026).fee?.value,
    ).toEqual({ kind: 'fixed', cents: 375_000 });
    expect(
      only(
        office(CRIMINAL_APPEALS_JUDGE, 'court-of-criminal-appeals-presiding-judge'),
        PRIMARY_2026,
      ).fee?.value,
    ).toEqual({ kind: 'fixed', cents: 375_000 });
  });

  it('a court of appeals fee and petition follow the district', () => {
    const third = only(office(THIRD_COURT_JUSTICE), PRIMARY_2026);
    expect(third.fee?.value).toEqual({ kind: 'fixed', cents: 250_000 });
    expect(third.fee?.citation.citation).toBe('Tex. Elec. Code § 172.024(a)(8)');
    expect(third.signatures?.value).toEqual({ kind: 'fixed', count: 250 });
    expect(third.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 750 });
    const eighth = only(office(EIGHTH_COURT_JUSTICE), PRIMARY_2026);
    expect(eighth.fee?.value).toEqual({ kind: 'fixed', cents: 187_500 });
    expect(eighth.fee?.citation.citation).toBe('Tex. Elec. Code § 172.024(a)(7)');
    expect(eighth.signatures?.value).toEqual({ kind: 'none' });
    expect(eighth.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 500 });
    // The guide's list of districts the larger fee and the judicial petition reach.
    expect([...TX_COURT_LARGE_APPEALS_DISTRICTS].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 14, 15,
    ]);
    const fifteenth = only(
      office(THIRD_COURT_JUSTICE, 'court-of-appeals-15-chief-justice'),
      PRIMARY_2026,
    );
    expect(fifteenth.fee?.value).toEqual({ kind: 'fixed', cents: 250_000 });
    // An appellate key no court names has no fee the part can place.
    expect(only(office(THIRD_COURT_JUSTICE, 'appellate-court-x'), PRIMARY_2026).fee).toBeNull();
  });

  it('an independent candidate files a petition only', () => {
    const supreme = only(office(SUPREME_COURT_JUSTICE), GENERAL_2026);
    expect(supreme.fee?.value).toEqual({ kind: 'none' });
    expect(supreme.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 1,
      base: 'last_governor',
    });
    expect(supreme.whereToFile?.value).toBe('the secretary of state');
    // The fifteenth district holds every county (Gov't Code § 22.201(p)), but its independent
    // candidates petition as a district office's do: the 2026 guide's table gives "5% 500".
    expect(
      only(office(THIRD_COURT_JUSTICE, 'court-of-appeals-15-justice-place-2'), GENERAL_2026)
        .signatures?.value,
    ).toEqual({ kind: 'fixed', count: 500 });
    expect(only(office(EIGHTH_COURT_JUSTICE), GENERAL_2026).signatures?.value).toEqual({
      kind: 'fixed',
      count: 500,
    });
  });

  it('no closing hour without a source', () => {
    for (const fixture of TX_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: fixtureOffice('TX', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value).toBe('18:00');
            expect(track.closesTime.citation.quote).toContain('6 p.m.');
          }
        }
      }
    }
  });

  it('a runoff contest has no track, and an unserved year none either', () => {
    expect(
      rules.filingTracks({
        office: office(SUPREME_COURT_JUSTICE),
        contest: { date: '2026-05-26', kind: 'primary_runoff', party: 'republican' },
      }),
    ).toEqual([]);
    expect(() =>
      rules.filingTracks({
        office: office(SUPREME_COURT_JUSTICE),
        contest: { date: '2022-03-01', kind: 'primary', party: 'republican' },
      }),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = ['party_primary', 'independent', null];
    for (const track of tracks) {
      const plan = rules.runPlan('state-appellate-judge', track, '2026-01-15');
      if (plan === null) {
        throw new Error(`no plan for ${String(track)}`);
      }
      assertRunPlanTemplate(plan, 'TX');
      expect(plan.steps.map((s) => s.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'register_committee',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
    }
    const primary = rules.runPlan('state-appellate-judge', 'party_primary', '2026-01-15');
    expect(primary?.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('closes_on');
    expect(primary?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Tex. Elec. Code § 141.0311(b); Tex. Elec. Code § 52.031',
    );
    const independent = rules.runPlan('state-appellate-judge', 'independent', '2026-01-15');
    expect(independent?.steps.find((s) => s.id === 'file_paperwork')?.anchor).toBe('petition_due');
    // Not the part's office type, and not before the cited texts are in force.
    expect(partAlone.runPlan('trial-judge', 'party_primary', '2026-01-15')).toBeNull();
    expect(partAlone.runPlan('state-appellate-judge', 'party_primary', '2025-08-31')).toBeNull();
    // Alone, the part gives the same tracks as composed.
    const supreme = office(SUPREME_COURT_JUSTICE);
    expect(partAlone.filingTracks({ office: supreme, contest: PRIMARY_2026 })).toEqual(
      rules.filingTracks({ office: supreme, contest: PRIMARY_2026 }),
    );
  });
});
