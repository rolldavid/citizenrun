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
import { miCourtsPart } from '@citizenrun/rules/states/mi/courts';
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
