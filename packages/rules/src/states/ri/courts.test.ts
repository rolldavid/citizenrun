// Rhode Island's courts family part, run alone on Rhode Island's legal holidays: the Department of
// State's published 2024 and 2026 election calendar guides and its 2022 press releases through the
// shared fixture checker for Tiverton's judge of probate, and cases whose expected dates are worked
// by hand from R.I. Gen. Laws §§ 17-1-7, 17-12-4, 17-14-1, 17-14-4, 17-14-7, 17-14-11, 17-14-13,
// 17-14-15, 17-15-1 (with P.L. 2026, ch. 13), 17-15-7 and 17-18-5 and the holidays of § 25-1-1,
// never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { RI_COURTS_FIXTURES } from '../../__fixtures__/ri/courts/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FAMILY_COURT_MAGISTRATES,
  JUDICIAL_SELECTION,
  JUSTICES_OF_THE_PEACE,
  PROBATE_JUDGE_ELECTION,
  RI_COURTS_BASES,
  RI_COURT_PROBATE,
  RI_COURT_PROBATE_TRACKS,
  RI_COURT_RUN_PLAN_OFFICE_TYPES,
  SUPREME_COURT_SELECTION,
  TENURE,
  riCourtPrimaryDate,
  riCourtsPart,
} from './courts.ts';
import { riHolidays } from './holidays.ts';

// The family test runs on Rhode Island's own holidays (§ 25-1-1, the statewide family's list): the
// never-roll proofs walk the module to 2060 over them.
const rules = partRulesForTest('RI', riCourtsPart, riHolidays);

const NEVER_ROLLS_DECLARATION =
  '§ 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); § 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of § 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so § 17-1-7 never moves either day';

function declare(track: TrackKind): RuleDeclaration {
  return {
    id: `ri.${RI_COURT_PROBATE_TRACKS}.${track}`,
    trackSet: RI_COURT_PROBATE_TRACKS,
    track,
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  };
}

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  declare('party_primary'),
  declare('independent'),
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'RI',
    rules,
    fixtures: RI_COURTS_FIXTURES,
    declaredRules,
    // The state portal (the Department of State's press releases), the City of Providence (its
    // copies of the Department's calendar guides), the Department's and the Board's own hosts,
    // and the General Assembly's statutes.
    officialHosts: [
      'www.ri.gov',
      'providenceri.gov',
      'vote.sos.ri.gov',
      'elections.ri.gov',
      'webserver.rilegislature.gov',
    ],
    partisanOfficeTypes: ['trial-judge'],
    partyPrimaryExempt: false,
  });
});

const TIVERTON_PROBATE: OfficeRef = {
  state: 'RI',
  templateKey: 'tiverton-probate-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'township',
  countyGeoid: '44005',
  partisan: true,
  schedule: RI_COURT_PROBATE,
  trackSet: RI_COURT_PROBATE_TRACKS,
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: 15938,
  derivedCycle: null,
};

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  expect(tracks.map((t) => t.track)).toEqual([kind]);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return track;
}

const dates = (t: TrackOut) => ({
  opensOn: t.opensOn?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
  petitionOpens: t.petitionOpens?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  withdrawal: t.withdrawalDeadline?.value ?? null,
});

const contestsOf = (year: number) =>
  rules
    .contests({ office: TIVERTON_PROBATE, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('RI courts part', () => {
  it('ids carry the family prefix', () => {
    expect(riCourtsPart.family).toBe('courts');
    // The family expansion test checks that data/templates/ri/courts.yaml names each of them.
    expect(riCourtsPart.schedules).toEqual(['ri_court_probate']);
    expect(riCourtsPart.trackSets).toEqual(['ri_court_probate']);
    for (const id of [...riCourtsPart.schedules, ...riCourtsPart.trackSets]) {
      expect(id).toMatch(/^ri_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(riCourtsPart.schedules);
    expect(rules.trackSets).toEqual(riCourtsPart.trackSets);
  });

  it("Tiverton's judge of probate in every even year", async () => {
    await eachZone(() => {
      // § 17-18-5: the biennial November election of the even years; § 17-15-7(a)(8): town
      // officials nominated at the September primary of both major parties.
      expect(contestsOf(2022)).toEqual([
        '2022-09-13 primary democratic',
        '2022-09-13 primary republican',
        '2022-11-08 general',
      ]);
      expect(contestsOf(2023)).toEqual([]);
      expect(contestsOf(2024)).toEqual([
        '2024-09-10 primary democratic',
        '2024-09-10 primary republican',
        '2024-11-05 general',
      ]);
      expect(contestsOf(2026)).toEqual([
        '2026-09-09 primary democratic',
        '2026-09-09 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestsOf(2027)).toEqual([]);
      expect(contestsOf(2028)).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
      const contests = rules.contests({ office: TIVERTON_PROBATE, year: 2026 });
      expect(contests.map((c) => c.dateCitation.citation)).toEqual([
        'R.I. Gen. Laws § 17-15-1',
        'R.I. Gen. Laws § 17-15-1',
        'R.I. Gen. Laws § 17-18-5',
      ]);
      expect(contests.every((c) => !c.electsOutright)).toBe(true);
      expect(() => rules.contests({ office: TIVERTON_PROBATE, year: 2021 })).toThrow(RangeError);
    });
  });

  it('the primary moves to the Wednesday after a Labor Day Tuesday', async () => {
    await eachZone(() => {
      // The eighth Tuesday before the general: 13 September 2022, 10 September 2024, 8 September
      // 2026 (the day after Labor Day: Wednesday 9 September from P.L. 2026, ch. 13), 12 September
      // 2028 and 7 September 2032 (the day after Labor Day: Wednesday 8 September).
      expect([2022, 2024, 2026, 2028, 2032].map(riCourtPrimaryDate)).toEqual([
        '2022-09-13',
        '2024-09-10',
        '2026-09-09',
        '2028-09-12',
        '2032-09-08',
      ]);
    });
  });

  it('the June declaration period and the local papers', async () => {
    await eachZone(() => {
      // 2026: the last Monday, Tuesday and Wednesday in June are 22 to 24 June; papers prepared
      // within two business days of the endorsements on Friday 26 June: Tuesday 30 June; due on the
      // 60th day before Tuesday 8 September: Friday 10 July; a local candidate withdraws by the next
      // business day after it (§§ 17-14-13, 17-14-15): Monday 13 July.
      const party = only(
        rules.filingTracks({ office: TIVERTON_PROBATE, contest: primary('2026-09-09') }),
        'party_primary',
      );
      expect(dates(party)).toEqual({
        opensOn: '2026-06-22',
        closesOn: '2026-06-24',
        closesTime: '16:00',
        petitionOpens: '2026-06-30',
        petitionDue: '2026-07-10',
        withdrawal: '2026-07-13',
      });
      const independent = only(
        rules.filingTracks({ office: TIVERTON_PROBATE, contest: general('2026-11-03') }),
        'independent',
      );
      expect(dates(independent)).toEqual(dates(party));
      expect(party.whereToFile?.value).toBe(
        'The local board of canvassers of the city or town where the candidate is registered to vote',
      );
      expect(party.withdrawalDeadline?.citation.citation).toBe('R.I. Gen. Laws § 17-14-15');
      expect(party.fee?.value).toEqual({ kind: 'none' });
      // 2024: 24 to 26 June; papers due Friday 12 July; withdrawals Monday 15 July; no § 17-14-4
      // day before P.L. 2024, ch. 122 took effect.
      expect(
        dates(
          only(
            rules.filingTracks({ office: TIVERTON_PROBATE, contest: primary('2024-09-10') }),
            'party_primary',
          ),
        ),
      ).toEqual({
        opensOn: '2024-06-24',
        closesOn: '2024-06-26',
        closesTime: '16:00',
        petitionOpens: null,
        petitionDue: '2024-07-12',
        withdrawal: '2024-07-15',
      });
    });
  });

  it('fifty signers for a party nomination, no count stated for an independent', async () => {
    await eachZone(() => {
      const sig = (contest: ContestRef) =>
        rules
          .filingTracks({ office: TIVERTON_PROBATE, contest })
          .map((t) => [t.track, t.signatures?.value ?? null, t.signatures?.citation.citation]);
      expect(sig(primary('2026-09-09', 'republican'))).toEqual([
        ['party_primary', { kind: 'fixed', count: 50 }, 'R.I. Gen. Laws § 17-14-7(h)'],
      ]);
      expect(sig(general('2026-11-03'))).toEqual([['independent', null, undefined]]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...[2022, 2024, 2026, 2028, 2030].flatMap((year) =>
          rules.contests({ office: TIVERTON_PROBATE, year }),
        ),
        ...RI_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
      ];
      for (const contest of contests) {
        const kinds = rules.filingTracks({ office: TIVERTON_PROBATE, contest }).map((t) => t.track);
        expect(new Set(kinds).size, contest.date).toBe(kinds.length);
        expect(kinds, contest.date).toEqual([
          contest.kind === 'primary' ? 'party_primary' : 'independent',
        ]);
      }
      // A runoff or special contest the module never gives has no track.
      expect(
        rules.filingTracks({
          office: TIVERTON_PROBATE,
          contest: { date: '2026-12-01', kind: 'special', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of RI_COURTS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          for (const t of rules.filingTracks({
            office: TIVERTON_PROBATE,
            contest: fixtureCase.contest,
          })) {
            expect(t.closesTime?.citation.citation, fixtureCase.id).toBe(
              'R.I. Gen. Laws § 17-14-1',
            );
            expect(t.closesTime?.citation.quote, fixtureCase.id).toContain(
              'four o’clock (4:00) p.m.',
            );
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(riCourtsPart.runPlanOfficeTypes).toEqual(RI_COURT_RUN_PLAN_OFFICE_TYPES);
    expect(RI_COURT_RUN_PLAN_OFFICE_TYPES).toEqual(['trial-judge']);
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('trial-judge', track, '2026-03-01');
      expect(plan, track).not.toBeNull();
      if (plan !== null) {
        expect(() => {
          assertRunPlanTemplate(plan, 'RI');
        }).not.toThrow();
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'petition_due'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
          'R.I. Gen. Laws § 17-14-11(a)',
        );
      }
    }
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2026-03-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2024-12-31')).toBeNull();
    expect(rules.runPlan('trial-judge', null, '2026-03-01')).toBeNull();
    // No other court office type is elected, so the API keeps the generic template for them.
    expect(rules.runPlan('state-appellate-judge', 'party_primary', '2026-03-01')).toBeNull();
    expect(rules.runPlan('justice-of-the-peace', 'independent', '2026-03-01')).toBeNull();
  });

  it('the appointed courts rest on their sections', () => {
    for (const basis of RI_COURTS_BASES) {
      expect(new URL(basis.sourceUrl).protocol).toBe('https:');
      expect(['webserver.rilegislature.gov', 'rilegislature.gov']).toContain(
        new URL(basis.sourceUrl).hostname,
      );
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    expect(JUDICIAL_SELECTION.quote).toContain(
      'by and with the advice and consent of the senate, shall appoint said person to the court where the vacancy occurs',
    );
    expect(SUPREME_COURT_SELECTION.quote).toContain(
      'The governor shall fill any vacancy of any justice of the Rhode Island supreme court',
    );
    expect(TENURE.quote).toContain('shall hold office during good behavior');
    expect(FAMILY_COURT_MAGISTRATES.quote).toContain('may appoint magistrates');
    expect(JUSTICES_OF_THE_PEACE.quote).toContain(
      'no justice of the peace shall be elected by the qualified electors',
    );
    expect(PROBATE_JUDGE_ELECTION.quote).toContain(
      'any town may at the election of town officers elect a judge of probate for the city or town',
    );
  });

  it('unknown ids are refused', () => {
    const calendar = (year: number) => riHolidays(year);
    expect(() =>
      riCourtsPart.contests(
        { office: { ...TIVERTON_PROBATE, schedule: 'ri_court_other' }, year: 2026 },
        calendar,
      ),
    ).toThrow(new RangeError('RI courts: unknown schedule ri_court_other'));
    expect(() =>
      riCourtsPart.filingTracks(
        {
          office: { ...TIVERTON_PROBATE, trackSet: 'ri_court_other' },
          contest: general('2026-11-03'),
        },
        calendar,
      ),
    ).toThrow(new RangeError('RI courts: unknown track set ri_court_other'));
  });

  it('no certification day', () => {
    expect(
      rules.certificationDate({ office: TIVERTON_PROBATE, contest: general('2026-11-03') }),
    ).toBeNull();
  });
});
