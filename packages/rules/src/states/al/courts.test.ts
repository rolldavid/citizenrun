import { describe, expect, it } from 'vitest';
import { AL_COURTS_FIXTURES } from '../../__fixtures__/al/courts/index.ts';
import {
  ASSOCIATE_JUSTICE,
  CIRCUIT_JUDGE_TENTH,
  PROBATE_JUDGE_JEFFERSON,
} from '../../__fixtures__/al/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AL_COURT_COUNTY,
  AL_COURT_JUDICIAL,
  AL_COURT_STATE,
  DECLARATION_2024,
  alCourtsPart,
  primaryDay,
  runoffDay,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('AL', alCourtsPart);

const FALLS_WHERE_IT_FALLS =
  'Ala. Code § 17-13-5(a) fixes the declaration on the 116th day before the primary, always a Friday, and the 2024 calendar keeps it on Friday, November 10, 2023, the observed Veterans Day';
const NEVER_ROLLS_PETITION =
  'Ala. Code § 17-9-3(a)(3) makes the petition due on the day of the primary: the first Tuesday in March (March 1 to 7), the fourth Tuesday in May to 2024 (May 22 to 28) or the Tuesday before Memorial Day from 2025 (May 19 to 25), when no holiday of the list falls';

function declarations(trackSet: string): RuleDeclaration[] {
  return [
    {
      id: `al.${trackSet}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: {
        fallsWhereItFalls: true,
        fields: ['closesOn'],
        on: { daysBeforeContest: 116 },
        statute: DECLARATION_2024,
        reason: FALLS_WHERE_IT_FALLS,
      },
    },
    {
      id: `al.${trackSet}.independent`,
      trackSet,
      track: 'independent',
      rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_PETITION },
    },
  ];
}

const declaredRules: readonly RuleDeclaration[] = [
  ...declarations(AL_COURT_STATE),
  ...declarations(AL_COURT_COUNTY),
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'AL',
    rules,
    fixtures: AL_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.alabama.gov', 'alison.legislature.state.al.us'],
    // Every judge is nominated at a party primary or by an independent's petition (§§ 17-13-5, 17-9-3).
    partisanOfficeTypes: ['state-appellate-judge', 'trial-judge'],
    partyPrimaryExempt: false,
  });
});

function office(fixture: typeof ASSOCIATE_JUSTICE): OfficeRef {
  return fixtureOffice('AL', fixture, fixture.templateKey);
}

const justice = office(ASSOCIATE_JUSTICE);
const circuit = office(CIRCUIT_JUDGE_TENTH);
const probate = office(PROBATE_JUDGE_JEFFERSON);

function tracks(of: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: of, contest });
}

const dates = (of: OfficeRef, year: number) =>
  rules.contests({ office: of, year }).map((c) => [c.date, c.kind, c.party]);

describe('Alabama courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(AL_COURTS_FIXTURES.map((f) => [f.source.url.split('/').pop(), f.source.sha256])).toEqual(
      [
        [
          'Admin%20Calendar%20-2022%20-%2020220603.pdf',
          '012331a62624d8525ee5f3ce3e6287063faaa48edff6e120de71abafae46ff36',
        ],
        [
          '2024AdminCalendar.pdf',
          '10cf706ccc57ca4abdcce618610d2f8be9533b738428d3e65764fe8d30e70dad',
        ],
        [
          'AdminCalendar%20-2026.pdf',
          'd76a84de83afdeb3046273fa615f3c3ccef9ba0445c56cc921df0b3f22cff3fa',
        ],
      ],
    );
    for (const fixture of AL_COURTS_FIXTURES) {
      expect(new URL(fixture.source.url).hostname).toBe('www.sos.alabama.gov');
    }
  });

  it('ids carry the family prefix', () => {
    expect(alCourtsPart.family).toBe('courts');
    expect(alCourtsPart.schedules).toEqual([AL_COURT_JUDICIAL]);
    expect(alCourtsPart.trackSets).toEqual([AL_COURT_STATE, AL_COURT_COUNTY]);
    // Each id is named by an entry of data/templates/al/courts.yaml: the pipeline's family test
    // (stages/pilots/al.courts.test.ts) checks that, since this package reads no template.
    for (const id of [...alCourtsPart.schedules, ...alCourtsPart.trackSets]) {
      expect(id.startsWith('al_court_')).toBe(true);
      expect(
        AL_COURTS_FIXTURES.some((f) =>
          [...f.contests, ...f.cases].some(
            (c) => c.office.schedule === id || c.office.trackSet === id,
          ),
        ),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    let checked = 0;
    for (const fixture of AL_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const ref = fixtureOffice('AL', item.office, item.id);
        for (const out of rules.contests({ office: ref, year: item.year })) {
          const kinds = tracks(ref, out).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          checked += 1;
        }
      }
      for (const item of fixture.cases) {
        const ref = fixtureOffice('AL', item.office, item.id);
        const kinds = tracks(ref, item.contest).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        checked += 1;
      }
    }
    expect(checked).toBe(48);
  });

  it('run plans pass the shared check', () => {
    expect(alCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const kinds: (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      'incumbent',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of alCourtsPart.runPlanOfficeTypes) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2027-06-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'AL');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(6);
    expect(rules.runPlan('trial-judge', 'party_primary', '2021-12-31')).toBeNull();
    expect(rules.runPlan('county-commission', 'party_primary', '2027-06-01')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-appellate-judge', 'party_primary', '2027-06-01');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan?.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      'Ala. Code § 12-10B-2(a)',
      'Ala. Code § 17-13-5(a)',
      null,
      'Ala. Code § 17-13-5(a)',
      null,
      'Ala. Code § 17-13-5(a)',
      null,
    ]);
    // A probate judge need not be a lawyer: the trial judges' plan names no eligibility rule.
    const trial = rules.runPlan('trial-judge', null, '2027-06-01');
    expect(trial?.steps.find((s) => s.id === 'check_eligibility')?.note).toBeNull();
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('trial-judge', 'independent', '2027-06-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor, s.note?.ruleCitation ?? null])).toEqual([
      ['check_eligibility', null, null],
      ['choose_ballot_line', null, 'Ala. Code § 17-9-3(a)(3)'],
      ['collect_signatures', 'petition_due', 'Ala. Code § 17-9-3(a)(3)'],
      ['prepare_declaration', 'closes_on', 'Ala. Code § 17-9-3(a)(3)'],
      ['pay_filing_fee', 'closes_on', 'Ala. Code § 17-9-3'],
      ['file_paperwork', 'closes_on', 'Ala. Code § 17-9-3(a)(3)'],
      ['confirm_on_ballot', null, null],
    ]);
  });

  it('the presidential-year primary date', () => {
    // The fixtures' calendars, and the Secretary of State's chart for 2028, 2032 and 2034. The chart
    // lists 5/28/2030, the fourth Tuesday in May; § 17-13-3(a) as amended in 2025 gives the Tuesday
    // before Memorial Day (27 May 2030), 21 May, which the part follows.
    expect(primaryDay(2022)).toBe('2022-05-24');
    expect(primaryDay(2024)).toBe('2024-03-05');
    expect(primaryDay(2026)).toBe('2026-05-19');
    expect(primaryDay(2028)).toBe('2028-03-07');
    expect(primaryDay(2030)).toBe('2030-05-21');
    expect(primaryDay(2032)).toBe('2032-03-02');
    expect(primaryDay(2034)).toBe('2034-05-23');
  });

  it('a runoff follows the primary', () => {
    expect(dates(circuit, 2026)).toEqual([
      ['2026-05-19', 'primary', 'democratic'],
      ['2026-05-19', 'primary', 'republican'],
      ['2026-06-16', 'primary_runoff', 'democratic'],
      ['2026-06-16', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // 2024's runoff came six weeks after the March primary; the chart gives four from 2028.
    expect(runoffDay(2024).date).toBe('2024-04-16');
    expect(runoffDay(2024).citation.sourceUrl).toContain('2024AdminCalendar');
    expect([runoffDay(2028).date, runoffDay(2030).date, runoffDay(2032).date]).toEqual([
      '2028-04-04',
      '2030-06-18',
      '2032-03-30',
    ]);
    expect(dates(justice, 2028).map(([d]) => d)).toEqual([
      '2028-03-07',
      '2028-03-07',
      '2028-04-04',
      '2028-04-04',
      '2028-11-07',
    ]);
    // No contest in an odd year, and none before the first served year.
    expect(dates(probate, 2027)).toEqual([]);
    expect(() => rules.contests({ office: probate, year: 2020 })).toThrow(RangeError);
  });

  it('qualifying is with the party', () => {
    const primary: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
    const [state] = tracks(circuit, primary);
    expect([state?.track, state?.closesOn.value, state?.whereToFile?.value]).toEqual([
      'party_primary',
      '2026-01-23',
      'the state party chairman',
    ]);
    expect(state?.whereToFile?.citation.citation).toBe('Ala. Code § 17-13-5(a)');
    const [county] = tracks(probate, primary);
    expect(county?.whereToFile?.value).toBe('the county party chairman');
    // The independent's petition is its own track, due on the primary, filed with the Secretary of
    // State or, for the probate judge, the judge of probate.
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(
      [...tracks(justice, general), ...tracks(probate, general)].map((t) => [
        t.track,
        t.petitionDue?.value,
        t.whereToFile?.value,
      ]),
    ).toEqual([
      ['independent', '2026-05-19', 'the Secretary of State'],
      ['independent', '2026-05-19', 'the judge of probate'],
    ]);
    // The runoff takes no new filing.
    expect(
      tracks(justice, { date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' }),
    ).toEqual([]);
  });

  it('the qualifying fee is the party rule; the petition has none', () => {
    const [party] = tracks(justice, { date: '2026-05-19', kind: 'primary', party: 'democratic' });
    // The party sets its qualifying fee; no read source states it, so it is not known yet.
    expect(party?.fee).toBeNull();
    const [petition] = tracks(justice, { date: '2026-11-03', kind: 'general', party: null });
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    expect(petition?.fee?.citation.quote).toBe('No qualifying fee is required.');
    expect(petition?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 3,
      base: 'last_governor',
    });
  });

  it('no closing hour without a source', () => {
    for (const fixture of AL_COURTS_FIXTURES) {
      for (const item of fixture.cases) {
        const ref = fixtureOffice('AL', item.office, item.id);
        for (const track of tracks(ref, item.contest)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value).toBe('17:00');
            expect(track.closesTime.citation.quote).toMatch(/5 ?PM/);
          }
        }
      }
    }
  });

  it('certification follows the canvass', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    // The 2026 calendar: the state canvass by November 25, the county declaration on November 13.
    expect(rules.certificationDate({ office: justice, contest: general })?.value).toBe(
      '2026-11-25',
    );
    expect(rules.certificationDate({ office: probate, contest: general })?.value).toBe(
      '2026-11-13',
    );
    expect(
      rules.certificationDate({
        office: justice,
        contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unknown schedule or track set is refused', () => {
    expect(() =>
      alCourtsPart.contests(
        { office: { ...justice, schedule: 'al_court_other' }, year: 2026 },
        () => ({
          state: 'AL',
          year: 2026,
          holidays: [],
        }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      alCourtsPart.filingTracks(
        {
          office: { ...justice, trackSet: 'al_court_other' },
          contest: { date: '2026-11-03', kind: 'general', party: null },
        },
        () => ({ state: 'AL', year: 2026, holidays: [] }),
      ),
    ).toThrow(RangeError);
  });
});
