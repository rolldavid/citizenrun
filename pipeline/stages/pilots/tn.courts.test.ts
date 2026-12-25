// Tennessee's courts family (D-950): its fragment checked alone, the appellate courts' retention, its
// judicial districts with the district attorneys general and public defenders elected on them, and
// its offices expanded over the captured county rows of Shelby (47157) and Pickett (47137) and the
// state's own row with the family's part (and the counties part, whose county primary those district
// officers file on). Every expected value is written by hand from data/templates/tn/courts.yaml, the
// Shelby County Election Commission calendars the part cites, the constitution, the courts' own
// pages, the Comptroller of the Treasury's judicial district map, Tenn. Code Ann. 16-2-506 and the
// counties part's rules.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import { tnCountiesPart } from '@citizenrun/rules/states/tn/counties';
import { tnCourtsPart } from '@citizenrun/rules/states/tn/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

// The window runs from 400 days before (1 January 2022) to 1,095 days after (4 February 2026), so
// it holds the 2022 elections, and no year before 2022, which the counties part does not serve.
const TODAY = '2023-02-05';
const NOW = new Date('2023-02-05T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'courts');

const SHELBY = 'census:175697';
const PICKETT = 'census:175693';

const HOLIDAYS = (year: number) => ({ state: 'TN', year, holidays: federalHolidays(year) });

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

/**
 * The courts part with the counties part: the district attorneys general of the districts whose
 * election years a published list shows file on the county primary (`tn_county_partisan`).
 */
const MODULE: StateRules = composeStateRules({
  state: 'TN',
  holidays: HOLIDAYS,
  parts: [tnCourtsPart, tnCountiesPart],
});

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'TN',
    holidays: HOLIDAYS,
    parts: [tnCourtsPart, tnCountiesPart, stubPart(fragment, MODULE)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'tn-courts-'));
  const templatePath = join(scratch, 'tn.yaml');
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

/** The fragment's statewide entries on a judicial district: the district attorneys and defenders. */
function districtEntries(): readonly OfficeEntry[] {
  return fragment.template.statewide.filter((e) => e.district !== null);
}

/** The district attorneys general and public defenders expanded on the state, by title. */
const districtOffices = () =>
  officesOf(run, 'state:TN')
    .filter((o) => o.district_key.startsWith('county_union:'))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function courtEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
}

const courtOffices = (unit: string) =>
  officesOf(run, unit)
    .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

describe('Tennessee courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'TN' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'TN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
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

  it('ids carry the family prefix and each is named by the fragment', () => {
    const courts = courtEntries();
    expect(courts.map((e) => e.key)).toEqual([
      'shelby-circuit-court-judge',
      'shelby-chancellor',
      'shelby-probate-court-judge',
      'shelby-criminal-court-judge',
      'shelby-general-sessions-civil-judge',
      'shelby-general-sessions-criminal-judge',
      'shelby-environmental-court-judge',
      'shelby-juvenile-court-judge',
      'supreme-court-justice',
      'court-of-appeals-judge',
      'court-of-criminal-appeals-judge',
    ]);
    for (const entry of courts) {
      expect(tnCourtsPart.schedules).toContain(entry.schedule);
      expect(tnCourtsPart.trackSets).toContain(entry.track_set);
    }
    const named = [...courts, ...districtEntries()];
    for (const id of [...tnCourtsPart.schedules, ...tnCourtsPart.trackSets]) {
      expect(id.startsWith('tn_court_')).toBe(true);
      expect(named.some((e) => e.schedule === id || e.track_set === id)).toBe(true);
    }
    // The 2022 ballot lists 40 judgeships of Shelby County's courts (9 + 3 + 2 + 10 + 6 + 8 + 1 + 1);
    // 2024 Pub. Ch. 977 eliminated one circuit and one criminal division: 8 + 3 + 2 + 9 + 6 + 8 + 1 + 1.
    const shelby = courts.filter((e) => e.key.startsWith('shelby-'));
    expect(shelby.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(38);
    // The appellate courts: five justices (art. VI, sec. 2), twelve judges of each intermediate court
    // (the courts' own pages).
    expect(
      courts
        .filter((e) => e.office_type === 'state-appellate-judge')
        .map((e) => [e.key, e.seats.count?.value, e.term_years?.value, e.schedule, e.roster_url]),
    ).toEqual([
      [
        'supreme-court-justice',
        5,
        8,
        'tn_court_retention',
        'https://tncourts.gov/courts/supreme-court',
      ],
      [
        'court-of-appeals-judge',
        12,
        8,
        'tn_court_retention',
        'https://tncourts.gov/courts/court-appeals',
      ],
      [
        'court-of-criminal-appeals-judge',
        12,
        8,
        'tn_court_retention',
        'https://tncourts.gov/courts/court-criminal-appeals',
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(courtOffices(SHELBY)).toEqual([
      ['Shelby County Chancery Court Chancellor', 'trial-judge', 3, 8, null, 'tiger:county:47157'],
      ['Shelby County Circuit Court Judge', 'trial-judge', 8, 8, null, 'tiger:county:47157'],
      ['Shelby County Criminal Court Judge', 'trial-judge', 9, 8, null, 'tiger:county:47157'],
      ['Shelby County Environmental Court Judge', 'trial-judge', 1, 8, null, 'tiger:county:47157'],
      [
        'Shelby County General Sessions Civil Court Judge',
        'trial-judge',
        6,
        8,
        null,
        'tiger:county:47157',
      ],
      [
        'Shelby County General Sessions Criminal Court Judge',
        'trial-judge',
        8,
        8,
        null,
        'tiger:county:47157',
      ],
      ['Shelby County Juvenile Court Judge', 'trial-judge', 1, 8, null, 'tiger:county:47157'],
      ['Shelby County Probate Court Judge', 'trial-judge', 2, 8, null, 'tiger:county:47157'],
    ]);
    // Pickett County: no court of this fragment names it.
    expect(courtOffices(PICKETT)).toEqual([]);
    // The appellate courts, on the state's district, on a ballot without party designation
    // (Tenn. Code Ann. 17-4-106(b)(1)).
    expect(courtOffices('state:TN')).toEqual([
      [
        'Judge of the Tennessee Court of Appeals',
        'state-appellate-judge',
        12,
        8,
        false,
        'tiger:state:47',
      ],
      [
        'Judge of the Tennessee Court of Criminal Appeals',
        'state-appellate-judge',
        12,
        8,
        false,
        'tiger:state:47',
      ],
      [
        'Justice of the Tennessee Supreme Court',
        'state-appellate-judge',
        5,
        8,
        false,
        'tiger:state:47',
      ],
    ]);
    // The district attorneys general of the two districts the capture holds a county of: District 30
    // (Shelby County) and District 13 (Pickett County, its other six counties not captured). The 4th
    // district's public defender stands on a district the capture does not reach.
    expect(districtOffices()).toEqual([
      [
        'District Attorney General, Judicial District 13',
        'district-attorney',
        1,
        8,
        true,
        'county_union:TN:court-judicial-district-13',
      ],
      [
        'District Attorney General, Judicial District 30',
        'district-attorney',
        1,
        8,
        true,
        'county_union:TN:court-judicial-district-30',
      ],
    ]);
  });

  it('district attorneys general and public defenders stand on the judicial districts', () => {
    const entries = districtEntries();
    expect(entries.map((e) => [e.key, e.office_type, e.district?.county_union])).toEqual([
      ...Array.from({ length: 32 }, (_, i) => [
        `district-attorney-general-${String(i + 1)}`,
        'district-attorney',
        `court-judicial-district-${String(i + 1)}`,
      ]),
      ['district-public-defender-4', 'county-row-other', 'court-judicial-district-4'],
    ]);
    // Every district attorney general: one, for eight years (art. VI, sec. 5), on a partisan ballot.
    for (const entry of entries.filter((e) => e.office_type === 'district-attorney')) {
      expect(
        [
          entry.seats.count?.value,
          entry.body_size?.value,
          entry.term_years?.value,
          entry.term_years?.citation,
          entry.partisan?.value,
          entry.track_set,
          entry.wikidata_position,
          entry.roster_url,
        ],
        entry.key,
      ).toEqual([1, 1, 8, 'Tenn. Const. art. VI, sec. 5', true, 'tn_county_partisan', null, null]);
    }
    // Jefferson County's (4th district) and Shelby County's (30th) 2022 lists show the year of an
    // election, and Tenn. Code Ann. 16-2-506(31)(B)(i) and (32)(B)(i) the first election of the 31st
    // (the regular August election in 1990) and the 32nd (2022), each for a full eight-year term:
    // those four are elected in those years and every eighth year after on the county primary and
    // August election; every other district's years are not known yet.
    const scheduled = entries.filter((e) => e.schedule !== 'tn_court_unscheduled');
    const every8 = (first: number) => [{ group: 'A', seats: 1, every: 8, first }];
    expect(scheduled.map((e) => [e.key, e.schedule, e.stagger])).toEqual([
      ['district-attorney-general-4', 'tn_county_partisan', every8(2022)],
      ['district-attorney-general-30', 'tn_county_partisan', every8(2022)],
      ['district-attorney-general-31', 'tn_county_partisan', every8(1990)],
      ['district-attorney-general-32', 'tn_county_partisan', every8(2022)],
    ]);
    // The public defender: the 4th district's, on Jefferson County's 2022 list; its term and its
    // next election are not known yet.
    const defender = only(entries.filter((e) => e.office_type === 'county-row-other'));
    expect([
      defender.title,
      defender.term_years,
      defender.schedule,
      defender.stagger,
      defender.seats.count?.source_url,
      defender.seats.count?.quote,
    ]).toEqual([
      'District Public Defender, Judicial District 4',
      null,
      'tn_court_unscheduled',
      [],
      'https://jeffersoncountytn.gov/wp-content/uploads/2021/04/2022-Election-Deadline-Schedule.pdf',
      'Public Defender 4th Judicial District',
    ]);
  });

  it('judicial districts are the county unions of the Comptroller map', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 32 }, (_, i) => `court-judicial-district-${String(i + 1)}`),
    );
    const byId = new Map(sets.map((s) => [s.id, s]));
    // Hand-copied from the map: District 1 (Carter, Johnson, Unicoi, and Washington), District 13
    // (Clay, Cumberland, DeKalb, Overton, Pickett, Putnam, and White), District 21 (Williamson),
    // District 30 (Shelby), District 32 (Hickman, Lewis, and Perry).
    expect(byId.get('court-judicial-district-1')?.counties).toEqual([
      '47019',
      '47091',
      '47171',
      '47179',
    ]);
    expect(byId.get('court-judicial-district-13')?.counties).toEqual([
      '47027',
      '47035',
      '47041',
      '47133',
      '47137',
      '47141',
      '47185',
    ]);
    expect(byId.get('court-judicial-district-21')?.counties).toEqual(['47187']);
    expect(byId.get('court-judicial-district-30')?.counties).toEqual(['47157']);
    expect(byId.get('court-judicial-district-32')?.counties).toEqual(['47081', '47101', '47135']);
    expect(byId.get('court-judicial-district-32')?.quote).toBe(
      'District 32 (Hickman, Lewis, and Perry)',
    );
    // Each of Tennessee's 95 counties (GEOIDs 47001 to 47189, odd) lies in exactly one district.
    const members = sets.flatMap((s) => s.counties).sort();
    expect(members).toEqual(
      Array.from({ length: 95 }, (_, i) => `47${String(2 * i + 1).padStart(3, '0')}`),
    );
    // Expansion makes a union district for each district an office stands on whose counties the
    // capture holds, from those counties only.
    expect(
      run.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:'))
        .map((d) => [d.source_key, d.jurisdiction_key, d.name, d.geometry_quality]),
    ).toEqual([
      ['county_union:TN:court-judicial-district-13', 'state:TN', 'Judicial District 13', 'exact'],
      ['county_union:TN:court-judicial-district-30', 'state:TN', 'Judicial District 30', 'exact'],
    ]);
  });

  it('appellate judges stand for retention', () => {
    // The retention questions of the three courts on the August 4, 2022 ballot, a yes-or-no vote
    // (O-E); the next, in 2030, falls after the window.
    for (const title of [
      'Justice of the Tennessee Supreme Court',
      'Judge of the Tennessee Court of Appeals',
      'Judge of the Tennessee Court of Criminal Appeals',
    ]) {
      const slug = officeSlug('state:TN', title);
      const elections = electionsOf(run, slug);
      expect(
        elections.map((e) => [e.election_date, e.kind, e.party]),
        title,
      ).toEqual([
        ['2022-08-04', 'retention', null],
        ['2030-08-01', 'retention', null],
      ]);
      // No filing track.
      for (const election of elections) {
        expect(tracksOf(run, election.source_key), title).toEqual([]);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The 2022 county general election on Thursday 4 August, the only contest a read calendar gives.
    for (const title of [
      'Shelby County Circuit Court Judge',
      'Shelby County General Sessions Criminal Court Judge',
      'Shelby County Juvenile Court Judge',
    ]) {
      const slug = officeSlug(SHELBY, title);
      expect(
        electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]),
        title,
      ).toEqual([['2022-08-04', 'general', null]]);
    }
  });

  it('district attorneys general are elected in the years the lists show', () => {
    const datesOf = (title: string) =>
      electionsOf(run, officeSlug('state:TN', title)).map((e) => [
        e.election_date,
        e.kind,
        e.party,
      ]);
    // District 30 (Shelby County): on both parties' May 3, 2022 primaries and the August 4 election,
    // as Shelby County's lists show; the next in 2030, after the window.
    expect(datesOf('District Attorney General, Judicial District 30')).toEqual([
      ['2022-05-03', 'primary', 'democratic'],
      ['2022-05-03', 'primary', 'republican'],
      ['2022-08-04', 'general', null],
      ['2030-05-07', 'primary', 'democratic'],
      ['2030-05-07', 'primary', 'republican'],
      ['2030-08-01', 'general', null],
    ]);
    // District 13: no list read shows its election, so none.
    expect(datesOf('District Attorney General, Judicial District 13')).toEqual([]);
    // The county primary's qualifying deadline: noon on the third Thursday in February.
    const primary = electionsOf(
      run,
      officeSlug('state:TN', 'District Attorney General, Judicial District 30'),
    ).find((e) => e.kind === 'primary' && e.party === 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2022-02-17', '12:00']]);
  });

  it('a Shelby County judge qualifies on the published 2022 dates', () => {
    const slug = officeSlug(SHELBY, 'Shelby County Circuit Court Judge');
    const general = only(electionsOf(run, slug));
    expect(
      tracksOf(run, general.source_key).map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([
      ['independent', '2022-02-07', '2022-04-07', '12:00', 'the county election commission'],
    ]);
  });
});

describe('Tennessee statute pass, court', () => {
  // The merged template (data/templates/tn/) with the registered module, over the family's capture.
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'tn'));
    template = StateTemplateSchema.parse(parseYaml(text));
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'tn'),
      rules: tnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  const CODE = 'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76';
  const CONSTITUTION =
    'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf';
  const RELEASE = 'Tennessee Code Annotated release 76 (2021)';
  const SENTENCES = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote: 'sentences in felony and misdemeanor cases shall be imposed by the court.',
    source_url: `${CODE}/gov.tn.tca.title.40.html`,
  };
  const CIRCUIT_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'The action for the recovery of the possession of land, given in this chapter, may also be originally instituted in the circuit court',
    source_url: `${CODE}/gov.tn.tca.title.29.html`,
  };
  const SESSIONS_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'All cases of forcible entry and detainer, forcible detainer, and unlawful detainer, may be tried before any one (1) judge of the court of general sessions of the county in which the acts are committed, who shall decide the particular case, and all questions of law and fact arising.',
    source_url: `${CODE}/gov.tn.tca.title.29.html`,
  };
  const PROSECUTES = {
    power_id: 'charging-decisions',
    relevance: 3,
    quote:
      'Each district attorney general: Shall prosecute in the courts of the district all violations of the state criminal statutes and perform all prosecutorial functions attendant thereto',
    source_url: `${CODE}/gov.tn.tca.title.08.html`,
  };

  function mergedCourtEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
  }

  function mergedOffice(unit: string, title: string) {
    return only(officesOf(merged, unit).filter((o) => o.title === title));
  }

  function powersOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  it('statute powers carry their quotes', () => {
    // Tenn. Code Ann. 40-35-203(a): the court imposes sentences in felony and misdemeanor cases;
    // 29-18-108: an eviction may also be brought in the circuit court; 29-18-107: before a judge of
    // the court of general sessions, which shares it with the circuit court (relevance 2).
    expect(powersOf(SHELBY, 'Shelby County Circuit Court Judge')).toEqual([
      SENTENCES,
      CIRCUIT_EVICTIONS,
    ]);
    expect(powersOf(SHELBY, 'Shelby County Criminal Court Judge')).toEqual([SENTENCES]);
    expect(powersOf(SHELBY, 'Shelby County General Sessions Civil Court Judge')).toEqual([
      SESSIONS_EVICTIONS,
    ]);
    // 40-1-109: misdemeanors only, and only on the defendant's waiver: one of several courts.
    const sessions = powersOf(SHELBY, 'Shelby County General Sessions Criminal Court Judge');
    expect(sessions.map((p) => [p.power_id, p.relevance, p.source_url])).toEqual([
      ['bail-and-sentencing', 2, `${CODE}/gov.tn.tca.title.40.html`],
    ]);
    expect(sessions[0]?.quote).toContain(
      'may inflict punishment within the limits provided by law',
    );
    // 8-7-103(1): the district attorney general prosecutes every violation in the district.
    expect(powersOf('state:TN', 'District Attorney General, Judicial District 13')).toEqual([
      PROSECUTES,
    ]);
    expect(powersOf('state:TN', 'District Attorney General, Judicial District 30')).toEqual([
      PROSECUTES,
    ]);
    const attorneys = template.statewide.filter((e) => e.office_type === 'district-attorney');
    expect(attorneys).toHaveLength(32);
    for (const entry of attorneys) {
      expect(
        entry.powers.map((p) => [p.power, p.relevance, p.citation]),
        entry.key,
      ).toEqual([['charging-decisions', 3, `Tenn. Code Ann. 8-7-103(1), ${RELEASE}`]]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Shelby County's chancery, probate, and environmental courts each carry their cited statutory
    // jurisdiction in place of unquoted trial-judge defaults.
    expect(powersOf(SHELBY, 'Shelby County Chancery Court Chancellor')).toEqual([
      {
        power_id: 'housing-court',
        relevance: 2,
        quote:
          'The chancery court has concurrent jurisdiction, with the circuit court, of all civil causes of action, triable in the circuit court, except for unliquidated damages for injuries to person or character, and except for unliquidated damages for injuries to property not resulting from a breach of oral or written contract;',
        source_url: `${CODE}/gov.tn.tca.title.16.html`,
      },
    ]);
    expect(powersOf(SHELBY, 'Shelby County Probate Court Judge')).toEqual([
      {
        power_id: 'public-fund-investment',
        relevance: 1,
        quote:
          'all jurisdiction relating to the probate of wills and the administration of estates of every nature, including the estates of decedents and of wards under guardianships or conservatorships',
        source_url: `${CODE}/gov.tn.tca.title.16.html`,
      },
    ]);
    expect(powersOf(SHELBY, 'Shelby County Environmental Court Judge')).toEqual([
      {
        power_id: 'bail-and-sentencing',
        relevance: 2,
        quote:
          'The court of general sessions is vested with all of the jurisdiction and shall exercise the authority formerly conferred by law upon justices of the peace in civil and criminal cases, suits and actions.',
        source_url: `${CODE}/gov.tn.tca.title.16.html`,
      },
      {
        power_id: 'housing-court',
        relevance: 2,
        quote:
          'All cases of forcible entry and detainer, forcible detainer, and unlawful detainer, may be tried before any one (1) judge of the court of general sessions of the county in which the acts are committed, who shall decide the particular case, and all questions of law and fact arising.',
        source_url: `${CODE}/gov.tn.tca.title.29.html`,
      },
    ]);
    // The juvenile court carries quoted delinquency jurisdiction under Tenn. Code Ann. § 37-1-103.
    expect(powersOf(SHELBY, 'Shelby County Juvenile Court Judge')).toEqual([
      {
        power_id: 'bail-and-sentencing',
        relevance: 2,
        quote:
          'The juvenile court has exclusive original jurisdiction of the following proceedings, which are governed by this part: Proceedings in which a child is alleged to be delinquent, unruly or dependent and neglected, or to have committed a juvenile traffic offense as defined in § 37-1-146;',
        source_url: `${CODE}/gov.tn.tca.title.37.html`,
      },
    ]);
    // The civil Court of Appeals carries quoted assessment-appeals review under § 16-4-108; the
    // Supreme Court and Court of Criminal Appeals carry quoted bail-and-sentencing powers under
    // §§ 16-3-203 and 16-5-108.
    expect(powersOf('state:TN', 'Judge of the Tennessee Court of Appeals')).toEqual([
      {
        power_id: 'assessment-appeals',
        relevance: 2,
        quote:
          "The jurisdiction of the court of appeals is appellate only, and extends to all civil cases except workers' compensation cases and appeals pursuant to § 37-10-304(g).",
        source_url: `${CODE}/gov.tn.tca.title.16.html`,
      },
    ]);
    for (const title of [
      'Justice of the Tennessee Supreme Court',
      'Judge of the Tennessee Court of Criminal Appeals',
    ]) {
      expect(
        powersOf('state:TN', title).map((p) => [p.power_id, p.relevance, p.quote !== null]),
        title,
      ).toEqual([['bail-and-sentencing', 2, true]]);
    }
  });

  it('trial courts sit on their county unions', () => {
    // Pickett County lies in the 13th judicial district ("District 13 (Clay, Cumberland, DeKalb,
    // Overton, Pickett, Putnam, and White)"). Of the courts family, its district attorney general
    // stands on the district's union; the district's circuit, chancery and criminal judges are not
    // written, because Tenn. Code Ann. 16-2-506 gives a district's trial judges without saying which
    // court each sits on (16-2-512 leaves that to a designation outside the code).
    const set = template.county_sets.find((s) => s.id === 'court-judicial-district-13');
    expect(set?.counties).toContain('47137');
    const attorney = mergedOffice('state:TN', 'District Attorney General, Judicial District 13');
    expect([
      attorney.office_type_id,
      attorney.seats,
      attorney.term_years,
      attorney.partisan,
      attorney.district_key,
    ]).toEqual(['district-attorney', 1, 8, true, 'county_union:TN:court-judicial-district-13']);
    expect(
      merged.expand.districts.some(
        (d) => d.source_key === 'county_union:TN:court-judicial-district-13',
      ),
    ).toBe(true);
    // No trial judge stands on a judicial district's union, and none on Pickett County itself.
    expect(
      officesOf(merged, 'state:TN').filter(
        (o) => o.office_type_id === 'trial-judge' && o.district_key.startsWith('county_union:'),
      ),
    ).toEqual([]);
    expect(
      officesOf(merged, PICKETT).filter((o) =>
        FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id),
      ),
    ).toEqual([]);
  });

  it('courts of one county are county offices', () => {
    // Shelby County is the 30th judicial district alone; its courts are offices of the county, on
    // the county's own district, with the judgeships its election commission's list and 2024 Pub.
    // Ch. 977 give.
    const shelby = officesOf(merged, SHELBY)
      .filter((o) => o.office_type_id === 'trial-judge')
      .map((o) => [o.title, o.seats, o.term_years, o.district_key])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(shelby).toEqual([
      ['Shelby County Chancery Court Chancellor', 3, 8, 'tiger:county:47157'],
      ['Shelby County Circuit Court Judge', 8, 8, 'tiger:county:47157'],
      ['Shelby County Criminal Court Judge', 9, 8, 'tiger:county:47157'],
      ['Shelby County Environmental Court Judge', 1, 8, 'tiger:county:47157'],
      ['Shelby County General Sessions Civil Court Judge', 6, 8, 'tiger:county:47157'],
      ['Shelby County General Sessions Criminal Court Judge', 8, 8, 'tiger:county:47157'],
      ['Shelby County Juvenile Court Judge', 1, 8, 'tiger:county:47157'],
      ['Shelby County Probate Court Judge', 2, 8, 'tiger:county:47157'],
    ]);
    // The probate and environmental courts now carry art. VI, sec. 4's qualifications.
    for (const key of ['shelby-probate-court-judge', 'shelby-environmental-court-judge']) {
      const entry = only(mergedCourtEntries().filter((e) => e.key === key));
      expect(
        entry.eligibility.map((e) => [e.kind, e.value, e.citation, e.source_url]),
        key,
      ).toEqual([
        ['min_age', '30', 'Tenn. Const. art. VI, sec. 4', CONSTITUTION],
        [
          'residency',
          'resident of Tennessee for 5 years and of the circuit or district for 1 year',
          'Tenn. Const. art. VI, sec. 4',
          CONSTITUTION,
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Art. VII, sec. 5: judicial and other civil officers are elected on the first Thursday in
    // August, and each term "shall be computed from the first day of September next succeeding his
    // election": every court entry and every district attorney general.
    const entries = [
      ...mergedCourtEntries(),
      ...template.statewide.filter((e) => e.office_type === 'district-attorney'),
    ];
    expect(entries).toHaveLength(11 + 32);
    for (const entry of entries) {
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 9,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect([entry.term_start?.citation, entry.term_start?.source_url], entry.key).toEqual([
        'Tenn. Const. art. VII, sec. 5',
        CONSTITUTION,
      ]);
      expect(entry.term_start?.quote, entry.key).toContain(
        'shall be computed from the first day of September next succeeding his election',
      );
    }
    // The 4th district's public defender has no term read, so no start either.
    const defender = only(template.statewide.filter((e) => e.key === 'district-public-defender-4'));
    expect(defender.term_start).toBeNull();
  });

  it('appellate judges are retained by a majority, on a ballot without a party', () => {
    // Tenn. Code Ann. 17-4-106(c)(1): retained when a majority of those voting vote to retain;
    // (b)(1): the name is submitted without party designation. The 2022 question in the window is a
    // retention contest.
    for (const entry of mergedCourtEntries().filter(
      (e) => e.office_type === 'state-appellate-judge',
    )) {
      expect(
        [
          entry.retention?.threshold_pct.value,
          entry.retention?.comparison,
          entry.retention?.threshold_pct.citation,
          entry.partisan?.value,
          entry.partisan?.citation,
        ],
        entry.key,
      ).toEqual([
        50,
        'more_than',
        `Tenn. Code Ann. 17-4-106(c)(1), ${RELEASE}`,
        false,
        `Tenn. Code Ann. 17-4-106(b)(1), ${RELEASE}`,
      ]);
    }
    const justice = mergedOffice('state:TN', 'Justice of the Tennessee Supreme Court');
    expect(
      electionsOf(merged, justice.slug).map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([
      ['2022-08-04', 'retention', null],
      ['2030-08-01', 'retention', null],
    ]);
  });
});
