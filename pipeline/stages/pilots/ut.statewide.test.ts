// Utah's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { utHolidays } from '@citizenrun/rules/states/ut/holidays';
import { utStatewidePart } from '@citizenrun/rules/states/ut/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:UT';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ut_county_general', 'ut_local_odd', 'ut_state_primary'],
  trackSets: ['ut_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'UT',
  holidays: utHolidays,
  parts: [utStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ut-statewide-'));
  const templatePath = join(dir, 'ut.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function tracksOf(title: string, kind: string, party: string | null) {
  const election = electionsOf(run, office(title).slug).find(
    (e) => e.kind === kind && e.party === party,
  );
  return run.deadlines.tracks
    .filter((t) => t.election_key === election?.source_key)
    .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.petition_opens, t.signatures]);
}

const EXECUTIVES = [
  ['Governor of Utah', 'governor'],
  ['Lieutenant Governor of Utah', 'statewide-executive-other'],
  ['Utah Attorney General', 'attorney-general'],
  ['Utah State Auditor', 'statewide-executive-other'],
  ['Utah State Treasurer', 'state-treasurer'],
] as const;

/**
 * The 2028 regular primary of each party of the 2026 certification (the fourth Tuesday of June,
 * 20A-1-201.5(1)) and the general election (20A-1-201(1)), in the order the bundle sorts them.
 */
const PARTISAN_2028 = [
  '2028-06-27 primary constitution',
  '2028-06-27 primary democratic',
  '2028-06-27 primary forward',
  '2028-06-27 primary green',
  '2028-06-27 primary independent_american',
  '2028-06-27 primary libertarian',
  '2028-06-27 primary peoples_freedom',
  '2028-06-27 primary republican',
  '2028-11-07 general',
];

describe('UT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'UT' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'UT',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...utStatewidePart.schedules, ...utStatewidePart.trackSets].sort(),
    );
  });

  it('the senate groups name every district once', () => {
    // 36-1-102(1): group A at the 2022 general election, group B at the 2024 general election.
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      [
        'A',
        ['1', '5', '6', '7', '9', '11', '12', '13', '14', '18', '19', '20', '21', '23', '28'],
        4,
        2022,
      ],
      [
        'B',
        ['2', '3', '4', '8', '10', '15', '16', '17', '22', '24', '25', '26', '27', '29'],
        4,
        2024,
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(officesOf(run, STATE)).toHaveLength(EXECUTIVES.length);
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.partisan],
        title,
      ).toEqual([type, 1, 'tiger:state:49', true]);
    }
  });

  it('stage 2 holds the 29 senate and 75 house districts and the federal offices', async () => {
    // 36-1-101.5(1): "The Utah State Senate shall consist of 29 members"; 36-1-201.5: "75 members".
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([29, 75, 4, 2]);
    // The labels the groups name: the SLDU code without its leading zeros.
    const labels = units.knownRefs
      .filter((r) => r.office_type_id === 'state-senate')
      .map((r) => String(Number(r.district_key.slice(-3))))
      .sort((a, b) => Number(a) - Number(b));
    expect(labels).toEqual(Array.from({ length: 29 }, (_, i) => String(i + 1)));
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30: the executive officers in 2024 and each four
    // years after (Utah Const. art. VII, sec. 1), so 2028 only.
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual(PARTISAN_2028);
    }
  });

  it('the 2028 filing tracks', () => {
    // 1 January 2028 is a Saturday: the first business day is 3 January, the fifth 7 January
    // (20A-9-201.5(1)); 28,000 signatures for a statewide race (20A-9-408(8)(b)(i)).
    expect(tracksOf('Governor of Utah', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-01-03', '2028-01-07', '17:00', '2028-01-03', 28_000],
    ]);
    // The running mate files with a letter from the governor candidate and gathers none.
    expect(tracksOf('Lieutenant Governor of Utah', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-01-03', '2028-01-07', '17:00', null, null],
    ]);
    // June 15, 2028 is a Thursday (20A-9-502(5)(a)); 65 days before 7 November is Sunday 3
    // September, so the write-in deadline is Friday 1 September (20A-9-601(1)(a)).
    expect(tracksOf('Utah State Auditor', 'general', null)).toEqual([
      ['independent', '2028-01-03', '2028-06-15', '17:00', null, 1_000],
      ['write_in', null, '2028-09-01', '17:00', null, 0],
    ]);
  });
});

const XCODE = 'https://le.utah.gov/xcode/';

/**
 * The powers the statute pass read for each office of the family, in power id order (the order
 * the expansion writes them): [power, relevance, cited page under le.utah.gov/xcode/].
 */
const STATUTE_POWERS: Readonly<Record<string, readonly (readonly [string, number, string])[]>> = {
  'Governor of Utah': [
    ['oil-gas-permits', 1, 'Title40/Chapter6/C40-6-S4_2025050720250507.html'],
    ['pension-investment', 1, 'Title49/Chapter11/C49-11-S202_2020051220200512.html'],
    ['state-legislation', 2, 'ArticleVII/UC_AVII_S8_1800010118000101.html'],
    ['utility-rates', 1, 'Title54/Chapter1/C54-1-S1.5_2023120120240208.html'],
  ],
  'Lieutenant Governor of Utah': [
    ['election-administration', 2, 'Title67/Chapter1A/C67-1a-S2_2026050620260506.html'],
    ['election-rules-enforcement', 2, 'Title20A/Chapter11/C20A-11-S206_2025050720250507.html'],
  ],
  'Utah Attorney General': [
    ['charging-decisions', 2, 'Title67/Chapter5/C67-5-S1_2025110620251206.html'],
  ],
  'Utah State Treasurer': [
    ['pension-investment', 2, 'Title49/Chapter11/C49-11-S202_2020051220200512.html'],
    ['public-fund-investment', 3, 'Title67/Chapter4/C67-4-S1_2019051420190514.html'],
  ],
};

/** Utah Const. art. VII, sec. 1(2)(a): the first Monday of January after the election. */
const FIRST_MONDAY_OF_JANUARY = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

/** Utah Const. art. VI, secs. 3(2) and 4(2): the first day of January after the election. */
const FIRST_OF_JANUARY = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

const ART_6_S5 = `${XCODE}ArticleVI/UC_AVI_S5_2020051220210101.html`;
const ART_6_S6 = `${XCODE}ArticleVI/UC_AVI_S6_1800010118000101.html`;
const ART_6_S7 = `${XCODE}ArticleVI/UC_AVI_S7_2020051220210101.html`;

describe('Utah statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'ut'),
      rules: utRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function entry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function powerRows(title: string) {
    const office = mergedOffice(title);
    return merged.expand.officePowers.filter((p) => p.office_key === office.slug);
  }

  it('statute powers carry their quotes', () => {
    for (const [title, powers] of Object.entries(STATUTE_POWERS)) {
      const rows = powerRows(title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(powers.map(([power, relevance, page]) => [power, relevance, `${XCODE}${page}`]));
      // Each row carries the template's own quote for that power.
      const quotes = new Map(
        merged.template.template.statewide
          .filter((e) => e.title === title)
          .flatMap((e) => e.powers.map((p) => [p.power, p.quote] as const)),
      );
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(40);
      }
    }
    // Spot checks of the quoted words, copied from the cited sections.
    const quoteOf = (key: string, power: string) =>
      entry(key).powers.find((p) => p.power === power)?.quote;
    expect(quoteOf('governor', 'state-legislation')).toContain(
      "it shall be returned with the governor's objections to the house in which it originated",
    );
    expect(quoteOf('lieutenant-governor', 'election-administration')).toContain(
      'exercise direct authority over the conduct of elections for federal, state, and multicounty officers',
    );
    expect(quoteOf('attorney-general', 'charging-decisions')).toContain(
      'may review investigation results de novo and file criminal charges',
    );
    expect(quoteOf('state-treasurer', 'public-fund-investment')).toContain(
      "invest all funds delivered into the state treasurer's custody",
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The State Auditor's type has no national default, and the office carries its cited
    // constitutional and statutory public-account auditing powers.
    expect(defaults.get('statewide-executive-other') ?? []).toEqual([]);
    expect(entry('state-auditor').powers).toEqual([
      {
        power: 'public-fund-investment',
        relevance: 2,
        citation: 'Utah Const. art. VII, § 15(1)',
        source_url: 'https://le.utah.gov/xcode/ArticleVII/UC_AVII_S15_1800010118000101.html',
        quote:
          'The State Auditor shall perform financial post audits of public accounts except as otherwise provided by this Constitution.',
      },
      {
        power: 'public-fund-investment',
        relevance: 2,
        citation: 'Utah Code § 67-3-1(1)(a)',
        source_url: 'https://le.utah.gov/xcode/Title67/Chapter3/C67-3-S1_2025050720250507.html',
        quote:
          'The state auditor is the auditor of public accounts and is independent of any executive or administrative officers of the state.',
      },
    ]);
    expect(powerRows('Utah State Auditor').map((p) => [p.power_id, p.relevance])).toEqual([
      ['public-fund-investment', 2],
    ]);
    // Both chambers carry their constitutional lawmaking powers with quotes.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2],
        ['state-health-law', 2],
      ]);
      expect([...(defaults.get(chamber.office_type) ?? [])], chamber.office_type).toEqual([
        ['state-legislation', 3],
        ['state-health-law', 2],
      ]);
    }
    // A pass entry replaces its type's defaults: the Attorney General's default
    // labor-law-enforcement is not carried.
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(powerRows('Utah Attorney General').map((p) => p.power_id)).toEqual([
      'charging-decisions',
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    const incompatible =
      'may not hold another public office of profit or trust under the United States or Utah, other than the offices the section excepts';
    const duringTerm =
      'during the term, may not be appointed or elected to a civil office of profit under Utah created, or whose pay was raised, during that term';
    const expected = [
      ['min_age', '25', ART_6_S5],
      [
        'residency',
        'resident of Utah for the three consecutive years before the last day for filing',
        ART_6_S5,
      ],
      [
        'residency',
        'resident of the district for the six consecutive months before the last day for filing',
        ART_6_S5,
      ],
      ['registered_voter', 'qualified voter in the district at the time of election', ART_6_S5],
      ['outside_employment_ban', incompatible, ART_6_S6],
      ['outside_employment_ban', duringTerm, ART_6_S7],
      ['other', 'United States citizen at the time of election', ART_6_S5],
    ];
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(merged.template, chamber, `state:UT|${chamber}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        chamber,
      ).toEqual(expected);
    }
    const section7 = chamberEligibility(
      merged.template,
      'state-house',
      'state:UT|state-house',
    )?.find((e) => e.source_url === ART_6_S7)?.quote;
    expect(section7).toMatch(/^No member of the Legislature, during the term for which the member/);
  });

  it('terms start as the law says', () => {
    for (const key of [
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'state-auditor',
      'state-treasurer',
    ]) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        FIRST_MONDAY_OF_JANUARY,
        `${XCODE}ArticleVII/UC_AVII_S1_1800010118000101.html`,
        'Utah Const. art. VII, sec. 1(2)(a)',
      ]);
    }
    // The Governor elected in 2024 took office on Monday, January 6, 2025; the one elected in 2028
    // takes office on Monday, January 1, 2029.
    const executive = entry('governor').term_start?.value;
    expect(
      executive === undefined
        ? null
        : [termStartDate(executive, 2024), termStartDate(executive, 2028)],
    ).toEqual(['2025-01-06', '2029-01-01']);
    expect(
      merged.template.template.legislature.map((c) => [
        c.office_type,
        c.term_start?.value,
        c.term_start?.citation,
      ]),
    ).toEqual([
      ['state-senate', FIRST_OF_JANUARY, 'Utah Const. art. VI, sec. 4(2)'],
      ['state-house', FIRST_OF_JANUARY, 'Utah Const. art. VI, sec. 3(2)'],
    ]);
    // A legislator elected in November 2026 serves from January 1, 2027.
    const house = merged.template.template.legislature[1]?.term_start?.value;
    expect(house === undefined ? null : termStartDate(house, 2026)).toBe('2027-01-01');
  });
});
