// Minnesota's courts part alone (D-951): its fixtures through the shared checker with the federal
// holiday list, and its own cases worked by hand from Minn. Stat. 204D.03, 204B.09, 204B.11,
// 204B.12 and 645.15.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_COURTS_FIXTURES } from '../../__fixtures__/mn/courts/index.ts';
import {
  ASSOCIATE_JUSTICE,
  COURT_OF_APPEALS_JUDGE,
  FIRST_DISTRICT_JUDGE,
} from '../../__fixtures__/mn/courts/offices.ts';
import { THURSDAY, TUESDAY, daysBefore, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MN_COURT_APPELLATE,
  MN_COURT_DISTRICT,
  MN_COURT_STATE,
  mnCourtsPart,
  statePrimary,
} from './courts.ts';

const rules = partRulesForTest('MN', mnCourtsPart);

const NEVER_ROLLS =
  'The period opens 84 and closes 70 days (12 and 10 weeks) before the second Tuesday in August, so both days are Tuesdays from 16 to 22 May and from 30 May to 5 June, which no holiday of Minn. Stat. 645.44 or of the federal list reaches';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mn.mn_court_appellate.nonpartisan',
    trackSet: MN_COURT_APPELLATE,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
  },
  {
    id: 'mn.mn_court_district.nonpartisan',
    trackSet: MN_COURT_DISTRICT,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'MN',
  rules,
  fixtures: MN_COURTS_FIXTURES,
  declaredRules,
  officialHosts: ['goodhuecountymn.gov', 'silvercreekmnlakeco.gov', 'revisor.mn.gov'],
  // Each judgeship is a nonpartisan office (Minn. Stat. 204B.06, subd. 6).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

type Office = typeof ASSOCIATE_JUSTICE;

function tracksFor(office: Office, contest: ContestRef, id = 'hand'): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('MN', office, id), contest });
}

function contestsOf(office: Office, year: number) {
  return rules
    .contests({ office: fixtureOffice('MN', office, 'hand'), year })
    .map((c) => [c.date, c.kind, c.party]);
}

function only(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  const [first] = found;
  if (first === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return first;
}

const PRIMARY_2026: ContestRef = { date: '2026-08-11', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('MN courts rules', () => {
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
    expect(MN_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '93c405e8933fcd01eb4cd37de922a5a379db6ef879ad5a24fd9c518d4f0b5483',
      '7d9af256da6f232666c34f8d0cc66671d2ff5de5902fe28d8abc6501f9aebf07',
      '040728c264b0b1db4fe918d37d7cad1c1eb6d6bed7b21d055aa84d3f43f87b1f',
    ]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...mnCourtsPart.schedules, ...mnCourtsPart.trackSets];
    expect(ids).toEqual([MN_COURT_STATE, MN_COURT_APPELLATE, MN_COURT_DISTRICT]);
    for (const id of ids) {
      expect(id.startsWith('mn_court_'), id).toBe(true);
    }
    // Each id is named by an entry of data/templates/mn/courts.yaml: the family's expansion test
    // (pipeline/stages/pilots/mn.courts.test.ts) checks it on the fragment itself.
  });

  it('one track of each kind', () => {
    for (const fixture of MN_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('MN', fixtureCase.office, fixtureCase.id);
        for (const contest of rules.contests({
          office,
          year: Number(fixtureCase.contest.date.slice(0, 4)),
        })) {
          const kinds = rules
            .filingTracks({
              office,
              contest: { date: contest.date, kind: contest.kind, party: contest.party },
            })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(contest.kind === 'primary' ? ['nonpartisan'] : ['write_in']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(mnCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    for (const officeTypeId of mnCourtsPart.runPlanOfficeTypes) {
      for (const on of ['2024-01-01', '2026-01-01']) {
        for (const kind of ['nonpartisan', 'write_in'] as const) {
          const plan = rules.runPlan(officeTypeId, kind, on);
          expect(plan, `${officeTypeId} ${kind} ${on}`).not.toBeNull();
          if (plan !== null) {
            expect(() => {
              assertRunPlanTemplate(plan, 'MN');
            }).not.toThrow();
            expect(plan.steps.map((s) => s.id)).toEqual([
              'check_eligibility',
              'choose_ballot_line',
              'collect_signatures',
              'prepare_declaration',
              'pay_filing_fee',
              'file_paperwork',
              'confirm_on_ballot',
            ]);
          }
        }
        // No judge files a party's papers or an independent's petition.
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'independent', on)).toBeNull();
      }
    }
    // The write-in request's text changed on 2026-01-01: each plan cites the text in force.
    expect(rules.runPlan('trial-judge', 'write_in', '2024-01-01')?.validFrom).toBe('2022-01-01');
    expect(rules.runPlan('trial-judge', 'write_in', '2026-01-01')?.validFrom).toBe('2026-01-01');
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2021-06-01')).toBeNull();
  });

  it('judges are elected at the state primary and general of even years', () => {
    // 204D.03: the second Tuesday in August and the first Tuesday after the first Monday in November.
    expect(contestsOf(ASSOCIATE_JUSTICE, 2026)).toEqual([
      ['2026-08-11', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(contestsOf(FIRST_DISTRICT_JUDGE, 2024)).toEqual([
      ['2024-08-13', 'primary', null],
      ['2024-11-05', 'general', null],
    ]);
    // 1 August 2030 is a Thursday: the second Tuesday is 13 August.
    expect(statePrimary(2030)).toBe('2030-08-13');
    expect(contestsOf(COURT_OF_APPEALS_JUDGE, 2027)).toEqual([]);
  });

  it('the 2026 primary filing period', () => {
    const tracks = tracksFor(COURT_OF_APPEALS_JUDGE, PRIMARY_2026);
    const affidavit = only(tracks, 'nonpartisan');
    expect([
      affidavit.opensOn?.value,
      affidavit.closesOn.value,
      affidavit.closesTime?.value,
    ]).toEqual(['2026-05-19', '2026-06-02', '17:00']);
    expect(affidavit.closesOn.citation.citation).toBe('Minn. Stat. 204B.09, subd. 1');
    expect(affidavit.withdrawalDeadline?.value).toBe('2026-06-04');
    expect(affidavit.withdrawalDeadline?.citation.citation).toBe('Minn. Stat. 204B.12, subd. 1');
  });

  it('the windows count back from the election', () => {
    // 2022: 9 August less 84 days is 17 May, less 70 is 31 May; 2024: 13 August, 21 May and
    // 4 June; 2026: 11 August, 19 May and 2 June. Each is a Tuesday.
    const want: Record<string, readonly [string, string]> = {
      '2022-08-09': ['2022-05-17', '2022-05-31'],
      '2024-08-13': ['2024-05-21', '2024-06-04'],
      '2026-08-11': ['2026-05-19', '2026-06-02'],
    };
    for (const [primary, [opens, closes]] of Object.entries(want)) {
      const affidavit = only(
        tracksFor(FIRST_DISTRICT_JUDGE, { date: primary, kind: 'primary', party: null }),
        'nonpartisan',
      );
      expect(affidavit.opensOn?.value).toBe(opens);
      expect(affidavit.closesOn.value).toBe(closes);
      expect(daysBefore(primary, 84)).toBe(opens);
      expect(daysBefore(primary, 70)).toBe(closes);
      expect(weekdayOf(opens)).toBe(TUESDAY);
      expect(weekdayOf(closes)).toBe(TUESDAY);
    }
  });

  it('the fee is $300 and the petition in place of the fee is an alternative', () => {
    const appellate = only(tracksFor(ASSOCIATE_JUSTICE, PRIMARY_2026), 'nonpartisan');
    expect(appellate.fee?.value).toEqual({ kind: 'fixed', cents: 30000 });
    expect(appellate.fee?.citation.citation).toBe('Minn. Stat. 204B.11, subd. 1');
    expect(appellate.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 2000 }],
    ]);
    const district = only(tracksFor(FIRST_DISTRICT_JUDGE, PRIMARY_2026), 'nonpartisan');
    expect(district.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 500 }],
    ]);
    expect(district.alternatives[0]?.signatures.citation.quote).toBe(
      '(c) for a county or legislative office, or for the office of district judge, 500; and',
    );
    expect(district.whereToFile?.value).toBe(
      'the secretary of state, or the county auditor of the county in which the candidate maintains residence',
    );
  });

  it('write-in requests are a track', () => {
    // 2026: the 19th day before 3 November is Thursday 15 October; it opens with the filing period.
    const writeIn = only(tracksFor(FIRST_DISTRICT_JUDGE, GENERAL_2026), 'write_in');
    expect([writeIn.opensOn?.value, writeIn.closesOn.value, writeIn.closesTime?.value]).toEqual([
      '2026-05-19',
      '2026-10-15',
      '17:00',
    ]);
    expect(weekdayOf(writeIn.closesOn.value)).toBe(THURSDAY);
    expect(writeIn.closesOn.citation.quote).toContain(
      'no later than the 19th day before the general',
    );
    // 2024: the seventh day before 5 November is Tuesday 29 October, under the earlier text.
    const earlier = only(
      tracksFor(ASSOCIATE_JUSTICE, { date: '2024-11-05', kind: 'general', party: null }),
      'write_in',
    );
    expect(earlier.closesOn.value).toBe('2024-10-29');
    expect(earlier.closesOn.citation.sourceUrl).toBe(
      'https://www.revisor.mn.gov/statutes/2022/cite/204B.09',
    );
    expect(earlier.closesOn.citation.validTo).toBe('2025-12-31');
  });

  it('a contest before the text read, an unknown id or another kind gets nothing', () => {
    expect(
      tracksFor(ASSOCIATE_JUSTICE, { date: '2020-08-11', kind: 'primary', party: null }),
    ).toEqual([]);
    expect(
      tracksFor(ASSOCIATE_JUSTICE, { date: '2026-12-01', kind: 'special', party: null }),
    ).toEqual([]);
    const other = fixtureOffice('MN', { ...ASSOCIATE_JUSTICE, trackSet: 'mn_other' }, 'hand');
    const noHolidays = (year: number) => ({ state: 'MN', year, holidays: [] });
    expect(() =>
      mnCourtsPart.filingTracks({ office: other, contest: GENERAL_2026 }, noHolidays),
    ).toThrow(RangeError);
    const office = fixtureOffice('MN', ASSOCIATE_JUSTICE, 'hand');
    expect(() => rules.contests({ office, year: 2019 })).toThrow(RangeError);
  });

  it('the State Canvassing Board day for an appellate or multi-county seat, none for a one-county district', () => {
    const office = fixtureOffice('MN', ASSOCIATE_JUSTICE, 'hand');
    // 204C.33, subd. 3: the 16th day after Tuesday 3 November 2026 is Thursday 19 November.
    const day = rules.certificationDate({ office, contest: GENERAL_2026 });
    expect(day?.value).toBe('2026-11-19');
    expect(day?.citation.citation).toBe('Minn. Stat. 204C.33, subd. 3');
    const first = fixtureOffice('MN', FIRST_DISTRICT_JUDGE, 'hand');
    expect(rules.certificationDate({ office: first, contest: GENERAL_2026 })?.value).toBe(
      '2026-11-19',
    );
    const second = fixtureOffice(
      'MN',
      { ...FIRST_DISTRICT_JUDGE, templateKey: 'district-court-judge-2' },
      'hand',
    );
    expect(rules.certificationDate({ office: second, contest: GENERAL_2026 })).toBeNull();
    expect(rules.certificationDate({ office, contest: PRIMARY_2026 })).toBeNull();
  });
});
