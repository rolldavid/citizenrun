// Arkansas's courts family (D-950): its fragment checked alone, the Supreme Court on the state, the
// Court of Appeals, circuit and state district judges on their county unions, expanded over the
// captured county rows of Pulaski (05119: the Sixth Judicial Circuit, Court of Appeals District 6,
// state district court District 31), Craighead (05031: the Second Circuit, District 1, District 19),
// Baxter (05005: the Fourteenth Circuit, District 2, District 10) and Calhoun (05013: the Thirteenth
// Circuit, District 5, District 34) and the state's own row with the family's part. Every expected
// value is written by hand from data/templates/ar/courts.yaml, the handbooks and the court pages it
// cites, and the 2024 and 2026 calendars the part's fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { arCourtsPart } from '@citizenrun/rules/states/ar/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

// The window runs from 400 days before (27 April 2024) to 1,095 days after (31 May 2028), so it
// holds the 2024 nonpartisan runoff (5 November), the 2026 nonpartisan general and runoff (3 March
// and 3 November) and the 2028 nonpartisan general (7 March), but not the 2024 nonpartisan general
// (5 March) or the 2028 runoff (7 November).
const TODAY = '2025-06-01';
const NOW = new Date('2025-06-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'courts');

const PULASKI = 'census:160880';
const CRAIGHEAD = 'census:207541';
const BAXTER = 'census:160854';
const CALHOUN = 'census:122822';
const STATE = 'state:AR';

const HOLIDAYS = (year: number) => ({ state: 'AR', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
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

const MODULE: StateRules = composeStateRules({
  state: 'AR',
  holidays: HOLIDAYS,
  parts: [arCourtsPart],
});

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AR',
    holidays: HOLIDAYS,
    parts: [arCourtsPart, stubPart(fragment, MODULE)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ar-courts-'));
  const templatePath = join(scratch, 'ar.yaml');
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

/** The fragment's entries of this family's types. */
function familyEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
}

const familyOffices = (unit: string) =>
  officesOf(run, unit)
    .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

const datesOf = (jurisdiction: string, title: string) =>
  electionsOf(run, officeSlug(jurisdiction, title)).map((e) => [e.election_date, e.kind, e.party]);

/** The nonpartisan general on the 2026 preferential primary's day and its November runoff. */
const Y2026 = [
  ['2026-03-03', 'primary', null],
  ['2026-11-03', 'general', null],
];
/** The 2028 nonpartisan general (the first Tuesday after the first Monday in March, Act 405). */
const Y2028 = [['2028-03-07', 'primary', null]];
const RUNOFF_2024 = ['2024-11-05', 'general', null];

const SUPREME = 'Associate Justice of the Arkansas Supreme Court, Position';
const APPEALS = 'Judge of the Arkansas Court of Appeals, District';

describe('Arkansas courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'AR' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'AR',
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
  });

  it('ids carry the family prefix and each is named by the fragment', () => {
    const entries = familyEntries();
    for (const entry of entries) {
      expect(arCourtsPart.schedules).toContain(entry.schedule);
      expect(arCourtsPart.trackSets).toContain(entry.track_set);
    }
    for (const id of [...arCourtsPart.schedules, ...arCourtsPart.trackSets]) {
      expect(id.startsWith('ar_court_')).toBe(true);
      expect(entries.some((e) => e.schedule === id || e.track_set === id)).toBe(true);
    }
    for (const set of fragment.template.county_sets) {
      expect(set.id.startsWith('court-')).toBe(true);
    }
    // The chief justice and six associate justices, six Court of Appeals districts (District 4's
    // counties have no free source), 28 circuits with three divisions apart and 49 district court
    // entries.
    const count = (type: string) => entries.filter((e) => e.office_type === type).length;
    expect([count('state-appellate-judge'), count('trial-judge')]).toEqual([13, 79]);
    const seats = (prefix: string) =>
      entries
        .filter((e) => e.key.startsWith(prefix))
        .reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    // The court structure chart: seven justices, twelve Court of Appeals judges (ten here without
    // District 4's two), 126 circuit judges (127 with the 2026 handbook's new Division 8 of the
    // Nineteenth-West) and 70 state district judges.
    expect([
      seats('supreme-court-'),
      seats('court-of-appeals-'),
      seats('circuit-judge-'),
      seats('state-district-judge-'),
    ]).toEqual([7, 10, 127, 70]);
    // Every judge is elected on the nonpartisan ballot.
    expect(entries.every((e) => e.partisan?.value === false)).toBe(true);
  });

  it('the courts sit on their county unions', () => {
    const sets = new Map(fragment.template.county_sets.map((s) => [s.id, s.counties]));
    const all = Array.from({ length: 75 }, (_, i) => `05${String(2 * i + 1).padStart(3, '0')}`);
    const circuits = [...sets.keys()].filter((id) => id.startsWith('court-circuit-'));
    expect(circuits).toHaveLength(28);
    // Every one of Arkansas's 75 counties lies in exactly one circuit: the odd GEOIDs 05001-05149.
    expect(circuits.flatMap((id) => sets.get(id) ?? []).sort()).toEqual(all);
    // The 2026 handbook: the Sixth Judicial District is Perry and Pulaski; the Second Clay,
    // Craighead, Crittenden, Greene, Mississippi and Poinsett.
    expect(sets.get('court-circuit-6')).toEqual(['05105', '05119']);
    expect(sets.get('court-circuit-2')).toEqual([
      '05021',
      '05031',
      '05035',
      '05055',
      '05093',
      '05111',
    ]);
    // The Court of Appeals districts overlap nowhere; District 4 is missing.
    const appeals = [...sets.keys()].filter((id) => id.startsWith('court-appeals-'));
    expect(appeals).toEqual([
      'court-appeals-1',
      'court-appeals-2',
      'court-appeals-3',
      'court-appeals-5',
      'court-appeals-6',
      'court-appeals-7',
    ]);
    const appealsCounties = appeals.flatMap((id) => sets.get(id) ?? []);
    expect(new Set(appealsCounties).size).toBe(appealsCounties.length);
    expect(appealsCounties).toHaveLength(60);
    expect(sets.get('court-appeals-6')).toEqual(['05105', '05119', '05125']);
    // Every union an entry names is a set of the fragment.
    for (const entry of familyEntries()) {
      const union = entry.district?.county_union;
      if (union !== undefined) {
        expect(sets.has(union), entry.key).toBe(true);
      }
    }
    expect(
      run.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:'))
        .map((d) => [d.source_key, d.jurisdiction_key, d.name])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['county_union:AR:court-appeals-1', 'state:AR', 'Court of Appeals District 1'],
      ['county_union:AR:court-appeals-2', 'state:AR', 'Court of Appeals District 2'],
      ['county_union:AR:court-appeals-5', 'state:AR', 'Court of Appeals District 5'],
      ['county_union:AR:court-appeals-6', 'state:AR', 'Court of Appeals District 6'],
      ['county_union:AR:court-circuit-13', 'state:AR', 'Thirteenth Judicial Circuit'],
      ['county_union:AR:court-circuit-14', 'state:AR', 'Fourteenth Judicial Circuit'],
      ['county_union:AR:court-circuit-2', 'state:AR', 'Second Judicial Circuit'],
      ['county_union:AR:court-circuit-6', 'state:AR', 'Sixth Judicial Circuit'],
      ['county_union:AR:court-district-10', 'state:AR', 'State District Court District 10'],
      ['county_union:AR:court-district-19', 'state:AR', 'State District Court District 19'],
      ['county_union:AR:court-district-31', 'state:AR', 'State District Court District 31'],
      ['county_union:AR:court-district-34', 'state:AR', 'State District Court District 34'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const state = 'tiger:state:05';
    const union = (id: string) => `county_union:AR:${id}`;
    const district = (title: string, seats: number, set: string) => [
      `State District Judge, ${title}`,
      'trial-judge',
      seats,
      4,
      false,
      union(set),
    ];
    expect(familyOffices(STATE)).toEqual([
      [`${SUPREME} 2`, 'state-appellate-judge', 1, 8, false, state],
      [`${SUPREME} 3`, 'state-appellate-judge', 1, 8, false, state],
      [`${SUPREME} 4`, 'state-appellate-judge', 1, 8, false, state],
      [`${SUPREME} 5`, 'state-appellate-judge', 1, 8, false, state],
      [`${SUPREME} 6`, 'state-appellate-judge', 1, 8, false, state],
      [`${SUPREME} 7`, 'state-appellate-judge', 1, 8, false, state],
      ['Chief Justice of the Arkansas Supreme Court', 'state-appellate-judge', 1, 8, false, state],
      [
        'Circuit Judge, Fourteenth Judicial Circuit',
        'trial-judge',
        4,
        6,
        false,
        union('court-circuit-14'),
      ],
      [
        'Circuit Judge, Second Judicial Circuit',
        'trial-judge',
        12,
        6,
        false,
        union('court-circuit-2'),
      ],
      [
        'Circuit Judge, Sixth Judicial Circuit',
        'trial-judge',
        15,
        6,
        false,
        union('court-circuit-6'),
      ],
      [
        'Circuit Judge, Sixth Judicial Circuit, Divisions 16 and 17',
        'trial-judge',
        2,
        6,
        false,
        union('court-circuit-6'),
      ],
      [
        'Circuit Judge, Thirteenth Judicial Circuit',
        'trial-judge',
        6,
        6,
        false,
        union('court-circuit-13'),
      ],
      [`${APPEALS} 1`, 'state-appellate-judge', 2, 8, false, union('court-appeals-1')],
      [`${APPEALS} 2`, 'state-appellate-judge', 2, 8, false, union('court-appeals-2')],
      [`${APPEALS} 5`, 'state-appellate-judge', 1, 8, false, union('court-appeals-5')],
      [`${APPEALS} 6`, 'state-appellate-judge', 2, 8, false, union('court-appeals-6')],
      district('District 10', 1, 'court-district-10'),
      district('District 19', 2, 'court-district-19'),
      district('District 31, Jacksonville/Maumelle', 1, 'court-district-31'),
      district('District 31, Little Rock', 2, 'court-district-31'),
      district(
        'District 31, Little Rock, Division 3 (Wrightsville/Cammack Village)',
        1,
        'court-district-31',
      ),
      district('District 31, North Little Rock', 2, 'court-district-31'),
      district('District 31, Pulaski County', 1, 'court-district-31'),
      district('District 31, Sherwood', 1, 'court-district-31'),
      district('District 34', 1, 'court-district-34'),
    ]);
    // Every court sits on the state: no county carries a judge of this family.
    for (const unit of [PULASKI, CRAIGHEAD, BAXTER, CALHOUN]) {
      expect(familyOffices(unit)).toEqual([]);
    }
    // No placeholder office for a court.
    expect(
      officesOf(run, STATE).filter(
        (o) => o.placeholder && FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id),
      ),
    ).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The Supreme Court positions by their handbook years, eight years apart: the chief justice
    // and Position 5 (2024), Positions 3 and 6 (2026); Positions 2 and 7 (2022, next 2030) none in
    // the window; Position 4, whose year no read source gives, none.
    expect(datesOf(STATE, 'Chief Justice of the Arkansas Supreme Court')).toEqual([RUNOFF_2024]);
    expect(datesOf(STATE, `${SUPREME} 5`)).toEqual([RUNOFF_2024]);
    expect(datesOf(STATE, `${SUPREME} 3`)).toEqual(Y2026);
    expect(datesOf(STATE, `${SUPREME} 6`)).toEqual(Y2026);
    expect(datesOf(STATE, `${SUPREME} 2`)).toEqual([]);
    expect(datesOf(STATE, `${SUPREME} 4`)).toEqual([]);
    // The Court of Appeals by the "Next Election" table: District 1 in 2030; District 2 in 2026 and
    // 2028; District 5 in 2028; District 6 in 2030 and 2032 (each less eight, 2024).
    expect(datesOf(STATE, `${APPEALS} 1`)).toEqual([]);
    expect(datesOf(STATE, `${APPEALS} 2`)).toEqual([...Y2026, ...Y2028]);
    expect(datesOf(STATE, `${APPEALS} 5`)).toEqual(Y2028);
    expect(datesOf(STATE, `${APPEALS} 6`)).toEqual([RUNOFF_2024]);
    // Circuit judges: the divisions on the 2026 ballot, and those on the 2022 ballot again in 2028;
    // the Fourteenth's four were all on the 2026 ballot; Divisions 16 and 17 of the Sixth, on the
    // 2024 ballot only, have no stated next year.
    expect(datesOf(STATE, 'Circuit Judge, Sixth Judicial Circuit')).toEqual([...Y2026, ...Y2028]);
    expect(datesOf(STATE, 'Circuit Judge, Fourteenth Judicial Circuit')).toEqual(Y2026);
    expect(datesOf(STATE, 'Circuit Judge, Sixth Judicial Circuit, Divisions 16 and 17')).toEqual(
      [],
    );
    // State district judges: every position in 2024, every four years.
    expect(datesOf(STATE, 'State District Judge, District 19')).toEqual([RUNOFF_2024, ...Y2028]);
  });

  it('judges file a fee or a petition with the Secretary of State, and a runoff takes no filing', () => {
    const rows = (title: string, date: string) =>
      electionsOf(run, officeSlug(STATE, title))
        .filter((e) => e.election_date === date)
        .flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            e.kind,
            e.party,
            t.track,
            t.opens_on,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
    const circuit = 'Circuit Judge, Sixth Judicial Circuit';
    // The 2026 handbook: the fee period from 3:00 p.m. November 3 to 3:00 p.m. November 12, 2025.
    expect(rows(circuit, '2026-03-03')).toEqual([
      [
        'primary',
        null,
        'nonpartisan',
        '2025-11-03',
        '2025-11-12',
        '15:00',
        'The Secretary of State',
      ],
    ]);
    expect(rows(circuit, '2026-11-03')).toEqual([]);
    // 2028 under Act 405: the party filing period's first day, Monday November 1, 2027, to its
    // eighth, Monday November 8 plus one: Tuesday November 9.
    expect(rows(circuit, '2028-03-07')).toEqual([
      [
        'primary',
        null,
        'nonpartisan',
        '2027-11-01',
        '2027-11-09',
        '15:00',
        'The Secretary of State',
      ],
    ]);
    expect(rows('Chief Justice of the Arkansas Supreme Court', '2024-11-05')).toEqual([]);
  });
});
