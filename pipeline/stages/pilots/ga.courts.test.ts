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
import { gaRules } from '@citizenrun/rules/states/ga';
import { gaCourtsPart } from '@citizenrun/rules/states/ga/courts';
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
    // Table 5's state court judges of the 22 circuits whose state courts are written, updated for
    // 2026 acts adding an eighth judge in Gwinnett (HB 1057) and a third in Muscogee (HB 1258).
    expect(stateCourts.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(80);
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
    // The Workload Assessment's Table 1 gives 227 superior court judgeships statewide; O.C.G.A.
    // § 15-6-2 as the 2025 acts amended it gives three more (Alapaha 3, Augusta 6, Douglas 4), and
    // the statute's counts are the template's.
    const superior = familyEntries().filter((e) => e.key.startsWith('superior-court-judge-'));
    expect(superior).toHaveLength(51);
    expect(superior.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(230);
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
      // The Constitution's four-year term of a district attorney (Art. VI, Sec. VIII, Para. I(a)).
      [
        'District Attorney, Alapaha Judicial Circuit',
        'district-attorney',
        1,
        4,
        true,
        'county_union:GA:court-alapaha-circuit',
      ],
      [
        'District Attorney, Atlanta Judicial Circuit',
        'district-attorney',
        1,
        4,
        true,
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
        3,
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
      ['Chief Magistrate of Fulton County', 'trial-judge', 1, 4, false, 'tiger:county:13121'],
      [
        'Judge of the Probate Court of Fulton County',
        'trial-judge',
        1,
        4,
        false,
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
      ['Chief Magistrate of Bibb County', 'trial-judge', 1, 4, false, 'tiger:place:1349008'],
      [
        'Judge of the Probate Court of Bibb County',
        'trial-judge',
        1,
        4,
        false,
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
      ['Chief Magistrate of Atkinson County', 'trial-judge', 1, 4, false, 'tiger:county:13003'],
      [
        'Judge of the Probate Court of Atkinson County',
        'trial-judge',
        1,
        4,
        false,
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
    // Probate judges become nonpartisan under 2026 HR 251 effective 2027 (next primary: May 2028;
    // the test window ends 31 May 2028 so the 20 June runoff is outside it).
    expect(datesOf('state:GA', 'District Attorney, Atlanta Judicial Circuit')).toEqual([]);
    expect(datesOf(FULTON, 'Judge of the Probate Court of Fulton County')).toEqual([
      ['2028-05-23', 'general', null],
    ]);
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

describe('Georgia statute pass, court', () => {
  // The merged template (data/templates/ga/) with the registered module, over the family's capture
  // of Fulton (the Atlanta circuit), Atkinson (the Alapaha circuit), Macon-Bibb and the state.
  const TEMPLATE_DIR = join(repoRoot(), 'data', 'templates', 'ga');
  const LIBRARY =
    'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library';
  const CONSTITUTION = `${LIBRARY}/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0`;
  const TITLE_15 = `${LIBRARY}/t15-ch1-11a-(v13)-pdf.pdf`;
  const STATE = 'state:GA';
  const SUPERIOR_FELONIES = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'The superior courts shall have jurisdiction in all cases, except as otherwise provided in this Constitution. They shall have exclusive jurisdiction over trials in felony cases, except in the case of juvenile offenders as provided by law; in cases respecting title to land; in divorce cases; and in equity cases.',
    source_url: CONSTITUTION,
  };
  const SUPREME_DEATH_CASES = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'Unless otherwise provided by law, the Supreme Court shall have appellate jurisdiction of the following classes of cases: (1) Cases involving title to land; (2) All equity cases; (3) All cases involving wills; (4) All habeas corpus cases; (5) All cases involving extraordinary remedies; (6) All divorce and alimony cases; (7) All cases certified to it by the Court of Appeals; and (8) All cases in which a sentence of death was imposed or could be imposed.',
    source_url: CONSTITUTION,
  };
  const STATE_COURT_MISDEMEANORS = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      '(a) Each state court shall have jurisdiction, within the territorial limits of the county or counties for which it was created and concurrent with the superior courts, over the following matters: (1) The trial of criminal cases below the grade of felony;',
    source_url: TITLE_15,
  };
  const PROBATE_TRAFFIC = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'the probate courts shall have the power to carry out the following duties as assigned by specific laws: (1) Perform county governmental administration duties; (2) Fill vacancies in public offices by appointment; (3) Administer oaths to public officers; (4) Accept, file, approve, and record bonds of public officers; (5) Register and permit certain enterprises; (6) Issue marriage licenses; (7) Hear traffic cases; (8) Hear cases of violations of game and fish laws; (9) Hold criminal commitment hearings;',
    source_url: TITLE_15,
  };
  const MAGISTRATE_BAIL = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      '(9) The granting of bail in all cases where the granting of bail is not exclusively committed to some other court or officer;',
    source_url: TITLE_15,
  };
  const MAGISTRATE_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      '(6) The issuance of summons, trial of issues, and issuance of writs and judgments in dispossessory proceedings and distress warrant proceedings as provided in Articles 3 and 4 of Chapter 7 of Title 44;',
    source_url: TITLE_15,
  };
  const PROSECUTION = {
    power_id: 'charging-decisions',
    relevance: 3,
    quote:
      'It shall be the duty of the district attorney to represent the state in all criminal cases in the superior court of such district attorney’s circuit and in all cases appealed from the superior court and the juvenile courts of that circuit to the Supreme Court and the Court of Appeals and to perform such other duties as shall be required by law.',
    source_url: CONSTITUTION,
  };
  const JANUARY_1_AFTER = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(TEMPLATE_DIR)));
    merged = await runPilotExpansion({
      templatePath: TEMPLATE_DIR,
      rules: gaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function office(jurisdictionKey: string, title: string) {
    return only(officesOf(merged, jurisdictionKey).filter((o) => o.title === title));
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  /** This family's entries of the merged template: the counties family's solicitors-general aside. */
  function courtEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(template)
      .map(({ entry }) => entry)
      .filter(
        (e) =>
          FAMILY_OFFICE_TYPES.courts.includes(e.office_type) ||
          e.key.startsWith('district-attorney-'),
      );
  }

  function entry(key: string): OfficeEntry {
    return only(courtEntries().filter((e) => e.key === key));
  }

  it('statute powers carry their quotes', () => {
    // Ga. Const. Art. VI, Sec. IV, Para. I: felony trials belong to the superior courts alone.
    for (const title of [
      'Judge of the Superior Court, Alapaha Judicial Circuit',
      'Judge of the Superior Court, Atlanta Judicial Circuit',
    ]) {
      expect(powersOf(STATE, title), title).toEqual([SUPERIOR_FELONIES]);
    }
    // Art. VI, Sec. VI, Para. III(8): the Supreme Court reviews every death sentence.
    expect(powersOf(STATE, 'Justice of the Supreme Court of Georgia')).toEqual([
      SUPREME_DEATH_CASES,
    ]);
    // Art. VI, Sec. VIII, Para. I(d): the district attorney represents the state in every criminal
    // case of the circuit's superior court.
    expect(powersOf(STATE, 'District Attorney, Atlanta Judicial Circuit')).toEqual([PROSECUTION]);
    // O.C.G.A. § 15-7-4(a)(1): misdemeanours, concurrently with the superior court.
    expect(powersOf(FULTON, 'Judge of the State Court of Fulton County')).toEqual([
      STATE_COURT_MISDEMEANORS,
    ]);
    expect(powersOf(MACON_BIBB, 'Judge of the State Court of Bibb County')).toEqual([
      STATE_COURT_MISDEMEANORS,
    ]);
    // § 15-9-30(b): traffic, game and fish cases and commitment hearings where a law assigns them.
    expect(powersOf(ATKINSON, 'Judge of the Probate Court of Atkinson County')).toEqual([
      PROBATE_TRAFFIC,
    ]);
    // § 15-10-2(a)(9) and (6): bail not committed to another court, and dispossessory proceedings.
    for (const [unit, title] of [
      [FULTON, 'Chief Magistrate of Fulton County'],
      [MACON_BIBB, 'Chief Magistrate of Bibb County'],
    ] as const) {
      expect(powersOf(unit, title), title).toEqual([MAGISTRATE_BAIL, MAGISTRATE_EVICTIONS]);
    }
    // Every circuit's entries carry the same powers, each with its citation.
    const superior = courtEntries().filter((e) => e.key.startsWith('superior-court-judge-'));
    const attorneys = courtEntries().filter((e) => e.office_type === 'district-attorney');
    expect([superior.length, attorneys.length]).toEqual([51, 51]);
    for (const e of superior) {
      expect(
        e.powers.map((p) => [p.power, p.relevance, p.citation]),
        e.key,
      ).toEqual([['bail-and-sentencing', 3, 'Ga. Const. Art. VI, Sec. IV, Para. I']]);
    }
    for (const e of attorneys) {
      expect(
        e.powers.map((p) => [p.power, p.relevance, p.citation]),
        e.key,
      ).toEqual([['charging-decisions', 3, 'Ga. Const. Art. VI, Sec. VIII, Para. I(d)']]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Court of Appeals carries appellate review under Ga. Const. art. VI, § V, ¶ III.
    expect(entry('court-of-appeals-judge').powers.map((p) => p.power)).toEqual([
      'bail-and-sentencing',
    ]);
    expect(
      powersOf(STATE, 'Judge of the Court of Appeals of Georgia').map((p) => p.power_id),
    ).toEqual(['bail-and-sentencing']);
    // The trial judge's default housing-court is carried only where a section read gives it: the
    // magistrates (§ 15-10-2(a)(6)), not the superior, state or probate courts.
    const carried = (key: string) => entry(key).powers.map((p) => p.power);
    expect(carried('superior-court-judge-atlanta')).toEqual(['bail-and-sentencing']);
    expect(carried('state-court-judge-fulton')).toEqual(['bail-and-sentencing']);
    expect(carried('probate-judge')).toEqual(['bail-and-sentencing']);
    expect(carried('chief-magistrate')).toEqual(['bail-and-sentencing', 'housing-court']);
    // Every court entry now has its own list.
    expect(
      courtEntries()
        .filter((e) => e.powers.length === 0)
        .map((e) => e.key),
    ).toEqual([]);
  });

  it('trial courts sit on their county unions', () => {
    // O.C.G.A. § 15-6-1(1): Atkinson is one of the Alapaha circuit's five counties; § 15-6-2(1),
    // as a 2025 act amended it, gives the circuit three judges.
    const alapaha = office(STATE, 'Judge of the Superior Court, Alapaha Judicial Circuit');
    expect([
      alapaha.office_type_id,
      alapaha.seats,
      alapaha.term_years,
      alapaha.partisan,
      alapaha.district_key,
    ]).toEqual(['trial-judge', 3, 4, false, 'county_union:GA:court-alapaha-circuit']);
    expect(template.county_sets.find((s) => s.id === 'court-alapaha-circuit')?.counties).toContain(
      '13003',
    );
    const counted = entry('superior-court-judge-alapaha').seats.count;
    expect([counted?.value, counted?.source_url, counted?.citation]).toEqual([
      3,
      TITLE_15,
      'O.C.G.A. § 15-6-2(1)',
    ]);
    // The statute's counts of the other two circuits a 2025 act enlarged.
    expect(
      ['augusta', 'douglas'].map((c) => entry(`superior-court-judge-${c}`).seats.count?.value),
    ).toEqual([6, 4]);
    // § 15-6-2(3): the Atlanta circuit (Fulton) keeps twenty, as the Workload Assessment gives.
    const atlanta = office(STATE, 'Judge of the Superior Court, Atlanta Judicial Circuit');
    expect([atlanta.seats, atlanta.district_key]).toEqual([
      20,
      'county_union:GA:court-atlanta-circuit',
    ]);
    // The district attorney of a circuit sits on the same union, for the Constitution's four years.
    const attorney = office(STATE, 'District Attorney, Alapaha Judicial Circuit');
    expect([attorney.term_years, attorney.district_key]).toEqual([
      4,
      'county_union:GA:court-alapaha-circuit',
    ]);
  });

  it('courts of one county are county offices', () => {
    // Fulton's state court, probate judge and chief magistrate on the county's own district; Bibb
    // County's on the consolidated government's city unit.
    const courtsOn = (unit: string) =>
      officesOf(merged, unit)
        .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
        .map((o) => [o.title, o.seats, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(courtsOn(FULTON)).toEqual([
      ['Chief Magistrate of Fulton County', 1, 'tiger:county:13121'],
      ['Judge of the Probate Court of Fulton County', 1, 'tiger:county:13121'],
      ['Judge of the State Court of Fulton County', 10, 'tiger:county:13121'],
    ]);
    expect(courtsOn(MACON_BIBB)).toEqual([
      ['Chief Magistrate of Bibb County', 1, 'tiger:place:1349008'],
      ['Judge of the Probate Court of Bibb County', 1, 'tiger:place:1349008'],
      ['Judge of the State Court of Bibb County', 2, 'tiger:place:1349008'],
    ]);
  });

  it('terms start as the law says', () => {
    const startOf = (key: string) => {
      const found = entry(key);
      return [found.term_start?.value ?? null, found.term_start?.citation ?? null];
    };
    // § 15-10-20(c): a chief magistrate's term begins on the first day of January after the
    // election, on the county type and on each consolidated government.
    for (const key of ['chief-magistrate', 'chief-magistrate-bibb', 'chief-magistrate-webster']) {
      expect(startOf(key), key).toEqual([JANUARY_1_AFTER, 'O.C.G.A. § 15-10-20(c)']);
    }
    // Art. VI, Sec. VII, Para. I(a): the next January 1 after the election, for the judges the
    // Constitution elects.
    for (const key of [
      'supreme-court-justice',
      'superior-court-judge-alapaha',
      'state-court-judge-fulton',
    ]) {
      expect(startOf(key), key).toEqual([
        JANUARY_1_AFTER,
        'Ga. Const. Art. VI, Sec. VII, Para. I(a)',
      ]);
    }
    // O.C.G.A. 15-9-1: probate judges begin on January 1; district attorneys stay unset here.
    expect(startOf('probate-judge')).toEqual([JANUARY_1_AFTER, 'O.C.G.A. 15-9-1']);
    expect(startOf('district-attorney-atlanta')).toEqual([null, null]);
  });

  it('judges meet the qualifications of the Constitution and the code', () => {
    const kinds = (key: string) => entry(key).eligibility.map((e) => [e.kind, e.citation]);
    expect(kinds('supreme-court-justice')).toEqual([
      ['other', 'Ga. Const. Art. VI, Sec. VII, Para. II(a)'],
      ['residency', 'Ga. Const. Art. VI, Sec. VII, Para. II(d)'],
    ]);
    expect(kinds('state-court-judge-fulton')).toEqual([
      ['other', 'Ga. Const. Art. VI, Sec. VII, Para. II(b)'],
      ['residency', 'Ga. Const. Art. VI, Sec. VII, Para. II(d)'],
    ]);
    expect(kinds('district-attorney-atlanta')).toEqual([
      ['other', 'Ga. Const. Art. VI, Sec. VIII, Para. I(b)'],
    ]);
    // § 15-10-22(a): a magistrate is 25, two years a resident of the county, a citizen, a
    // registered voter and a high school graduate.
    expect(entry('chief-magistrate').eligibility.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '25'],
      ['residency', 'a resident of the county for two years before the term begins'],
      ['other', 'a citizen of the United States'],
      ['registered_voter', 'a registered voter'],
      [
        'other',
        'a state accredited high school diploma or a state approved high school equivalency diploma',
      ],
    ]);
    // The superior courts keep the wave's three rows and add the circuit residence.
    expect(entry('superior-court-judge-alapaha').eligibility.map((e) => e.kind)).toEqual([
      'min_age',
      'residency',
      'other',
      'residency',
    ]);
  });
});
