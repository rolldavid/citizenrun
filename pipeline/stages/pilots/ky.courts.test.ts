// Kentucky's courts family (D-950, D-951): its fragment checked alone, and its court offices (the
// Supreme Court and the Court of Appeals by district, the circuit courts and the district courts)
// expanded over the captured county rows of Kenton (21117), Laurel (21125), McCracken (21145) and
// Pike (21195) with the family's part. Every expected value is written by hand from
// data/templates/ky/courts.yaml, the sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { kyCourtsPart } from '@citizenrun/rules/states/ky/courts';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'courts');

/** Kentucky's 120 counties' GEOIDs: 21001 to 21239 by odd numbers. */
const ALL_COUNTIES = Array.from(
  { length: 120 },
  (_, i) => `21${String(2 * i + 1).padStart(3, '0')}`,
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
    state: 'KY',
    // The federal list stands for the state's holidays until the statewide family's list is composed.
    holidays: (year) => ({ state: 'KY', year, holidays: federalHolidays(year) }),
    parts: [kyCourtsPart, stubPart(fragment, kyCourtsPart)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ky-courts-'));
  const templatePath = join(scratch, 'ky.yaml');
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

function officeSlug(title: string): string {
  return only(officesOf(run, 'state:KY').filter((o) => o.title === title)).slug;
}

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

const trackView = (slug: string, date: string) =>
  tracksOf(
    run,
    only(electionsOf(run, slug).filter((e) => e.election_date === date)).source_key,
  ).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file]);

const SUPREME = (ordinal: string) =>
  `Justice of the Supreme Court of Kentucky, ${ordinal} Supreme Court District`;
const APPEALS = (ordinal: string) =>
  `Judge of the Court of Appeals of Kentucky, ${ordinal} Appellate District`;

describe('Kentucky courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'KY' })).toEqual({
      ok: true,
    });
    const validated = validateTemplateText(fragment.text, {
      state: 'KY',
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
        'government_types',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
    // 7 Supreme Court districts, 7 Court of Appeals districts, 57 circuits and 59 districts.
    const courts = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
    expect(courts).toHaveLength(130);
    expect(courts.every((e) => e.partisan?.value === false && e.retention === null)).toBe(true);
    // Each id the fragment names is the part's, and each id of the part is named.
    expect([...new Set(courts.map((e) => e.schedule))].sort()).toEqual(
      [...kyCourtsPart.schedules].sort(),
    );
    expect([...new Set(courts.map((e) => e.track_set))]).toEqual([...kyCourtsPart.trackSets]);
    for (const id of [...kyCourtsPart.schedules, ...kyCourtsPart.trackSets]) {
      expect(id.startsWith('ky_court_')).toBe(true);
    }
    // The district courts the part leaves out from 2030 are entries of the fragment.
    const keys = new Set(courts.map((e) => e.key));
    expect(
      [
        'supreme-court-justice-district-3',
        'circuit-judge-circuit-1',
        'district-judge-district-59',
      ].every((k) => keys.has(k)),
    ).toBe(true);
  });

  it('every county is in one Supreme Court district, circuit and judicial district', () => {
    const sets = fragment.template.county_sets;
    // KRS 21A.010 (2022 Ky. Acts ch. 5): 23, 17, 25, 1, 8, 13 and 33 counties.
    const supreme = sets.filter((s) => s.id.startsWith('court-supreme-'));
    expect(supreme.map((s) => s.counties.length)).toEqual([23, 17, 25, 1, 8, 13, 33]);
    expect(supreme.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    const circuit = sets.filter((s) => s.id.startsWith('court-circuit-'));
    expect(circuit).toHaveLength(57);
    expect(circuit.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    const district = sets.filter((s) => s.id.startsWith('court-district-'));
    expect(district).toHaveLength(59);
    expect(district.flatMap((s) => s.counties).sort()).toEqual(ALL_COUNTIES);
    // KRS 23A.020(27) and 24A.030(27): Knox and Laurel.
    expect(sets.find((s) => s.id === 'court-circuit-27')?.counties).toEqual(['21121', '21125']);
    expect(sets.find((s) => s.id === 'court-district-27')?.counties).toEqual(['21121', '21125']);
    const seats = (prefix: string) =>
      fragment.template.statewide
        .filter((e) => e.key.startsWith(prefix))
        .reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    // KRS 23A.030 to 23A.070: 13 circuits of one judge, 27 of two, 5 of three, 7 of four, 2 of
    // five, and the 16th (6), 22nd (9) and 30th (23).
    expect(seats('circuit-judge-')).toBe(13 + 54 + 15 + 28 + 10 + 6 + 9 + 23);
    // KRS 24A.040 to 24A.090: 26 districts of one judge, 27 of two, 4 of three, and the 22nd (5)
    // and 30th (17).
    expect(seats('district-judge-')).toBe(26 + 54 + 12 + 5 + 17);
    // § 110(4) and KRS 22A.010(1): one justice and two Court of Appeals judges per district.
    expect(seats('supreme-court-justice-')).toBe(7);
    expect(seats('court-of-appeals-judge-')).toBe(14);
  });

  it('each saved unit expands to its offices', () => {
    // The captured counties lie in Supreme Court (and Court of Appeals) Districts 6 (Kenton), 3
    // (Laurel), 1 (McCracken) and 7 (Pike); in the 16th, 27th, 2nd and 35th circuits and judicial
    // districts. The window runs from November 2025 to December 2029: the Seventh District's
    // justice is elected in 2028 (KRS 21A.020: 1980 and every eighth year); the Third's 2026 election
    // is past and its next is 2034; the circuit courts and the Court of Appeals next elect in 2030
    // and the district courts in 2030, both after the window.
    const appeals = (ordinal: string, n: number) => [
      APPEALS(ordinal),
      'state-appellate-judge',
      2,
      null,
      8,
      false,
      false,
      `county_union:KY:court-supreme-district-${String(n)}`,
    ];
    const supreme = (ordinal: string, n: number, up: number | null) => [
      SUPREME(ordinal),
      'state-appellate-judge',
      1,
      up,
      8,
      false,
      false,
      `county_union:KY:court-supreme-district-${String(n)}`,
    ];
    const trial = (kind: 'Circuit' | 'District', ordinal: string, n: number, seats: number) => [
      `${kind} Judge, ${ordinal} Judicial ${kind}`,
      'trial-judge',
      seats,
      null,
      kind === 'Circuit' ? 8 : 4,
      false,
      false,
      `county_union:KY:court-${kind.toLowerCase()}-${String(n)}`,
    ];
    expect(view('state:KY')).toEqual([
      appeals('First', 1),
      appeals('Seventh', 7),
      appeals('Sixth', 6),
      appeals('Third', 3),
      supreme('First', 1, null),
      supreme('Seventh', 7, 1),
      supreme('Sixth', 6, null),
      supreme('Third', 3, null),
      // KRS 23A.045 (the 2nd and 35th: three), 23A.055 (the 16th: six), 23A.050 (the 27th: four).
      trial('Circuit', 'Second', 2, 3),
      trial('Circuit', 'Sixteenth', 16, 6),
      trial('Circuit', 'Thirty-fifth', 35, 3),
      trial('Circuit', 'Twenty-seventh', 27, 4),
      // KRS 24A.050 (the 2nd, 27th and 35th: two), 24A.060 (the 16th: three).
      trial('District', 'Second', 2, 2),
      trial('District', 'Sixteenth', 16, 3),
      trial('District', 'Thirty-fifth', 35, 2),
      trial('District', 'Twenty-seventh', 27, 2),
    ]);
    // The courts family writes no unit kind of its own: the counties get no court office, and the
    // family's share of the full-state check is the state unit, which has its offices.
    for (const county of ['census:190349', 'census:165766', 'census:165770', 'census:165784']) {
      expect(
        officesOf(run, county).filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id)),
      ).toEqual([]);
    }
    expect(officesOf(run, 'state:KY').length).toBeGreaterThan(0);
  });

  it('each court stands on its county union', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:KY:court-'))
      .map((d) => [d.source_key, d.name, d.geometry_quality]);
    expect(unions).toEqual([
      ['county_union:KY:court-circuit-16', 'Sixteenth Judicial Circuit', 'exact'],
      ['county_union:KY:court-circuit-2', 'Second Judicial Circuit', 'exact'],
      ['county_union:KY:court-circuit-27', 'Twenty-seventh Judicial Circuit', 'exact'],
      ['county_union:KY:court-circuit-35', 'Thirty-fifth Judicial Circuit', 'exact'],
      ['county_union:KY:court-district-16', 'Sixteenth Judicial District', 'exact'],
      ['county_union:KY:court-district-2', 'Second Judicial District', 'exact'],
      ['county_union:KY:court-district-27', 'Twenty-seventh Judicial District', 'exact'],
      ['county_union:KY:court-district-35', 'Thirty-fifth Judicial District', 'exact'],
      ['county_union:KY:court-supreme-district-1', 'Supreme Court District 1', 'exact'],
      ['county_union:KY:court-supreme-district-3', 'Supreme Court District 3', 'exact'],
      ['county_union:KY:court-supreme-district-6', 'Supreme Court District 6', 'exact'],
      ['county_union:KY:court-supreme-district-7', 'Supreme Court District 7', 'exact'],
    ]);
  });

  it('judges run without party', () => {
    // The Third District's justice in 2026 is past (the window starts in November 2025, so the
    // primary and the general of 2026 are in it); the Seventh's in 2028.
    expect(electionView(officeSlug(SUPREME('Third')))).toEqual([
      ['2026-05-19', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(electionView(officeSlug(SUPREME('Seventh')))).toEqual([
      ['2028-05-16', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    for (const title of [
      'District Judge, Second Judicial District',
      'District Judge, Sixteenth Judicial District',
      'District Judge, Thirty-fifth Judicial District',
      'District Judge, Twenty-seventh Judicial District',
    ]) {
      expect(electionView(officeSlug(title)), title).toEqual([
        ['2026-05-19', 'primary', null],
        ['2026-11-03', 'general', null],
      ]);
    }
    for (const title of [
      APPEALS('First'),
      SUPREME('First'),
      SUPREME('Sixth'),
      'Circuit Judge, Second Judicial Circuit',
      'Circuit Judge, Twenty-seventh Judicial Circuit',
    ]) {
      expect(electionView(officeSlug(title)), title).toEqual([]);
    }
  });

  it('a judge files the petition with the Secretary of State by 4 p.m. on the January Friday', () => {
    // KRS 118A.060(2): from the first Wednesday after the first Monday in November to the first
    // Friday following the first Monday in January; the 2026 calendar's November 5, 2025 and
    // January 9, 2026.
    const district = officeSlug('District Judge, Sixteenth Judicial District');
    expect(trackView(district, '2026-05-19')).toEqual([
      ['nonpartisan', '2025-11-05', '2026-01-09', '16:00', 'the Secretary of State'],
    ]);
    // 2028: Wednesday November 3, 2027 to Friday January 7, 2028. The write-in declaration of the
    // presidential year is due the Monday after the Friday following the first Tuesday in September
    // (KRS 118.215(1)(c)): September 11, 2028; its place of filing is not known yet.
    const seventh = officeSlug(SUPREME('Seventh'));
    expect(trackView(seventh, '2028-05-16')).toEqual([
      ['nonpartisan', '2027-11-03', '2028-01-07', '16:00', 'the Secretary of State'],
    ]);
    expect(trackView(seventh, '2028-11-07')).toEqual([
      ['write_in', '2027-11-03', '2028-09-11', '16:00', null],
    ]);
    // 2026: the fourth Monday in August (KRS 118.215(1)(b)), the calendar's August 24.
    expect(trackView(district, '2026-11-03')).toEqual([
      ['write_in', '2025-11-05', '2026-08-24', '16:00', null],
    ]);
  });
});
