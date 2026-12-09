// Georgia's courts family (D-950): its fragment checked alone, the appellate courts on the state, the
// superior courts and district attorneys on the judicial circuits, the probate judges, chief
// magistrates and state court judges on the counties and on the consolidated governments' city
// units, expanded over the captured county rows of Fulton (13121, the Atlanta Judicial Circuit and a
// state court) and Atkinson (13003, one of the Alapaha Judicial Circuit's five counties, no state
// court entry), the city row of Macon-Bibb County (102163, the consolidated government of Bibb
// County, 13021) and the state's own row with the family's part. Every expected value is written by hand from data/templates/ga/courts.yaml, the
// Judicial Council's publications it cites, the Public Defender Council's circuit pages and the
// published 2024 and 2026 election calendars the part's fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { gaCourtsPart } from '@citizenrun/rules/states/ga/courts';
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
// holds the 2024 and 2026 nonpartisan elections and their runoffs and the 2028 election (23 May),
// but not the 2028 runoff (20 June).
const TODAY = '2025-06-01';
const NOW = new Date('2025-06-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'courts');

const FULTON = 'census:124409';
const ATKINSON = 'census:124400';
const MACON_BIBB = 'census:102163';

const HOLIDAYS = (year: number) => ({ state: 'GA', year, holidays: federalHolidays(year) });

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
  state: 'GA',
  holidays: HOLIDAYS,
  parts: [gaCourtsPart],
});

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  // The consolidated governments' court offices extend the municipal family's city type.
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  rules = composeStateRules({
    state: 'GA',
    holidays: HOLIDAYS,
    parts: [gaCourtsPart, stubPart(fragment, MODULE)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ga-courts-'));
  const templatePath = join(scratch, 'ga.yaml');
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

/** The fragment's entries of this family's types, and the district attorneys on the circuits. */
function familyEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter(
      (e) =>
        FAMILY_OFFICE_TYPES.courts.includes(e.office_type) || e.office_type === 'district-attorney',
    );
}

const familyOffices = (unit: string) =>
  officesOf(run, unit)
    .filter(
      (o) =>
        FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id) ||
        o.office_type_id === 'district-attorney',
    )
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

const datesOf = (jurisdiction: string, title: string) =>
  electionsOf(run, officeSlug(jurisdiction, title)).map((e) => [e.election_date, e.kind, e.party]);

/** The nonpartisan elections in the window: 2024, 2026 and 2028, with the 2024 and 2026 runoffs. */
const NONPARTISAN = [
  ['2024-05-21', 'general', null],
  ['2024-06-18', 'general_runoff', null],
  ['2026-05-19', 'general', null],
  ['2026-06-16', 'general_runoff', null],
  ['2028-05-23', 'general', null],
];

describe('Georgia courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'GA' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'GA',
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
        'government_types:municipality',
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
      expect(gaCourtsPart.schedules).toContain(entry.schedule);
      expect(gaCourtsPart.trackSets).toContain(entry.track_set);
    }
    for (const id of [...gaCourtsPart.schedules, ...gaCourtsPart.trackSets]) {
      expect(id.startsWith('ga_court_')).toBe(true);
      expect(entries.some((e) => e.schedule === id || e.track_set === id)).toBe(true);
    }
    // 2 appellate courts, 51 superior courts, 51 district attorneys, 22 state courts (19 on county
    // units, 3 on consolidated governments), the probate judge and the chief magistrate on the county
    // type, and one of each on each of the seven consolidated governments, titled by its county.
    const count = (type: string) => entries.filter((e) => e.office_type === type).length;
    expect([
      count('state-appellate-judge'),
      count('trial-judge'),
      count('district-attorney'),
    ]).toEqual([2, 89, 51]);
    // Each state court entry names one unit; the consolidated governments' entries name the seven
    // city units the base load holds for them.
    const stateCourts = entries.filter((e) => e.key.startsWith('state-court-judge-'));
    expect(stateCourts.map((e) => e.applies_to?.name_pattern)).toEqual(
      stateCourts.map(() => expect.stringMatching(/^\^[A-Za-z -]+\$$/) as unknown),
    );
    // Table 5's state court judges of the 22 circuits whose state courts are written: 65 in the
    // 14 one-county circuits, 13 in the 8 circuits with one county that has a state court.
    expect(stateCourts.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(78);
  });

  it('the appellate courts sit on the state', () => {
    expect(
      familyEntries()
        .filter((e) => e.office_type === 'state-appellate-judge')
        .map((e) => [
          e.key,
          e.seats.count?.value,
          e.term_years?.value,
          e.partisan?.value,
          e.roster_url,
        ]),
    ).toEqual([
      [
        'supreme-court-justice',
        9,
        6,
        false,
        'https://www.gasupreme.gov/court-information/biographies/',
      ],
      ['court-of-appeals-judge', 15, 6, false, 'https://www.gaappeals.gov/judges/'],
    ]);
  });

  it('circuit officers sit on their county union', () => {
    const sets = fragment.template.county_sets;
    expect(sets).toHaveLength(51);
    // Every one of Georgia's 159 counties lies in exactly one circuit: the odd GEOIDs from 13001 to
    // 13321 but 13041 and 13203, which no county has.
    const members = sets.flatMap((s) => s.counties).sort();
    expect(members).toEqual(
      Array.from({ length: 161 }, (_, i) => `13${String(2 * i + 1).padStart(3, '0')}`).filter(
        (geoid) => geoid !== '13041' && geoid !== '13203',
      ),
    );
    const byId = new Map(sets.map((s) => [s.id, s]));
    // Hand-copied from the Public Defender Council's circuit pages: Alapaha (Atkinson, Berrien,
    // Clinch, Cook, Lanier) and Atlanta (Fulton).
    expect(byId.get('court-alapaha-circuit')?.counties).toEqual([
      '13003',
      '13019',
      '13065',
      '13075',
      '13173',
    ]);
    expect(byId.get('court-atlanta-circuit')?.counties).toEqual(['13121']);
    // The Workload Assessment's Table 1 gives 227 superior court judgeships statewide.
    const superior = familyEntries().filter((e) => e.key.startsWith('superior-court-judge-'));
    expect(superior).toHaveLength(51);
    expect(superior.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(227);
    // Each circuit has one superior court entry and one district attorney entry on its set, and no
    // county of a circuit gets a copy.
    for (const set of sets) {
      const on = familyEntries().filter((e) => e.district?.county_union === set.id);
      expect(on.map((e) => e.office_type).sort(), set.id).toEqual([
        'district-attorney',
        'trial-judge',
      ]);
    }
    expect(
      run.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:'))
        .map((d) => [d.source_key, d.jurisdiction_key, d.name]),
    ).toEqual([
      ['county_union:GA:court-alapaha-circuit', 'state:GA', 'Alapaha Judicial Circuit'],
      ['county_union:GA:court-atlanta-circuit', 'state:GA', 'Atlanta Judicial Circuit'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(familyOffices('state:GA')).toEqual([
      [
        'District Attorney, Alapaha Judicial Circuit',
        'district-attorney',
        1,
        null,
        null,
        'county_union:GA:court-alapaha-circuit',
      ],
      [
        'District Attorney, Atlanta Judicial Circuit',
        'district-attorney',
        1,
        null,
        null,
        'county_union:GA:court-atlanta-circuit',
      ],
      [
        'Judge of the Court of Appeals of Georgia',
        'state-appellate-judge',
        15,
        6,
        false,
        'tiger:state:13',
      ],
      [
        'Judge of the Superior Court, Alapaha Judicial Circuit',
        'trial-judge',
        2,
        4,
        false,
        'county_union:GA:court-alapaha-circuit',
      ],
      [
        'Judge of the Superior Court, Atlanta Judicial Circuit',
        'trial-judge',
        20,
        4,
        false,
        'county_union:GA:court-atlanta-circuit',
      ],
      [
        'Justice of the Supreme Court of Georgia',
        'state-appellate-judge',
        9,
        6,
        false,
        'tiger:state:13',
      ],
    ]);
    // Fulton County: its state court (ten judges, the Atlanta circuit's row of Table 5), its probate
    // judge and its chief magistrate.
    expect(familyOffices(FULTON)).toEqual([
      ['Chief Magistrate of Fulton County', 'trial-judge', 1, 4, null, 'tiger:county:13121'],
      [
        'Judge of the Probate Court of Fulton County',
        'trial-judge',
        1,
        4,
        null,
        'tiger:county:13121',
      ],
      [
        'Judge of the State Court of Fulton County',
        'trial-judge',
        10,
        4,
        false,
        'tiger:county:13121',
      ],
    ]);
    // Macon-Bibb County, the consolidated government of Bibb County: the Macon Judicial Circuit's two
    // state court judges (Bibb is the circuit's only county with a state court), and Bibb County's
    // probate judge and chief magistrate, on the city unit's own district.
    expect(familyOffices(MACON_BIBB)).toEqual([
      ['Chief Magistrate of Bibb County', 'trial-judge', 1, 4, null, 'tiger:place:1349008'],
      [
        'Judge of the Probate Court of Bibb County',
        'trial-judge',
        1,
        4,
        null,
        'tiger:place:1349008',
      ],
      [
        'Judge of the State Court of Bibb County',
        'trial-judge',
        2,
        4,
        false,
        'tiger:place:1349008',
      ],
    ]);
    // Atkinson County: no state court entry names it; its probate judge and chief magistrate.
    expect(familyOffices(ATKINSON)).toEqual([
      ['Chief Magistrate of Atkinson County', 'trial-judge', 1, 4, null, 'tiger:county:13003'],
      [
        'Judge of the Probate Court of Atkinson County',
        'trial-judge',
        1,
        4,
        null,
        'tiger:county:13003',
      ],
    ]);
    // No placeholder office for a court.
    for (const unit of ['state:GA', FULTON, ATKINSON, MACON_BIBB]) {
      expect(
        officesOf(run, unit).filter(
          (o) => o.placeholder && FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id),
        ),
      ).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // Judges stand on the nonpartisan ballot with the general primary, with a runoff 28 days later.
    expect(datesOf('state:GA', 'Justice of the Supreme Court of Georgia')).toEqual(NONPARTISAN);
    expect(datesOf('state:GA', 'Judge of the Superior Court, Alapaha Judicial Circuit')).toEqual(
      NONPARTISAN,
    );
    expect(datesOf(FULTON, 'Judge of the State Court of Fulton County')).toEqual(NONPARTISAN);
    expect(datesOf(MACON_BIBB, 'Judge of the State Court of Bibb County')).toEqual(NONPARTISAN);
    // No read source dates the district attorneys', probate judges' or chief magistrates' elections.
    expect(datesOf('state:GA', 'District Attorney, Atlanta Judicial Circuit')).toEqual([]);
    expect(datesOf(FULTON, 'Judge of the Probate Court of Fulton County')).toEqual([]);
    expect(datesOf(ATKINSON, 'Chief Magistrate of Atkinson County')).toEqual([]);
  });

  it('judges qualify in the published week and a runoff takes no filing', () => {
    const elections = electionsOf(
      run,
      officeSlug('state:GA', 'Judge of the Superior Court, Atlanta Judicial Circuit'),
    );
    const trackRows = (date: string) =>
      tracksOf(run, only(elections.filter((e) => e.election_date === date)).source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]);
    // The 2024 and 2026 calendars: 9 a.m. Monday to noon Friday, 4 to 8 March 2024 and 2 to 6 March
    // 2026.
    expect(trackRows('2024-05-21')).toEqual([
      ['nonpartisan', '2024-03-04', '2024-03-08', '12:00', 'Secretary of State'],
    ]);
    expect(trackRows('2026-05-19')).toEqual([
      ['nonpartisan', '2026-03-02', '2026-03-06', '12:00', 'Secretary of State'],
    ]);
    expect(trackRows('2024-06-18')).toEqual([]);
    expect(trackRows('2026-06-16')).toEqual([]);
    // A consolidated government's state court qualifies with the county's superintendent.
    const bibb = electionsOf(
      run,
      officeSlug(MACON_BIBB, 'Judge of the State Court of Bibb County'),
    );
    expect(
      tracksOf(run, only(bibb.filter((e) => e.election_date === '2026-05-19')).source_key).map(
        (t) => [t.track, t.opens_on, t.closes_on, t.where_to_file],
      ),
    ).toEqual([
      ['nonpartisan', '2026-03-02', '2026-03-06', 'Election superintendent of the county'],
    ]);
  });
});
