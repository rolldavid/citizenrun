// Mississippi's courts family (D-950, D-951): its fragment checked alone, and its court offices
// expanded over the captured county rows of DeSoto (28033), Harrison (28047), Hinds (28049) and Lee
// (28081) with the family's part. Every expected value is written by hand from
// data/templates/ms/courts.yaml, the Code sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msCourtsPart } from '@citizenrun/rules/states/ms/courts';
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

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms', 'courts');

const DESOTO = 'census:168566';
const HARRISON = 'census:168569';
const HINDS = 'census:129264';
const LEE = 'census:107394';

/** Mississippi's 82 counties' GEOIDs: 28001 to 28163 by odd numbers. */
const ALL_COUNTIES = Array.from(
  { length: 82 },
  (_, i) => `28${String(2 * i + 1).padStart(3, '0')}`,
);

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the party committee), which the part does not export: a stand-in part gives
 * them no contest and no track, so the merged fragment validates and expands with the real part.
 */
function stubPart(fragment: FragmentTemplate, part: StateRulesPart): StateRulesPart {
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
      part.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      part.trackSets,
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
    state: 'MS',
    // The federal list stands for the state's holidays until the statewide family's list is composed.
    holidays: (year) => ({ state: 'MS', year, holidays: federalHolidays(year) }),
    parts: [msCourtsPart, stubPart(fragment, msCourtsPart)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ms-courts-'));
  const templatePath = join(scratch, 'ms.yaml');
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

const view = (key: string) =>
  officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.seats_up_next,
    o.term_years,
    o.partisan,
    o.placeholder,
    o.district_key,
  ]);

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

const trackView = (slug: string, date: string) =>
  tracksOf(
    run,
    only(electionsOf(run, slug).filter((e) => e.election_date === date)).source_key,
  ).map((t) => [t.track, t.opens_on, t.closes_on, t.where_to_file]);

const SUPREME = (district: string) =>
  `Justice of the Supreme Court of Mississippi, ${district} District`;

describe('Mississippi courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'MS' })).toEqual({
      ok: true,
    });
    const validated = validateTemplateText(fragment.text, {
      state: 'MS',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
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
    // The fragment's 25 statewide entries and its one county entry.
    const courts = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
    expect(courts).toHaveLength(26);
    // Each id the fragment names is the part's, and each id of the part is named.
    expect([...new Set(courts.map((e) => e.schedule))].sort()).toEqual(
      [...msCourtsPart.schedules].sort(),
    );
    expect([...new Set(courts.map((e) => e.track_set))]).toEqual([...msCourtsPart.trackSets]);
  });

  it('every county is in one Supreme Court district and in at most one circuit court district', () => {
    const sets = fragment.template.county_sets;
    const supreme = sets.filter((s) => s.id.startsWith('court-supreme-'));
    expect(supreme.map((s) => s.counties.length)).toEqual([22, 27, 33]);
    expect(supreme.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    // 2025 Laws, H.B. 1544: twenty-one of the districts in force from 2027; Holmes (28051),
    // Humphreys (28053) and Yazoo (28163) form the twenty-second, whose number of judges the acts
    // read do not give.
    const circuit = sets.filter((s) => s.id.startsWith('court-circuit-'));
    expect(circuit).toHaveLength(21);
    expect(circuit.flatMap((s) => s.counties).sort()).toEqual(
      ALL_COUNTIES.filter((g) => !['28051', '28053', '28163'].includes(g)),
    );
    // The judges of the twenty-one districts: 62.
    const judges = fragment.template.statewide
      .filter((e) => e.key.startsWith('circuit-judge-'))
      .reduce((sum, e) => sum + (e.body_size?.value ?? 0), 0);
    expect(judges).toBe(62);
  });

  it('each saved unit expands to its offices', () => {
    // The window ends in late 2029: the Supreme Court's next generals are in 2028 (two First District
    // seats, one Second and one Third); the circuit courts' next is in 2030, so none is up in it.
    const circuit = (title: string, seats: number, district: string) => [
      title,
      'trial-judge',
      seats,
      null,
      4,
      false,
      false,
      district,
    ];
    expect(view('state:MS')).toEqual([
      [
        SUPREME('First'),
        'state-appellate-judge',
        3,
        2,
        8,
        false,
        false,
        'county_union:MS:court-supreme-district-1',
      ],
      [
        SUPREME('Second'),
        'state-appellate-judge',
        3,
        1,
        8,
        false,
        false,
        'county_union:MS:court-supreme-district-2',
      ],
      [
        SUPREME('Third'),
        'state-appellate-judge',
        3,
        1,
        8,
        false,
        false,
        'county_union:MS:court-supreme-district-3',
      ],
      circuit(
        'Judge of the First Circuit Court District',
        4,
        'county_union:MS:court-circuit-district-1',
      ),
      circuit(
        'Judge of the Second Circuit Court District',
        4,
        'county_union:MS:court-circuit-district-2',
      ),
      ...[1, 2, 3, 4, 5, 6].map((n) =>
        circuit(
          `Judge of the Seventh Circuit Court District, Circuit Subdistrict 7-${String(n)}`,
          1,
          `parent_fallback:state:MS:circuit-subdistrict-7-${String(n)}`,
        ),
      ),
      circuit(
        'Judge of the Twenty-first Circuit Court District',
        3,
        'county_union:MS:court-circuit-district-21',
      ),
      circuit(
        'Judge of the Twenty-first Circuit Court District, Circuit Subdistrict 21-1',
        1,
        'parent_fallback:state:MS:circuit-subdistrict-21-1',
      ),
    ]);
    // Each county: its justice court judges, a placeholder whose count and districts the county sets
    // (Miss. Code Ann. § 9-11-2).
    for (const [key, name, geoid] of [
      [DESOTO, 'DeSoto', '28033'],
      [HARRISON, 'Harrison', '28047'],
      [HINDS, 'Hinds', '28049'],
      [LEE, 'Lee', '28081'],
    ] as const) {
      expect(view(key), name).toEqual([
        [
          `${name} County Justice Court Judge`,
          'justice-of-the-peace',
          1,
          null,
          null,
          false,
          true,
          `tiger:county:${geoid}`,
        ],
      ]);
    }
  });

  it('appellate seats by district', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:MS:court-supreme-'))
      .map((d) => [d.source_key, d.name, d.geometry_quality]);
    expect(unions).toEqual([
      ['county_union:MS:court-supreme-district-1', 'Supreme Court District 1', 'exact'],
      ['county_union:MS:court-supreme-district-2', 'Supreme Court District 2', 'exact'],
      ['county_union:MS:court-supreme-district-3', 'Supreme Court District 3', 'exact'],
    ]);
    // § 23-15-993: the three positions of a district end their terms in different years.
    const staggers = fragment.template.statewide
      .filter((e) => e.key.startsWith('supreme-court-'))
      .map((e) => e.stagger.map((g) => [g.seats, g.first]));
    expect(staggers).toEqual([
      [
        [2, 2020],
        [1, 2024],
      ],
      [
        [1, 2024],
        [1, 2026],
        [1, 2028],
      ],
      [
        [2, 2024],
        [1, 2028],
      ],
    ]);
    // A subdistrict judge stands on the subdistrict, whose lines are precincts: its district falls
    // back to the circuit court district.
    const fallback = only(
      run.expand.districts.filter(
        (d) => d.source_key === 'parent_fallback:state:MS:circuit-subdistrict-21-1',
      ),
    );
    expect([fallback.name, fallback.geometry_quality]).toEqual([
      'Mississippi Circuit Subdistrict 21-1',
      'parent_fallback',
    ]);
  });

  it('elections follow the schedules', () => {
    // The Second District elects Position 1 in 2026 and Position 3 in 2028, each with a second
    // election four weeks later (§ 23-15-981 from 2025).
    expect(electionView(officeSlug('state:MS', SUPREME('Second')))).toEqual([
      ['2026-11-03', 'general', null],
      ['2026-12-01', 'general_runoff', null],
      ['2028-11-07', 'general', null],
      ['2028-12-05', 'general_runoff', null],
    ]);
    expect(electionView(officeSlug('state:MS', SUPREME('First')))).toEqual([
      ['2028-11-07', 'general', null],
      ['2028-12-05', 'general_runoff', null],
    ]);
    // The circuit courts: 1986 and every fourth year (§ 23-15-1015).
    expect(
      electionView(officeSlug('state:MS', 'Judge of the First Circuit Court District')),
    ).toEqual([
      ['2026-11-03', 'general', null],
      ['2026-12-01', 'general_runoff', null],
    ]);
    // Justice court judges: 2027, on the nonpartisan ballot (§ 23-15-193, § 9-11-2).
    expect(electionView(officeSlug(HINDS, 'Hinds County Justice Court Judge'))).toEqual([
      ['2027-11-02', 'general', null],
      ['2027-11-30', 'general_runoff', null],
    ]);
  });

  it('a judge files the statement of intent by February 1, moved off a weekend', () => {
    const second = officeSlug('state:MS', SUPREME('Second'));
    // The 2026 guide: January 2 to 5:00 p.m. Monday, February 2 (February 1 was a Sunday).
    expect(trackView(second, '2026-11-03')).toEqual([
      ['nonpartisan', '2026-01-02', '2026-02-02', 'the State Board of Election Commissioners'],
    ]);
    expect(trackView(second, '2026-12-01')).toEqual([]);
    // 2027: January 1 is a Friday, so the office opens on Monday, January 4; February 1 is a Monday.
    const justice = officeSlug(HINDS, 'Hinds County Justice Court Judge');
    expect(trackView(justice, '2027-11-02')).toEqual([
      ['nonpartisan', '2027-01-04', '2027-02-01', 'the circuit clerk of the county'],
    ]);
  });
});
