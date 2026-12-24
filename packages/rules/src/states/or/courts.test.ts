import { describe, expect, it } from 'vitest';
import { OR_COURTS_FIXTURES } from '../../__fixtures__/or/courts/index.ts';
import { CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from '../../__fixtures__/or/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { Citation, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  INCUMBENT_FROM,
  OR_COURT_JUDICIAL,
  OR_COURT_POSITION,
  OR_COURT_TRACKS,
  orCourtsPart,
  primaryDay,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('OR', orCourtsPart);

const NEVER_ROLLS =
  'ORS 249.037(1) counts from the primary, the third Tuesday in May (15 to 21 May, ORS 254.056(2)): the period opens on the 250th day before it, a Thursday from 7 to 14 September of the year before, and closes on the 70th day, a Tuesday from 6 to 12 March. ORS 246.021(1) moves a due day only off a Saturday, a Sunday or a holiday, and no holiday of ORS 187.010 falls on those days: Labor Day is a Monday, Presidents Day a Monday in February. The first day is not a day a document is due, so no section moves it.';
const NEVER_ROLLS_INCUMBENT =
  'ORS 260.034 closes the incumbent’s filing seven days before the 70th day before the primary of ORS 249.037(1), so on the 77th day, a Tuesday from 27 February to 5 March; the period opens with everyone’s on the 250th day, a Thursday from 7 to 14 September. No holiday of ORS 187.010 falls on those days, so ORS 246.021(1) never moves them.';
const INCUMBENT_STATUTE: Citation = {
  citation: 'ORS 260.034',
  sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors260.html',
  quote:
    'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  validFrom: INCUMBENT_FROM,
  validTo: null,
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'or.or_court_judicial.nonpartisan',
    trackSet: OR_COURT_TRACKS,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS },
  },
  {
    id: 'or.or_court_judicial.incumbent',
    trackSet: OR_COURT_TRACKS,
    track: 'incumbent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_INCUMBENT },
    years: {
      newRegime: true,
      since: INCUMBENT_FROM,
      statute: INCUMBENT_STATUTE,
      fields: ['closesOn'],
      reason:
        '2024 Or. Laws ch. 9, sec. 23(4) makes ORS 260.034 operative on January 1, 2026; the 2026 primary is its first published year.',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'OR',
    rules,
    fixtures: OR_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.oregon.gov', 'www.oregonlegislature.gov'],
    // Every judge stands on the nonpartisan ballot (ORS 249.002(7)).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

type FixtureOffice = typeof SUPREME_COURT_JUSTICE;

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: FixtureOffice, templateKey = fixture.templateKey): OfficeRef {
  return {
    state: 'OR',
    templateKey,
    officeTypeId: fixture.officeTypeId,
    jurisdictionKind: fixture.jurisdictionKind ?? 'state',
    countyGeoid: fixture.countyGeoid ?? null,
    partisan: false,
    schedule: fixture.schedule,
    trackSet: fixture.trackSet,
    staggerGroup: null,
    termYears: fixture.termYears ?? null,
    payAnnualCents: null,
    population: null,
    derivedCycle: fixture.derivedCycle ?? null,
  };
}

const justice = office(SUPREME_COURT_JUSTICE);
const appeals = office(SUPREME_COURT_JUSTICE, 'court-of-appeals-judge');
const circuit = office(CIRCUIT_JUDGE_4);
const taxCourt: OfficeRef = {
  ...office(CIRCUIT_JUDGE_4, 'tax-court-judge'),
  schedule: OR_COURT_POSITION,
};
const bakerJudge: OfficeRef = {
  ...office(CIRCUIT_JUDGE_4, 'circuit-judge-8'),
  schedule: OR_COURT_POSITION,
};
const bakerOnCycle: OfficeRef = {
  ...bakerJudge,
  derivedCycle: {
    first: 2024,
    every: 6,
    citation: {
      citation: 'a certified result (D-942)',
      sourceUrl: 'https://sos.oregon.gov/elections/Pages/electionhistory.aspx',
      quote: 'a test cycle',
      validFrom: FIRST_SERVED_DATE,
      validTo: null,
    },
  },
};
const PRIMARY_2026 = { date: '2026-05-19', kind: 'primary', party: null } as const;

function electingYears(o: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: o, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('Oregon courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(OR_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      'ed052eafd51cf4999007e93729b59d28b4100736f2d827d29c8191e8bd979b30',
      'bd7bfe86647ddd54981c411b13a861485e6f5a886f9843a25854eb8f44d75fb7',
      'aa9997ef3b49017fa195f34e04b289c299643844ea7c2812e02d31096b7af4e2',
      '2bc35f8ab14f4433987a0317dcf5db3346915dd901e2aaf581b44041d5cd3c6c',
      '20eeac25e92927a6d33aa026f0aaff2fdbe6ad180c7d09925aab2b1dbb422430',
      '1584c5871351142450cd5c9217e395e49f8e887217522539412b5301c0f29c75',
    ]);
    const [track] = rules.filingTracks({
      office: justice,
      contest: { date: '2024-05-21', kind: 'primary', party: null },
    });
    expect([track?.track, track?.opensOn?.value, track?.closesOn.value]).toEqual([
      'nonpartisan',
      '2023-09-14',
      '2024-03-12',
    ]);
    expect(track?.closesOn.citation.citation).toBe('ORS 249.037(1)');
  });

  it('ids carry the family prefix', () => {
    expect(orCourtsPart.family).toBe('courts');
    expect(orCourtsPart.schedules).toEqual([OR_COURT_JUDICIAL, OR_COURT_POSITION]);
    expect(orCourtsPart.trackSets).toEqual([OR_COURT_TRACKS]);
    // Each id is named by an entry of data/templates/or/courts.yaml: the pipeline's family test
    // (stages/pilots/or.courts.test.ts) checks that, since this package reads no file.
    for (const id of [...orCourtsPart.schedules, ...orCourtsPart.trackSets]) {
      expect(id.startsWith('or_court_')).toBe(true);
    }
  });

  it('one track of each kind', () => {
    let checked = 0;
    for (const fixture of OR_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const o = fixtureOffice('OR', item.office, item.id);
        for (const out of rules.contests({ office: o, year: item.year })) {
          const kinds = rules
            .filingTracks({
              office: o,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((t) => t.track);
          checked += 1;
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const o = fixtureOffice('OR', item.office, item.id);
        const kinds = rules.filingTracks({ office: o, contest: item.contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('run plans pass the shared check', () => {
    expect(orCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = ['nonpartisan', 'incumbent', null];
    let checked = 0;
    for (const officeTypeId of orCourtsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'OR');
          }).not.toThrow();
        }
      }
    }
    // Each office type's candidate plan (nonpartisan, null) and the incumbent's plan.
    expect(checked).toBe(6);
  });

  it('run plan for a nonpartisan filer', () => {
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2026-02-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'OR');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'ORS 249.035(1)',
    );
    const incumbent = rules.runPlan('state-appellate-judge', 'incumbent', '2026-02-01');
    expect(incumbent?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'ORS 260.034',
    );
    // No partisan track, no incumbent plan before ORS 260.034, no other office type.
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'incumbent', '2025-12-31')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-02-01')).toBeNull();
  });

  it('a majority at the primary can elect a judge', () => {
    const outs = rules.contests({ office: circuit, year: 2026 });
    expect(outs.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-05-19', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(outs.map((c) => c.dateCitation.citation)).toEqual([
      'ORS 254.056(2)',
      'ORS 249.088(1)(a)',
    ]);
    // The general carries the nominating election's two highest: no paper is filed for it.
    expect(
      rules.filingTracks({
        office: circuit,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('incumbents file seven days before the others from 2026', () => {
    const tracks = rules.filingTracks({ office: justice, contest: PRIMARY_2026 });
    expect(tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
      ['incumbent', '2025-09-11', '2026-03-03'],
      ['nonpartisan', '2025-09-11', '2026-03-10'],
    ]);
    expect(tracks[0]?.closesOn.citation.citation).toBe('ORS 260.034');
    expect(
      rules
        .filingTracks({
          office: justice,
          contest: { date: '2024-05-21', kind: 'primary', party: null },
        })
        .map((t) => t.track),
    ).toEqual(['nonpartisan']);
  });

  it('no closing hour without a source', () => {
    for (const track of rules.filingTracks({ office: circuit, contest: PRIMARY_2026 })) {
      expect(track.closesTime?.value).toBe('17:00');
      expect(track.closesTime?.citation.quote).toContain('not later than 5 p.m.');
    }
  });

  it('the fee is the judge’s, and the papers go to the Secretary of State', () => {
    const fee = (o: OfficeRef) =>
      rules
        .filingTracks({ office: o, contest: PRIMARY_2026 })
        .map((t) => [t.fee?.value, t.fee?.citation.citation]);
    expect(fee(justice)[1]).toEqual([{ kind: 'fixed', cents: 10_000 }, 'ORS 249.056(1)(b)']);
    expect(fee(appeals)[1]).toEqual([{ kind: 'fixed', cents: 10_000 }, 'ORS 249.056(1)(b)']);
    expect(fee(taxCourt)[1]).toEqual([{ kind: 'fixed', cents: 10_000 }, 'ORS 249.056(1)(b)']);
    expect(fee(circuit)[1]).toEqual([{ kind: 'fixed', cents: 5_000 }, 'ORS 249.056(1)(c)']);
    const [, track] = rules.filingTracks({ office: circuit, contest: PRIMARY_2026 });
    expect([track?.whereToFile?.value, track?.withdrawalDeadline?.value]).toEqual([
      'the Secretary of State',
      '2026-03-13',
    ]);
    expect([track?.signatures?.value, track?.alternatives]).toEqual([{ kind: 'none' }, []]);
  });

  it('a body sits every even year and a single judgeship only on its derived cycle', () => {
    expect(electingYears(justice, 2022, 2030)).toEqual([2022, 2024, 2026, 2028, 2030]);
    expect(electingYears(appeals, 2022, 2026)).toEqual([2022, 2024, 2026]);
    expect(electingYears(taxCourt, 2022, 2060)).toEqual([]);
    expect(electingYears(bakerJudge, 2022, 2060)).toEqual([]);
    expect(electingYears(bakerOnCycle, 2022, 2036)).toEqual([2024, 2030, 2036]);
    const [primary] = rules.contests({ office: bakerOnCycle, year: 2024 });
    expect([primary?.date, primary?.dateCitation.citation]).toEqual([
      '2024-05-21',
      'a certified result (D-942)',
    ]);
    expect(primaryDay(2028)).toBe('2028-05-16');
  });

  it('a holiday on a due day moves it to the next business day', () => {
    const withHoliday = orCourtsPart.filingTracks(
      { office: circuit, contest: { date: '2024-05-21', kind: 'primary', party: null } },
      (year) => ({
        state: 'OR',
        year,
        holidays:
          year === 2024
            ? [
                {
                  date: '2024-03-12',
                  name: 'a test holiday',
                  citation: {
                    citation: 'ORS 187.010(1)',
                    sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors187.html',
                    quote: '(1) The following days are legal holidays in this state:',
                    validFrom: FIRST_SERVED_DATE,
                    validTo: null,
                  },
                },
              ]
            : [],
      }),
    );
    expect(withHoliday.map((t) => [t.closesOn.value, t.closesOn.citation.citation])).toEqual([
      ['2024-03-13', 'ORS 246.021(1)'],
    ]);
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => rules.contests({ office: justice, year: 2020 })).toThrow(RangeError);
    expect(() => rules.contests({ office: justice, year: 2061 })).toThrow(RangeError);
    expect(rules.contests({ office: justice, year: 2025 })).toEqual([]);
    expect(() =>
      orCourtsPart.contests(
        { office: { ...justice, schedule: 'or_other' }, year: 2024 },
        (year) => ({
          state: 'OR',
          year,
          holidays: [],
        }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      orCourtsPart.filingTracks(
        { office: { ...justice, trackSet: 'or_other' }, contest: PRIMARY_2026 },
        (year) => ({ state: 'OR', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(
      rules.filingTracks({
        office: justice,
        contest: { date: '2020-05-19', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.certificationDate({ office: justice, contest: PRIMARY_2026 })).not.toBeNull();
  });
});
