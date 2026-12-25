// South Dakota's courts family (D-950): its fragment checked alone and its court offices expanded in
// process over the captured county rows of Minnehaha (46099) and Pennington (46103) with the family's
// rules part. Every expected value is written by hand from data/templates/sd/courts.yaml, the
// sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { sdCourtsPart } from '@citizenrun/rules/states/sd/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'courts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sd');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'courts');

const STATE_KEY = 'state:SD';
const MINNEHAHA = 'census:175000';
const PENNINGTON = 'census:134547';

/** South Dakota's 66 counties by GEOID (the stage 1 county units of the state). */
const COUNTY_GEOIDS = [
  '46003', '46005', '46007', '46009', '46011', '46013', '46015', '46017', '46019', '46021',
  '46023', '46025', '46027', '46029', '46031', '46033', '46035', '46037', '46039', '46041',
  '46043', '46045', '46047', '46049', '46051', '46053', '46055', '46057', '46059', '46061',
  '46063', '46065', '46067', '46069', '46071', '46073', '46075', '46077', '46079', '46081',
  '46083', '46085', '46087', '46089', '46091', '46093', '46095', '46097', '46099', '46101',
  '46102', '46103', '46105', '46107', '46109', '46111', '46115', '46117', '46119', '46121',
  '46123', '46125', '46127', '46129', '46135', '46137',
]; // prettier-ignore

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'SD',
  holidays: (year) => ({ state: 'SD', year, holidays: federalHolidays(year) }),
  parts: [sdCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the party committee), which the courts part does not export: a stand-in part
 * gives them no contest and no track, so the merged fragment validates and expands with the part.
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
/** The merged template (every family's fragment) expanded with the registered module. */
let merged: PilotRun;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'SD',
    holidays: (year) => ({ state: 'SD', year, holidays: federalHolidays(year) }),
    parts: [sdCourtsPart, stubPart(fragment, PART_RULES)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'sd-courts-'));
  const templatePath = join(scratch, 'sd.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
  merged = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: sdRules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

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
      o.seats_up_next,
      o.term_years,
      o.partisan,
      o.district_key,
    ]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(title: string): string {
  return only(officesOf(run, STATE_KEY).filter((o) => o.title === title)).slug;
}

describe('South Dakota courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'SD' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'SD',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's other sections were stubbed: the fragment writes statewide entries and
    // county sets alone.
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

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));
    // Five Supreme Court seats and seven circuits.
    expect(entries).toHaveLength(12);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...sdCourtsPart.schedules, ...sdCourtsPart.trackSets])].sort(),
    );
  });

  it('every county is in one circuit and the circuits hold the judges of SDCL 16-6-1', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => s.id)).toEqual([
      'court-circuit-1',
      'court-circuit-2',
      'court-circuit-3',
      'court-circuit-4',
      'court-circuit-5',
      'court-circuit-6',
      'court-circuit-7',
    ]);
    const members = sets.flatMap((s) => s.counties);
    expect(members).toHaveLength(66);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    const circuits = fragment.template.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(circuits.map((e) => [e.key, e.seats.count?.value, e.district?.county_union])).toEqual([
      ['circuit-court-1', 6, 'court-circuit-1'],
      ['circuit-court-2', 14, 'court-circuit-2'],
      ['circuit-court-3', 6, 'court-circuit-3'],
      ['circuit-court-4', 4, 'court-circuit-4'],
      ['circuit-court-5', 4, 'court-circuit-5'],
      ['circuit-court-6', 4, 'court-circuit-6'],
      ['circuit-court-7', 8, 'court-circuit-7'],
    ]);
    // The Supreme Court: five seats, one per district, each voted on statewide (SDCL 16-1-2).
    const justices = fragment.template.statewide.filter(
      (e) => e.office_type === 'state-appellate-judge',
    );
    expect(justices.map((e) => [e.key, e.seats.count?.value, e.district])).toEqual([
      ['supreme-court-district-1', 1, null],
      ['supreme-court-district-2', 1, null],
      ['supreme-court-district-3', 1, null],
      ['supreme-court-district-4', 1, null],
      ['supreme-court-district-5', 1, null],
    ]);
    // Every judge stands on a nonpolitical ballot (S.D. Const. art. V, sec. 7).
    expect([...justices, ...circuits].every((e) => e.partisan?.value === false)).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // Window 2025-10-12 to 2029-11-15. The circuits are elected in 2022 and 2030, outside it; the
    // Fourth District's seat is voted on in 2028, the Second's, Third's and Fifth's in 2030 and 2032,
    // and the First District's year is not known.
    expect(view(STATE_KEY)).toEqual([
      [
        'South Dakota Circuit Court Judge, Second Circuit',
        'trial-judge',
        14,
        14,
        8,
        false,
        'county_union:SD:court-circuit-2',
      ],
      [
        'South Dakota Circuit Court Judge, Seventh Circuit',
        'trial-judge',
        8,
        8,
        8,
        false,
        'county_union:SD:court-circuit-7',
      ],
      [
        'South Dakota Supreme Court Justice, Fifth District (retention)',
        'state-appellate-judge',
        1,
        null,
        8,
        false,
        'tiger:state:46',
      ],
      [
        'South Dakota Supreme Court Justice, First District (retention)',
        'state-appellate-judge',
        1,
        null,
        8,
        false,
        'tiger:state:46',
      ],
      [
        'South Dakota Supreme Court Justice, Fourth District (retention)',
        'state-appellate-judge',
        1,
        // A retention question elects nobody outright and is no general (O-E), so the expansion
        // counts no seat up for it.
        null,
        8,
        false,
        'tiger:state:46',
      ],
      [
        'South Dakota Supreme Court Justice, Second District (retention)',
        'state-appellate-judge',
        1,
        null,
        8,
        false,
        'tiger:state:46',
      ],
      [
        'South Dakota Supreme Court Justice, Third District (retention)',
        'state-appellate-judge',
        1,
        null,
        8,
        false,
        'tiger:state:46',
      ],
    ]);
    // The county units carry no court office: the courts family writes no county entry.
    expect(view(MINNEHAHA)).toEqual([]);
    expect(view(PENNINGTON)).toEqual([]);
  });

  it('circuit courts sit on their county unions', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:'))
      .map((d) => [d.source_key, d.name, d.geometry_quality]);
    expect(unions).toEqual([
      ['county_union:SD:court-circuit-2', 'Second Judicial Circuit', 'exact'],
      ['county_union:SD:court-circuit-7', 'Seventh Judicial Circuit', 'exact'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The Fourth District's seat: retained in 2020, so voted on at the 2028 general (SDCL 16-1-2).
    const fourth = officeSlug('South Dakota Supreme Court Justice, Fourth District (retention)');
    expect(electionView(fourth)).toEqual([['2028-11-07', 'retention', null]]);
    // Its incumbent asks for the retention ballot by the first Tuesday in August, 1 August 2028.
    const retention = only(electionsOf(run, fourth));
    expect(
      tracksOf(run, retention.source_key).map((t) => [t.track, t.closes_on, t.where_to_file]),
    ).toEqual([['incumbent', '2028-08-01', 'the Secretary of State']]);
    // First District's retention year is not known; Second/Third retain in 2030, Fifth in 2032;
    // the circuits are next elected in 2030.
    expect(
      electionView(officeSlug('South Dakota Supreme Court Justice, First District (retention)')),
    ).toEqual([]);
    for (const title of [
      'South Dakota Supreme Court Justice, Second District (retention)',
      'South Dakota Supreme Court Justice, Third District (retention)',
    ]) {
      expect(electionView(officeSlug(title)), title).toEqual([['2030-11-05', 'retention', null]]);
    }
    expect(
      electionView(officeSlug('South Dakota Supreme Court Justice, Fifth District (retention)')),
    ).toEqual([['2032-11-02', 'retention', null]]);
    for (const title of [
      'South Dakota Circuit Court Judge, Second Circuit',
      'South Dakota Circuit Court Judge, Seventh Circuit',
    ]) {
      expect(electionView(officeSlug(title)), title).toEqual([
        ['2030-06-04', 'primary', null],
        ['2030-11-05', 'general', null],
      ]);
    }
  });

  it('a circuit judge files with the Secretary of State on the published 2022 date', () => {
    // The 2022 calendar: "March 29 Last day for Circuit Court Judges to file their petitions".
    const [petition] = rules.filingTracks({
      office: {
        state: 'SD',
        templateKey: 'circuit-court-2',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'state',
        countyGeoid: null,
        partisan: false,
        schedule: 'sd_court_circuit',
        trackSet: 'sd_court_circuit',
        staggerGroup: null,
        termYears: 8,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      },
      contest: { date: '2022-06-07', kind: 'primary', party: null },
    });
    expect([petition?.track, petition?.closesOn.value, petition?.whereToFile?.value]).toEqual([
      'nonpartisan',
      '2022-03-29',
      'the Secretary of State',
    ]);
  });
});

describe('South Dakota statute pass, court', () => {
  const SECOND_CIRCUIT = 'South Dakota Circuit Court Judge, Second Circuit';
  const SEVENTH_CIRCUIT = 'South Dakota Circuit Court Judge, Seventh Circuit';
  // SDCL 16-6-12 and 21-16-3, as every circuit entry of the fragment writes them.
  const FELONY = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'The circuit court has exclusive original jurisdiction to try and determine all cases of felony',
    source_url: 'https://sdlegislature.gov/api/Statutes/16-6-12.html',
  };
  const EVICTION = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'Any circuit court or magistrate court presided over by a magistrate judge has jurisdiction in any case of forcible entry and detainer, or of detainer only, of real property or an occupied structure within its county.',
    source_url: 'https://sdlegislature.gov/api/Statutes/21-16-3.html',
  };

  function mergedOffice(title: string) {
    return only(officesOf(merged, STATE_KEY).filter((o) => o.title === title));
  }

  it('trial courts sit on their county unions', async () => {
    // Minnehaha (46099) is in the Second Circuit and Pennington (46103) in the Seventh (SDCL
    // 16-5-1.2); each circuit's judges are one office on its union, with SDCL 16-6-1's count and
    // SDCL 16-6-3's term.
    const template = parseYaml(await readTemplateFile(TEMPLATE)) as {
      county_sets: { id: string; counties: string[] }[];
    };
    const setOf = (geoid: string) =>
      only(template.county_sets.filter((set) => set.counties.includes(geoid))).id;
    expect([setOf('46099'), setOf('46103')]).toEqual(['court-circuit-2', 'court-circuit-7']);
    expect(
      [mergedOffice(SECOND_CIRCUIT), mergedOffice(SEVENTH_CIRCUIT)].map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.partisan,
        o.district_key,
      ]),
    ).toEqual([
      [SECOND_CIRCUIT, 'trial-judge', 14, 8, false, 'county_union:SD:court-circuit-2'],
      [SEVENTH_CIRCUIT, 'trial-judge', 8, 8, false, 'county_union:SD:court-circuit-7'],
    ]);
    expect(
      merged.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:SD:court-'))
        .map((d) => [d.source_key, d.geometry_quality]),
    ).toEqual([
      ['county_union:SD:court-circuit-2', 'exact'],
      ['county_union:SD:court-circuit-7', 'exact'],
    ]);
  });

  it('statute powers carry their quotes', () => {
    // The circuit's statute powers replace trial-judge's defaults (bail-and-sentencing 3,
    // housing-court 2): the eviction power is shared with the magistrate courts, so it stays 2.
    for (const title of [SECOND_CIRCUIT, SEVENTH_CIRCUIT]) {
      const office = mergedOffice(title);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => ({
            power_id: p.power_id,
            relevance: p.relevance,
            quote: p.quote,
            source_url: p.source_url,
          })),
        title,
      ).toEqual([FELONY, EVICTION]);
    }
    // A Supreme Court seat carries criminal appellate jurisdiction under SDCL § 23A-32-2.
    const justice = mergedOffice('South Dakota Supreme Court Justice, Fourth District (retention)');
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === justice.slug)
        .map((p) => [p.power_id, p.relevance]),
    ).toEqual([['bail-and-sentencing', 2]]);
  });

  it('retention contests are retention on the merged template', () => {
    // The Fourth District's seat, retained in 2020, is a yes-or-no question at the 2028 general
    // (SDCL 16-1-2), with the incumbent's request by 1 August 2028 (ARSD 5:02:06:03.02).
    const justice = mergedOffice('South Dakota Supreme Court Justice, Fourth District (retention)');
    const election = only(electionsOf(merged, justice.slug));
    expect([election.election_date, election.kind, election.party]).toEqual([
      '2028-11-07',
      'retention',
      null,
    ]);
    expect(tracksOf(merged, election.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['incumbent', '2028-08-01'],
    ]);
  });

  it('no court entry carries a term start or a retention threshold', () => {
    // SDCL 3-1-2's first Monday of January and the Secretary of State's canvasses ("whose term
    // expires January 1") disagree on the day a judge's term begins, so neither is written (D-944),
    // and no section read states the yes share that retains a justice.
    const courts = fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type));
    expect(courts.map((e) => [e.key, e.term_start, e.retention])).toEqual(
      courts.map((e) => [e.key, null, null]),
    );
  });
});
