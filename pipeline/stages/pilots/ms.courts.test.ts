// Mississippi's courts family (D-950, D-951): its fragment checked alone, and its court offices
// (the Supreme Court, the Court of Appeals, the circuit and chancery courts, the county courts and the
// justice courts) expanded over the captured county rows of DeSoto (28033), Harrison (28047), Hinds
// (28049) and Lee (28081) with the family's part. Every expected value is written by hand from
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
    // The fragment's 56 statewide entries (3 Supreme Court, 5 Court of Appeals, 23 circuit and 25
    // chancery) and its 11 county entries (the justice courts and 10 county court entries).
    const courts = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
    expect(courts).toHaveLength(67);
    // Each id the fragment names is the part's, and each id of the part is named.
    expect([...new Set(courts.map((e) => e.schedule))].sort()).toEqual(
      [...msCourtsPart.schedules].sort(),
    );
    expect([...new Set(courts.map((e) => e.track_set))]).toEqual([...msCourtsPart.trackSets]);
  });

  it('every county is in one Supreme Court, circuit court and chancery court district', () => {
    const sets = fragment.template.county_sets;
    const supreme = sets.filter((s) => s.id.startsWith('court-supreme-'));
    expect(supreme.map((s) => s.counties.length)).toEqual([22, 27, 33]);
    expect(supreme.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    // 2025 Laws, H.B. 1544: the twenty-two districts in force from 2027; the twenty-second (Holmes,
    // Humphreys and Yazoo) elects the one judge § 9-7-1 gives each district.
    const circuit = sets.filter((s) => s.id.startsWith('court-circuit-'));
    expect(circuit).toHaveLength(22);
    expect(circuit.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    expect(circuit.find((s) => s.id === 'court-circuit-district-22')?.counties).toEqual([
      '28051',
      '28053',
      '28163',
    ]);
    const seats = (prefix: string) =>
      fragment.template.statewide
        .filter((e) => e.key.startsWith(prefix))
        .reduce(
          (sum, e) => sum + (e.seats.count?.value ?? 0) + (e.seats.district_count?.value ?? 0),
          0,
        );
    expect(seats('circuit-judge-')).toBe(63);
    // 2025 Laws, S.B. 2768 and 2026 Laws, H.B. 1: twenty districts from 2027; the Seventh and the
    // Ninth are written by their subdistricts of whole counties.
    const chancery = sets.filter((s) => s.id.startsWith('court-chancery-'));
    expect(chancery).toHaveLength(22);
    expect(chancery.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    expect(
      chancery
        .filter((s) => s.id.startsWith('court-chancery-subdistrict-'))
        .map((s) => [s.id, s.counties]),
    ).toEqual([
      ['court-chancery-subdistrict-7-1', ['28011', '28027', '28119', '28143']],
      ['court-chancery-subdistrict-7-2', ['28083', '28133']],
      ['court-chancery-subdistrict-9-1', ['28053', '28151']],
      ['court-chancery-subdistrict-9-2', ['28055', '28125', '28149']],
    ]);
    // 4+3+3+3+4+2+2+4+2+4+3+2+2+3+2+4+3+2+2+3 chancellors.
    expect(seats('chancellor-')).toBe(57);
    // § 9-4-5(5): each Court of Appeals set holds the counties wholly or partly in its district; the
    // split counties (Grenada, Montgomery, Panola, Tallahatchie, Attala, Hinds, Leake, Madison,
    // Jones and Wayne) are in two.
    const appeals = sets.filter((s) => s.id.startsWith('court-appeals-'));
    expect(appeals.map((s) => s.counties.length)).toEqual([23, 24, 19, 15, 11]);
    expect([...new Set(appeals.flatMap((s) => s.counties))].sort()).toEqual(ALL_COUNTIES);
    const twice = ALL_COUNTIES.filter(
      (g) => appeals.filter((s) => s.counties.includes(g)).length > 1,
    );
    expect(twice).toEqual([
      '28007',
      '28043',
      '28049',
      '28067',
      '28079',
      '28089',
      '28097',
      '28107',
      '28135',
      '28153',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The window ends in late 2029: the Supreme Court's next generals are in 2028 (two First District
    // seats, one Second and one Third); the circuit and chancery courts' next is in 2030, so none is
    // up in it. A Court of Appeals district stands on a parent fallback (its lines cut counties by
    // precinct) and its two positions on stagger groups it cannot map: no seats up next.
    const trial = (title: string, seats: number, district: string) => [
      title,
      'trial-judge',
      seats,
      null,
      4,
      false,
      false,
      district,
    ];
    const appeals = (ordinal: string, n: number) => [
      `Judge of the Court of Appeals of Mississippi, ${ordinal} District`,
      'state-appellate-judge',
      2,
      null,
      8,
      false,
      false,
      `parent_fallback:state:MS:court-of-appeals-district-${String(n)}`,
    ];
    const supreme = (ordinal: string, n: number, up: number) => [
      SUPREME(ordinal),
      'state-appellate-judge',
      3,
      up,
      8,
      false,
      false,
      `county_union:MS:court-supreme-district-${String(n)}`,
    ];
    // The captured counties lie in Court of Appeals Districts 1 (DeSoto, Lee), 2 and 4 (Hinds, split)
    // and 5 (Harrison); in Chancery Districts 1 (Lee), 5 (Hinds), 8 (Harrison) and 17 (DeSoto).
    expect(view('state:MS')).toEqual([
      appeals('Fifth', 5),
      appeals('First', 1),
      appeals('Fourth', 4),
      appeals('Second', 2),
      supreme('First', 1, 2),
      supreme('Second', 2, 1),
      supreme('Third', 3, 1),
      trial(
        'Chancellor of the Eighth Chancery Court District',
        4,
        'county_union:MS:court-chancery-district-8',
      ),
      ...[1, 2, 3, 4].map((n) =>
        trial(
          `Chancellor of the Fifth Chancery Court District, Chancery Subdistrict 5-${String(n)}`,
          1,
          `parent_fallback:state:MS:chancery-subdistrict-5-${String(n)}`,
        ),
      ),
      trial(
        'Chancellor of the First Chancery Court District',
        4,
        'county_union:MS:court-chancery-district-1',
      ),
      trial(
        'Chancellor of the Seventeenth Chancery Court District',
        2,
        'county_union:MS:court-chancery-district-17',
      ),
      trial(
        'Chancellor of the Seventeenth Chancery Court District, Chancery Subdistrict 17-1',
        1,
        'parent_fallback:state:MS:chancery-subdistrict-17-1',
      ),
      trial(
        'Judge of the First Circuit Court District',
        4,
        'county_union:MS:court-circuit-district-1',
      ),
      trial(
        'Judge of the Second Circuit Court District',
        4,
        'county_union:MS:court-circuit-district-2',
      ),
      ...[1, 2, 3, 4, 5, 6].map((n) =>
        trial(
          `Judge of the Seventh Circuit Court District, Circuit Subdistrict 7-${String(n)}`,
          1,
          `parent_fallback:state:MS:circuit-subdistrict-7-${String(n)}`,
        ),
      ),
      trial(
        'Judge of the Twenty-first Circuit Court District',
        3,
        'county_union:MS:court-circuit-district-21',
      ),
      trial(
        'Judge of the Twenty-first Circuit Court District, Circuit Subdistrict 21-1',
        1,
        'parent_fallback:state:MS:circuit-subdistrict-21-1',
      ),
    ]);
    // Each county: its justice court judges, a placeholder whose count and districts the county sets
    // (Miss. Code Ann. § 9-11-2), and its county court judges, as many as the county's own section
    // gives (§§ 9-9-18.5, 9-9-14, 9-9-15, 9-9-18.6).
    for (const [key, name, geoid, judges] of [
      [DESOTO, 'DeSoto', '28033', 2],
      [HARRISON, 'Harrison', '28047', 3],
      [HINDS, 'Hinds', '28049', 3],
      [LEE, 'Lee', '28081', 2],
    ] as const) {
      const rows = [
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
        trial(`Judge of the County Court of ${name} County`, judges, `tiger:county:${geoid}`),
      ];
      // Offices by slug: "judge-of-..." sorts before "lee-county-..." only for Lee.
      expect(view(key), name).toEqual(name === 'Lee' ? [rows[1], rows[0]] : rows);
    }
  });

  it('judges are paid what § 25-3-35 fixes from January 1, 2027', () => {
    const pay = (title: string) =>
      only(officesOf(run, 'state:MS').filter((o) => o.title === title)).pay_annual_cents;
    expect(pay(SUPREME('First'))).toBe(18_762_500);
    expect(pay('Judge of the Court of Appeals of Mississippi, First District')).toBe(17_987_100);
    expect(pay('Chancellor of the First Chancery Court District')).toBe(17_106_300);
    expect(pay('Judge of the First Circuit Court District')).toBe(17_106_300);
    // A county judge's pay is the county's, within § 9-9-11: not known yet.
    expect(
      only(officesOf(run, HINDS).filter((o) => o.office_type_id === 'trial-judge'))
        .pay_annual_cents,
    ).toBeNull();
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
    // A Court of Appeals district (§ 9-4-5(5)) falls back to the union of the counties wholly or
    // partly in it: an address in a split county reads as possibly in either district.
    const appealsFallbacks = run.expand.districtFallbacks
      .filter((f) => f.district_key.startsWith('parent_fallback:state:MS:court-of-appeals-'))
      .map((f) => [f.district_key, f.via_district_key]);
    expect(appealsFallbacks).toEqual(
      [1, 2, 4, 5].map((n) => [
        `parent_fallback:state:MS:court-of-appeals-district-${String(n)}`,
        `county_union:MS:court-appeals-district-${String(n)}`,
      ]),
    );
    // Captured counties only: District 2 and District 4 both hold Hinds, District 1 DeSoto and Lee.
    const captured = fragment.template.county_sets
      .filter((set) => set.id.startsWith('court-appeals-'))
      .map((set) => [
        set.id,
        set.counties.filter((g) => ['28033', '28047', '28049', '28081'].includes(g)),
      ]);
    expect(captured).toEqual([
      ['court-appeals-district-1', ['28033', '28081']],
      ['court-appeals-district-2', ['28049']],
      ['court-appeals-district-3', []],
      ['court-appeals-district-4', ['28049']],
      ['court-appeals-district-5', ['28047']],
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
    // Court of Appeals: the First District elects in 2022, 2026 and 2030, so 2026 alone in the window;
    // the Second in 2024, 2026, 2032 and 2034.
    for (const ordinal of ['First', 'Second']) {
      expect(
        electionView(
          officeSlug(
            'state:MS',
            `Judge of the Court of Appeals of Mississippi, ${ordinal} District`,
          ),
        ),
      ).toEqual([
        ['2026-11-03', 'general', null],
        ['2026-12-01', 'general_runoff', null],
      ]);
    }
    // Chancellors and county judges with the circuit judges (§§ 23-15-1015, 9-9-5).
    for (const [jurisdiction, title] of [
      [
        'state:MS',
        'Chancellor of the Seventeenth Chancery Court District, Chancery Subdistrict 17-1',
      ],
      [DESOTO, 'Judge of the County Court of DeSoto County'],
    ] as const) {
      expect(electionView(officeSlug(jurisdiction, title))).toEqual([
        ['2026-11-03', 'general', null],
        ['2026-12-01', 'general_runoff', null],
      ]);
    }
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
    // A chancellor files with the State Board, a county judge with the circuit clerk (§ 23-15-977).
    expect(
      trackView(
        officeSlug('state:MS', 'Chancellor of the First Chancery Court District'),
        '2026-11-03',
      ),
    ).toEqual([
      ['nonpartisan', '2026-01-02', '2026-02-02', 'the State Board of Election Commissioners'],
    ]);
    expect(
      trackView(officeSlug(LEE, 'Judge of the County Court of Lee County'), '2026-11-03'),
    ).toEqual([['nonpartisan', '2026-01-02', '2026-02-02', 'the circuit clerk of the county']]);
    // 2027: January 1 is a Friday, so the office opens on Monday, January 4; February 1 is a Monday.
    const justice = officeSlug(HINDS, 'Hinds County Justice Court Judge');
    expect(trackView(justice, '2027-11-02')).toEqual([
      ['nonpartisan', '2027-01-04', '2027-02-01', 'the circuit clerk of the county'],
    ]);
  });
});
