// Indiana's courts family (D-950): its fragment checked alone and its court offices expanded in
// process over the saved units of Dearborn (18029), Ohio (18115) and Marion (18097) counties, Marion
// County's nine townships and three cities, with the family's rules part. Every expected value is
// written by hand from data/templates/in/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { inCourtsPart } from '@citizenrun/rules/states/in/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'courts');

const STATE_KEY = 'state:IN';
const DEARBORN = 'census:163424';
const OHIO = 'census:207932';
const LAWRENCEBURG = 'census:163499';
const BEECH_GROVE = 'census:138037';
const GREENDALE = 'census:163498';

/** Indiana's 92 counties by GEOID: 18001 to 18183, the odd numbers. */
const COUNTY_GEOIDS = Array.from(
  { length: 92 },
  (_, i) => `18${String(2 * i + 1).padStart(3, '0')}`,
);

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'IN',
  holidays: (year) => ({ state: 'IN', year, holidays: federalHolidays(year) }),
  parts: [inCourtsPart],
});

/**
 * The ids the fragment and the fixture sections name that the courts part does not export (the
 * municipal family's schedules of the city and town courts, the legislature, the federal block and
 * the party committee): a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the part.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  rules = composeStateRules({
    state: 'IN',
    holidays: (year) => ({ state: 'IN', year, holidays: federalHolidays(year) }),
    parts: [inCourtsPart, stubPart(fragment, PART_RULES)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'in-courts-'));
  const templatePath = join(scratch, 'in.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

const view = (key: string) =>
  officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(key: string, title: string): string {
  return only(officesOf(run, key).filter((o) => o.title === title)).slug;
}

const courtEntries = () =>
  templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));

describe('Indiana courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'IN' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'IN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's other sections were stubbed, with the municipal family's government type
    // that the city and town courts extend.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:municipality',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the part is named, and every court id the fragment names is the part own', () => {
    const entries = courtEntries();
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    const own = [...new Set([...inCourtsPart.schedules, ...inCourtsPart.trackSets])].sort();
    expect([...named].filter((id) => id.startsWith('in_court_')).sort()).toEqual(own);
    // The city and town courts are elected with their cities' and towns' officers.
    expect([...named].filter((id) => !id.startsWith('in_court_')).sort()).toEqual([
      'in_muni_municipal',
      'in_muni_partisan',
      'in_muni_town',
      'in_muni_town_partisan',
    ]);
  });

  it('every county has its circuit court, and every court union is one county, a circuit or a township', () => {
    const statewide = fragment.template.statewide;
    const sets = new Map(fragment.template.county_sets.map((s) => [s.id, s.counties]));
    const circuitCounties = new Set(
      statewide
        .filter((e) => /circuit-court/.test(e.key))
        .flatMap((e) => sets.get(e.district?.county_union ?? '') ?? []),
    );
    expect([...circuitCounties].sort()).toEqual(COUNTY_GEOIDS);
    expect(sets.get('court-circuit-dearborn-ohio')).toEqual(['18029', '18115']);
    expect(sets.get('court-small-claims-center')).toEqual(['1809711512']);
    for (const [id, counties] of sets) {
      expect(id.startsWith('court-'), id).toBe(true);
      expect(
        counties.length === 1 || id === 'court-circuit-dearborn-ohio',
        `${id} ${counties.join(',')}`,
      ).toBe(true);
    }
    // Every trial court on a union; the appellate courts statewide.
    for (const e of statewide) {
      expect(
        e.office_type === 'trial-judge' ? e.district !== null : e.district === null,
        e.key,
      ).toBe(true);
    }
  });

  it('the retention courts and the seats elected without party designation follow the guide', () => {
    const byKey = new Map(courtEntries().map((e) => [e.key, e]));
    const pick = (key: string) => {
      const e = byKey.get(key);
      return [e?.seats.count?.value, e?.schedule, e?.track_set, e?.partisan?.value ?? null];
    };
    expect(pick('allen-superior-court')).toEqual([
      9,
      'in_court_nonpartisan',
      'in_court_nonpartisan',
      false,
    ]);
    expect(pick('vanderburgh-superior-court')).toEqual([
      7,
      'in_court_nonpartisan',
      'in_court_nonpartisan',
      false,
    ]);
    expect(pick('vanderburgh-circuit-court')).toEqual([
      1,
      'in_court_nonpartisan',
      'in_court_nonpartisan',
      false,
    ]);
    // The Marion judges' retention statement has its own window (IC 33-33-49-13.3), so their track
    // set is their own since the statute pass.
    expect(pick('marion-superior-court')).toEqual([
      36,
      'in_court_local_retention',
      'in_court_marion_retention',
      false,
    ]);
    expect(pick('st-joseph-superior-court')).toEqual([
      8,
      'in_court_local_retention',
      'in_court_retention',
      false,
    ]);
    expect(pick('lake-superior-court-civil-1')).toEqual([
      1,
      'in_court_local_retention',
      'in_court_retention',
      false,
    ]);
    expect(pick('st-joseph-probate-court')).toEqual([
      1,
      'in_court_partisan',
      'in_court_partisan',
      true,
    ]);
    expect(pick('supreme-court-justice')).toEqual([
      5,
      'in_court_appellate',
      'in_court_retention',
      false,
    ]);
    expect(byKey.get('supreme-court-justice')?.retention?.threshold_pct.value).toBe(50);
    // Lake's superior court stands for retention in every division the directory lists.
    const lake = [...byKey.values()].filter((e) => e.key.startsWith('lake-superior-court'));
    expect(lake).toHaveLength(16);
    expect(lake.every((e) => e.schedule === 'in_court_local_retention')).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // The appellate courts statewide, and the courts on the Dearborn, Ohio and Marion unions and on
    // Marion County's nine township unions (the small claims courts): the pilot harness keeps a
    // union only for the counties and county subdivisions the saved units hold.
    expect(view(STATE_KEY)).toEqual(EXPECTED_STATE_OFFICES);
    // The county units carry no court office: the courts family writes no county entry.
    expect(view(DEARBORN)).toEqual([]);
    expect(view(OHIO)).toEqual([]);
    // The city courts on their cities (partisan under IC 3-10-6-2(b), 4-year term under IC 33-35-1-3(b)); Greendale has none.
    expect(view(LAWRENCEBURG)).toEqual([
      ['Judge, Lawrenceburg City Court', 'trial-judge', 1, 4, true, 'tiger:place:1842462'],
    ]);
    expect(view(BEECH_GROVE)).toEqual([
      ['Judge, Beech Grove City Court', 'trial-judge', 1, 4, true, 'tiger:place:1804204'],
    ]);
    expect(view(GREENDALE)).toEqual([]);
  });

  it('the court unions are built from the saved counties', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:'))
      .map((d) => [d.source_key, d.name])
      .sort();
    expect(unions).toEqual([
      [
        'county_union:IN:court-circuit-dearborn-ohio',
        'Dearborn and Ohio counties (one judicial circuit)',
      ],
      ['county_union:IN:court-dearborn', 'Dearborn County'],
      ['county_union:IN:court-marion', 'Marion County'],
      ...SMALL_CLAIMS_TOWNSHIPS.map(([id, name]) => [
        `county_union:IN:court-small-claims-${id}`,
        `${name} Township, Marion County`,
      ]),
    ]);
  });

  it('elections follow the schedules', () => {
    // Window 2025-10-12 to 2029-11-15.
    // The appellate judges the Judicial Branch lists for November 2026 stand for retention; each
    // files the statement that asks for the question by noon July 15 (IC 33-24-2-2, IC 33-25-2-2,
    // IC 33-26-2-3: the 2026 calendar). The wave read no statement, so this line expected none
    // before the statute pass.
    for (const title of [
      'Judge, Court of Appeals of Indiana, Fourth District',
      'Judge, Court of Appeals of Indiana, Fifth District',
      'Judge, Indiana Tax Court',
    ]) {
      const slug = officeSlug(STATE_KEY, title);
      expect(electionView(slug), title).toEqual([['2026-11-03', 'retention', null]]);
      const retention = only(electionsOf(run, slug));
      expect(
        tracksOf(run, retention.source_key).map((t) => [
          t.track,
          t.closes_on,
          t.closes_time,
          t.where_to_file,
        ]),
        title,
      ).toEqual([['incumbent', '2026-07-15', '12:00', 'the Indiana Secretary of State']]);
    }
    // Circuit and superior courts on verified 6-year cycles elect on their scheduled years within
    // the 6-year window (2026-11-16 through 2032-11-16).
    for (const title of ['Judge, Dearborn and Ohio Circuit Court', 'Judge, Marion Circuit Court']) {
      expect(electionView(officeSlug(STATE_KEY, title)), title).toEqual([
        ['2028-05-02', 'primary', 'democratic'],
        ['2028-05-02', 'primary', 'republican'],
        ['2028-11-07', 'general', null],
      ]);
    }
    expect(electionView(officeSlug(STATE_KEY, 'Judge, Dearborn Superior Court No. 1'))).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2032-05-04', 'primary', 'democratic'],
      ['2032-05-04', 'primary', 'republican'],
      ['2032-11-02', 'general', null],
    ]);
    expect(electionView(officeSlug(STATE_KEY, 'Judge, Dearborn Superior Court No. 2'))).toEqual([
      ['2030-05-07', 'primary', 'democratic'],
      ['2030-05-07', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // No other court has an election year in the window.
    for (const title of ['Justice, Indiana Supreme Court', 'Judge, Marion Superior Court']) {
      expect(electionView(officeSlug(STATE_KEY, title)), title).toEqual([]);
    }
    // The Marion County township small claims judges: the Election Division's 2026 calendar names
    // them, so each is nominated at the 5 May 2026 primary of each major party and elected on
    // 3 November 2026.
    for (const [, name] of SMALL_CLAIMS_TOWNSHIPS) {
      const title = `Judge, Marion County Small Claims Court, ${name} Township`;
      expect(electionView(officeSlug(STATE_KEY, title)), title).toEqual([
        ['2026-05-05', 'primary', 'democratic'],
        ['2026-05-05', 'primary', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
    }
  });
});

/** Marion County's nine township small claims courts: each union's id and township name. */
const SMALL_CLAIMS_TOWNSHIPS: readonly (readonly [string, string])[] = [
  ['center', 'Center'],
  ['decatur', 'Decatur'],
  ['franklin', 'Franklin'],
  ['lawrence', 'Lawrence'],
  ['perry', 'Perry'],
  ['pike', 'Pike'],
  ['warren', 'Warren'],
  ['washington', 'Washington'],
  ['wayne', 'Wayne'],
];

const EXPECTED_STATE_OFFICES: readonly (readonly unknown[])[] = [
  [
    'Judge, Dearborn and Ohio Circuit Court',
    'trial-judge',
    1,
    6,
    true,
    'county_union:IN:court-circuit-dearborn-ohio',
  ],
  [
    'Judge, Dearborn Superior Court No. 1',
    'trial-judge',
    1,
    6,
    true,
    'county_union:IN:court-dearborn',
  ],
  [
    'Judge, Dearborn Superior Court No. 2',
    'trial-judge',
    1,
    6,
    true,
    'county_union:IN:court-dearborn',
  ],
  ['Judge, Marion Circuit Court', 'trial-judge', 1, 6, true, 'county_union:IN:court-marion'],
  ...SMALL_CLAIMS_TOWNSHIPS.map(([id, name]) => [
    `Judge, Marion County Small Claims Court, ${name} Township`,
    'trial-judge',
    1,
    null,
    true,
    `county_union:IN:court-small-claims-${id}`,
  ]),
  ['Judge, Marion Superior Court', 'trial-judge', 36, 6, false, 'county_union:IN:court-marion'],
  [
    'Judge, Court of Appeals of Indiana, Fifth District',
    'state-appellate-judge',
    3,
    10,
    false,
    'tiger:state:18',
  ],
  [
    'Judge, Court of Appeals of Indiana, Fourth District',
    'state-appellate-judge',
    3,
    10,
    false,
    'tiger:state:18',
  ],
  ['Judge, Indiana Tax Court', 'state-appellate-judge', 1, 10, false, 'tiger:state:18'],
  ['Justice, Indiana Supreme Court', 'state-appellate-judge', 5, 10, false, 'tiger:state:18'],
];

describe('Indiana statute pass, court', () => {
  // The merged template (data/templates/in/) with the registered module, over the family's capture.
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'in'));
    template = StateTemplateSchema.parse(parseYaml(text));
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'in'),
      rules: inRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  const COURTS = 'https://www.in.gov/courts';
  const CHART = `${COURTS}/files/in-court-structure-chart.txt`;
  const TRIAL_SENTENCE = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'Trial courts have jurisdiction in all civil and criminal cases and appellate jurisdiction over city and town courts.',
    source_url: CHART,
  };
  const TRIAL_HOUSING = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'Landlord and tenant disputes, if the rent due at the time of filing is Ten Thousand dollars ($10,000.00) or less.',
    source_url: `${COURTS}/files/small-claims-manual.pdf`,
  };

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [one] = found;
    if (one === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return one;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  it('statute powers carry their quotes', () => {
    // The Judicial Branch's own description of each court's jurisdiction (its structure chart, the
    // Tax Court's page, the small claims manual, the Center Township court's page).
    for (const title of [
      'Judge, Dearborn and Ohio Circuit Court',
      'Judge, Dearborn Superior Court No. 1',
      'Judge, Marion Circuit Court',
      'Judge, Marion Superior Court',
    ]) {
      expect(powersOf(STATE_KEY, title), title).toEqual([TRIAL_SENTENCE, TRIAL_HOUSING]);
    }
    expect(powersOf(STATE_KEY, 'Justice, Indiana Supreme Court')).toEqual([
      {
        power_id: 'bail-and-sentencing',
        relevance: 2,
        quote:
          'It has the power to review and revise sentences imposed by lower courts and exercises original exclusive jurisdiction in many other types of matters.',
        source_url: CHART,
      },
    ]);
    expect(powersOf(STATE_KEY, 'Judge, Indiana Tax Court')).toEqual([
      {
        power_id: 'assessment-appeals',
        relevance: 2,
        quote:
          'The Tax Court has exclusive jurisdiction over any case that arises under the Indiana tax laws and that is an initial appeal of a final determination made by the Indiana Department of State Revenue or the Indiana Board of Tax Review.',
        source_url: `${COURTS}/tax/about`,
      },
    ]);
    // The small claims courts hear landlord and tenant claims, and no criminal case: the trial
    // judge's sentencing default is not carried.
    for (const [, name] of SMALL_CLAIMS_TOWNSHIPS) {
      const title = `Judge, Marion County Small Claims Court, ${name} Township`;
      expect(powersOf(STATE_KEY, title), title).toEqual([
        {
          power_id: 'housing-court',
          relevance: 2,
          quote:
            'In manners involving landlord and tenant matters, the claim must be filed in the township where the real estate is located, unless there is no small claims court in that township.',
          source_url: 'https://www.in.gov/townships/center49/small-claims-court/about-the-court/',
        },
      ]);
    }
    // A city court: misdemeanors beside the circuit and superior courts; no eviction power quoted.
    expect(powersOf(LAWRENCEBURG, 'Judge, Lawrenceburg City Court')).toEqual([
      {
        power_id: 'bail-and-sentencing',
        relevance: 2,
        quote:
          'City courts have 38 judges with limited jurisdiction, handling city ordinance violations, misdemeanors, and infractions.',
        source_url: CHART,
      },
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Court of Appeals carries appellate review of trial court decisions.
    for (const title of [
      'Judge, Court of Appeals of Indiana, Fourth District',
      'Judge, Court of Appeals of Indiana, Fifth District',
    ]) {
      expect(
        powersOf(STATE_KEY, title).map((p) => [p.power_id, p.relevance]),
        title,
      ).toEqual([['bail-and-sentencing', 2]]);
    }
    // The St. Joseph Probate Court's entry carries its cited IC 33-31-1-9 criminal jurisdiction.
    const probate = template.statewide.find((e) => e.key === 'st-joseph-probate-court');
    expect(probate?.powers).toEqual([
      {
        power: 'bail-and-sentencing',
        relevance: 3,
        citation: 'IC 33-31-1-9',
        source_url: 'https://iga.in.gov/laws/2026/ic/titles/33',
        quote:
          'All probate courts have: (1) original and concurrent jurisdiction in all civil cases and in all criminal cases;',
      },
    ]);
  });

  it('trial courts sit on their county unions', () => {
    // The Dearborn and Ohio circuit: one judge for the two counties (IC 3-13-1-6(c), the 2026
    // manual), six-year terms, on the county set of both counties.
    const judge = office(STATE_KEY, 'Judge, Dearborn and Ohio Circuit Court');
    expect([
      judge.office_type_id,
      judge.seats,
      judge.term_years,
      judge.partisan,
      judge.district_key,
    ]).toEqual(['trial-judge', 1, 6, true, 'county_union:IN:court-circuit-dearborn-ohio']);
    expect(
      template.county_sets.find((s) => s.id === 'court-circuit-dearborn-ohio')?.counties,
    ).toEqual(['18029', '18115']);
    // The Marion Circuit Court sits on the one-county union of Marion County.
    expect(office(STATE_KEY, 'Judge, Marion Circuit Court').district_key).toBe(
      'county_union:IN:court-marion',
    );
  });

  it('the Supreme Court and the town courts carry their qualifications', () => {
    const supreme = template.statewide.find((e) => e.key === 'supreme-court-justice');
    expect(supreme?.eligibility.map((e) => [e.kind, e.value, e.source_url])).toEqual([
      [
        'other',
        'practised law in Indiana at least ten years, or served at least five years as a trial court judge',
        `${COURTS}/supreme/about`,
      ],
      ['other', 'must retire at age 75', `${COURTS}/supreme/about`],
    ]);
    const towns = template.government_types
      .flatMap((g) => g.offices)
      .filter((e) => e.key.endsWith('-town-court'));
    expect(towns).toHaveLength(10);
    for (const town of towns) {
      expect(
        town.eligibility.map((e) => [e.kind, e.citation]),
        town.key,
      ).toEqual([
        ['registered_voter', '2026 Indiana Candidate Guide, IC 3-8-1-1.5(b)'],
        ['other', '2026 Indiana Candidate Guide, IC 3-8-1-1.5(c)'],
      ]);
    }
  });

  it('the registered rules ask each retention judge for a statement', () => {
    // The Marion Superior Court stands for retention in no year a source anchors (D-923); its
    // statement, in a year it does, falls in the primary's declaration window.
    const marion = office(STATE_KEY, 'Judge, Marion Superior Court');
    expect(electionsOf(merged, marion.slug)).toEqual([]);
    const ref = {
      state: 'IN',
      templateKey: 'marion-superior-court',
      officeTypeId: marion.office_type_id,
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: null,
      schedule: 'in_court_local_retention',
      trackSet: 'in_court_marion_retention',
      staggerGroup: null,
      termYears: 6,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(
      inRules
        .filingTracks({
          office: ref,
          contest: { date: '2028-11-07', kind: 'retention', party: null },
        })
        .map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]),
    ).toEqual([['incumbent', '2028-01-05', '2028-02-04']]);
    // The Tax Court's 2026 question: the judge's statement by noon July 15.
    const tax = office(STATE_KEY, 'Judge, Indiana Tax Court');
    const retention = only(electionsOf(merged, tax.slug));
    expect(tracksOf(merged, retention.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['incumbent', '2026-07-15'],
    ]);
  });
});
