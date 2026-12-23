// Michigan's courts family (D-950): its fragment checked alone, and its court offices (the Supreme
// Court, the Court of Appeals by district, and the circuit, probate and district courts on county
// unions) expanded over the captured county rows of Berrien (26021), Kent (26081), Luce (26095) and
// Wayne (26163) with the family's part. Every expected value is written by hand from
// data/templates/mi/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import { miCourtsPart } from '@citizenrun/rules/states/mi/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'courts');

/** Michigan's 83 counties' GEOIDs: 26001 to 26165 by odd numbers. */
const ALL_COUNTIES = Array.from(
  { length: 83 },
  (_, i) => `26${String(2 * i + 1).padStart(3, '0')}`,
);

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block, the government types and the party committee), which the part does not
 * export: a stand-in part gives them no contest and no track, so the merged fragment validates and
 * expands with the real part.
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
    state: 'MI',
    // The federal list stands for the state's holidays until the statewide family's list is composed.
    holidays: (year) => ({ state: 'MI', year, holidays: federalHolidays(year) }),
    parts: [miCourtsPart, stubPart(fragment, miCourtsPart)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'mi-courts-'));
  const templatePath = join(scratch, 'mi.yaml');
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

const courtOffices = () =>
  officesOf(run, 'state:MI').filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id));

const byTitle = (a: readonly unknown[], b: readonly unknown[]) =>
  String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

const view = () =>
  courtOffices()
    .map((o) => [
      o.title,
      o.office_type_id,
      o.seats,
      o.body_size,
      o.seats_up_next,
      o.term_years,
      o.partisan,
      o.placeholder,
      o.district_key,
    ])
    .sort(byTitle);

function officeSlug(title: string): string {
  return only(courtOffices().filter((o) => o.title === title)).slug;
}

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

const trackView = (slug: string, date: string) =>
  tracksOf(
    run,
    only(electionsOf(run, slug).filter((e) => e.election_date === date)).source_key,
  ).map((t) => [t.track, t.closes_on, t.closes_time, t.where_to_file]);

const SUPREME = 'Justice of the Supreme Court';
const APPEALS = (n: number) => `Judge of the Court of Appeals, District ${String(n)}`;

describe('Michigan courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'MI' })).toEqual({
      ok: true,
    });
    const validated = validateTemplateText(fragment.text, {
      state: 'MI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    const courts = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
    // The Supreme Court, three Court of Appeals districts, 45 circuits, 72 county probate courts,
    // five probate court districts and 34 district courts drawn on county lines.
    expect(courts).toHaveLength(160);
    expect(courts.every((e) => e.partisan?.value === false && e.retention === null)).toBe(true);
    // Each id the fragment names is the part's, and each id of the part is named.
    expect([...new Set(courts.map((e) => e.schedule))].sort()).toEqual(
      [...miCourtsPart.schedules].sort(),
    );
    expect([...new Set(courts.map((e) => e.track_set))].sort()).toEqual(
      [...miCourtsPart.trackSets].sort(),
    );
    for (const id of [...miCourtsPart.schedules, ...miCourtsPart.trackSets]) {
      expect(id.startsWith('mi_court_')).toBe(true);
    }
    // Only the bodies the law elects in part at each general carry the mark (D-993 item 1).
    expect(courts.filter((e) => e.elected_in_part !== undefined).map((e) => e.key)).toEqual([
      'supreme-court-justice',
      'court-of-appeals-judge-district-2',
      'court-of-appeals-judge-district-3',
      'court-of-appeals-judge-district-4',
    ]);
  });

  it('every county is in one circuit at most and in one probate court', () => {
    const sets = fragment.template.county_sets;
    // MCL 600.302: districts 2 to 4 hold 3, 17 and 56 counties; District 1 (7) is not written.
    const appeals = sets.filter((s) => s.id.startsWith('court-appeals-'));
    expect(appeals.map((s) => s.counties.length)).toEqual([3, 17, 56]);
    const circuits = sets.filter((s) => s.id.startsWith('court-circuit-'));
    expect(circuits).toHaveLength(45);
    const inCircuits = circuits.flatMap((s) => s.counties);
    expect(new Set(inCircuits).size).toBe(inCircuits.length);
    // MCL 600.512: the 11th circuit is Alger, Luce, Mackinac and Schoolcraft.
    expect(sets.find((s) => s.id === 'court-circuit-11')?.counties).toEqual([
      '26003',
      '26095',
      '26097',
      '26153',
    ]);
    // Every county but Huron (whose probate count turns on a vacancy, MCL 600.803(4)) has one
    // probate court: its own, or a probate court district's.
    const probate = sets
      .filter((s) => s.id.startsWith('court-probate-'))
      .flatMap((s) => s.counties);
    expect([...probate].sort()).toEqual(ALL_COUNTIES.filter((g) => g !== '26063'));
    const seats = (prefix: string) =>
      fragment.template.statewide
        .filter((e) => e.key.startsWith(prefix))
        .reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    expect(seats('supreme-court-justice')).toBe(7);
    expect(seats('court-of-appeals-judge-')).toBe(18);
  });

  it('each saved unit expands to its offices', () => {
    // Berrien and Kent lie in Court of Appeals District 3, Luce in District 4, Wayne in District 1
    // (not written: its count is in transition under MCL 600.303a). The 3rd circuit (Wayne) is not
    // written; Kent's district courts are cities' and townships', which no county union draws.
    const appeals = (n: number) => [
      APPEALS(n),
      'state-appellate-judge',
      6,
      6,
      null,
      6,
      false,
      false,
      `county_union:MI:court-appeals-district-${String(n)}`,
    ];
    const trial = (title: string, seats: number, union: string) => [
      title,
      'trial-judge',
      seats,
      seats,
      null,
      6,
      false,
      false,
      `county_union:MI:${union}`,
    ];
    expect(view()).toEqual(
      [
        [SUPREME, 'state-appellate-judge', 7, 7, null, 8, false, false, 'tiger:state:26'],
        appeals(3),
        appeals(4),
        trial('Circuit Judge, 2nd Judicial Circuit', 4, 'court-circuit-2'),
        trial('Circuit Judge, 17th Judicial Circuit', 11, 'court-circuit-17'),
        trial('Circuit Judge, 11th Judicial Circuit', 1, 'court-circuit-11'),
        trial('Judge of Probate, Berrien County', 2, 'court-probate-berrien'),
        trial('Judge of Probate, Kent County', 5, 'court-probate-kent'),
        trial('Judge of Probate, Wayne County', 8, 'court-probate-wayne'),
        trial('Judge of Probate, 6th Probate Court District', 1, 'court-probate-district-6'),
        trial('District Judge, 5th District', 5, 'court-district-5'),
        trial('District Judge, 92nd District', 1, 'court-district-92'),
      ].sort(byTitle),
    );
    // The courts family writes no unit kind of its own: the counties get no court office.
    for (const county of ['census:128247', 'census:166593', 'census:190464', 'census:166615']) {
      expect(
        officesOf(run, county).filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id)),
      ).toEqual([]);
    }
  });

  it('circuit judges sit on their county unions', () => {
    // MCL 600.512: the 11th circuit's union of Alger, Luce, Mackinac and Schoolcraft, drawn exactly
    // from the captured Luce County alone (the other members are not captured).
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:MI:court-circuit-'))
      .map((d) => [d.source_key, d.name, d.geometry_quality]);
    expect(unions).toEqual([
      ['county_union:MI:court-circuit-11', '11th Judicial Circuit', 'exact'],
      ['county_union:MI:court-circuit-17', '17th Judicial Circuit', 'exact'],
      ['county_union:MI:court-circuit-2', '2nd Judicial Circuit', 'exact'],
    ]);
  });

  it('justices and appeals judges are elected in part at each general', () => {
    // MCL 168.396: the general of every even year; the window runs from November 2025 to
    // December 2029, so 2026 and 2028, with no primary.
    expect(electionView(officeSlug(SUPREME))).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    // Const. 1963, art. VI, § 9: the Court of Appeals' terms are arranged so not all expire at
    // once; the nonpartisan primary (MCL 168.409a) and the general of every even year.
    expect(electionView(officeSlug(APPEALS(3)))).toEqual([
      ['2026-08-04', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-08-08', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it("a trial court's years wait for a cited cycle", () => {
    // Six-year terms, and no section states which even years each court's seats are up (D-923).
    for (const title of [
      'Circuit Judge, 2nd Judicial Circuit',
      'Judge of Probate, Wayne County',
      'District Judge, 92nd District',
    ]) {
      expect(electionView(officeSlug(title)), title).toEqual([]);
    }
  });

  it('a justice files an affidavit or a qualifying petition, and appeals judges a petition', () => {
    // 2028: 180 days before January 1, 2029 is Wednesday July 5; the 110th day before November 7 is
    // Thursday July 20; the write-in declaration by Friday October 27.
    expect(trackView(officeSlug(SUPREME), '2028-11-07')).toEqual([
      ['incumbent', '2028-07-05', null, 'the secretary of state'],
      ['nonpartisan', '2028-07-20', '16:00', 'the secretary of state'],
      ['write_in', '2028-10-27', '16:00', 'the filing official for the elective office'],
    ]);
    // 2028's primary of 8 August: the affidavit by Monday March 27 (134 days), the petition by
    // 4 p.m. Tuesday April 25 (the fifteenth Tuesday), the write-in by Friday July 28.
    expect(trackView(officeSlug(APPEALS(4)), '2028-08-08')).toEqual([
      ['incumbent', '2028-03-27', null, 'the secretary of state'],
      ['nonpartisan', '2028-04-25', '16:00', 'the secretary of state'],
      ['write_in', '2028-07-28', '16:00', 'the filing official for the elective office'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder (data/templates/mi, every family's
// fragment) with the registered module, over the same saved units. Each expected value is written
// by hand from the fragment and MCL 168.23, 205.753, 600.5704, 600.5753 and 600.8311 (the
// powers), and MCL 168.399, 168.409e, 168.419, 168.439 and 168.467i (the term starts).
describe('Michigan statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'mi');
  const MCL = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-';
  const COURT_TYPES = new Set(FAMILY_OFFICE_TYPES.courts);
  let statute: PilotRun;

  beforeAll(async () => {
    statute = await runPilotExpansion({
      templatePath: FOLDER,
      rules: miRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = statute.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function powersOf(key: string) {
    const title = entry(key).title;
    const slug = only(officesOf(statute, 'state:MI').filter((o) => o.title === title)).slug;
    return statute.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // Every court entry of the state (the run keeps only the courts of the captured counties).
  const courtEntries = () =>
    fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type));

  type PowerRow = readonly [power: string, relevance: number, url: string, citation: string];

  // The circuit judge sentences in felony cases (MCL 600.8311(f)) and hears the appeal of an
  // eviction judgment (MCL 600.5753); the district judge fixes bail (MCL 600.8311(c)) and hears
  // summary proceedings for possession (MCL 600.5704); the chief or only probate judge chairs the
  // board of county election commissioners (MCL 168.23(1)); the Court of Appeals hears the Tax
  // Tribunal's property tax appeals by right (MCL 205.753(1)).
  const CIRCUIT: PowerRow[] = [
    ['bail-and-sentencing', 3, `${MCL}600-8311`, 'MCL 600.8311(f)'],
    [
      'housing-court',
      2,
      `${MCL}600-5753`,
      'MCL 600.5753 (chapter 57, summary proceedings to recover possession of premises)',
    ],
  ];
  const DISTRICT: PowerRow[] = [
    ['bail-and-sentencing', 2, `${MCL}600-8311`, 'MCL 600.8311(c)'],
    ['housing-court', 2, `${MCL}600-5704`, 'MCL 600.5704'],
  ];
  const PROBATE: PowerRow[] = [['election-administration', 2, `${MCL}168-23`, 'MCL 168.23(1)']];
  const APPEALS_POWERS: PowerRow[] = [['assessment-appeals', 2, `${MCL}205-753`, 'MCL 205.753(1)']];
  const SUPREME_POWERS: PowerRow[] = [
    ['bail-and-sentencing', 2, `${MCL}Article-VI-4`, 'Mich. Const. art. VI, § 4'],
  ];

  const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const cases: [string, PowerRow[]][] = [
      ['circuit-judge-circuit-2', CIRCUIT],
      ['circuit-judge-circuit-11', CIRCUIT],
      ['district-judge-district-5', DISTRICT],
      ['district-judge-district-92', DISTRICT],
      ['probate-judge-wayne', PROBATE],
      ['probate-judge-district-6', PROBATE],
      ['court-of-appeals-judge-district-3', APPEALS_POWERS],
      ['supreme-court-justice', SUPREME_POWERS],
    ];
    for (const [key, list] of cases) {
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance, p.source_url]),
        key,
      ).toEqual(list.map(([power, relevance, url]) => [power, relevance, url]).sort(byPower));
      // Each office row carries the entry's own quote, word for word.
      const own = entry(key)
        .powers.map((p) => [p.power, p.quote, p.source_url])
        .sort(byPower);
      expect(
        powersOf(key).map((p) => [p.power_id, p.quote, p.source_url]),
        key,
      ).toEqual(own);
    }
    expect(
      powersOf('circuit-judge-circuit-2').find((p) => p.power_id === 'bail-and-sentencing')?.quote,
    ).toBe(
      'Sentencing for felony cases and misdemeanor cases not cognizable by the district court shall be conducted by a circuit judge.',
    );
    expect(
      powersOf('district-judge-district-92').find((p) => p.power_id === 'housing-court')?.quote,
    ).toBe(
      'The district court, municipal courts and the common pleas court of Detroit have jurisdiction over summary proceedings to recover possession of premises under this chapter.',
    );
    expect(powersOf('probate-judge-wayne').map((p) => p.quote)).toEqual([
      'The chief or only judge of probate of the county or probate court district, the county clerk, and the county treasurer shall constitute a board of county election commissioners for each county.',
    ]);
    // Every court entry of the state carries its court's list (the whole fragment: the run keeps
    // only the courts of the captured counties).
    const expectAll = (prefix: string, count: number, list: readonly PowerRow[]) => {
      const found = fragment.template.statewide
        .filter((e) => e.key.startsWith(prefix))
        .map((e) => e.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]));
      expect(found, prefix).toHaveLength(count);
      for (const powers of found) {
        expect(powers, prefix).toEqual(list);
      }
    };
    expectAll('circuit-judge-', 45, CIRCUIT);
    expectAll('district-judge-', 34, DISTRICT);
    expectAll('probate-judge-', 77, PROBATE);
    expectAll('court-of-appeals-judge-', 3, APPEALS_POWERS);
    expectAll('supreme-court-justice', 1, SUPREME_POWERS);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('trial-judge') ?? new Map<string, number>())]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    // The Supreme Court's type has no national default, and its entry carries the constitution's
    // general superintending control over all courts (Mich. Const. art. VI, § 4).
    const supremeQuote =
      'The supreme court shall have general superintending control over all courts; power to issue, hear and determine prerogative and remedial writs; and appellate jurisdiction as provided by rules of the supreme court.';
    expect(entry('supreme-court-justice').powers).toEqual([
      {
        power: 'bail-and-sentencing',
        relevance: 2,
        source_url: `${MCL}Article-VI-4`,
        quote: supremeQuote,
        citation: 'Mich. Const. art. VI, § 4',
      },
    ]);
    expect(
      powersOf('supreme-court-justice').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([['bail-and-sentencing', 2, `${MCL}Article-VI-4`, supremeQuote]]);
    // A probate court's list replaces both trial-judge defaults: it decides no criminal case and no
    // eviction (MCL 600.841).
    for (const key of ['probate-judge-berrien', 'probate-judge-kent', 'probate-judge-wayne']) {
      expect(
        powersOf(key).map((p) => p.power_id),
        key,
      ).toEqual(['election-administration']);
    }
    // The circuit and district courts carry both defaults, each now quoted; the district court's
    // bail-and-sentencing is 2, not the default's 3 (felony sentencing is the circuit judge's).
    for (const key of ['circuit-judge-circuit-17', 'district-judge-district-5']) {
      for (const row of powersOf(key)) {
        expect(row.quote, `${key} ${row.power_id}`).not.toBeNull();
      }
      expect(
        powersOf(key).map((p) => p.power_id),
        key,
      ).toEqual(['bail-and-sentencing', 'housing-court']);
    }
    expect(
      powersOf('district-judge-district-5').find((p) => p.power_id === 'bail-and-sentencing')
        ?.relevance,
    ).toBe(2);
  });

  it('trial courts sit on their county unions', () => {
    // Luce (26095) is in the 11th circuit, the 6th probate court district and the 92nd district,
    // as the fragment's sets write them from MCL 600.512, 600.807 and chapter 81.
    const cases = [
      [
        'court-circuit-11',
        'Circuit Judge, 11th Judicial Circuit',
        1,
        ['26003', '26095', '26097', '26153'],
      ],
      [
        'court-probate-district-6',
        'Judge of Probate, 6th Probate Court District',
        1,
        ['26095', '26097'],
      ],
      ['court-district-92', 'District Judge, 92nd District', 1, ['26095', '26097']],
    ] as const;
    for (const [id, title, seats, counties] of cases) {
      expect(fragment.template.county_sets.find((s) => s.id === id)?.counties, id).toEqual(
        counties,
      );
      const union = `county_union:MI:${id}`;
      expect(
        officesOf(statute, 'state:MI')
          .filter((o) => o.district_key === union)
          .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key]),
        id,
      ).toEqual([[title, 'trial-judge', seats, 6, union]]);
    }
  });

  it('a court of one county sits on a union of that county alone', () => {
    // Every Michigan trial court is a statewide entry on its county union (the wave's keys are
    // kept): Wayne County's probate court is a union of Wayne alone (MCL 600.803(11): 8 judges),
    // and no county's own unit carries a court office.
    expect(
      statute.template.template.county_sets.find((s) => s.id === 'court-probate-wayne')?.counties,
    ).toEqual(['26163']);
    const office = only(
      officesOf(statute, 'state:MI').filter((o) => o.title === 'Judge of Probate, Wayne County'),
    );
    expect([office.office_type_id, office.seats, office.district_key]).toEqual([
      'trial-judge',
      8,
      'county_union:MI:court-probate-wayne',
    ]);
    for (const county of ['census:128247', 'census:166593', 'census:190464', 'census:166615']) {
      expect(
        officesOf(statute, county).filter((o) => COURT_TYPES.has(o.office_type_id)),
        county,
      ).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // January 1 next after the November election, for every court.
    const cases = [
      ['supreme-court-justice', 'MCL 168.399'],
      ['court-of-appeals-judge-district-3', 'MCL 168.409e(3)'],
      ['circuit-judge-circuit-2', 'MCL 168.419'],
      ['probate-judge-wayne', 'MCL 168.439'],
      ['district-judge-district-92', 'MCL 168.467i'],
    ] as const;
    for (const [key, citation] of cases) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
      expect(rule?.citation, key).toBe(citation);
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-01');
    }
    for (const e of courtEntries()) {
      expect(e.term_start, e.key).not.toBeNull();
    }
  });

  it('no court has a retention election', () => {
    // Const. 1963, art. VI, §§ 2, 22 and 24: contested nonpartisan elections, an incumbent by
    // affidavit with the incumbency designation; no yes-or-no vote.
    expect(courtEntries()).toHaveLength(160);
    for (const e of courtEntries()) {
      expect(e.retention, e.key).toBeNull();
    }
    expect(statute.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
  });
});
