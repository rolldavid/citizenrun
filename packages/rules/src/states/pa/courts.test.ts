import { describe, expect, it } from 'vitest';
import {
  PA_COURTS_FIXTURES,
  PA_COURTS_RETENTION_FIXTURES,
} from '../../__fixtures__/pa/courts/index.ts';
import {
  COMMON_PLEAS_ALLEGHENY,
  DISTRICT_JUDGE_ALLEGHENY,
  SUPERIOR_COURT,
} from '../../__fixtures__/pa/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  PA_COURT_CROSS_FILE,
  PA_COURT_JUDICIAL,
  PA_COURT_MAGISTERIAL,
  PA_COURT_PARTISAN,
  municipalPrimaryDay,
  paCourtsPart,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('PA', paCourtsPart);

const NEVER_ROLLS_PETITIONS =
  'Election Code §§ 908 and 913(d) fix the window on the thirteenth and tenth Tuesdays before the municipal primary, the third Tuesday of May (§ 604): 13 to 19 February and 6 to 12 March, where no holiday falls on a Tuesday';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'pa.pa_court_partisan.party_primary',
    trackSet: PA_COURT_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NEVER_ROLLS_PETITIONS,
    },
  },
  {
    id: 'pa.pa_court_partisan.independent',
    trackSet: PA_COURT_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'pa-2027-superior-court-papers',
      field: 'closesOn',
      unrolled: '2027-08-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'pa.pa_court_cross_file.party_primary',
    trackSet: PA_COURT_CROSS_FILE,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NEVER_ROLLS_PETITIONS,
    },
  },
  {
    id: 'pa.pa_court_cross_file.independent',
    trackSet: PA_COURT_CROSS_FILE,
    track: 'independent',
    rolled: {
      caseId: 'pa-2027-common-pleas-allegheny-papers',
      field: 'closesOn',
      unrolled: '2027-08-01',
      direction: 'next_business_day',
    },
  },
  // The declaration of candidacy for retention: the first Monday of January, 2 January 2023 (the
  // New Year's holiday), was published as Friday, 30 December 2022.
  {
    id: 'pa.pa_court_partisan.incumbent',
    trackSet: PA_COURT_PARTISAN,
    track: 'incumbent',
    rolled: {
      caseId: 'pa-2023-retention-declaration-superior-court',
      field: 'closesOn',
      unrolled: '2023-01-02',
      direction: 'previous_business_day',
    },
  },
  {
    id: 'pa.pa_court_cross_file.incumbent',
    trackSet: PA_COURT_CROSS_FILE,
    track: 'incumbent',
    rolled: {
      caseId: 'pa-2023-retention-declaration-common-pleas-allegheny',
      field: 'closesOn',
      unrolled: '2023-01-02',
      direction: 'previous_business_day',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'PA',
    rules,
    fixtures: [...PA_COURTS_FIXTURES, ...PA_COURTS_RETENTION_FIXTURES],
    declaredRules,
    officialHosts: ['pa.gov', 'palegis.us', 'legis.state.pa.us'],
    // Every judge is nominated at a party primary or by nomination papers (Election Code §§ 902, 951).
    partisanOfficeTypes: ['state-appellate-judge', 'trial-judge', 'justice-of-the-peace'],
    partyPrimaryExempt: false,
  });
});

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: typeof SUPERIOR_COURT, templateKey = fixture.templateKey): OfficeRef {
  return fixtureOffice('PA', { ...fixture, templateKey }, templateKey);
}

const superior = office(SUPERIOR_COURT);
const supreme = office(SUPERIOR_COURT, 'supreme-court');
const allegheny = office(COMMON_PLEAS_ALLEGHENY);
const philadelphia = office(COMMON_PLEAS_ALLEGHENY, 'common-pleas-court-1');
const snyderUnion = office(COMMON_PLEAS_ALLEGHENY, 'common-pleas-court-17');
const municipalCourt = office(COMMON_PLEAS_ALLEGHENY, 'philadelphia-municipal-court');
const districtJudge = office(DISTRICT_JUDGE_ALLEGHENY);

function tracks(office: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office, contest });
}

const PRIMARY_2027 = '2027-05-18';
const ELECTION_2027 = '2027-11-02';

describe('Pennsylvania courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(PA_COURTS_FIXTURES.map((f) => [f.source.url.split('/').pop(), f.source.sha256])).toEqual(
      [
        [
          '2021-Election-Calendar.pdf',
          'a0807a818185d0b6ae602bb7f50c1053ed7502dbb154aaf72396324e053afe59',
        ],
        [
          '2023%20Municipal%20Election%20Calendar%20FINAL.pdf',
          '985900febee420b56944418e6673d14ff51526b8fc3bff3624984d50bcf86947',
        ],
        [
          '2024%20Pennsylvania%20Election%20Calendar.pdf',
          'ce87482551d72dd7f42be2e744acfde23125146208c0c5f59d55b14b71c8c106',
        ],
        [
          '2025-municipal-election-calendar.pdf',
          '96d4feb191cffc4fd363c312b967413ae671e329b9eb95f7852c17be532ae0bd',
        ],
        [
          '2026-general-election-calendar.pdf',
          '338f1b949be336251ec9ebd5c9aace1d57a68fecb78185121ba2172d6e9b8b25',
        ],
        [
          '2027%20pennsylvania%20election%20important%20dates.pdf',
          'fdd49f83169c10eab62238edecd07353e2eeb443bfdca54f399dec2c1cca37e2',
        ],
      ],
    );
    for (const fixture of PA_COURTS_FIXTURES) {
      expect(new URL(fixture.source.url).hostname).toBe('www.pa.gov');
    }
  });

  it('ids carry the family prefix', () => {
    expect(paCourtsPart.family).toBe('courts');
    expect(paCourtsPart.schedules).toEqual([PA_COURT_JUDICIAL, PA_COURT_MAGISTERIAL]);
    expect(paCourtsPart.trackSets).toEqual([PA_COURT_PARTISAN, PA_COURT_CROSS_FILE]);
    // Each id is named by an entry of data/templates/pa/courts.yaml: the pipeline's family test
    // (stages/pilots/pa.courts.test.ts) checks that, since this package reads no template.
    for (const id of [...paCourtsPart.schedules, ...paCourtsPart.trackSets]) {
      expect(id.startsWith('pa_court_')).toBe(true);
      expect(
        PA_COURTS_FIXTURES.some((f) =>
          [...f.contests, ...f.cases].some(
            (c) => c.office.schedule === id || c.office.trackSet === id,
          ),
        ),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of PA_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const ref = fixtureOffice('PA', item.office, item.id);
        for (const out of rules.contests({ office: ref, year: item.year })) {
          const kinds = tracks(ref, out).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const ref = fixtureOffice('PA', item.office, item.id);
        const kinds = tracks(ref, item.contest).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(paCourtsPart.runPlanOfficeTypes).toEqual([
      'state-appellate-judge',
      'trial-judge',
      'justice-of-the-peace',
    ]);
    const kinds: (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      'incumbent',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of paCourtsPart.runPlanOfficeTypes) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2027-01-15');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'PA');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(9);
    expect(rules.runPlan('trial-judge', 'party_primary', '2020-12-31')).toBeNull();
    expect(rules.runPlan('county-commission', 'party_primary', '2027-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-appellate-judge', 'party_primary', '2027-01-15');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    const notes = Object.fromEntries(plan?.steps.map((s) => [s.id, s.note?.ruleCitation]) ?? []);
    expect(notes).toEqual({
      check_eligibility: 'Pa. Const. art. V, § 12(a)',
      choose_ballot_line: undefined,
      collect_signatures: '25 P.S. § 2868',
      prepare_declaration: '25 P.S. § 2870',
      pay_filing_fee: '25 P.S. § 2873(b.1)',
      file_paperwork: '25 P.S. § 2873(a)',
      confirm_on_ballot: undefined,
    });
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('state-appellate-judge', 'independent', '2027-01-15');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const cited = plan?.steps.map((s) => s.note?.ruleCitation ?? null);
    expect(cited).toEqual([
      'Pa. Const. art. V, § 12(a)',
      '25 P.S. § 2911(a)',
      '25 P.S. § 2913(b)',
      '25 P.S. § 2911(e)',
      '25 P.S. § 2914',
      '25 P.S. § 2913(a)',
      null,
    ]);
  });

  it('run plan for a cross-filing judge', () => {
    const trial = rules.runPlan('trial-judge', 'party_primary', '2027-01-15');
    const ballot = trial?.steps.find((s) => s.id === 'choose_ballot_line');
    expect(ballot?.note?.ruleCitation).toBe('25 P.S. § 2870(f)');
    expect(ballot?.note?.quote).toContain('judge of a court of common pleas');
    const district = rules.runPlan('justice-of-the-peace', 'party_primary', '2027-01-15');
    expect(district?.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
      'Pa. Const. art. V, § 12(b)',
    );
    expect(district?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'county boards of election',
    );
  });

  it('the 2027 petition window', () => {
    const [petition] = tracks(superior, {
      date: PRIMARY_2027,
      kind: 'primary',
      party: 'democratic',
    });
    expect(petition?.track).toBe('party_primary');
    expect([
      petition?.opensOn?.value,
      petition?.petitionOpens?.value,
      petition?.petitionDue?.value,
      petition?.closesOn.value,
    ]).toEqual(['2027-02-16', '2027-02-16', '2027-03-09', '2027-03-09']);
    expect(petition?.closesOn.citation.citation).toBe('25 P.S. § 2873(d)');
    expect(petition?.closesTime?.value).toBe('17:00');
    expect(petition?.withdrawalDeadline?.value).toBe('2027-03-24');
    expect(petition?.fee?.value).toEqual({ kind: 'fixed', cents: 20000 });
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(petition?.whereToFile?.value).toBe('the Secretary of the Commonwealth');
  });

  it('the 2027 independent papers close in August', () => {
    const [papers] = tracks(superior, { date: ELECTION_2027, kind: 'general', party: null });
    expect(papers?.track).toBe('independent');
    expect([
      papers?.opensOn?.value,
      papers?.closesOn.value,
      papers?.withdrawalDeadline?.value,
    ]).toEqual(['2027-03-10', '2027-08-02', '2027-08-09']);
    // 1 August 2027 is a Sunday: the last day moves to Monday (1 Pa.C.S. § 1908).
    expect(papers?.closesOn.citation.citation).toBe('1 Pa.C.S. § 1908');
    expect(papers?.signatures).toBeNull();
    expect(papers?.fee?.citation.citation).toBe('25 P.S. § 2914');
    // In 2025 1 August was a Friday, cited to that year's calendar with its 5:00 PM.
    const [papers2025] = tracks(superior, { date: '2025-11-04', kind: 'general', party: null });
    expect(papers2025?.closesOn.value).toBe('2025-08-01');
    expect(papers2025?.closesOn.citation.citation).toBe(
      'Department of State, 2025 Municipal Election Calendar',
    );
    expect(papers2025?.closesTime?.value).toBe('17:00');
    // The 2021 and 2023 calendars state no hour for the papers.
    const [papers2023] = tracks(superior, { date: '2023-11-07', kind: 'general', party: null });
    expect([papers2023?.closesOn.value, papers2023?.closesTime]).toEqual(['2023-08-01', null]);
  });

  it('the window counts Tuesdays back from the municipal primary', () => {
    for (const [year, primary, opens, closes] of [
      [2021, '2021-05-18', '2021-02-16', '2021-03-09'],
      [2023, '2023-05-16', '2023-02-14', '2023-03-07'],
      [2025, '2025-05-20', '2025-02-18', '2025-03-11'],
      [2027, '2027-05-18', '2027-02-16', '2027-03-09'],
    ] as const) {
      expect(municipalPrimaryDay(year)).toBe(primary);
      const [petition] = tracks(allegheny, { date: primary, kind: 'primary', party: 'republican' });
      expect([petition?.opensOn?.value, petition?.closesOn.value]).toEqual([opens, closes]);
    }
  });

  it('cross-filing offices have a primary per party', () => {
    for (const ref of [allegheny, districtJudge]) {
      const out = rules.contests({ office: ref, year: 2027 });
      const primaries = out.filter((c) => c.kind === 'primary');
      expect(primaries.map((c) => [c.date, c.party])).toEqual([
        [PRIMARY_2027, 'democratic'],
        [PRIMARY_2027, 'republican'],
      ]);
      for (const primary of primaries) {
        expect(tracks(ref, primary).map((t) => t.track)).toEqual(['party_primary']);
      }
      expect(out.filter((c) => c.kind === 'general').map((c) => c.date)).toEqual([ELECTION_2027]);
    }
    expect(allegheny.trackSet).toBe(PA_COURT_CROSS_FILE);
    expect(superior.trackSet).toBe(PA_COURT_PARTISAN);
  });

  it('a retention question takes the judge declaration of candidacy for retention', () => {
    const out = rules.contests({ office: superior, year: 2027 });
    const retention = out.find((c) => c.kind === 'retention');
    expect(retention).toMatchObject({ date: ELECTION_2027, kind: 'retention', party: null });
    expect(retention?.dateCitation.citation).toBe('Pa. Const. art. V, § 15(b)');
    const declared = tracks(superior, { date: ELECTION_2027, kind: 'retention', party: null });
    expect(declared.map((t) => [t.track, t.closesOn.value, t.withdrawalDeadline?.value])).toEqual([
      ['incumbent', '2027-01-04', '2027-02-16'],
    ]);
    expect(declared[0]?.closesOn.citation.citation).toBe('Pa. Const. art. V, § 15(b)');
    expect(declared[0]?.whereToFile).toMatchObject({
      value: 'the Secretary of the Commonwealth',
      citation: { citation: '42 Pa.C.S. § 3153(a)' },
    });
    expect(declared[0]?.withdrawalDeadline?.citation.citation).toBe('25 P.S. § 2938.2');
    // Retention requires only a declaration of candidacy: no fee, no signatures, no opening day, no hour.
    expect([
      declared[0]?.opensOn,
      declared[0]?.fee?.value,
      declared[0]?.signatures?.value,
      declared[0]?.closesTime,
    ]).toEqual([null, { kind: 'none' }, { kind: 'none' }, null]);
    // A magisterial district judge stands for re-election, never for retention.
    expect(rules.contests({ office: districtJudge, year: 2027 }).map((c) => c.kind)).toEqual([
      'primary',
      'primary',
      'general',
    ]);
  });

  it('judges are elected only in odd years', () => {
    for (const ref of [supreme, superior, allegheny, municipalCourt, districtJudge]) {
      for (const year of [2022, 2024, 2026, 2028, 2030]) {
        expect(rules.contests({ office: ref, year })).toEqual([]);
      }
      expect(rules.contests({ office: ref, year: 2029 }).length).toBeGreaterThan(0);
    }
    const [primary, , general] = rules.contests({ office: superior, year: 2029 });
    expect(primary?.date).toBe('2029-05-15');
    expect(general?.date).toBe('2029-11-06');
    expect(general?.dateCitation.citation).toBe('25 P.S. § 2752');
  });

  it('signatures and fees by court', () => {
    const contest: ContestRef = { date: PRIMARY_2027, kind: 'primary', party: 'democratic' };
    const view = (ref: OfficeRef) => {
      const [t] = tracks(ref, contest);
      return [t?.signatures?.value, t?.signatures?.citation.citation, t?.fee?.value];
    };
    expect(view(supreme)).toEqual([
      { kind: 'fixed', count: 1000 },
      '25 P.S. § 2872.1(8)',
      { kind: 'fixed', cents: 20000 },
    ]);
    expect(view(philadelphia)).toEqual([
      { kind: 'fixed', count: 1000 },
      '25 P.S. § 2872.1(15)',
      { kind: 'fixed', cents: 10000 },
    ]);
    expect(view(allegheny)).toEqual([
      { kind: 'fixed', count: 500 },
      '25 P.S. § 2872.1(16)',
      { kind: 'fixed', cents: 10000 },
    ]);
    expect(view(snyderUnion)).toEqual([
      { kind: 'fixed', count: 250 },
      '25 P.S. § 2872.1(28)',
      { kind: 'fixed', cents: 10000 },
    ]);
    expect(view(municipalCourt)).toEqual([
      { kind: 'fixed', count: 1000 },
      '25 P.S. § 2872.1(17)',
      { kind: 'fixed', cents: 10000 },
    ]);
    expect(view(districtJudge)).toEqual([
      { kind: 'fixed', count: 100 },
      '25 P.S. § 2872.1(32)',
      { kind: 'fixed', cents: 5000 },
    ]);
  });

  it('a magisterial district judge files with the county board, at its closing hour', () => {
    const [petition] = tracks(districtJudge, {
      date: PRIMARY_2027,
      kind: 'primary',
      party: 'republican',
    });
    expect(petition?.whereToFile?.value).toBe('the county board of elections');
    expect(petition?.closesTime).toBeNull();
    const [papers] = tracks(districtJudge, { date: ELECTION_2027, kind: 'general', party: null });
    expect(papers?.whereToFile?.value).toBe('the county board of elections');
    expect(papers?.closesTime).toBeNull();
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => paCourtsPart.contests({ office: superior, year: 2019 }, noHolidays)).toThrow(
      RangeError,
    );
    expect(() => paCourtsPart.contests({ office: superior, year: 2101 }, noHolidays)).toThrow(
      RangeError,
    );
    expect(() =>
      paCourtsPart.contests(
        { office: { ...superior, schedule: 'pa_other' }, year: 2027 },
        noHolidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      paCourtsPart.filingTracks(
        {
          office: { ...superior, trackSet: 'pa_other' },
          contest: { date: PRIMARY_2027, kind: 'primary', party: 'democratic' },
        },
        noHolidays,
      ),
    ).toThrow(RangeError);
    expect(tracks(superior, { date: '2019-05-21', kind: 'primary', party: 'democratic' })).toEqual(
      [],
    );
    expect(FIRST_SERVED_DATE).toBe('2021-01-01');
    expect(
      rules.certificationDate({
        office: superior,
        contest: { date: ELECTION_2027, kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('a holiday on 1 August moves the papers to the next business day', () => {
    // No listed holiday falls on 1 August today; a calendar with one shows the roll of § 1908.
    const [papers] = paCourtsPart.filingTracks(
      { office: superior, contest: { date: '2025-11-04', kind: 'general', party: null } },
      (year) => ({
        state: 'PA',
        year,
        holidays:
          year === 2025
            ? [
                {
                  date: '2025-08-01',
                  name: 'a day made a legal holiday',
                  citation: {
                    citation: '1 Pa.C.S. § 1908',
                    sourceUrl: 'https://www.palegis.us/statutes/consolidated',
                    quote: 'any day made a legal holiday by the laws of this Commonwealth',
                    validFrom: FIRST_SERVED_DATE,
                    validTo: null,
                  },
                },
              ]
            : [],
      }),
    );
    expect(papers?.closesOn.value).toBe('2025-08-04');
    expect(papers?.closesOn.citation.citation).toBe('1 Pa.C.S. § 1908');
    expect(papers?.withdrawalDeadline?.value).toBe('2025-08-11');
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml gives Pennsylvania's first 2028 window as 2028-01-25 with basis
    // computed_from_statute: it never appears in a fixture (D-380), and no 2028 date does.
    expect(PA_COURTS_FIXTURES).toHaveLength(6);
    for (const fixture of PA_COURTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toContain('2028-01-25');
      expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    }
    // The published 2027 dates are only in the 2027 fixture, the last.
    for (const fixture of PA_COURTS_FIXTURES.slice(0, -1)) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-02-16|2027-03-09|2027-08-02/);
    }
    expect(PA_COURTS_FIXTURES.at(-1)?.source.url).toContain('2027');
  });
});

const noHolidays = (year: number) => ({ state: 'PA', year, holidays: [] });

// The statute pass's rules cases (D-923): a court's retention question and its contested seats
// come only at the municipal election of an odd year, the only election at which the Constitution
// and the Election Code put a judge to the voters; which odd year is a seat's follows each judge's
// own term, which the pipeline's expansion leaves unknown.
describe('Pennsylvania statute pass, court rules', () => {
  it('retention contests are retention', () => {
    for (const [ref, year, election, due, revoke] of [
      [superior, 2025, '2025-11-04', '2025-01-06', '2025-02-18'],
      [allegheny, 2023, '2023-11-07', '2022-12-30', '2023-02-14'],
      [municipalCourt, 2021, '2021-11-02', '2021-01-04', '2021-02-16'],
    ] as const) {
      const retention = rules.contests({ office: ref, year }).filter((c) => c.kind === 'retention');
      expect(
        retention.map((c) => [c.date, c.kind, c.party, c.electsOutright]),
        ref.templateKey,
      ).toEqual([[election, 'retention', null, false]]);
      const [contest] = retention;
      if (contest === undefined) {
        throw new Error('no retention contest');
      }
      expect(
        tracks(ref, contest).map((t) => [
          t.track,
          t.closesOn.value,
          t.withdrawalDeadline?.value,
          t.whereToFile?.value,
        ]),
        ref.templateKey,
      ).toEqual([['incumbent', due, revoke, 'the Secretary of the Commonwealth']]);
    }
    // The published fixtures: each year's declaration day and last day to revoke.
    expect(
      PA_COURTS_RETENTION_FIXTURES.flatMap((f) =>
        f.cases.map((c) => [c.id, c.contest.kind, c.expect[0]?.closesOn]),
      ),
    ).toEqual([
      ['pa-2021-retention-declaration-superior-court', 'retention', '2021-01-04'],
      ['pa-2021-retention-declaration-common-pleas-allegheny', 'retention', '2021-01-04'],
      ['pa-2023-retention-declaration-superior-court', 'retention', '2022-12-30'],
      ['pa-2023-retention-declaration-common-pleas-allegheny', 'retention', '2022-12-30'],
      ['pa-2025-retention-declaration-superior-court', 'retention', '2025-01-06'],
      ['pa-2025-retention-declaration-common-pleas-allegheny', 'retention', '2025-01-06'],
    ]);
    for (const fixture of PA_COURTS_RETENTION_FIXTURES) {
      expect(new URL(fixture.source.url).hostname).toBe('www.pa.gov');
      // Each is a calendar the courts family already fixtures, read again with the same hash.
      expect(
        PA_COURTS_FIXTURES.find((f) => f.source.url === fixture.source.url)?.source.sha256,
      ).toBe(fixture.source.sha256);
    }
  });

  it('a first Monday of January that is a holiday moves the declaration to the day before', () => {
    // 1 January 2029 is a Monday and the New Year's holiday: the Friday before, as in 2023.
    const [declared] = tracks(superior, { date: '2029-11-06', kind: 'retention', party: null });
    expect(declared?.closesOn.value).toBe('2028-12-29');
    expect(declared?.closesOn.citation.citation).toBe(
      'Department of State, 2023 Municipal Election Calendar',
    );
    // A magisterial district judge has no retention question, and so no declaration.
    expect(tracks(districtJudge, { date: '2029-11-06', kind: 'retention', party: null })).toEqual(
      [],
    );
  });

  it('no retention without an anchored year', () => {
    for (const ref of [supreme, superior, allegheny, snyderUnion, municipalCourt]) {
      for (const year of [2024, 2026, 2028]) {
        expect(
          rules.contests({ office: ref, year }).filter((c) => c.kind === 'retention'),
          `${ref.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
  });

  it('judicial contests follow their cycle', () => {
    for (const ref of [superior, allegheny, districtJudge]) {
      const anchored = rules.contests({ office: ref, year: 2027 });
      expect(
        anchored.filter((c) => c.kind !== 'retention').map((c) => [c.date, c.kind, c.party]),
        ref.templateKey,
      ).toEqual([
        [PRIMARY_2027, 'primary', 'democratic'],
        [PRIMARY_2027, 'primary', 'republican'],
        [ELECTION_2027, 'general', null],
      ]);
      expect(rules.contests({ office: ref, year: 2028 }), ref.templateKey).toEqual([]);
    }
  });
});
