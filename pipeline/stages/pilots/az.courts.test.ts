// Arizona's courts family (D-950): its fragment checked alone and its court offices expanded in
// process over the saved units of Greenlee (04011), Maricopa (04013), Mohave (04015) and Pima (04019)
// counties, with the family's rules part. Every expected value is written by hand from
// data/templates/az/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azCourtsPart } from '@citizenrun/rules/states/az/courts';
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

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'az', 'courts');

const STATE_KEY = 'state:AZ';
const GREENLEE = 'census:160814';
const MARICOPA = 'census:160815';
const MOHAVE = 'census:183707';
const PIMA = 'census:160816';

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'AZ',
  holidays: (year) => ({ state: 'AZ', year, holidays: federalHolidays(year) }),
  parts: [azCourtsPart],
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
    state: 'AZ',
    holidays: (year) => ({ state: 'AZ', year, holidays: federalHolidays(year) }),
    parts: [azCourtsPart, stubPart(fragment, PART_RULES)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'az-courts-'));
  const templatePath = join(scratch, 'az.yaml');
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
    .map((o) => [
      o.title,
      o.office_type_id,
      o.seats,
      o.term_years,
      o.partisan,
      o.placeholder,
      o.district_key,
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(key: string, title: string): string {
  return only(officesOf(run, key).filter((o) => o.title === title)).slug;
}

const courtEntries = () =>
  templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));

const PRIMARIES_2026 = ['democratic', 'green', 'libertarian', 'no_labels', 'republican'].map(
  (party) => ['2026-07-21', 'primary', party],
);

describe('Arizona courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'AZ' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'AZ',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's other sections were stubbed, with the counties family's government type
    // that the superior courts and justices of the peace extend.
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
    const own = [...new Set([...azCourtsPart.schedules, ...azCourtsPart.trackSets])].sort();
    expect([...named].sort()).toEqual(own);
  });

  it('the Court of Appeals stands on the unions its judges are retained by', () => {
    const sets = new Map(fragment.template.county_sets.map((s) => [s.id, s.counties]));
    expect([...sets.keys()].sort()).toEqual([
      'court-appeals-division-1-maricopa',
      'court-appeals-division-1-other',
      'court-appeals-division-2-other',
      'court-appeals-division-2-pima',
    ]);
    // A.R.S. 12-120(C), (D): the fifteen counties, each in one division and one union.
    const all = [...sets.values()].flat().sort();
    expect(all).toHaveLength(15);
    expect(new Set(all).size).toBe(15);
    expect(sets.get('court-appeals-division-1-maricopa')).toEqual(['04013']);
    expect(sets.get('court-appeals-division-2-pima')).toEqual(['04019']);
    expect(sets.get('court-appeals-division-1-other')).toHaveLength(7);
    expect(sets.get('court-appeals-division-2-other')).toHaveLength(6);
    const seats = new Map(
      fragment.template.statewide.map((e) => [
        e.key,
        [e.seats.count?.value, e.district?.county_union ?? null, e.schedule],
      ]),
    );
    expect(Object.fromEntries(seats)).toEqual({
      'supreme-court-justice': [7, null, 'az_court_retention'],
      'court-of-appeals-division-1-maricopa-judge': [
        10,
        'court-appeals-division-1-maricopa',
        'az_court_retention',
      ],
      'court-of-appeals-division-1-judge': [
        5,
        'court-appeals-division-1-other',
        'az_court_retention',
      ],
      'court-of-appeals-division-2-pima-judge': [
        4,
        'court-appeals-division-2-pima',
        'az_court_retention',
      ],
      'court-of-appeals-division-2-judge': [
        2,
        'court-appeals-division-2-other',
        'az_court_retention',
      ],
    });
  });

  it('superior court retention or election by county size', () => {
    const byKey = new Map(courtEntries().map((e) => [e.key, e]));
    const pick = (county: string) => {
      const e = byKey.get(`superior-court-judge-${county}`);
      return [e?.seats.count?.value, e?.schedule, e?.track_set, e?.partisan?.value ?? null];
    };
    // Ariz. Const. art. VI, sec. 12: retention at two hundred fifty thousand people or more, and in
    // Coconino County by its voters' choice (sec. 40); election in the others.
    expect(pick('maricopa')).toEqual([98, 'az_court_retention', 'az_court_retention', false]);
    expect(pick('pima')).toEqual([30, 'az_court_retention', 'az_court_retention', false]);
    expect(pick('pinal')).toEqual([10, 'az_court_retention', 'az_court_retention', false]);
    expect(pick('coconino')).toEqual([7, 'az_court_retention', 'az_court_retention', false]);
    expect(pick('greenlee')).toEqual([1, 'az_court_superior', 'az_court_partisan', true]);
    expect(pick('yavapai')).toEqual([8, 'az_court_superior', 'az_court_partisan', true]);
    const superior = courtEntries().filter((e) => e.key.startsWith('superior-court-judge-'));
    expect(superior).toHaveLength(15);
    // The counties' figures on the cited page add to 186; its heading says 185 (recorded).
    expect(superior.reduce((n, e) => n + (e.seats.count?.value ?? 0), 0)).toBe(186);
    expect(byKey.get('supreme-court-justice')?.retention?.threshold_pct.value).toBe(50);
    expect(byKey.get('justice-of-the-peace-placeholder')?.placeholder).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    expect(view(STATE_KEY)).toEqual(EXPECTED_STATE_OFFICES);
    expect(view(GREENLEE)).toEqual([
      [
        'Judge of the Superior Court, Greenlee County',
        'trial-judge',
        1,
        4,
        true,
        false,
        'tiger:county:04011',
      ],
      [
        'Justice of the Peace, Greenlee County',
        'justice-of-the-peace',
        1,
        null,
        true,
        true,
        'tiger:county:04011',
      ],
    ]);
    expect(view(MOHAVE)).toEqual([
      [
        'Judge of the Superior Court, Mohave County',
        'trial-judge',
        8,
        4,
        true,
        false,
        'tiger:county:04015',
      ],
      [
        'Justice of the Peace, Mohave County',
        'justice-of-the-peace',
        1,
        null,
        true,
        true,
        'tiger:county:04015',
      ],
    ]);
    expect(view(MARICOPA)).toEqual([
      [
        'Judge of the Superior Court, Maricopa County',
        'trial-judge',
        98,
        4,
        false,
        false,
        'tiger:county:04013',
      ],
      [
        'Justice of the Peace, Maricopa County',
        'justice-of-the-peace',
        1,
        null,
        true,
        true,
        'tiger:county:04013',
      ],
    ]);
    expect(view(PIMA)).toEqual([
      [
        'Judge of the Superior Court, Pima County',
        'trial-judge',
        30,
        4,
        false,
        false,
        'tiger:county:04019',
      ],
      [
        'Justice of the Peace, Pima County',
        'justice-of-the-peace',
        1,
        null,
        true,
        true,
        'tiger:county:04019',
      ],
    ]);
  });

  it('the court unions are built from the saved counties', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:'))
      .map((d) => [d.source_key, d.name])
      .sort();
    expect(unions).toEqual([
      [
        'county_union:AZ:court-appeals-division-1-maricopa',
        'Court of Appeals, Division One: Maricopa County',
      ],
      [
        'county_union:AZ:court-appeals-division-1-other',
        'Court of Appeals, Division One: Apache, Coconino, La Paz, Mohave, Navajo, Yavapai and Yuma counties',
      ],
      [
        'county_union:AZ:court-appeals-division-2-other',
        'Court of Appeals, Division Two: Cochise, Gila, Graham, Greenlee, Pinal and Santa Cruz counties',
      ],
      [
        'county_union:AZ:court-appeals-division-2-pima',
        'Court of Appeals, Division Two: Pima County',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // Greenlee's judge and justices of the peace were on the 2026 ballot (2026 and every four
    // years): the recognized parties' primaries and the general.
    for (const [key, title] of [
      [GREENLEE, 'Judge of the Superior Court, Greenlee County'],
      [GREENLEE, 'Justice of the Peace, Greenlee County'],
    ] as const) {
      expect(electionView(officeSlug(key, title)), title).toEqual([
        ...PRIMARIES_2026,
        ['2026-11-03', 'general', null],
      ]);
    }
    // No source read gives Mohave's years, nor those of any retention question (D-923): none until
    // a certified result derives them.
    for (const [key, title] of [
      [MOHAVE, 'Judge of the Superior Court, Mohave County'],
      [MOHAVE, 'Justice of the Peace, Mohave County'],
      [MARICOPA, 'Judge of the Superior Court, Maricopa County'],
      [PIMA, 'Justice of the Peace, Pima County'],
      [STATE_KEY, 'Justice, Arizona Supreme Court'],
      [STATE_KEY, 'Judge, Arizona Court of Appeals, Division One (Maricopa County)'],
    ] as const) {
      expect(electionView(officeSlug(key, title)), title).toEqual([]);
    }
  });

  it('a judge or justice of the peace files with the county elections officer', () => {
    const elections = electionsOf(
      run,
      officeSlug(GREENLEE, 'Judge of the Superior Court, Greenlee County'),
    );
    const primary = only(elections.filter((e) => e.kind === 'primary' && e.party === 'green'));
    expect(
      tracksOf(run, primary.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file])
        .sort(),
    ).toEqual([
      ['party_primary', '2026-02-23', '2026-03-23', '17:00', 'the county elections officer'],
      ['write_in', '2026-02-23', '2026-05-22', '17:00', null],
    ]);
    const general = only(elections.filter((e) => e.kind === 'general'));
    expect(
      tracksOf(run, general.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
        .sort(),
    ).toEqual([
      ['independent', '2026-02-23', '2026-03-23', null],
      ['write_in', '2026-06-08', '2026-09-04', '17:00'],
    ]);
  });
});

const EXPECTED_STATE_OFFICES: readonly (readonly unknown[])[] = [
  [
    'Judge, Arizona Court of Appeals, Division One (Maricopa County)',
    'state-appellate-judge',
    10,
    6,
    false,
    false,
    'county_union:AZ:court-appeals-division-1-maricopa',
  ],
  [
    'Judge, Arizona Court of Appeals, Division One (outside Maricopa County)',
    'state-appellate-judge',
    5,
    6,
    false,
    false,
    'county_union:AZ:court-appeals-division-1-other',
  ],
  [
    'Judge, Arizona Court of Appeals, Division Two (outside Pima County)',
    'state-appellate-judge',
    2,
    6,
    false,
    false,
    'county_union:AZ:court-appeals-division-2-other',
  ],
  [
    'Judge, Arizona Court of Appeals, Division Two (Pima County)',
    'state-appellate-judge',
    4,
    6,
    false,
    false,
    'county_union:AZ:court-appeals-division-2-pima',
  ],
  ['Justice, Arizona Supreme Court', 'state-appellate-judge', 7, 6, false, false, 'tiger:state:04'],
];
