// The falls-where-it-falls and sparse-years declaration forms of the shared fixture checker, on the
// made-up state ZZ. Nothing here is a real state, statute or calendar; every link is on example.test.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { daysBefore, roll } from '../dates.ts';
import type { Citation, IsoDate, RulesFixture, StateRules, TrackOut } from '../types.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkFallsWhereItFalls,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkSparseRolledCase,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  isStatuteCase,
  runStateRulesSuite,
} from './check-fixtures.ts';
import type {
  FallsWhereItFalls,
  NeverRolls,
  RolledCase,
  RuleDeclaration,
  SparseRolledCase,
  StateSuiteInput,
  StatuteCase,
  SuiteProblem,
} from './check-fixtures.ts';
import { zzFixtures, zzRules, zzSuiteInput } from './zz.fixtures.ts';

const SYNC_CHECKS = [
  checkMatchesCalendar,
  checkCitesStatute,
  checkValidFrom,
  checkThreeYearsAndRoll,
  checkCyclesPresent,
  checkOfficialSource,
  checkPartyAndIndependent,
] as const;

async function allProblems(input: StateSuiteInput): Promise<SuiteProblem[]> {
  const problems = SYNC_CHECKS.flatMap((check) => [...check(input)]);
  return [...problems, ...(await checkZoneProof(input))];
}

function details(problems: readonly SuiteProblem[]): string[] {
  return problems.map((problem) => problem.detail);
}

function yearOfDate(d: string): number {
  return Number(d.slice(0, 4));
}

/** zzRules with its filing tracks changed. */
function withTracks(change: (track: TrackOut, contestDate: IsoDate) => TrackOut): StateRules {
  return {
    ...zzRules,
    filingTracks: (args) =>
      zzRules.filingTracks(args).map((track) => change(track, args.contest.date)),
  };
}

function zzFixture(year: number): RulesFixture {
  const fixture = zzFixtures.find((f) => f.contests[0]?.year === year);
  if (fixture === undefined) {
    throw new Error(`no ZZ fixture for ${String(year)}`);
  }
  return fixture;
}

/** The fixture with every case marked as worked by hand from the statute. */
function asStatuteCases(fixture: RulesFixture): RulesFixture {
  const cases: readonly StatuteCase[] = fixture.cases.map((fixtureCase) => ({
    ...fixtureCase,
    statute_case: true,
  }));
  return { ...fixture, cases };
}

const RULE = { id: 'zz.nonpartisan', trackSet: 'zz_filing', track: 'nonpartisan' } as const;

// ---------------------------------------------------------------------------------------------
// FallsWhereItFalls: a closing day the fixture statute fixes on 1 September with no roll clause.

const SEPTEMBER_STATUTE: Citation = {
  citation: 'Fixture Code zz-2-202f',
  sourceUrl: 'https://example.test/fixture-code/zz-2-202f',
  quote: 'Fixture rule: the filing period closes on 1 September of the election year.',
  validFrom: '2000-01-01',
  validTo: null,
};

/** zzRules closing on 1 September of the contest's year, rolled forward from `rollFrom` on (null: never). */
function septemberRules(rollFrom: number | null = null): StateRules {
  return withTracks((track, date) => {
    const year = yearOfDate(date);
    const fixed = `${String(year)}-09-01`;
    const value =
      rollFrom !== null && year >= rollFrom
        ? roll(fixed, 'next_business_day', zzRules.holidays(year))
        : fixed;
    return { ...track, closesOn: { value, citation: SEPTEMBER_STATUTE } };
  });
}

/** 1 September 2024 is a Sunday, the day before Labor Day: it stays where it falls. */
const septemberFixtures: readonly RulesFixture[] = zzFixtures.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.map((fixtureCase) => {
    const year = yearOfDate(fixtureCase.contest.date);
    return {
      ...fixtureCase,
      expect: fixtureCase.expect.map((expected) => ({
        ...expected,
        closesOn: `${String(year)}-09-01`,
      })),
      quote: `Fixture calendar: candidate filing closes ${String(year)}-09-01.`,
    };
  }),
}));

const FALLS: FallsWhereItFalls = {
  fallsWhereItFalls: true,
  fields: ['closesOn'],
  on: { monthDay: '09-01' },
  statute: SEPTEMBER_STATUTE,
  reason: 'Fixture rule: the statute fixes 1 September and no clause moves it.',
};

function fallsDeclaration(
  rolled: FallsWhereItFalls = FALLS,
): RuleDeclaration & { rolled: FallsWhereItFalls } {
  return { ...RULE, rolled };
}

function fallsInput(
  rules: StateRules = septemberRules(),
  rolled: FallsWhereItFalls = FALLS,
  fixtures: readonly RulesFixture[] = septemberFixtures,
): StateSuiteInput {
  return { ...zzSuiteInput, rules, fixtures, declaredRules: [fallsDeclaration(rolled)] };
}

function fallsProblems(
  change: Partial<FallsWhereItFalls>,
  rules: StateRules = septemberRules(),
  fixtures: readonly RulesFixture[] = septemberFixtures,
): readonly SuiteProblem[] {
  const rolled = { ...FALLS, ...change };
  return checkFallsWhereItFalls(fallsInput(rules, rolled, fixtures), fallsDeclaration(rolled));
}

const FALLS_NAME = 'rule zz.nonpartisan declared to fall where it falls';

describe('a falls-where-it-falls state passes every suite case', () => {
  runStateRulesSuite(fallsInput());
});

describe('the falls-where-it-falls declaration', () => {
  it('a statutory day the module never moves passes, weekend or not', async () => {
    await eachZone(async () => {
      const input = fallsInput();
      expect(checkThreeYearsAndRoll(input)).toEqual([]);
      expect(checkFallsWhereItFalls(input, fallsDeclaration())).toEqual([]);
      expect(await allProblems(input)).toEqual([]);
    });
  });

  it('one fixture year is enough, where other forms need three', async () => {
    await eachZone(() => {
      const one = [septemberFixtures[0]].filter((f) => f !== undefined);
      expect(checkThreeYearsAndRoll(fallsInput(septemberRules(), FALLS, one))).toEqual([]);
      const never: NeverRolls = { never: true, fields: ['closesOn'], reason: FALLS.reason };
      const asNever: StateSuiteInput = {
        ...fallsInput(septemberRules(), FALLS, one),
        declaredRules: [{ ...RULE, rolled: never }],
      };
      expect(details(checkThreeYearsAndRoll(asNever))).toContain(
        'cases in 1 contest years (2024); at least three are needed',
      );
    });
  });

  it('a module that moves the date off a weekend fails', async () => {
    await eachZone(() => {
      // 1 September 2024 is a Sunday and 2 September Labor Day, so a roll gives the Tuesday.
      const problems = checkThreeYearsAndRoll(fallsInput(septemberRules(2024)));
      expect(problems).toContainEqual({
        check: 'three_years_and_roll',
        where: 'zz.nonpartisan',
        detail: `${FALLS_NAME} gives closesOn 2024-09-03 for the contest on 2024-11-05; the statute fixes 09-01, so the module moved it`,
      });
      expect(problems.every((problem) => problem.check === 'three_years_and_roll')).toBe(true);
    });
  });

  it('a module that moves the date only after the fixtures fails', async () => {
    await eachZone(() => {
      // 1 September 2029 is a Saturday and 3 September Labor Day: the roll gives Tuesday the 4th.
      const input = fallsInput(septemberRules(2029));
      expect(checkMatchesCalendar(input)).toEqual([]);
      const found = details(checkFallsWhereItFalls(input, fallsDeclaration()));
      expect(found).toContain(
        `${FALLS_NAME} gives closesOn 2029-09-04 for the contest on 2029-11-06; the statute fixes 09-01, so the module moved it`,
      );
      expect(found.every((detail) => !detail.includes('2028-11-07'))).toBe(true);
    });
  });

  it('a case published off the statutory day fails', async () => {
    await eachZone(() => {
      const moved = septemberFixtures.map((fixture) => ({
        ...fixture,
        cases: fixture.cases.map((fixtureCase) =>
          fixtureCase.id === 'zz-2024-filing'
            ? {
                ...fixtureCase,
                expect: fixtureCase.expect.map((e) => ({ ...e, closesOn: '2024-09-03' })),
              }
            : fixtureCase,
        ),
      }));
      expect(details(fallsProblems({}, septemberRules(), moved))).toEqual([
        `${FALLS_NAME} has the case zz-2024-filing publishing closesOn 2024-09-03; the statute fixes 09-01`,
      ]);
    });
  });

  it('a declaration needs a reason, fields each once and a day the statute fixes', async () => {
    await eachZone(() => {
      expect(details(fallsProblems({ reason: 'short' }))).toEqual([
        `${FALLS_NAME} needs a reason of 20 characters; it gives 5`,
      ]);
      expect(details(fallsProblems({ fields: [] }))).toEqual([
        `${FALLS_NAME} needs at least one field, each once; it gives []`,
      ]);
      expect(details(fallsProblems({ fields: ['closesOn', 'closesOn'] }))).toEqual([
        `${FALLS_NAME} needs at least one field, each once; it gives ["closesOn","closesOn"]`,
      ]);
      for (const monthDay of ['9-1', '09-31', '02-29', '2024-09-01']) {
        expect(details(fallsProblems({ on: { monthDay } }))).toEqual([
          `${FALLS_NAME} gives the day ${JSON.stringify(monthDay)}, which is not a month and day of every year`,
        ]);
      }
      for (const daysBeforeContest of [-1, 1.5]) {
        expect(details(fallsProblems({ on: { daysBeforeContest } }))).toEqual([
          `${FALLS_NAME} gives ${String(daysBeforeContest)} days before the contest, which is not a whole number of days`,
        ]);
      }
    });
  });

  it('it needs one statute, quoted and linked over https on an official host', async () => {
    await eachZone(() => {
      for (const sourceUrl of [
        'http://example.test/fixture-code/zz-2-202f',
        'https://code.invalid/zz-2-202f',
        'not a link',
      ]) {
        expect(details(fallsProblems({ statute: { ...SEPTEMBER_STATUTE, sourceUrl } }))).toEqual([
          `${FALLS_NAME} cites its statute "Fixture Code zz-2-202f" without a quote or an https link on example.test`,
        ]);
      }
      expect(details(fallsProblems({ statute: { ...SEPTEMBER_STATUTE, quote: ' ' } }))).toEqual([
        `${FALLS_NAME} cites its statute "Fixture Code zz-2-202f" without a quote or an https link on example.test`,
      ]);
      expect(details(fallsProblems({ statute: { ...SEPTEMBER_STATUTE, citation: '' } }))).toEqual([
        `${FALLS_NAME} cites its statute "" without a quote or an https link on example.test`,
      ]);
    });
  });

  it('it needs a case from one published year: statute cases alone are not enough', async () => {
    await eachZone(() => {
      const handWorked = septemberFixtures.map(asStatuteCases);
      expect(details(fallsProblems({}, septemberRules(), handWorked))).toEqual([
        `${FALLS_NAME} needs a case from at least one published year; it has none`,
      ]);
    });
  });

  it('a day a number of days before the contest is proved on each contest', async () => {
    await eachZone(() => {
      // 57 days before the election, never rolled: Labor Day 2026 (7 September) and 2027
      // (6 September) stay where they fall.
      const unrolled = withTracks((track, date) => ({
        ...track,
        closesOn: { value: daysBefore(date, 57), citation: SEPTEMBER_STATUTE },
      }));
      const fixtures = zzFixtures.map((fixture) => ({
        ...fixture,
        cases: fixture.cases.map((fixtureCase) => ({
          ...fixtureCase,
          expect: fixtureCase.expect.map((e) => ({
            ...e,
            closesOn: daysBefore(fixtureCase.contest.date, 57),
          })),
        })),
      }));
      const on = { daysBeforeContest: 57 };
      expect(fallsProblems({ on }, unrolled, fixtures)).toEqual([]);
      // The fixture module rolls Labor Day 2026 to the Tuesday.
      expect(details(fallsProblems({ on }, zzRules, fixtures))).toContain(
        `${FALLS_NAME} gives closesOn 2026-09-08 for the contest on 2026-11-03; the statute fixes 2026-09-07, so the module moved it`,
      );
    });
  });

  it('a day that never meets a weekend or holiday fails: declare it NeverRolls', async () => {
    await eachZone(() => {
      // The fixture state's filing opens 74 days before the election, always a Friday in August.
      const input: StateSuiteInput = { ...zzSuiteInput };
      const opens = fallsDeclaration({
        ...FALLS,
        fields: ['opensOn'],
        on: { daysBeforeContest: 74 },
      });
      expect(details(checkFallsWhereItFalls(input, opens))).toEqual([
        `${FALLS_NAME} gives no date on a weekend or holiday up to 2060, so nothing shows the date left where it falls: declare it NeverRolls`,
      ]);
    });
  });

  it('a module that throws or gives no date fails', async () => {
    await eachZone(() => {
      const throwing: StateRules = {
        ...septemberRules(),
        filingTracks: (args) => {
          if (args.contest.date.startsWith('2040')) {
            throw new RangeError('no 2040 calendar');
          }
          return septemberRules().filingTracks(args);
        },
      };
      expect(details(fallsProblems({}, throwing))).toEqual([
        `${FALLS_NAME} cannot be proved: the module throws for 2040: no 2040 calendar`,
      ]);
      const silent: StateRules = { ...zzRules, filingTracks: () => [] };
      expect(details(fallsProblems({}, silent))).toEqual([
        `${FALLS_NAME} produced no date to check`,
      ]);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// SparseRolledCase: two published calendars (2024 and 2026) and a statute case worked by hand.

const ZZ_ROLL: RolledCase = {
  caseId: 'zz-2026-filing',
  field: 'closesOn',
  unrolled: '2026-09-07',
  direction: 'next_business_day',
};

const SPARSE: SparseRolledCase = {
  sparse: true,
  publishedYears: [2024, 2026],
  awaited: 'Fixture County election calendar 2028, not published yet.',
  roll: ZZ_ROLL,
  reason: 'Fixture rule: the office is elected so rarely that two calendars are published.',
};

/** 2024 and 2026 are published; 2027 is worked by hand from the statute. */
const sparseFixtures: readonly RulesFixture[] = [
  zzFixture(2024),
  zzFixture(2026),
  asStatuteCases(zzFixture(2027)),
];

/** A case worked by hand from the fixture statute for a year with no published calendar. */
function statuteFixture(date: IsoDate, opensOn: IsoDate, closesOn: IsoDate): RulesFixture {
  const year = String(yearOfDate(date));
  const office = zzFixture(2024).cases[0]?.office;
  if (office === undefined) {
    throw new Error('the fixture state has no office');
  }
  const cases: readonly StatuteCase[] = [
    {
      id: `zz-${year}-filing`,
      office,
      contest: { date, kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn, closesOn, closesTime: null }],
      quote: 'Fixture rule: the filing period closes on the 64th day before the election.',
      statute_case: true,
    },
  ];
  return {
    state: 'ZZ',
    source: {
      title: 'Fixture Code zz-2-202a',
      url: 'https://example.test/fixture-code/zz-2-202a',
      retrievedOn: '2026-11-20',
      sha256: '0'.repeat(64),
    },
    contests: [],
    cases,
  };
}

function sparseDeclaration(
  rolled: SparseRolledCase = SPARSE,
): RuleDeclaration & { rolled: SparseRolledCase } {
  return { ...RULE, rolled };
}

function sparseInput(
  rolled: SparseRolledCase = SPARSE,
  fixtures: readonly RulesFixture[] = sparseFixtures,
  rules: StateRules = zzRules,
): StateSuiteInput {
  return { ...zzSuiteInput, rules, fixtures, declaredRules: [sparseDeclaration(rolled)] };
}

function sparseProblems(
  change: Partial<SparseRolledCase>,
  fixtures: readonly RulesFixture[] = sparseFixtures,
): readonly SuiteProblem[] {
  const rolled = { ...SPARSE, ...change };
  return checkSparseRolledCase(sparseInput(rolled, fixtures), sparseDeclaration(rolled));
}

const SPARSE_NAME = 'rule zz.nonpartisan declared with sparse published years';

describe('a sparse-years state passes every suite case', () => {
  runStateRulesSuite(sparseInput());
});

describe('the sparse-years declaration', () => {
  it('two published years and a marked statute case pass', async () => {
    await eachZone(async () => {
      const input = sparseInput();
      expect(checkThreeYearsAndRoll(input)).toEqual([]);
      expect(checkSparseRolledCase(input, sparseDeclaration())).toEqual([]);
      expect(await allProblems(input)).toEqual([]);
    });
  });

  it('a statute case may be the rolled case', async () => {
    await eachZone(() => {
      // 64 days before 7 November 2028 is Labor Day, 4 September: the statute rolls it to the 5th.
      const fixtures = [
        zzFixture(2024),
        asStatuteCases(zzFixture(2027)),
        statuteFixture('2028-11-07', '2028-08-25', '2028-09-05'),
      ];
      const rolled: SparseRolledCase = {
        ...SPARSE,
        publishedYears: [2024],
        roll: { ...ZZ_ROLL, caseId: 'zz-2028-filing', unrolled: '2028-09-04' },
      };
      expect(checkThreeYearsAndRoll(sparseInput(rolled, fixtures))).toEqual([]);
    });
  });

  it('an unmarked case outside the published years fails', async () => {
    await eachZone(() => {
      expect(details(sparseProblems({}, zzFixtures))).toEqual([
        `${SPARSE_NAME} has the case zz-2027-filing in 2027, which is not a published year, and the case is not marked statute_case: true`,
        `${SPARSE_NAME} has published and statute cases in 2 contest years (2024, 2026); at least 3 are needed`,
      ]);
    });
  });

  it('too few statute cases to make up three years fail', async () => {
    await eachZone(() => {
      expect(details(sparseProblems({}, [zzFixture(2024), zzFixture(2026)]))).toEqual([
        `${SPARSE_NAME} has published and statute cases in 2 contest years (2024, 2026); at least 3 are needed`,
      ]);
      // Through the suite check, beside the roll proof.
      const input = sparseInput(SPARSE, [zzFixture(2024), zzFixture(2026)]);
      expect(details(checkThreeYearsAndRoll(input))).toEqual([
        `${SPARSE_NAME} has published and statute cases in 2 contest years (2024, 2026); at least 3 are needed`,
      ]);
    });
  });

  it('every published year is a fixture', async () => {
    await eachZone(() => {
      const fixtures = [
        zzFixture(2024),
        asStatuteCases(zzFixture(2027)),
        statuteFixture('2028-11-07', '2028-08-25', '2028-09-05'),
      ];
      expect(details(sparseProblems({}, fixtures))).toEqual([
        `${SPARSE_NAME} has no published case in 2026: every published year in reach is a fixture`,
      ]);
    });
  });

  it('a statute case in a published year fails', async () => {
    await eachZone(() => {
      const fixtures = [zzFixture(2024), asStatuteCases(zzFixture(2026)), zzFixture(2027)];
      expect(details(sparseProblems({ publishedYears: [2024, 2027] }, fixtures))).toEqual([]);
      expect(details(sparseProblems({ publishedYears: [2024, 2026] }, fixtures))).toEqual([
        `${SPARSE_NAME} marks the case zz-2026-filing in the published year 2026 as a statute case: a published year is fixtured from its calendar`,
        `${SPARSE_NAME} has the case zz-2027-filing in 2027, which is not a published year, and the case is not marked statute_case: true`,
        `${SPARSE_NAME} has no published case in 2026: every published year in reach is a fixture`,
        `${SPARSE_NAME} has published and statute cases in 2 contest years (2024, 2026); at least 3 are needed`,
      ]);
    });
  });

  it('three published years take the roll form without the sparse years', async () => {
    await eachZone(() => {
      expect(details(sparseProblems({ publishedYears: [2024, 2026, 2027] }, zzFixtures))).toEqual([
        `${SPARSE_NAME} gives 3 published years: with 3, declare its roll form without the sparse years`,
      ]);
    });
  });

  it('a declaration needs a reason, the awaited publications and its published years', async () => {
    await eachZone(() => {
      expect(details(sparseProblems({ reason: 'short' }))).toEqual([
        `${SPARSE_NAME} needs a reason of 20 characters; it gives 5`,
      ]);
      expect(details(sparseProblems({ awaited: ' ' }))).toEqual([
        `${SPARSE_NAME} needs the awaited publications named in 20 characters; it gives 0`,
      ]);
      for (const publishedYears of [[], [2026, 2024], [2024.5]]) {
        expect(details(sparseProblems({ publishedYears }))).toEqual([
          `${SPARSE_NAME} needs at least one published year, as integers in ascending order; it gives ${JSON.stringify(publishedYears)}`,
        ]);
      }
    });
  });

  it('its roll proof is still proved, on the published and statute cases', async () => {
    await eachZone(() => {
      const backwards = sparseInput({
        ...SPARSE,
        roll: { ...ZZ_ROLL, direction: 'previous_business_day' },
      });
      expect(details(checkThreeYearsAndRoll(backwards))).toEqual([
        'rolling 2026-09-07 to the previous_business_day gives 2026-09-04; zz-2026-filing publishes 2026-09-08',
      ]);
      // A falls-where-it-falls roll proof under sparse years.
      const september = [
        septemberFixtures[0],
        septemberFixtures[1],
        septemberFixtures[2] === undefined ? undefined : asStatuteCases(septemberFixtures[2]),
      ].filter((f) => f !== undefined);
      const falls = sparseInput({ ...SPARSE, roll: FALLS }, september, septemberRules());
      expect(checkThreeYearsAndRoll(falls)).toEqual([]);
      const moved = sparseInput({ ...SPARSE, roll: FALLS }, september, septemberRules(2024));
      expect(details(checkThreeYearsAndRoll(moved))).toContain(
        `${FALLS_NAME} gives closesOn 2024-09-03 for the contest on 2024-11-05; the statute fixes 09-01, so the module moved it`,
      );
    });
  });

  it('sparse years and a new regime on one rule fail', async () => {
    await eachZone(() => {
      const input: StateSuiteInput = {
        ...sparseInput(),
        declaredRules: [
          {
            ...sparseDeclaration(),
            years: {
              newRegime: true,
              since: '2024-01-01',
              statute: SEPTEMBER_STATUTE,
              fields: ['closesOn'],
              reason: 'Fixture rule: the regime begins with the 2024 election.',
            },
          },
        ],
      };
      expect(details(checkThreeYearsAndRoll(input))).toContain(
        'rule zz.nonpartisan declares both a new regime and sparse published years: declare one',
      );
    });
  });

  it('a marked statute case changes nothing for a rule declared without sparse years', async () => {
    await eachZone(() => {
      const fixtures = zzFixtures.map((fixture) =>
        fixture.contests[0]?.year === 2027 ? asStatuteCases(fixture) : fixture,
      );
      expect(checkThreeYearsAndRoll({ ...zzSuiteInput, fixtures })).toEqual([]);
      const marked = fixtures.flatMap((fixture) => fixture.cases).filter(isStatuteCase);
      expect(marked.map((fixtureCase) => fixtureCase.id)).toEqual(['zz-2027-filing']);
      expect(zzFixtures.flatMap((fixture) => fixture.cases).filter(isStatuteCase)).toEqual([]);
    });
  });
});
