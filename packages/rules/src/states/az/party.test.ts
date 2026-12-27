import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AZ_PARTY_FIXTURES } from '../../__fixtures__/az/party/index.ts';
import { PRECINCT_COMMITTEEMAN } from '../../__fixtures__/az/party/offices.ts';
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
  AZ_PARTY_PRECINCT_COMMITTEE,
  AZ_PARTY_PRIMARY,
  COUNTY_FILING,
  ELIGIBLE,
  FIRST_SERVED_YEAR,
  LAWS_2019_CH_246,
  LAWS_2024_CH_1,
  PARTY_OFFICE_TYPE,
  PETITION_WITH_PAPER,
  PRIMARY_ELECTS,
  PRIMARY_JULY,
  WINDOW,
  WRITE_IN_DEADLINE,
  azPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('AZ', azPartyPart);

const committeeman: OfficeRef = fixtureOffice('AZ', PRECINCT_COMMITTEEMAN, 'precinct committeeman');

const PARTIES = ['democratic', 'green', 'libertarian', 'no_labels', 'republican'] as const;

const nominationRule: RuleDeclaration = {
  id: 'az.az_party_precinct_committee.party_primary',
  trackSet: AZ_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    caseId: 'az-2026-primary-precinct-committeeman-republican',
    field: 'opensOn',
    unrolled: '2026-02-21',
    direction: 'next_business_day',
  },
};

const writeInRule: RuleDeclaration = {
  id: 'az.az_party_precinct_committee.write_in',
  trackSet: AZ_PARTY_PRECINCT_COMMITTEE,
  track: 'write_in',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'A.R.S. 16-312(B)(2) closes the precinct committeeman write-in paper on the 106th day before the primary, a Tuesday (16-201): 15 weeks and one day, so always a Monday: 17 to 23 April under the first-Tuesday-in-August primary, 15 April 2024, and 3 to 9 April under the second-to-last-Tuesday-in-July primary (18 to 24 July). No holiday of A.R.S. 1-301 falls on a Monday in April (its Monday holidays are in January, February, May, September and October; none of its dated holidays falls in April, so no Sunday-to-Monday observance does), and the federal list has none in April, so the date never moves',
  },
};

const SUITE: StateSuiteInput = {
  state: 'AZ',
  rules,
  fixtures: AZ_PARTY_FIXTURES,
  declaredRules: [nominationRule, writeInRule],
  // Greenlee County's elections publications and the Legislature.
  officialHosts: ['greenlee.az.gov', 'azleg.gov'],
  // A precinct committeeman is chosen by the party's members at the primary only: no independent
  // filer exists (A.R.S. 16-821(A)).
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

/** Every contest of the served even years 2022 to 2026, as the rules give it. */
function servedContests(): { office: OfficeRef; contest: ContestRef }[] {
  return [2022, 2024, 2026].flatMap((year) =>
    rules.contests({ office: committeeman, year }).map((out) => ({
      office: committeeman,
      contest: { date: out.date, kind: out.kind, party: out.party },
    })),
  );
}

function tracksFor(contest: ContestRef) {
  return rules.filingTracks({ office: committeeman, contest });
}

describe('Arizona party part', () => {
  it('fixtures reproduce the published calendars', async () => {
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
    // The pipeline's family test checks that data/templates/az/party.yaml names each id.
    expect(azPartyPart.family).toBe('party');
    expect(azPartyPart.schedules).toEqual([AZ_PARTY_PRIMARY]);
    expect(azPartyPart.trackSets).toEqual([AZ_PARTY_PRECINCT_COMMITTEE]);
    for (const id of [...azPartyPart.schedules, ...azPartyPart.trackSets]) {
      expect(id).toMatch(/^az_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(azPartyPart.schedules);
    expect(rules.trackSets).toEqual(azPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = servedContests();
      // 2022: two parties; 2024 and 2026: five.
      expect(contests).toHaveLength(12);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary', 'write_in']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(azPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-02-23');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'AZ');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      // No register_committee step: no campaign-finance section was read for this office.
      expect(plan.steps.map((s) => s.id)).not.toContain('register_committee');
      expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
        'check_eligibility',
        'collect_signatures',
        'prepare_declaration',
      ]);
      expect(plan.steps[0]?.note?.quote).toBe(ELIGIBLE.quote);
      expect(plan.steps[2]?.note?.ruleCitation).toBe('A.R.S. § 16-314(A)');
    }
    // No write-in template before the review date.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-02-23')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-02-23')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('precinct committee seats are on the primary ballot', async () => {
    // A.R.S. 16-821(A): the party's members choose their precinct committeemen at the primary; the
    // two-year terms run from October 1 after it (16-822(F)), so every even-numbered year.
    // 16-201: the second to last Tuesday in July from 2026. Worked by hand: July 2028's Tuesdays are
    // 4, 11, 18 and 25, so 18 July; July 2030's are 2, 9, 16, 23 and 30, so 23 July.
    const expected: Record<number, string> = {
      2022: '2022-08-02',
      2024: '2024-07-30',
      2026: '2026-07-21',
      2028: '2028-07-18',
      2030: '2030-07-23',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const date = expected[year];
        const contests = rules.contests({ office: committeeman, year });
        if (date === undefined) {
          expect(contests).toEqual([]);
          continue;
        }
        const parties = year === 2022 ? ['democratic', 'republican'] : PARTIES;
        expect(
          contests.map(({ date: d, kind, party, electsOutright }) => [
            d,
            kind,
            party,
            electsOutright,
          ]),
        ).toEqual(parties.map((party) => [date, 'primary', party, true]));
        for (const { date: d, kind, party } of contests) {
          const [paper] = tracksFor({ date: d, kind, party });
          expect(paper?.track).toBe('party_primary');
          expect(paper?.whereToFile).toEqual({
            value: 'the county elections officer',
            citation: COUNTY_FILING,
          });
        }
      }
    });
    expect(PRIMARY_ELECTS.citation).toBe('A.R.S. § 16-821(A)');
    expect(PRIMARY_ELECTS.quote).toContain(
      'one additional precinct committeeman for each one hundred twenty-five voters',
    );
  });

  it('the window is 150 to 120 days before the primary', () => {
    // 30 July 2024 (a Tuesday): 150 days before is Saturday 2 March 2024 (July 30 back 30 days is
    // June 30, then 31 May, 30 April, 31 March: 120 days; 29 more is 2 March), moved to Monday
    // 4 March (1-303; the 2024 calendar printed the Saturday, which the 2026 publication no longer
    // follows, D-962); 120 days before is Monday 1 April 2024, the fixture's last day.
    const [paper] = tracksFor({ date: '2024-07-30', kind: 'primary', party: 'republican' });
    expect(paper?.opensOn).toEqual({ value: '2024-03-04', citation: WINDOW });
    expect(paper?.closesOn).toEqual({ value: '2024-04-01', citation: WINDOW });
    expect(paper?.petitionDue).toEqual({ value: '2024-04-01', citation: PETITION_WITH_PAPER });
    expect(paper?.signatures).toBeNull();
    expect(paper?.fee?.value).toEqual({ kind: 'none' });
    expect(paper?.fee?.citation.citation).toBe('Ariz. Const. art. VII, § 14');
  });

  it('the 2026 window opens on the next business day', () => {
    // 21 July 2026: 150 days before is Saturday 21 February, so the first day is Monday 23 February;
    // 120 days before is Monday 23 March (Greenlee County: "Filing period: February 23, 2026 –
    // March 23, 2026").
    const [paper] = tracksFor({ date: '2026-07-21', kind: 'primary', party: 'green' });
    expect([paper?.opensOn?.value, paper?.closesOn.value]).toEqual(['2026-02-23', '2026-03-23']);
    // 2028: 150 days before 18 July is Saturday 19 February; Monday 21 February is Presidents' Day,
    // so Tuesday 22 February; 120 days before is Monday 20 March.
    const [paper2028] = tracksFor({ date: '2028-07-18', kind: 'primary', party: 'democratic' });
    expect([paper2028?.opensOn?.value, paper2028?.closesOn.value]).toEqual([
      '2028-02-22',
      '2028-03-20',
    ]);
  });

  it('one-time primary dates are versions', () => {
    const cited = (year: number) => rules.contests({ office: committeeman, year })[0];
    expect(cited(2022)?.date).toBe('2022-08-02');
    expect(cited(2022)?.dateCitation.sourceUrl).toBe(LAWS_2019_CH_246);
    expect(cited(2024)?.date).toBe('2024-07-30');
    expect(cited(2024)?.dateCitation.citation).toBe('Laws 2024, ch. 1, sec. 20');
    expect(cited(2024)?.dateCitation.sourceUrl).toBe(LAWS_2024_CH_1);
    expect(cited(2026)?.date).toBe('2026-07-21');
    expect(cited(2026)?.dateCitation).toBe(PRIMARY_JULY);
  });

  it('the write-in nomination paper', () => {
    // 16-312(B)(2): an election 16-410(A) lets the board cancel (one held under 16-822) closes the
    // write-in paper at 5:00 p.m. on the 106th day before it: 21 July 2026 back 106 days is
    // Monday 6 April 2026 (the 2026 calendar's date); 18 July 2028 is Monday 3 April 2028.
    for (const [date, closes] of [
      ['2026-07-21', '2026-04-06'],
      ['2028-07-18', '2028-04-03'],
    ] as const) {
      const writeIn = tracksFor({ date, kind: 'primary', party: 'libertarian' }).find(
        (t) => t.track === 'write_in',
      );
      expect(writeIn?.closesOn).toEqual({ value: closes, citation: WRITE_IN_DEADLINE });
      expect(writeIn?.closesTime).toEqual({ value: '17:00', citation: WRITE_IN_DEADLINE });
      expect(writeIn?.opensOn).toBeNull();
    }
  });

  it('uses only corroborated precinct write-in opening dates and the correct filing officer', () => {
    const intent = (office: Partial<OfficeRef>, contest: Partial<ContestRef> = {}) =>
      rules
        .filingTracks({
          office: { ...committeeman, countyGeoid: '04013', ...office },
          contest: { kind: 'primary', date: '2028-07-18', party: 'democratic', ...contest },
        })
        .find((t) => t.track === 'write_in');
    for (const countyGeoid of ['04003', '04013', '04021']) {
      for (const [date, opens, closes] of [
        ['2026-07-21', '2026-02-21', '2026-04-06'],
        ['2028-07-18', '2028-02-19', '2028-04-03'],
      ] as const) {
        for (const party of PARTIES) {
          const track = intent({ countyGeoid }, { date, party });
          expect(track).toMatchObject({
            opensOn: {
              value: opens,
              citation: {
                sourceUrl: expect.stringContaining('00312.htm'),
                quote: expect.stringContaining('one hundred fifty days'),
              },
            },
            closesOn: { value: closes, citation: WRITE_IN_DEADLINE },
            closesTime: { value: '17:00' },
            whereToFile: {
              value: 'the county elections officer',
              citation: {
                sourceUrl: expect.stringContaining('00311.htm'),
                citation: expect.stringContaining('via § 16-312(C)'),
              },
            },
            fee: { value: { kind: 'none' } },
            signatures: { value: { kind: 'none' }, citation: WRITE_IN_DEADLINE },
            petitionOpens: null,
            petitionDue: null,
          });
          expect(track?.whereToFile?.citation.quote).not.toContain('last date');
        }
      }
    }
    for (const countyGeoid of ['04011', '04012', '04023']) {
      expect(intent({ countyGeoid })).toMatchObject({
        opensOn: null,
        whereToFile: { value: 'the county elections officer' },
      });
    }
    expect(intent({}, { date: '2030-07-23' })?.opensOn).toBeNull();
    for (const track of [
      intent({ state: 'IL' }),
      intent({ countyGeoid: null }),
      intent({ countyGeoid: '04014' }),
      intent({ templateKey: 'other' }),
      intent({ partisan: false }),
      intent({ officeTypeId: 'party-committee' }),
      intent({ schedule: 'other' }),
      intent({ jurisdictionKind: 'county' }),
      intent({}, { date: '2024-07-30' }),
      intent({}, { date: '2027-07-20' }),
      intent({}, { party: null }),
      intent({}, { party: 'other' }),
    ])
      expect(track).toMatchObject({ opensOn: null, whereToFile: null });
    expect(intent({}, { date: '2028-07-25' })).toBeUndefined();
  });

  it('keeps the petition formula off the write-in route and does not guarantee a ballot', () => {
    const template = (track: TrackKind | null, on = '2026-12-20') =>
      rules.runPlan(PARTY_OFFICE_TYPE, track, on);
    const primary = template('party_primary');
    const writeIn = template('write_in');
    if (!primary || !writeIn) throw Error('Missing reviewed plan');
    assertRunPlanTemplate(primary, 'AZ');
    assertRunPlanTemplate(writeIn, 'AZ');
    expect(primary.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote).toContain(
      'ten signatures, whichever is less',
    );
    const notes = new Map(writeIn.steps.map((s) => [s.id, s.note]));
    expect(notes.get('check_eligibility')?.quote).toBe(ELIGIBLE.quote);
    expect(notes.get('choose_ballot_line')?.quote).toContain(
      'entitled to representation pursuant to section 16-804',
    );
    expect(notes.get('prepare_declaration')?.quote).toContain(
      'nomination paper, signed by the candidate',
    );
    expect(notes.get('file_paperwork')?.quote).toBe(WRITE_IN_DEADLINE.quote);
    expect(notes.get('confirm_on_ballot')?.quote).toContain(
      'notice of official write-in candidates',
    );
    expect(notes.get('collect_signatures')).toBeNull();
    expect(template('write_in', '2026-12-19')).toBeNull();
    expect(rules.runPlan('party-committee', 'write_in', '2028-01-01')).toBeNull();
    expect(template(null)).toBeNull();
    expect(template('independent')).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const track of tracksFor({ date: '2026-07-21', kind: 'primary', party: 'republican' })) {
      expect(track.closesTime?.value).toBe('17:00');
      expect(track.closesTime?.citation.quote).toContain('5:00 p.m.');
    }
  });

  it('no runoff: a contest other than the primary has no track and no certification', () => {
    // The person with the most votes wins (16-645(A)); no section dates a second election.
    for (const contest of [
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-08-04', kind: 'primary_runoff', party: 'republican' },
      { date: '2026-07-21', kind: 'special', party: 'republican' },
    ] as const) {
      expect(tracksFor(contest)).toEqual([]);
    }
    expect(
      rules.contests({ office: committeeman, year: 2026 }).filter((c) => c.kind !== 'primary'),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: committeeman,
        contest: { date: '2026-07-21', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'AZ', year, holidays: [] });
    expect(() =>
      azPartyPart.contests(
        { office: { ...committeeman, schedule: 'az_state_executive' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('AZ party: unknown schedule az_state_executive'));
    expect(() =>
      azPartyPart.filingTracks(
        {
          office: { ...committeeman, trackSet: 'az_partisan' },
          contest: { date: '2026-07-21', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('AZ party: unknown track set az_partisan'));
    expect(() => rules.contests({ office: committeeman, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committeeman, year: 2101 })).toThrow(RangeError);
  });
});
