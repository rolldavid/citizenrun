// Indiana's courts family (D-950): its fragment checked alone and its court offices expanded in
// process over the saved units of Dearborn (18029), Ohio (18115) and Marion (18097) counties, Marion
// County's nine townships and three cities, with the family's rules part. Every expected value is
// written by hand from data/templates/in/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { inCourtsPart } from '@citizenrun/rules/states/in/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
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
    expect(pick('marion-superior-court')).toEqual([
      36,
      'in_court_local_retention',
      'in_court_retention',
      null,
    ]);
    expect(pick('st-joseph-superior-court')).toEqual([
      8,
      'in_court_local_retention',
      'in_court_retention',
      null,
    ]);
    expect(pick('lake-superior-court-civil-1')).toEqual([
      1,
      'in_court_local_retention',
      'in_court_retention',
      null,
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
      null,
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
    // The city courts on their cities; Greendale has none.
    expect(view(LAWRENCEBURG)).toEqual([
      ['Judge, Lawrenceburg City Court', 'trial-judge', 1, null, null, 'tiger:place:1842462'],
    ]);
    expect(view(BEECH_GROVE)).toEqual([
      ['Judge, Beech Grove City Court', 'trial-judge', 1, null, null, 'tiger:place:1804204'],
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
    // The appellate judges the Judicial Branch lists for November 2026 stand for retention, with
    // no filing track.
    for (const title of [
      'Judge, Court of Appeals of Indiana, Fourth District',
      'Judge, Court of Appeals of Indiana, Fifth District',
      'Judge, Indiana Tax Court',
    ]) {
      const slug = officeSlug(STATE_KEY, title);
      expect(electionView(slug), title).toEqual([['2026-11-03', 'retention', null]]);
      const retention = only(electionsOf(run, slug));
      expect(tracksOf(run, retention.source_key), title).toEqual([]);
    }
    // No other court has an election year a source gives in the window (D-923).
    for (const title of [
      'Justice, Indiana Supreme Court',
      'Judge, Dearborn and Ohio Circuit Court',
      'Judge, Dearborn Superior Court No. 1',
      'Judge, Dearborn Superior Court No. 2',
      'Judge, Marion Circuit Court',
      'Judge, Marion Superior Court',
    ]) {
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
  ['Judge, Marion Superior Court', 'trial-judge', 36, 6, null, 'county_union:IN:court-marion'],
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
  ['Judge, Indiana Tax Court', 'state-appellate-judge', 1, 10, null, 'tiger:state:18'],
  ['Justice, Indiana Supreme Court', 'state-appellate-judge', 5, 10, null, 'tiger:state:18'],
];
