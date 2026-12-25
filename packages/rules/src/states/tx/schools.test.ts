// Texas's school and education part alone (D-951): its fixtures through the shared checker with the
// holidays of the registered Texas module (Election Code § 1.006), and its own cases worked by hand
// from Educ. Code § 7.104, Election Code §§ 41.002, 41.007, 142.006, 142.009, 172.023 and 172.024
// and the Secretary of State's lists of the districts up in 2024 and 2026.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TX_SCHOOLS_FIXTURES } from '../../__fixtures__/tx/schools/index.ts';
import { STATE_BOARD_DISTRICT_1 } from '../../__fixtures__/tx/schools/offices.ts';
import { THURSDAY, weekdayOf } from '../../dates.ts';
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
import type { OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { txRules } from '../tx.ts';
import { txBaseRules } from './base.ts';
import {
  TX_ISD_SCHEDULES,
  TX_SCHOOL_ISD,
  TX_SCHOOL_SBOE,
  TX_SCHOOL_SBOE_PARTISAN,
  deriveTxSchoolBoardSchedule,
  txSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('TX', txSchoolsPart, (year) => txRules.holidays(year));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tx.tx_school_sboe_partisan.party_primary',
    trackSet: TX_SCHOOL_SBOE_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Election Code § 172.023(a) closes the filing on the second Monday in December (8 to 14 December), a day no holiday of § 1.006 reaches',
    },
  },
  {
    id: 'tx.tx_school_sboe_partisan.independent',
    trackSet: TX_SCHOOL_SBOE_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'the declaration closes on the second Monday in December (§§ 142.002, 172.023) and the petition is due the 30th day after the fourth Tuesday in May, a Thursday from 21 to 27 June (§ 142.006): no holiday of § 1.006 falls on either',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'TX',
  rules,
  fixtures: TX_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.texas.gov'],
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

type FixtureOfficeInput = Parameters<typeof fixtureOffice>[1];

function office(input: FixtureOfficeInput): OfficeRef {
  return fixtureOffice('TX', input, 'hand');
}

function district(n: number): OfficeRef {
  return office({
    ...STATE_BOARD_DISTRICT_1,
    templateKey: `state-board-of-education-district-${String(n)}`,
  });
}

function contestYears(ref: OfficeRef, from: number, to: number): number[] {
  const years: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: ref, year }).length > 0) {
      years.push(year);
    }
  }
  return years;
}

const GROUP_2024 = [1, 3, 4, 10, 11, 12, 15];
const GROUP_2026 = [2, 5, 6, 7, 8, 9, 13, 14];

describe('TX school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each is named by an entry of the fragment is checked where the fragment is read: the
    // expansion test validates the fragment against this part (tx.schools.test.ts).
    for (const id of [...txSchoolsPart.schedules, ...txSchoolsPart.trackSets]) {
      expect(id.startsWith('tx_school_'), id).toBe(true);
    }
    expect(txSchoolsPart.schedules).toEqual([TX_SCHOOL_SBOE, TX_SCHOOL_ISD]);
    expect(txSchoolsPart.trackSets).toEqual([TX_SCHOOL_SBOE_PARTISAN]);
  });

  it('the part adds no id the base exports', () => {
    for (const id of txSchoolsPart.schedules) {
      expect(txBaseRules.schedules).not.toContain(id);
    }
    for (const id of txSchoolsPart.trackSets) {
      expect(txBaseRules.trackSets).not.toContain(id);
    }
  });

  it('one track of each kind', () => {
    const contests = [
      ...TX_SCHOOLS_FIXTURES.flatMap((f) =>
        f.cases.map((c) => ({ office: c.office, contest: c.contest })),
      ),
      ...[2024, 2026, 2028, 2030].flatMap((year) =>
        [1, 2].flatMap((n) =>
          rules.contests({ office: district(n), year }).map((contest) => ({
            office: {
              ...STATE_BOARD_DISTRICT_1,
              templateKey: `state-board-of-education-district-${String(n)}`,
            },
            contest: { date: contest.date, kind: contest.kind, party: contest.party },
          })),
        ),
      ),
    ];
    for (const { office: input, contest } of contests) {
      const kinds = rules.filingTracks({ office: office(input), contest }).map((t) => t.track);
      expect(new Set(kinds).size, `${input.templateKey} ${contest.date}`).toBe(kinds.length);
    }
  });

  it('each district is elected in its group years up to 2030', () => {
    // The 2024 list (§ 7.104(b): the two-year lots of 2022) and the 2026 list, each again four
    // years later (§ 7.104(a)); the 2032 general follows the next reapportionment and is not given.
    for (const n of GROUP_2024) {
      expect(contestYears(district(n), 2020, 2040), `district ${String(n)}`).toEqual([2024, 2028]);
    }
    for (const n of GROUP_2026) {
      expect(contestYears(district(n), 2020, 2040), `district ${String(n)}`).toEqual([2026, 2030]);
    }
  });

  it('a district has each party primary, each runoff and the general, the general citing its list', () => {
    expect(
      rules.contests({ office: district(15), year: 2028 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2028-03-07', 'primary', 'democratic'],
      ['2028-03-07', 'primary', 'republican'],
      ['2028-05-23', 'primary_runoff', 'democratic'],
      ['2028-05-23', 'primary_runoff', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    const general2028 = rules.contests({ office: district(15), year: 2028 }).at(-1);
    expect(general2028?.dateCitation.citation).toBe(
      'Texas Secretary of State, Offices up for election in 2024',
    );
    const general2030 = rules.contests({ office: district(14), year: 2030 }).at(-1);
    expect(general2030?.dateCitation.citation).toBe(
      'Texas Secretary of State, Candidate’s Guide to Nomination and General Election for 2026',
    );
    expect(rules.contests({ office: district(15), year: 2026 })).toEqual([]);
    for (const c of rules.contests({ office: district(2), year: 2026 })) {
      expect(c.electsOutright).toBe(false);
    }
  });

  it('a key with no cited district has no contest without a derived cycle', () => {
    const other = office({ ...STATE_BOARD_DISTRICT_1, templateKey: 'state-board-of-education' });
    expect(contestYears(other, 2020, 2040)).toEqual([]);
    const derived: OfficeRef = {
      ...other,
      derivedCycle: {
        first: 2026,
        every: 4,
        citation: {
          citation: 'certified result',
          sourceUrl: 'https://www.sos.texas.gov/elections/historical/index.shtml',
          quote: 'State Board of Education',
          validFrom: '2026-11-03',
          validTo: null,
        },
      },
    };
    expect(contestYears(derived, 2026, 2030)).toEqual([2026, 2030]);
  });

  it('the party primary track: the fee, the petition and where to file', () => {
    const [party] = rules.filingTracks({
      office: district(2),
      contest: { date: '2026-03-03', kind: 'primary', party: 'republican' },
    });
    expect(party?.track).toBe('party_primary');
    expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    expect(party?.fee?.citation.quote).toBe('(6) member, State Board of Education 300');
    expect(party?.alternatives).toEqual([
      expect.objectContaining({ kind: 'petition_in_lieu_of_fee' }),
    ]);
    expect(party?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 500 });
    expect(party?.whereToFile?.citation.citation).toBe('Tex. Elec. Code § 172.022(a)');
    // A primary before the fee's text took effect (September 1, 2023) has no fee it can cite.
    const [early] = rules.filingTracks({
      office: district(1),
      contest: { date: '2020-03-03', kind: 'primary', party: 'democratic' },
    });
    expect(early?.fee).toBeNull();
    // A runoff has no filing.
    expect(
      rules.filingTracks({
        office: district(2),
        contest: { date: '2026-05-26', kind: 'primary_runoff', party: 'democratic' },
      }),
    ).toEqual([]);
  });

  it('the independent track: no fee, 500 signatures, filed with the secretary of state', () => {
    const [independent] = rules.filingTracks({
      office: district(2),
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(independent?.track).toBe('independent');
    expect(independent?.fee?.value).toEqual({ kind: 'none' });
    expect(independent?.signatures?.value).toEqual({ kind: 'fixed', count: 500 });
    expect(independent?.whereToFile?.value).toBe('the secretary of state');
    // The 30th day after the fourth Tuesday in May is a Thursday (§ 142.006(a)).
    for (const year of [2028, 2030]) {
      const [track] = rules.filingTracks({
        office: district(1),
        contest: { date: `${String(year)}-11-07`, kind: 'general', party: null },
      });
      expect(weekdayOf(track?.petitionDue?.value ?? '')).toBe(THURSDAY);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of TX_SCHOOLS_FIXTURES) {
      for (const c of fixture.cases) {
        for (const track of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote).toContain('6 p.m.');
          }
        }
      }
    }
  });

  it('the state canvass days', () => {
    const ref = district(2);
    // § 172.120(b)(2): the 22nd day after March 3, 2026 is Wednesday, March 25.
    expect(
      rules.certificationDate({
        office: ref,
        contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
      })?.value,
    ).toBe('2026-03-25');
    // § 172.120(b-1): the third Saturday after May 26, 2026 is June 13.
    expect(
      rules.certificationDate({
        office: ref,
        contest: { date: '2026-05-26', kind: 'primary_runoff', party: 'democratic' },
      })?.value,
    ).toBe('2026-06-13');
    // § 67.012(a)(2): the 33rd day after November 3, 2026 is Sunday, December 6, so Monday the 7th.
    expect(
      rules.certificationDate({
        office: ref,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-12-07');
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = ['party_primary', 'independent', null];
    expect(txSchoolsPart.runPlanOfficeTypes).toEqual(['state-education-board']);
    for (const officeTypeId of txSchoolsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2027-12-01');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'TX');
        }
      }
    }
    expect(rules.runPlan('school-board', 'nonpartisan', '2027-12-01')).toBeNull();
  });

  it('run plan for a State Board of Education candidate', () => {
    const primary = rules.runPlan('state-education-board', 'party_primary', '2027-12-01');
    expect(primary?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const independent = rules.runPlan('state-education-board', 'independent', '2027-12-01');
    expect(independent?.steps.find((s) => s.id === 'file_paperwork')?.anchor).toBe('petition_due');
    // The same plans as the state's own table gives every office.
    expect(primary).toEqual(
      txRules.runPlan('state-education-board', 'party_primary', '2027-12-01'),
    );
    expect(independent).toEqual(
      txRules.runPlan('state-education-board', 'independent', '2027-12-01'),
    );
  });

  it('derives Texas school board election month and year from term ends using the 80% consensus rule', () => {
    expect(
      deriveTxSchoolBoardSchedule([
        { startMonth: 5, endMonth: 5, endYear: 2027 },
        { startMonth: 5, endMonth: 5, endYear: 2028 },
        { startMonth: 5, endMonth: 5, endYear: 2029 },
      ]),
    ).toEqual({ month: 'May', years: [2027, 2028, 2029] });

    expect(
      deriveTxSchoolBoardSchedule([
        { startMonth: 11, endMonth: 11, endYear: 2027 },
        { startMonth: 11, endMonth: 12, endYear: 2029 },
      ]),
    ).toEqual({ month: 'Nov', years: [2027, 2029] });

    // Mixed May/November boards fail the 80% threshold and stay held.
    expect(
      deriveTxSchoolBoardSchedule([
        { startMonth: 5, endMonth: 5, endYear: 2027 },
        { startMonth: 11, endMonth: 11, endYear: 2028 },
      ]),
    ).toBeNull();

    // Past-only term ends or missing ends stay held.
    expect(deriveTxSchoolBoardSchedule([{ startMonth: 5, endMonth: 5, endYear: 2026 }])).toBeNull();
    expect(deriveTxSchoolBoardSchedule([{ endMonth: null, endYear: null }])).toBeNull();
  });

  it('schedules all 492 verified Texas school boards (286 May 1 2027, 29 Nov 2 2027) with Jan 13 filing', () => {
    expect(TX_ISD_SCHEDULES.size).toBe(492);
    let may2027 = 0;
    let nov2027 = 0;
    for (const unitKey of TX_ISD_SCHEDULES.keys()) {
      const ref: OfficeRef = {
        state: 'TX',
        templateKey: 'isd-board-of-trustees',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        jurisdictionKey: unitKey,
        countyGeoid: null,
        partisan: false,
        schedule: TX_SCHOOL_ISD,
        trackSet: 'tx_local',
        staggerGroup: null,
        termYears: null,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      const c2027 = txRules.contests({ office: ref, year: 2027 });
      if (c2027[0]?.date === '2027-05-01') may2027 += 1;
      if (c2027[0]?.date === '2027-11-02') nov2027 += 1;
    }
    expect(may2027).toBe(286);
    expect(nov2027).toBe(29);

    // Andrews ISD (census:114155) votes May 1, 2027; filing runs Jan 13 to Feb 12, 2027.
    const andrews: OfficeRef = {
      state: 'TX',
      templateKey: 'isd-board-of-trustees',
      officeTypeId: 'school-board',
      jurisdictionKind: 'school_district',
      jurisdictionKey: 'census:114155',
      countyGeoid: null,
      partisan: false,
      schedule: TX_SCHOOL_ISD,
      trackSet: 'tx_local',
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    const [mayContest] = txRules.contests({ office: andrews, year: 2027 });
    expect(mayContest?.date).toBe('2027-05-01');
    if (!mayContest) throw new Error('missing May 2027 contest');
    const [track] = txRules.filingTracks({ office: andrews, contest: mayContest });
    expect([track?.opensOn?.value, track?.closesOn.value, track?.closesTime?.value]).toEqual([
      '2027-01-13',
      '2027-02-12',
      '17:00',
    ]);

    // Colmesneil ISD (census:114266) votes Nov 2, 2027.
    const colmesneil = { ...andrews, jurisdictionKey: 'census:114266' };
    expect(txRules.contests({ office: colmesneil, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
  });
});
