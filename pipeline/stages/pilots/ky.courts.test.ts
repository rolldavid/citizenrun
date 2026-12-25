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
import { kyRules } from '@citizenrun/rules/states/ky';
import { kyCourtsPart } from '@citizenrun/rules/states/ky/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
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
      2,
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
      seats,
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
      supreme('First', 1, 1),
      supreme('Seventh', 7, 1),
      supreme('Sixth', 6, 1),
      supreme('Third', 3, 1),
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
      ['2034-05-16', 'primary', null],
      ['2034-11-07', 'general', null],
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
        ['2030-05-21', 'primary', null],
        ['2030-11-05', 'general', null],
      ]);
    }
    for (const title of [
      APPEALS('First'),
      SUPREME('First'),
      SUPREME('Sixth'),
      'Circuit Judge, Second Judicial Circuit',
      'Circuit Judge, Twenty-seventh Judicial Circuit',
    ]) {
      expect(electionView(officeSlug(title)), title).toEqual([
        ['2030-05-21', 'primary', null],
        ['2030-11-05', 'general', null],
      ]);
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
      ['write_in', '2027-11-03', '2028-09-11', '16:00', 'the Secretary of State'],
    ]);
    // 2026: the fourth Monday in August (KRS 118.215(1)(b)), the calendar's August 24.
    expect(trackView(district, '2026-11-03')).toEqual([
      ['write_in', '2025-11-05', '2026-08-24', '16:00', 'the Secretary of State'],
    ]);
  });
});

// The statute pass of the courts family, on the merged template (every fragment of
// data/templates/ky) with the state's composed rules, over the same saved units. Every power is
// quoted from the Constitution or the Kentucky Revised Statutes as the Legislative Research
// Commission publishes them; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ky');
const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
const CONSTITUTION =
  'https://apps.legislature.ky.gov/Law/Constitution/Constitution/ViewConstitution?rsn=';
const LAUREL = '21125';

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Kentucky statute pass, court', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: kyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's entries of this family's types. */
  function courtEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
  }

  function mergedEntry(key: string): OfficeEntry {
    return only(courtEntries().filter((e) => e.key === key));
  }

  /** Every entry of the family's fragment (the merged run keeps only its saved units' courts). */
  function fragmentEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
  }

  function mergedOffice(title: string) {
    return only(officesOf(merged, 'state:KY').filter((o) => o.title === title));
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // KRS 532.075(1): the Supreme Court reviews every death sentence the Circuit Court imposes.
  const SUPREME_COURT: PowerRow[] = [['bail-and-sentencing', 2]];
  // Ky. Const. § 110(2)(b): the Circuit Court's judgments impose the felony sentences; KRS 383.270:
  // a forcible detainer appealed to it ends in its own judgment of restitution.
  const CIRCUIT: PowerRow[] = [
    ['bail-and-sentencing', 3],
    ['housing-court', 2],
  ];
  // KRS 24A.110(2): misdemeanours, violations and ordinances, and bail before trial, exclusively;
  // KRS 383.210(1): forcible entry and detainer complaints go to the District Court.
  const DISTRICT: PowerRow[] = [
    ['bail-and-sentencing', 3],
    ['housing-court', 2],
  ];

  const CASES: [title: string, key: string, powers: PowerRow[]][] = [
    [SUPREME('Seventh'), 'supreme-court-justice-district-7', SUPREME_COURT],
    [SUPREME('First'), 'supreme-court-justice-district-1', SUPREME_COURT],
    ['Circuit Judge, Sixteenth Judicial Circuit', 'circuit-judge-circuit-16', CIRCUIT],
    ['Circuit Judge, Twenty-seventh Judicial Circuit', 'circuit-judge-circuit-27', CIRCUIT],
    ['District Judge, Second Judicial District', 'district-judge-district-2', DISTRICT],
    ['District Judge, Thirty-fifth Judicial District', 'district-judge-district-35', DISTRICT],
  ];

  it('statute powers carry their quotes', () => {
    for (const [title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      expect(
        powersOf(title)
          .map((r) => [r.power_id, r.relevance, r.quote, r.source_url])
          .sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
    }
    expect(
      powersOf('District Judge, Twenty-seventh Judicial District')
        .map((r) => [r.power_id, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'bail-and-sentencing',
        `${KRS}20690`,
        'The District Court has exclusive jurisdiction to make a final disposition of any charge or a public offense denominated as a misdemeanor or violation, except where the charge is joined with an indictment for a felony, and all violations of county, urban-county, or city ordinances and, prior to trial, to commit the defendant to jail or hold him to bail or other form of pretrial release.',
      ],
      [
        'housing-court',
        `${KRS}35701`,
        'Upon complaint by a person aggrieved by a forcible entry or detainer to the District Court of the county in which the land or tenement, or a principal part thereof, lies, a warrant shall issue to the sheriff or any constable',
      ],
    ]);
    expect(
      powersOf('Circuit Judge, Second Judicial Circuit')
        .map((r) => [r.power_id, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'bail-and-sentencing',
        `${CONSTITUTION}121`,
        'Appeals from a judgment of the Circuit Court imposing a sentence of death or life imprisonment or imprisonment for twenty years or more shall be taken directly to the Supreme Court.',
      ],
      [
        'housing-court',
        `${KRS}35713`,
        'After a cause is returned to the circuit court, execution for cost, or for restitution, shall issue from the office of that court, according to the judgment in the cause.',
      ],
    ]);
    expect(powersOf(SUPREME('Third')).map((r) => [r.power_id, r.source_url, r.quote])).toEqual([
      [
        'bail-and-sentencing',
        `${KRS}20044`,
        'Whenever the death penalty is imposed for a capital offense, and upon the judgment becoming final in the Circuit Court, the sentence shall be reviewed on the record by the Supreme Court.',
      ],
    ]);
    // Every entry of a court in the fragment carries the same grants, quoted the same.
    const groups: [prefix: string, count: number, first: string][] = [
      ['supreme-court-justice-district-', 7, 'supreme-court-justice-district-1'],
      ['circuit-judge-circuit-', 57, 'circuit-judge-circuit-1'],
      ['district-judge-district-', 59, 'district-judge-district-1'],
    ];
    for (const [prefix, count, first] of groups) {
      const entries = fragmentEntries().filter((e) => e.key.startsWith(prefix));
      expect(entries, prefix).toHaveLength(count);
      for (const entry of entries) {
        expect(entry.powers, entry.key).toEqual(entries.find((e) => e.key === first)?.powers);
      }
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The circuit and district judges' lists hold the type's two defaults, now quoted.
    expect([...(defaults.get('trial-judge') ?? [])].sort(byPower)).toEqual(CIRCUIT);
    // The Court of Appeals: the type has no national default, and Ky. Const. § 111(2) grounds its
    // appellate jurisdiction under bail-and-sentencing at relevance 2.
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    const appealsPower = {
      power: 'bail-and-sentencing',
      relevance: 2,
      source_url: `${CONSTITUTION}123`,
      quote:
        'The Court of Appeals shall have appellate jurisdiction only, except that it may be authorized by rules of the Supreme Court to review directly decisions of administrative agencies of the Commonwealth, and it may issue all writs necessary in aid of its appellate jurisdiction, or the complete determination of any cause within its appellate jurisdiction. In all other cases, it shall exercise appellate jurisdiction as provided by law.',
      citation: 'Ky. Const. § 111(2)',
    };
    const appeals = fragmentEntries().filter((e) => e.key.startsWith('court-of-appeals-judge-'));
    expect(appeals).toHaveLength(7);
    for (const entry of appeals) {
      expect(entry.powers, entry.key).toEqual([appealsPower]);
    }
    for (const ordinal of ['First', 'Third', 'Sixth', 'Seventh']) {
      expect(
        powersOf(APPEALS(ordinal)).map((r) => [r.power_id, r.relevance, r.source_url, r.quote]),
        ordinal,
      ).toEqual([
        [appealsPower.power, appealsPower.relevance, appealsPower.source_url, appealsPower.quote],
      ]);
    }
  });

  it('trial courts sit on their county unions', () => {
    // Laurel (21125) lies in the 27th circuit and the 27th judicial district (KRS 23A.020(27),
    // 24A.030(27)): four circuit judges (23A.050) and two district judges (24A.050).
    const sets = merged.template.template.county_sets;
    for (const id of ['court-circuit-27', 'court-district-27']) {
      expect(only(sets.filter((s) => s.id === id)).counties, id).toContain(LAUREL);
    }
    const view = (title: string) => {
      const o = mergedOffice(title);
      return [o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key];
    };
    expect(view('Circuit Judge, Twenty-seventh Judicial Circuit')).toEqual([
      'trial-judge',
      4,
      8,
      false,
      'county_union:KY:court-circuit-27',
    ]);
    expect(view('District Judge, Twenty-seventh Judicial District')).toEqual([
      'trial-judge',
      2,
      4,
      false,
      'county_union:KY:court-district-27',
    ]);
    const district = only(
      merged.expand.districts.filter((d) => d.source_key === 'county_union:KY:court-circuit-27'),
    );
    expect([district.name, district.geometry_quality]).toEqual([
      'Twenty-seventh Judicial Circuit',
      'exact',
    ]);
  });

  it('terms start as the law says', () => {
    // Ky. Const. § 119: "All terms commence on the first Monday in January next succeeding the
    // regular election for the office."
    const rule = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    expect(fragmentEntries()).toHaveLength(130);
    for (const entry of fragmentEntries()) {
      expect(
        [entry.term_start?.value, entry.term_start?.citation, entry.term_start?.source_url],
        entry.key,
      ).toEqual([rule, 'Ky. Const. § 119', `${CONSTITUTION}136`]);
    }
    // District judges elected on 3 November 2026 take office on Monday 4 January 2027; circuit
    // judges elected on 5 November 2030, on Monday 6 January 2031.
    const district = mergedEntry('district-judge-district-27').term_start?.value;
    expect(district === undefined ? null : termStartDate(district, 2026)).toBe('2027-01-04');
    const circuit = mergedEntry('circuit-judge-circuit-27').term_start?.value;
    expect(circuit === undefined ? null : termStartDate(circuit, 2030)).toBe('2031-01-06');
  });

  it('no judge stands for retention', () => {
    // Ky. Const. § 117: every justice and judge is elected; a vacancy is filled by appointment
    // until the next regular election (§ 118), with no retention vote.
    for (const entry of fragmentEntries()) {
      expect(entry.retention, entry.key).toBeNull();
    }
    const slugs = officesOf(merged, 'state:KY')
      .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
      .map((o) => o.slug);
    expect(slugs).toHaveLength(16);
    for (const slug of slugs) {
      expect(
        electionsOf(merged, slug).filter((e) => e.kind === 'retention'),
        slug,
      ).toEqual([]);
    }
  });
});
