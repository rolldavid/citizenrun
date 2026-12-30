// Missouri's courts family (D-950): its fragment checked alone and its court offices expanded in
// process over the saved units of Andrew (29003), Buchanan (29021), Clark (29045) and Platte (29165)
// counties, with the family's rules part; then the statute pass's court cases on the merged
// template with the registered module (D-942). Every expected value is written by hand from
// data/templates/mo/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import { moCourtsPart } from '@citizenrun/rules/states/mo/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'courts');

const STATE_KEY = 'state:MO';
const ANDREW = 'census:208591';
const BUCHANAN = 'census:168726';
const CLARK = 'census:168730';
const PLATTE = 'census:129441';

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'MO',
  holidays: (year) => ({ state: 'MO', year, holidays: federalHolidays(year) }),
  parts: [moCourtsPart],
});

/**
 * The ids the fixture sections name that the courts part does not export (the legislature, the
 * federal block and the party committee of the stub template): a stand-in part gives them no
 * contest and no track, so the merged fragment validates and expands with the part.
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
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MO',
    holidays: (year) => ({ state: 'MO', year, holidays: federalHolidays(year) }),
    parts: [moCourtsPart, stubPart(fragment, PART_RULES)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'mo-courts-'));
  const templatePath = join(scratch, 'mo.yaml');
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

const PRIMARIES_2026 = [
  ['2026-08-04', 'primary', 'democratic'],
  ['2026-08-04', 'primary', 'libertarian'],
  ['2026-08-04', 'primary', 'republican'],
];
const PRIMARIES_2028 = [
  ['2028-08-08', 'primary', 'democratic'],
  ['2028-08-08', 'primary', 'libertarian'],
  ['2028-08-08', 'primary', 'republican'],
];

describe('Missouri courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'MO' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'MO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's other sections were stubbed, with the counties family's government type
    // that the associate circuit judges extend.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the part is named, and every id the fragment names is the part own', () => {
    const named = new Set(courtEntries().flatMap((e) => [e.schedule, e.track_set]));
    const own = [...new Set([...moCourtsPart.schedules, ...moCourtsPart.trackSets])].sort();
    expect([...named].sort()).toEqual(own);
  });

  it('every county and the City of St. Louis are in one circuit and one district of the Court of Appeals', () => {
    const sets = new Map(fragment.template.county_sets.map((s) => [s.id, s.counties]));
    const circuits = [...sets].filter(([id]) => id.startsWith('court-circuit-'));
    expect(circuits).toHaveLength(46);
    // 114 counties and the City of St. Louis, each in exactly one circuit.
    const inCircuits = circuits.flatMap(([, counties]) => counties).sort();
    expect(inCircuits).toHaveLength(115);
    expect(new Set(inCircuits).size).toBe(115);
    expect(inCircuits).toEqual(expect.arrayContaining(['29186', '29510']));
    expect(inCircuits.every((g) => g.startsWith('29'))).toBe(true);
    const districts = ['eastern', 'southern', 'western'].map(
      (d) => sets.get(`court-appeals-${d}`) ?? [],
    );
    expect(districts.map((d) => d.length)).toEqual([26, 44, 45]);
    expect(districts.flat().sort()).toEqual(inCircuits);
    expect(sets.get('court-circuit-5')).toEqual(['29003', '29021']);
    expect(sets.get('court-circuit-22')).toEqual(['29510']);
    // Every trial court on a circuit union; the Supreme Court statewide; the Court of Appeals on its
    // districts; no county set member is a county subdivision.
    for (const e of fragment.template.statewide) {
      const union = e.district?.county_union ?? null;
      if (e.key === 'supreme-court-judge') {
        expect(union).toBeNull();
      } else if (e.office_type === 'state-appellate-judge') {
        expect(union?.startsWith('court-appeals-'), e.key).toBe(true);
      } else {
        expect(union?.startsWith('court-circuit-'), e.key).toBe(true);
      }
      expect(e.wikidata_position, e.key).toBeNull();
    }
    for (const [, counties] of sets) {
      expect(counties.every((g) => g.length === 5)).toBe(true);
    }
  });

  it('the circuits under the nonpartisan court plan stand for retention, the others on the party ballot', () => {
    const byKey = new Map(courtEntries().map((e) => [e.key, e]));
    const pick = (key: string) => {
      const e = byKey.get(key);
      return [e?.seats.count?.value, e?.schedule, e?.track_set, e?.partisan?.value ?? null];
    };
    for (const [n, judges] of [
      [6, 3],
      [7, 4],
      [16, 19],
      [21, 20],
      [22, 24],
      [31, 5],
    ] as const) {
      expect(pick(`circuit-${String(n)}-judge-retention`)).toEqual([
        judges,
        'mo_court_retention',
        'mo_court_retention',
        false,
      ]);
    }
    expect(pick('supreme-court-judge')).toEqual([
      7,
      'mo_court_retention',
      'mo_court_retention',
      false,
    ]);
    expect(pick('court-of-appeals-eastern-district-judge')[0]).toBe(14);
    expect(pick('court-of-appeals-southern-district-judge')[0]).toBe(7);
    expect(pick('court-of-appeals-western-district-judge')[0]).toBe(11);
    expect(pick('circuit-5-judge-division-2')).toEqual([
      1,
      'mo_court_circuit',
      'mo_court_partisan',
      true,
    ]);
    const partisanCircuits = courtEntries().filter((e) => e.schedule === 'mo_court_circuit');
    expect(partisanCircuits).toHaveLength(75);
    expect(byKey.get('supreme-court-judge')?.retention?.threshold_pct.value).toBe(50);
    expect(byKey.get('associate-circuit-judge-jackson')?.seats.count?.value).toBe(10);
  });

  it('each saved unit expands to its offices', () => {
    // The appellate courts statewide, and the circuits and districts on the saved counties: the
    // pilot harness keeps a union only for the counties the saved units hold.
    expect(view(STATE_KEY)).toEqual(EXPECTED_STATE_OFFICES);
    // The associate circuit judges, by RSMo 478.320's bands on each county's population: Andrew
    // (18,091) and Clark (6,623) one, Buchanan (83,574) two; Platte (113,207), under the plan,
    // three standing for retention.
    expect(view(ANDREW)).toEqual([
      ['Associate Circuit Judge, Andrew County', 'trial-judge', 1, 4, true, 'tiger:county:29003'],
    ]);
    expect(view(CLARK)).toEqual([
      ['Associate Circuit Judge, Clark County', 'trial-judge', 1, 4, true, 'tiger:county:29045'],
    ]);
    expect(view(BUCHANAN)).toEqual([
      ['Associate Circuit Judge, Buchanan County', 'trial-judge', 2, 4, true, 'tiger:county:29021'],
    ]);
    expect(view(PLATTE)).toEqual([
      ['Associate Circuit Judge, Platte County', 'trial-judge', 3, 4, false, 'tiger:county:29165'],
    ]);
  });

  it('the court unions are built from the saved counties', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:'))
      .map((d) => [d.source_key, d.name])
      .sort();
    expect(unions).toEqual([
      [
        'county_union:MO:court-appeals-eastern',
        'Eastern District of the Missouri Court of Appeals',
      ],
      [
        'county_union:MO:court-appeals-western',
        'Western District of the Missouri Court of Appeals',
      ],
      ['county_union:MO:court-circuit-1', 'Circuit 1: Clark, Schuyler and Scotland counties'],
      ['county_union:MO:court-circuit-5', 'Circuit 5: Andrew and Buchanan counties'],
      ['county_union:MO:court-circuit-6', 'Platte County (Circuit 6)'],
    ]);
  });

  it('elections follow the schedules', () => {
    // Window 2025-10-12 to 2029-11-15. The First Circuit's judge and the Fifth Circuit's division
    // two are elected in 2028 (1980 and every six years), on the established parties' primaries and
    // the general.
    for (const title of ['Circuit Judge, Circuit 1', 'Circuit Judge, Circuit 5, Division 2']) {
      expect(electionView(officeSlug(STATE_KEY, title)), title).toEqual([
        ...PRIMARIES_2028,
        ['2028-11-07', 'general', null],
      ]);
    }
    // The Fifth Circuit's divisions one, three and four: 1982 and every six years, so 2024 and
    // 2030, both outside the window.
    for (const d of [1, 3, 4]) {
      const title = `Circuit Judge, Circuit 5, Division ${String(d)}`;
      expect(electionView(officeSlug(STATE_KEY, title)), title).toEqual([
        ['2030-08-06', 'primary', 'democratic'],
        ['2030-08-06', 'primary', 'libertarian'],
        ['2030-08-06', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    // The one-judge counties' associate circuit judges: the 1978 cycle, so 2026.
    for (const [key, title] of [
      [ANDREW, 'Associate Circuit Judge, Andrew County'],
      [CLARK, 'Associate Circuit Judge, Clark County'],
    ] as const) {
      expect(electionView(officeSlug(key, title)), title).toEqual([
        ...PRIMARIES_2026,
        ['2026-11-03', 'general', null],
        ['2030-08-06', 'primary', 'democratic'],
        ['2030-08-06', 'primary', 'libertarian'],
        ['2030-08-06', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    // No source read gives the years of a two-judge county's seats, nor of any retention question
    // (D-923): none until a certified result derives them.
    expect(electionView(officeSlug(BUCHANAN, 'Associate Circuit Judge, Buchanan County'))).toEqual(
      [],
    );
    expect(electionView(officeSlug(PLATTE, 'Associate Circuit Judge, Platte County'))).toEqual([]);
    for (const title of [
      'Judge, Supreme Court of Missouri',
      'Judge, Missouri Court of Appeals, Eastern District',
      'Judge, Missouri Court of Appeals, Western District',
      'Circuit Judge, Circuit 6',
    ]) {
      expect(electionView(officeSlug(STATE_KEY, title)), title).toEqual([]);
    }
  });

  it('a circuit judge files with the Secretary of State, an associate circuit judge with the county', () => {
    const circuit = electionsOf(run, officeSlug(STATE_KEY, 'Circuit Judge, Circuit 1'));
    const primary = only(circuit.filter((e) => e.kind === 'primary' && e.party === 'republican'));
    expect(
      tracksOf(run, primary.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2028-02-29', '2028-03-28', '17:00', 'the Secretary of State']]);
    const generalElection = only(circuit.filter((e) => e.kind === 'general'));
    expect(
      tracksOf(run, generalElection.source_key).map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2028-07-31', '17:00'],
      ['write_in', '2028-10-27', '17:00'],
    ]);
    const andrew = electionsOf(run, officeSlug(ANDREW, 'Associate Circuit Judge, Andrew County'));
    const andrewPrimary = only(
      andrew.filter((e) => e.party === 'libertarian' && e.election_date.startsWith('2026-')),
    );
    expect(
      tracksOf(run, andrewPrimary.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2026-02-24', '2026-03-31', 'the county election authority']]);
  });
});

const EXPECTED_STATE_OFFICES: readonly (readonly unknown[])[] = [
  [
    'Judge, Missouri Court of Appeals, Eastern District',
    'state-appellate-judge',
    14,
    12,
    false,
    'county_union:MO:court-appeals-eastern',
  ],
  [
    'Judge, Missouri Court of Appeals, Western District',
    'state-appellate-judge',
    11,
    12,
    false,
    'county_union:MO:court-appeals-western',
  ],
  ['Judge, Supreme Court of Missouri', 'state-appellate-judge', 7, 12, false, 'tiger:state:29'],
  ['Circuit Judge, Circuit 1', 'trial-judge', 1, 6, true, 'county_union:MO:court-circuit-1'],
  [
    'Circuit Judge, Circuit 5, Division 1',
    'trial-judge',
    1,
    6,
    true,
    'county_union:MO:court-circuit-5',
  ],
  [
    'Circuit Judge, Circuit 5, Division 2',
    'trial-judge',
    1,
    6,
    true,
    'county_union:MO:court-circuit-5',
  ],
  [
    'Circuit Judge, Circuit 5, Division 3',
    'trial-judge',
    1,
    6,
    true,
    'county_union:MO:court-circuit-5',
  ],
  [
    'Circuit Judge, Circuit 5, Division 4',
    'trial-judge',
    1,
    6,
    true,
    'county_union:MO:court-circuit-5',
  ],
  ['Circuit Judge, Circuit 6', 'trial-judge', 3, 6, false, 'county_union:MO:court-circuit-6'],
];

describe('Missouri statute pass, court', () => {
  // The merged template (data/templates/mo/) with the registered module, over the family's saved
  // units. Every expected value is written by hand from the sections the court entries cite.
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'mo'));
    template = StateTemplateSchema.parse(parseYaml(text));
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'mo'),
      rules: moRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  const REVISOR = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
  const ART_V_14 =
    'https://revisor.mo.gov/main/PageSelect.aspx?section=V%20%20%20%2014&bid=31909&constit=y';
  const ART_V_25C1 =
    'https://revisor.mo.gov/main/PageSelect.aspx?section=V%20%20%20%2025(c)(1)&bid=31922&constit=y';

  /** RSMo 565.035.1: the Supreme Court reviews every death sentence, after the trial court. */
  const DEATH_SENTENCE_REVIEW = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'Whenever the death penalty is imposed in any case, and upon the judgment becoming final in the trial court, the sentence shall be reviewed on the record by the supreme court of Missouri.',
    source_url: `${REVISOR}565.035`,
  };
  /** Mo. Const. art. V, sec. 14(a): the circuit court tries every criminal case. */
  const CIRCUIT_CRIMINAL = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'The circuit courts shall have original jurisdiction over all cases and matters, civil and criminal.',
    source_url: ART_V_14,
  };
  /** RSMo 534.060: a circuit judge hears an eviction only when assigned or designated. */
  const CIRCUIT_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'Such cases shall be heard and determined by associate circuit judges unless a circuit judge is transferred or assigned to hear such case or cases or unless the plaintiff pursuant to subsection 2 of section 478.250 has designated the case as one to be heard under the practice and procedure applicable before circuit judges.',
    source_url: `${REVISOR}534.060`,
  };
  /** RSMo 544.455.1: release before an associate circuit judge or a judge, a shared power. */
  const ASSOCIATE_RELEASE = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'Any person charged with a bailable offense, at his or her appearance before an associate circuit judge or judge may be ordered released pending trial, appeal, or other stage of the proceedings against him on his personal recognizance, unless the associate circuit judge or judge determines, in the exercise of his discretion, that such a release will not reasonably assure the appearance of the person as required.',
    source_url: `${REVISOR}544.455`,
  };
  /** RSMo 534.060: the associate circuit judges of the county hear evictions. */
  const ASSOCIATE_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 3,
    quote:
      'Forcible entries and detainers, and unlawful detainers, may be heard and determined by any associate circuit judge of the county in which they are committed.',
    source_url: `${REVISOR}534.060`,
  };

  const JANUARY_FIRST_AFTER = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

  function mergedCourtEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));
  }

  function mergedEntry(key: string): OfficeEntry {
    return only(mergedCourtEntries().filter((e) => e.key === key));
  }

  function mergedOffice(unit: string, title: string) {
    return only(officesOf(merged, unit).filter((o) => o.title === title));
  }

  function powersOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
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
    expect(powersOf(STATE_KEY, 'Judge, Supreme Court of Missouri')).toEqual([
      DEATH_SENTENCE_REVIEW,
    ]);
    // Circuit judges on the party ballot and under the nonpartisan court plan.
    for (const title of [
      'Circuit Judge, Circuit 1',
      'Circuit Judge, Circuit 5, Division 2',
      'Circuit Judge, Circuit 6',
    ]) {
      expect(powersOf(STATE_KEY, title), title).toEqual([CIRCUIT_CRIMINAL, CIRCUIT_EVICTIONS]);
    }
    // An associate circuit judge on the party ballot, those of a two-judge county, and Platte's,
    // under the plan.
    for (const [unit, title] of [
      [ANDREW, 'Associate Circuit Judge, Andrew County'],
      [BUCHANAN, 'Associate Circuit Judge, Buchanan County'],
      [PLATTE, 'Associate Circuit Judge, Platte County'],
    ] as const) {
      expect(powersOf(unit, title), title).toEqual([ASSOCIATE_RELEASE, ASSOCIATE_EVICTIONS]);
    }
    // Every court entry of the merged template carries its kind's list: 81 circuit entries, 27
    // associate entries (26 of the county type and the City of St. Louis's), the Supreme Court,
    // and the three districts of the Court of Appeals with none.
    const lists = new Map<string, number>();
    for (const entry of mergedCourtEntries()) {
      const list = entry.powers.map((p) => `${p.power}:${String(p.relevance)}:${p.citation}`);
      const kind = entry.key.startsWith('circuit-')
        ? 'circuit'
        : entry.key.startsWith('associate-circuit-judge')
          ? 'associate'
          : entry.key;
      const label = `${kind} ${list.join(' ')}`;
      lists.set(label, (lists.get(label) ?? 0) + 1);
    }
    expect(Object.fromEntries(lists)).toEqual({
      'supreme-court-judge bail-and-sentencing:2:RSMo 565.035.1': 1,
      'court-of-appeals-eastern-district-judge bail-and-sentencing:2:Mo. Const. art. V, § 3': 1,
      'court-of-appeals-southern-district-judge bail-and-sentencing:2:Mo. Const. art. V, § 3': 1,
      'court-of-appeals-western-district-judge bail-and-sentencing:2:Mo. Const. art. V, § 3': 1,
      'circuit bail-and-sentencing:3:Mo. Const. art. V, sec. 14(a) housing-court:2:RSMo 534.060': 81,
      'associate bail-and-sentencing:2:RSMo 544.455.1 housing-court:3:RSMo 534.060': 27,
    });
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Court of Appeals carries general appellate jurisdiction under Mo. Const. art. V, § 3.
    for (const title of [
      'Judge, Missouri Court of Appeals, Eastern District',
      'Judge, Missouri Court of Appeals, Western District',
    ]) {
      expect(
        powersOf(STATE_KEY, title).map((p) => [p.power_id, p.relevance]),
        title,
      ).toEqual([['bail-and-sentencing', 2]]);
    }
    // No court office of the saved units (nine of the state, one of each county) keeps an
    // unquoted default.
    const courtSlugs = new Set(
      merged.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id)).map((o) => o.slug),
    );
    expect(courtSlugs.size).toBe(13);
    expect(
      merged.expand.officePowers.filter((p) => courtSlugs.has(p.office_key) && p.quote === null),
    ).toEqual([]);
  });

  it('trial courts sit on their county unions', () => {
    // Andrew County lies in the Fifth Circuit (RSMo 478.370: "the counties of Buchanan and
    // Andrew"), whose four divisions are elected separately on the circuit's union.
    const set = only(template.county_sets.filter((s) => s.id === 'court-circuit-5'));
    expect([...set.counties].sort()).toEqual(['29003', '29021']);
    const union = 'county_union:MO:court-circuit-5';
    expect(merged.expand.districts.some((d) => d.source_key === union)).toBe(true);
    expect(
      officesOf(merged, STATE_KEY)
        .filter((o) => o.district_key === union)
        .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan]),
    ).toEqual([
      ['Circuit Judge, Circuit 5, Division 1', 'trial-judge', 1, 6, true],
      ['Circuit Judge, Circuit 5, Division 2', 'trial-judge', 1, 6, true],
      ['Circuit Judge, Circuit 5, Division 3', 'trial-judge', 1, 6, true],
      ['Circuit Judge, Circuit 5, Division 4', 'trial-judge', 1, 6, true],
    ]);
    // Platte County is the Sixth Circuit alone, under the plan: three judges standing for retention.
    const platte = mergedOffice(STATE_KEY, 'Circuit Judge, Circuit 6');
    expect([platte.seats, platte.partisan, platte.district_key]).toEqual([
      3,
      false,
      'county_union:MO:court-circuit-6',
    ]);
  });

  it('courts of one county are county offices', () => {
    // The associate circuit judges, on each county's own district (RSMo 478.320.1 and .4).
    for (const [unit, title, seats, partisan, district] of [
      [ANDREW, 'Associate Circuit Judge, Andrew County', 1, true, 'tiger:county:29003'],
      [BUCHANAN, 'Associate Circuit Judge, Buchanan County', 2, true, 'tiger:county:29021'],
      [CLARK, 'Associate Circuit Judge, Clark County', 1, true, 'tiger:county:29045'],
      [PLATTE, 'Associate Circuit Judge, Platte County', 3, false, 'tiger:county:29165'],
    ] as const) {
      const office = mergedOffice(unit, title);
      expect(
        [
          office.office_type_id,
          office.seats,
          office.term_years,
          office.partisan,
          office.district_key,
        ],
        title,
      ).toEqual(['trial-judge', seats, 4, partisan, district]);
    }
  });

  it('terms start as the law says', () => {
    // A judge retained at a general election stays for the full term "after December thirty-first
    // following such election" (Mo. Const. art. V, sec. 25(c)(1)): every retention entry, the
    // Supreme Court, the Court of Appeals, the plan circuits and the plan counties' associates.
    const entries = mergedCourtEntries();
    const retained = entries.filter((e) => e.schedule === 'mo_court_retention');
    expect(retained).toHaveLength(24);
    for (const entry of retained) {
      expect(entry.term_start?.value, entry.key).toEqual(JANUARY_FIRST_AFTER);
      expect([entry.term_start?.citation, entry.term_start?.source_url], entry.key).toEqual([
        'Mo. Const. art. V, sec. 25(c)(1)',
        ART_V_25C1,
      ]);
      expect(entry.term_start?.quote, entry.key).toContain(
        'remain in office for the number of years after December thirty-first following such election',
      );
    }
    // A circuit judge on the party ballot enters "on the first day in January next following
    // their election" (RSMo 478.010.1).
    const partisanCircuits = entries.filter((e) => e.schedule === 'mo_court_circuit');
    expect(partisanCircuits).toHaveLength(75);
    for (const entry of partisanCircuits) {
      expect([entry.term_start?.value, entry.term_start?.citation], entry.key).toEqual([
        JANUARY_FIRST_AFTER,
        'RSMo 478.010.1',
      ]);
    }
    // Associate circuit judges on the party ballot also enter on January 1 next following their
    // election (RSMo 478.010.1).
    const partisanAssociates = entries.filter((e) => e.schedule === 'mo_court_associate');
    expect(partisanAssociates).toHaveLength(13);
    for (const entry of partisanAssociates) {
      expect([entry.term_start?.value, entry.term_start?.citation], entry.key).toEqual([
        JANUARY_FIRST_AFTER,
        'RSMo 478.010.1',
      ]);
    }
    // The expansion's template output carries them as written.
    const output = (key: string) =>
      only(
        templateOfficeEntries(merged.template.template)
          .map(({ entry }) => entry)
          .filter((e) => e.key === key),
      ).term_start;
    for (const key of [
      'supreme-court-judge',
      'circuit-1-judge',
      'associate-circuit-judge-retention-3',
      'associate-circuit-judge-1',
    ]) {
      expect(output(key), key).toEqual(mergedEntry(key).term_start);
      expect(output(key)?.value, key).toEqual(JANUARY_FIRST_AFTER);
    }
  });
});
