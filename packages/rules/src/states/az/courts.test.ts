import { describe, expect, it } from 'vitest';
import { AZ_COURTS_FIXTURES } from '../../__fixtures__/az/courts/index.ts';
import {
  GREENLEE_JUSTICE,
  GREENLEE_SUPERIOR_JUDGE,
  MARICOPA_SUPERIOR_JUDGE,
  MOHAVE_JUSTICE,
  MOHAVE_SUPERIOR_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/az/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { fixtureDerivedCycle } from '../../testing/derived-cycle.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AZ_COURT_JUSTICE,
  AZ_COURT_PARTISAN,
  AZ_COURT_RETENTION,
  AZ_COURT_RUN_PLAN,
  AZ_COURT_SUPERIOR,
  azCourtsPart,
  primaryDate,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('AZ', azCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'az.az_court_partisan.party_primary',
    trackSet: AZ_COURT_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'az-2026-primary-superior',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_court_partisan.independent',
    trackSet: AZ_COURT_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'az-2026-general-superior-independent',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_court_partisan.write_in',
    trackSet: AZ_COURT_PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'az-2026-primary-write-in',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'AZ',
    rules,
    fixtures: AZ_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['greenlee.az.gov', 'mohave.gov', 'azleg.gov'],
    // Superior court judges outside the four retention counties and justices of the peace are
    // nominated at the party primary; the retention questions are not partisan.
    partisanOfficeTypes: ['trial-judge', 'justice-of-the-peace'],
    partyPrimaryExempt: false,
  });
});

function office(fields: Parameters<typeof fixtureOffice>[1], label: string): OfficeRef {
  return fixtureOffice('AZ', fields, label);
}

const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });
const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });

/** The years from 2022 to 2040 in which the office has a contest. */
function contestYears(o: OfficeRef): number[] {
  const years: number[] = [];
  for (let year = 2022; year <= 2040; year += 1) {
    if (rules.contests({ office: o, year }).length > 0) {
      years.push(year);
    }
  }
  return years;
}

function window(o: OfficeRef, contest: ContestRef, track: TrackKind) {
  const t = rules.filingTracks({ office: o, contest }).find((x) => x.track === track);
  return [t?.opensOn?.value ?? null, t?.closesOn.value ?? null, t?.closesTime?.value ?? null];
}

describe('Arizona courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const greenlee = office(GREENLEE_SUPERIOR_JUDGE, 'greenlee');
    expect(
      rules.contests({ office: greenlee, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2026-07-21', 'primary', 'democratic'],
      ['2026-07-21', 'primary', 'green'],
      ['2026-07-21', 'primary', 'libertarian'],
      ['2026-07-21', 'primary', 'no_labels'],
      ['2026-07-21', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(AZ_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
      'fb4aa737a1e8acd60bc5d450752265a4fd335409e82defead4d454a2db6cf92c',
      'e29c842789ee5e85e1b8aa69e3457cd3d4f126da1a1f454bb849481e736d1ad9',
      'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(azCourtsPart.family).toBe('courts');
    expect(azCourtsPart.schedules).toEqual([
      AZ_COURT_RETENTION,
      AZ_COURT_SUPERIOR,
      AZ_COURT_JUSTICE,
    ]);
    expect(azCourtsPart.trackSets).toEqual([AZ_COURT_PARTISAN, AZ_COURT_RETENTION]);
    for (const id of [...azCourtsPart.schedules, ...azCourtsPart.trackSets]) {
      expect(id.startsWith('az_court_'), id).toBe(true);
    }
    // The pipeline's family test checks that data/templates/az/courts.yaml names each id.
  });

  it('one track of each kind', () => {
    for (const fixture of AZ_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(azCourtsPart.runPlanOfficeTypes).toEqual(['trial-judge', 'justice-of-the-peace']);
    const tracks: (TrackKind | null)[] = ['party_primary', 'independent', 'write_in', null];
    for (const type of azCourtsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        if (track === 'write_in') {
          expect(plan, `${type} ${track}`).toBe(AZ_COURT_RUN_PLAN);
        } else {
          expect(plan, `${type} ${String(track)}`).not.toBeNull();
          expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
            'A.R.S. § 16-311(G)',
          );
        }
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'AZ');
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
            ['check_eligibility', 'always', null],
            ['choose_ballot_line', 'partisan', null],
            ['collect_signatures', 'signatures', 'petition_due'],
            ['prepare_declaration', 'always', 'closes_on'],
            ['pay_filing_fee', 'fee', 'closes_on'],
            ['file_paperwork', 'always', 'closes_on'],
            ['confirm_on_ballot', 'always', null],
          ]);
        }
      }
    }
    // A retention question needs no paper from anyone but the sitting judge: no plan.
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2026-01-01')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', null, '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('the 2026 window opens on the next business day', () => {
    // A.R.S. 16-311(A): 150 days before the 2026-07-21 primary is Saturday 2026-02-21; the
    // published calendar opens the window on Monday 2026-02-23 and closes it on the 120th day.
    const greenlee = office(GREENLEE_SUPERIOR_JUDGE, 'greenlee');
    expect(window(greenlee, primary('2026-07-21', 'republican'), 'party_primary')).toEqual([
      '2026-02-23',
      '2026-03-23',
      '17:00',
    ]);
  });

  it('the window is 150 to 120 days before the primary', () => {
    // The 2024 primary is 2024-07-30 (Laws 2024, ch. 1, sec. 20). Counting back: 30 days to
    // 2024-06-30, 60 to 2024-05-31, 90 to 2024-05-01, 120 to 2024-04-01 (a Monday, the last day);
    // 150 to 2024-03-02, a Saturday, which the published calendar moves to Monday 2024-03-04.
    const mohave = office(MOHAVE_SUPERIOR_JUDGE, 'mohave');
    expect(window(mohave, primary('2024-07-30', 'republican'), 'party_primary')).toEqual([
      '2024-03-04',
      '2024-04-01',
      '17:00',
    ]);
    // The independent's petition is filed in the same window (16-341(C)), with no stated hour.
    expect(window(mohave, general('2024-11-05'), 'independent')).toEqual([
      '2024-03-04',
      '2024-04-01',
      null,
    ]);
  });

  it('one-time primary dates are versions', () => {
    expect(
      [2022, 2024, 2026, 2028].map((year) => {
        const { date, citation } = primaryDate(year);
        return [date, citation.citation];
      }),
    ).toEqual([
      ['2022-08-02', 'A.R.S. § 16-201 (before Laws 2026, ch. 1, § 2)'],
      ['2024-07-30', 'Laws 2024, ch. 1, § 20'],
      ['2026-07-21', 'A.R.S. § 16-201'],
      ['2028-07-18', 'A.R.S. § 16-201'],
    ]);
    const greenlee = office(GREENLEE_JUSTICE, 'greenlee');
    // A primary before the first published list of recognized parties gives no party contest.
    expect(
      rules.contests({ office: greenlee, year: 2022 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2022-11-08', 'general', null]]);
  });

  it('the write-in nomination paper', () => {
    const greenlee = office(GREENLEE_SUPERIOR_JUDGE, 'greenlee');
    // From Laws 2025, ch. 18: the 60th day before the election.
    expect(window(greenlee, general('2026-11-03'), 'write_in')).toEqual([
      '2026-06-08',
      '2026-09-04',
      '17:00',
    ]);
    const [, writeIn] = rules.filingTracks({
      office: greenlee,
      contest: general('2026-11-03'),
    });
    expect(writeIn?.closesOn.citation.citation).toBe('A.R.S. § 16-312');
    const [, writeIn2028] = rules.filingTracks({
      office: greenlee,
      contest: general('2028-11-07'),
    });
    expect(writeIn2028?.whereToFile?.value).toBe('the county elections officer');
    expect(writeIn2028?.whereToFile?.citation.citation).toBe('A.R.S. § 16-312');
    // Before it: the 40th day.
    expect(window(greenlee, general('2024-11-05'), 'write_in')[1]).toBe('2024-09-26');
  });

  it('superior court primary signature thresholds follow A.R.S. § 16-322(A)(4)', () => {
    const small = office({ ...GREENLEE_SUPERIOR_JUDGE, population: 9_563 }, 'greenlee');
    const large = office({ ...MOHAVE_SUPERIOR_JUDGE, population: 213_267 }, 'mohave');
    const [smallPrimary] = rules.filingTracks({
      office: small,
      contest: primary('2026-07-21', 'republican'),
    });
    const [largePrimary] = rules.filingTracks({
      office: large,
      contest: primary('2026-07-21', 'republican'),
    });
    expect(smallPrimary?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    expect(largePrimary?.signatures?.value).toEqual({
      kind: 'percent_of_registered',
      percent: 0.25,
    });
    expect(smallPrimary?.signatures?.citation.citation).toBe('A.R.S. § 16-322');
  });

  it('retention contests have no filing track', () => {
    const supreme = office(
      { ...SUPREME_COURT_JUSTICE, derivedCycle: fixtureDerivedCycle(2024, 6) },
      'supreme',
    );
    expect(contestYears(supreme)).toEqual([2024, 2030, 2036]);
    const [retention, ...more] = rules.contests({ office: supreme, year: 2030 });
    expect(more).toEqual([]);
    expect([retention?.date, retention?.kind, retention?.party]).toEqual([
      '2030-11-05',
      'retention',
      null,
    ]);
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2030-11-05', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    // Without a derived cycle no source read gives a retention year (D-923).
    expect(contestYears(office(SUPREME_COURT_JUSTICE, 'supreme bare'))).toEqual([]);
    expect(contestYears(office(MARICOPA_SUPERIOR_JUDGE, 'maricopa'))).toEqual([]);
  });

  it('elected seats stand in their cited cycle, else in their derived cycle', () => {
    expect(contestYears(office(GREENLEE_SUPERIOR_JUDGE, 'greenlee'))).toEqual([
      2022, 2026, 2030, 2034, 2038,
    ]);
    expect(contestYears(office(GREENLEE_JUSTICE, 'greenlee jp'))).toEqual([
      2022, 2026, 2030, 2034, 2038,
    ]);
    // Mohave's seats: no cycle read, so only a derived cycle elects them, and only in even years.
    expect(contestYears(office(MOHAVE_SUPERIOR_JUDGE, 'mohave'))).toEqual([]);
    expect(contestYears(office(MOHAVE_JUSTICE, 'mohave jp'))).toEqual([]);
    expect(
      contestYears(
        office({ ...MOHAVE_JUSTICE, derivedCycle: fixtureDerivedCycle(2024, 4) }, 'derived'),
      ),
    ).toEqual([2024, 2028, 2032, 2036, 2040]);
    expect(
      contestYears(
        office({ ...MOHAVE_JUSTICE, derivedCycle: fixtureDerivedCycle(2025, 4) }, 'odd'),
      ),
    ).toEqual([]);
  });

  it('no closing hour without a source', () => {
    const greenlee = office(GREENLEE_JUSTICE, 'greenlee');
    for (const contest of [primary('2026-07-21', 'green'), general('2026-11-03')]) {
      for (const track of rules.filingTracks({ office: greenlee, contest })) {
        const hour = track.closesTime;
        if (hour !== null) {
          expect(hour.citation.quote, track.track).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('a runoff takes no filing', () => {
    // Arizona's code dates no runoff for these offices: a contest of any other kind has no track.
    const greenlee = office(GREENLEE_JUSTICE, 'greenlee');
    expect(
      rules.filingTracks({
        office: greenlee,
        contest: { date: '2026-12-01', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('the fee and the filing office follow the county', () => {
    const [paper] = rules.filingTracks({
      office: office(GREENLEE_SUPERIOR_JUDGE, 'g'),
      contest: primary('2026-07-21', 'democratic'),
    });
    expect([
      paper?.fee?.value,
      paper?.whereToFile?.value,
      paper?.petitionOpens?.value,
      paper?.petitionDue?.value,
    ]).toEqual([{ kind: 'none' }, 'the county elections officer', '2026-02-23', '2026-03-23']);
  });

  it('certification follows the canvass', () => {
    const at = (o: OfficeRef, contest: ContestRef) =>
      rules.certificationDate({ office: o, contest })?.value ?? null;
    const county = office(GREENLEE_JUSTICE, 'county');
    expect(at(county, primary('2026-07-21', 'republican'))).toBe('2026-08-03');
    expect(at(county, general('2026-11-03'))).toBe('2026-11-19');
    expect(
      at(office(SUPREME_COURT_JUSTICE, 's'), {
        date: '2026-11-03',
        kind: 'retention',
        party: null,
      }),
    ).toBe('2026-11-23');
    expect(at(office(SUPREME_COURT_JUSTICE, 's'), primary('2026-07-21', 'republican'))).toBeNull();
    // The canvass text read is in force from Laws 2024, ch. 1.
    expect(at(county, general('2022-11-08'))).toBeNull();
  });

  it('the 2028 opening rolls over Washington’s Birthday', () => {
    // A rule test, never a fixture (D-380): the 2028 primary is the second to last Tuesday in July,
    // 2028-07-18 (16-201); 150 days before is Saturday 2028-02-19, and Monday 2028-02-21 is the
    // third Monday in February, a holiday, so the first business day is Tuesday 2028-02-22.
    const greenlee = office(GREENLEE_SUPERIOR_JUDGE, 'greenlee');
    expect(window(greenlee, primary('2028-07-18', 'republican'), 'party_primary')).toEqual([
      '2028-02-22',
      '2028-03-20',
      '17:00',
    ]);
  });

  it('another id or a contest before the texts gets nothing', () => {
    const greenlee = office(GREENLEE_SUPERIOR_JUDGE, 'g');
    expect(rules.filingTracks({ office: greenlee, contest: general('2020-11-03') })).toEqual([]);
    expect(rules.contests({ office: greenlee, year: 2020 })).toEqual([]);
    expect(rules.contests({ office: greenlee, year: 2027 })).toEqual([]);
    const other = office(
      { ...GREENLEE_SUPERIOR_JUDGE, schedule: 'az_county_general', trackSet: 'az_county_partisan' },
      'other',
    );
    const holidays = (year: number) => ({ state: 'AZ', year, holidays: [] });
    expect(() => azCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      azCourtsPart.filingTracks({ office: other, contest: general('2026-11-03') }, holidays),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // Arizona's first_2028_window_opens in data/wave-dates.yaml is computed from statute.
    for (const fixture of AZ_COURTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes('2028-'), fixture.source.url).toBe(false);
    }
  });
});
