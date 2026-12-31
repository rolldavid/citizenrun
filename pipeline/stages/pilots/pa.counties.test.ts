// Pennsylvania's counties fragment, alone (D-950, D-951): checked as a fragment, with the counties
// part composed alone on the federal holiday list, each of the 66 county names of the Commonwealth
// matched against the fragment's entries as PIPE-expand step 2 matches them, and the fragment
// expanded over six saved units (Philadelphia, a home-rule county and a county of each class
// configuration). Every expected value is written by hand from the fragment, the saved units and
// the cited sections; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  PA_COUNTY_ELECTION_BOARD,
  PA_COUNTY_MUNICIPAL,
  PA_COUNTY_PARTISAN,
  paCountiesPart,
} from '@citizenrun/rules/states/pa/counties';
import { paRules } from '@citizenrun/rules/states/pa';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'counties.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'counties');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
/** The saved county units (Philadelphia is the city unit census:133602). */
const BERKS = 'census:173716';
const FULTON = 'census:173724';
const NORTHAMPTON = 'census:133455';
const PHILADELPHIA = 'census:133602';
const BLAIR = 'census:111836';
const SNYDER = 'census:111857';
/** The offices the county family gives, so the stubbed sections' offices are left out. */
const FAMILY_TYPES = new Set([
  'county-commission',
  'county-row-other',
  'district-attorney',
  'sheriff',
  'county-treasurer',
]);
/** The municipal family's city type, which Philadelphia's county officers extend. */
const STUB_KINDS = { stubKinds: { city: 'city' } } as const;

const federal = (year: number) => ({ state: 'PA', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Pennsylvania part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'city')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !paCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !paCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'PA', holidays: federal, parts: [paCountiesPart, stubs] });
}

/** The 66 counties the listing holds as county units (Philadelphia is a city unit). */
const COUNTIES_BY_CLASS: Readonly<Record<string, readonly string[]>> = {
  '2': ['Allegheny'],
  '2A': ['Bucks', 'Delaware', 'Montgomery'],
  '3': [
    'Berks',
    'Chester',
    'Cumberland',
    'Dauphin',
    'Erie',
    'Lackawanna',
    'Lancaster',
    'Lehigh',
    'Luzerne',
    'Northampton',
    'Westmoreland',
    'York',
  ],
  '4': [
    'Beaver',
    'Butler',
    'Cambria',
    'Centre',
    'Fayette',
    'Franklin',
    'Monroe',
    'Schuylkill',
    'Washington',
  ],
  '5': ['Adams', 'Blair', 'Lawrence', 'Lebanon', 'Lycoming', 'Mercer', 'Northumberland'],
  '6': [
    'Armstrong',
    'Bedford',
    'Bradford',
    'Carbon',
    'Clarion',
    'Clearfield',
    'Clinton',
    'Columbia',
    'Crawford',
    'Elk',
    'Greene',
    'Huntingdon',
    'Indiana',
    'Jefferson',
    'McKean',
    'Mifflin',
    'Perry',
    'Pike',
    'Somerset',
    'Susquehanna',
    'Tioga',
    'Venango',
    'Warren',
    'Wayne',
  ],
  '7': ['Juniata', 'Snyder', 'Union', 'Wyoming'],
  '8': ['Cameron', 'Forest', 'Fulton', 'Montour', 'Potter', 'Sullivan'],
};
const HOME_RULE = new Set([
  'Allegheny',
  'Delaware',
  'Erie',
  'Lackawanna',
  'Lehigh',
  'Luzerne',
  'Northampton',
]);

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let small: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  template = whole.template;
  rules = withStubbedIds(template);
  dir = await mkdtemp(join(tmpdir(), 'pa-counties-'));
  const templatePath = join(dir, 'pa.yaml');
  await writeFile(templatePath, whole.text);
  const expand = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(folder),
      today: TODAY,
      now: NOW,
    });
  run = await expand(UNITS);
  small = await expand(join(UNITS, 'fifth-to-seventh'));
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The family's offices of one saved unit: title, type, seats, district, placeholder. */
function familyOffices(from: PilotRun, key: string) {
  return officesOf(from, key)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

const dates = (from: PilotRun, slug: string): readonly string[] =>
  electionsOf(from, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function officeTitled(from: PilotRun, key: string, title: string) {
  const found = officesOf(from, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no ${title}`);
  }
  return found;
}

function countyType() {
  const types = template.government_types.filter((t) => t.kind === 'county');
  expect(types).toHaveLength(1);
  const [county] = types;
  if (county === undefined) {
    throw new Error('no county type');
  }
  return county;
}

/** The titles PIPE-expand step 2 gives a county unit of this name, by the entries that apply. */
function titlesFor(name: string): string[] {
  const holds = (entry: { applies_to: { name_pattern: string | null } | null }) => {
    const pattern = entry.applies_to?.name_pattern ?? null;
    return pattern === null || patternMatches(pattern, name);
  };
  const ordinary = countyType().offices.filter(
    (e) => e.placeholder !== true && e.per_precinct === undefined && holds(e),
  );
  const types = new Set(ordinary.map((e) => e.office_type));
  // A placeholder entry applies only where no other entry of its office type does (PIPE-expand
  // step 2).
  const placeholders = countyType().offices.filter(
    (e) => e.placeholder === true && holds(e) && !types.has(e.office_type),
  );
  return [...ordinary, ...placeholders]
    .map((entry) => entry.title.replace('{jurisdiction}', name))
    .sort();
}

/** The offices every county outside the home-rule counties elects (16 Pa.C.S. § 12301(a)). */
function everyCounty(name: string): string[] {
  return [
    `${name} Commissioners`,
    `${name} Coroner`,
    `${name} District Attorney`,
    `${name} Sheriff`,
    `${name} Treasurer`,
  ];
}

/** Local-law row-office splits preserved under 16 Pa.C.S. § 14102(e), (g), and (h). */
const LOCAL_LAW_SPLIT_PROTHONOTARY_CLERK = new Set([
  'Adams County',
  'Carbon County',
  'Crawford County',
  'Greene County',
  'Somerset County',
]);
const LOCAL_LAW_SPLIT_REGISTER_RECORDER = new Set([
  'Carbon County',
  'McKean County',
  'Somerset County',
]);
const EIGHTH_CLASS_TWO_POST_COUNTIES = new Set(['Montour County', 'Potter County']);

/** The fiscal office and the court and records offices by class and local law (16 Pa.C.S. §§ 12301, 14102). */
function byClass(name: string, cls: string): string[] {
  switch (cls) {
    case '2A':
    case '3':
    case '4':
      return [
        `${name} Controller`,
        `${name} Prothonotary`,
        `${name} Clerk of Courts`,
        `${name} Register of Wills and Clerk of Orphans' Court`,
        `${name} Recorder of Deeds`,
      ];
    case '5':
      if (name === 'Mercer County') {
        return [
          `${name} Controller`,
          `${name} Prothonotary`,
          `${name} Clerk of Courts, Register of Wills and Clerk of Orphans' Court`,
          `${name} Recorder of Deeds`,
        ];
      }
      return [
        `${name} Controller`,
        ...(LOCAL_LAW_SPLIT_PROTHONOTARY_CLERK.has(name)
          ? [`${name} Prothonotary`, `${name} Clerk of Courts`]
          : [`${name} Prothonotary and Clerk of Courts`]),
        `${name} Register of Wills and Clerk of Orphans' Court`,
        `${name} Recorder of Deeds`,
      ];
    case '6':
    case '7':
      return [
        `${name} Auditors`,
        ...(LOCAL_LAW_SPLIT_PROTHONOTARY_CLERK.has(name)
          ? [`${name} Prothonotary`, `${name} Clerk of Courts`]
          : [`${name} Prothonotary and Clerk of Courts`]),
        ...(LOCAL_LAW_SPLIT_REGISTER_RECORDER.has(name)
          ? [`${name} Register of Wills and Clerk of Orphans' Court`, `${name} Recorder of Deeds`]
          : [`${name} Register of Wills, Recorder of Deeds and Clerk of Orphans' Court`]),
      ];
    case '8':
      return [
        `${name} Auditors`,
        ...(EIGHTH_CLASS_TWO_POST_COUNTIES.has(name)
          ? [
              `${name} Prothonotary and Clerk of Courts`,
              `${name} Register of Wills, Recorder of Deeds and Clerk of Orphans' Court`,
            ]
          : [
              `${name} Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds`,
            ]),
      ];
    default:
      return [];
  }
}

describe('Pennsylvania counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'PA' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'PA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.kind === 'county' || t.key === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => o.schedule.startsWith('pa_county_'));
    expect(offices).toHaveLength(40);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([PA_COUNTY_MUNICIPAL]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([
      PA_COUNTY_PARTISAN,
      PA_COUNTY_ELECTION_BOARD,
    ]);
    expect(paCountiesPart.schedules).toEqual([PA_COUNTY_MUNICIPAL]);
    expect(paCountiesPart.trackSets).toEqual([PA_COUNTY_PARTISAN, PA_COUNTY_ELECTION_BOARD]);
    // Every county officer's pay is fixed by the county commissioners (1971 Act 113 sec. 10.1).
    expect(template.county_pay).toBe('local');
    expect(
      offices
        .filter((o) => o.placeholder !== true)
        .every((o) => o.pay !== null && 'local' in o.pay),
    ).toBe(true);
    expect(paCountiesPart.countyPay).toBeUndefined();
  });

  it('the commissioners and the auditors are elected three at a time on the 1955 cycle', () => {
    const entries = countyType().offices.filter((o) =>
      ['county-commissioners', 'sixth-seventh-class-auditors-a', 'eighth-class-auditors'].includes(
        o.key,
      ),
    );
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(entry.seats.count?.value, entry.key).toBe(3);
      expect(entry.stagger, entry.key).toEqual([{ group: 'A', seats: 3, every: 4, first: 2023 }]);
      expect(entry.seats.count?.quote, entry.key).toContain('vote for no more than two');
    }
    // The other row offices carry no stagger group: their years come from each county's results.
    const sheriff = countyType().offices.find((o) => o.key === 'sheriff');
    expect(sheriff?.stagger).toEqual([]);
    expect(sheriff?.term_years?.value).toBe(4);
  });

  it('each county gets the offices of its class, and a home-rule county none', () => {
    const names = Object.values(COUNTIES_BY_CLASS).flat();
    expect(names).toHaveLength(66);
    for (const [cls, list] of Object.entries(COUNTIES_BY_CLASS)) {
      for (const short of list) {
        const name = `${short} County`;
        const expected =
          short === 'Lackawanna'
            ? [
                `${name} Clerk of Judicial Records`,
                `${name} District Attorney`,
                `${name} Governing Body`,
                `${name} Recorder of Deeds`,
                `${name} Register of Wills and Clerk of Orphans' Court`,
                `${name} Sheriff`,
              ]
            : HOME_RULE.has(short)
              ? [`${name} District Attorney`, `${name} Governing Body`]
              : [...everyCounty(name), ...byClass(name, cls)];
        expect(titlesFor(name), name).toEqual(expected.sort());
      }
    }
    // A home-rule county elects a district attorney (53 Pa.C.S. § 2962(a)(11)) and takes the
    // placeholder entry's office for its governing body.
    expect(titlesFor('Allegheny County')).toEqual([
      'Allegheny County District Attorney',
      'Allegheny County Governing Body',
    ]);
    expect(titlesFor('Northampton County')).toEqual([
      'Northampton County District Attorney',
      'Northampton County Governing Body',
    ]);
  });

  it("Philadelphia's county officers extend the municipal family's city type", () => {
    const extension = template.government_types.filter((t) => t.key === 'city');
    expect(extension.map((t) => t.kind)).toEqual(['city']);
    const entries = extension
      .flatMap((t) => t.offices)
      .filter((o) => o.key.startsWith('philadelphia-'));
    expect(
      entries.map((o) => [o.key, o.office_type, o.seats.count?.value, o.stagger[0]?.first]),
    ).toEqual([
      ['philadelphia-district-attorney', 'district-attorney', 1, 2025],
      ['philadelphia-sheriff', 'sheriff', 1, 2023],
      ['philadelphia-register-of-wills', 'county-row-other', 1, 2023],
      ['philadelphia-city-commissioners', 'county-row-other', 3, 2023],
      ['philadelphia-judge-of-elections', 'county-clerk', 1, 2025],
      ['philadelphia-inspector-of-elections', 'county-clerk', 2, 2025],
    ]);
    for (const entry of entries) {
      const pattern = entry.applies_to?.name_pattern ?? '';
      expect(patternMatches(pattern, 'Philadelphia city'), entry.key).toBe(true);
      expect(patternMatches(pattern, 'Pittsburgh city'), entry.key).toBe(false);
    }
  });

  it('each borough, city and township takes a constable placeholder, and Philadelphia none', () => {
    // 44 Pa.C.S. § 7113: a borough elects one constable, or one in each ward and a high constable;
    // § 7114(a): every township one, a township of the first class another. The counts per unit
    // are not given, so one placeholder entry on each type, term six years (§ 7111), applying where
    // no other county-row-other entry does (PIPE-expand step 2).
    for (const key of ['city', 'township']) {
      const entries = template.government_types
        .filter((t) => t.key === key)
        .flatMap((t) => t.offices)
        .filter((o) => o.key.endsWith('constable'));
      expect(
        entries.map((o) => [
          o.key,
          o.office_type,
          o.placeholder,
          o.applies_to,
          o.seats.count,
          o.term_years?.value,
          o.term_years?.citation,
        ]),
        key,
      ).toEqual([
        [`${key}-constable`, 'county-row-other', true, null, null, 6, '44 Pa.C.S. § 7111'],
      ]);
    }
    // Philadelphia's register of wills and city commissioners are county-row-other entries that
    // apply to it, so the constable placeholder entry does not.
    const philadelphiaRowOffices = template.government_types
      .filter((t) => t.key === 'city')
      .flatMap((t) => t.offices)
      .filter(
        (o) =>
          o.office_type === 'county-row-other' &&
          o.placeholder !== true &&
          patternMatches(o.applies_to?.name_pattern ?? '', 'Philadelphia city'),
      );
    expect(philadelphiaRowOffices.map((o) => o.key)).toEqual([
      'philadelphia-register-of-wills',
      'philadelphia-city-commissioners',
    ]);
  });

  it('county offices are elected at the municipal elections', () => {
    const office = {
      state: 'PA',
      templateKey: 'county-commissioners',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county' as const,
      countyGeoid: '42011',
      partisan: true,
      schedule: PA_COUNTY_MUNICIPAL,
      trackSet: PA_COUNTY_PARTISAN,
      staggerGroup: 'A',
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    // 2027 is the next year of the 1955 cycle; worked by hand: the third Tuesday of May 2031 is
    // May 20 and the Tuesday after the first Monday of November 2031 is November 4.
    expect(rules.contests({ office, year: 2031 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2031-05-20', 'primary', 'democratic'],
      ['2031-05-20', 'primary', 'republican'],
      ['2031-11-04', 'general', null],
    ]);
    expect(rules.contests({ office, year: 2030 })).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // Berks, a county of the third class: § 12301(a)'s offices with the controller and the four
    // court and records offices of § 14102(a), each on the county's own district.
    const berks = 'tiger:county:42011';
    expect(familyOffices(run, BERKS)).toEqual([
      ['Berks County Clerk of Courts', 'county-row-other', 1, berks, false],
      ['Berks County Commissioners', 'county-commission', 3, berks, false],
      ['Berks County Controller', 'county-row-other', 1, berks, false],
      ['Berks County Coroner', 'county-row-other', 1, berks, false],
      ['Berks County District Attorney', 'district-attorney', 1, berks, false],
      ['Berks County Prothonotary', 'county-row-other', 1, berks, false],
      ['Berks County Recorder of Deeds', 'county-row-other', 1, berks, false],
      [
        "Berks County Register of Wills and Clerk of Orphans' Court",
        'county-row-other',
        1,
        berks,
        false,
      ],
      ['Berks County Sheriff', 'sheriff', 1, berks, false],
      ['Berks County Treasurer', 'county-treasurer', 1, berks, false],
    ]);
    // Fulton, of the eighth class: three auditors and one officer holding the five offices of
    // § 14102(h).
    const fulton = 'tiger:county:42057';
    expect(familyOffices(run, FULTON)).toEqual([
      ['Fulton County Auditors', 'county-row-other', 3, fulton, false],
      ['Fulton County Commissioners', 'county-commission', 3, fulton, false],
      ['Fulton County Coroner', 'county-row-other', 1, fulton, false],
      ['Fulton County District Attorney', 'district-attorney', 1, fulton, false],
      [
        "Fulton County Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds",
        'county-row-other',
        1,
        fulton,
        false,
      ],
      ['Fulton County Sheriff', 'sheriff', 1, fulton, false],
      ['Fulton County Treasurer', 'county-treasurer', 1, fulton, false],
    ]);
    // Blair, of the fifth class (§ 14102(e)), and Snyder, of the seventh (§ 14102(g)).
    expect(familyOffices(small, BLAIR).map((o) => o[0])).toEqual([
      'Blair County Commissioners',
      'Blair County Controller',
      'Blair County Coroner',
      'Blair County District Attorney',
      'Blair County Prothonotary and Clerk of Courts',
      'Blair County Recorder of Deeds',
      "Blair County Register of Wills and Clerk of Orphans' Court",
      'Blair County Sheriff',
      'Blair County Treasurer',
    ]);
    expect(familyOffices(small, SNYDER).map((o) => o[0])).toEqual([
      'Snyder County Auditors',
      'Snyder County Commissioners',
      'Snyder County Coroner',
      'Snyder County District Attorney',
      'Snyder County Prothonotary and Clerk of Courts',
      "Snyder County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
      'Snyder County Sheriff',
      'Snyder County Treasurer',
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // Northampton's charter sets its governing body; no fixed entry applies to it, so it takes one
    // office from the placeholder entry: placeholder true, one seat, every act-on field null, on
    // the county's own district, and no election (its years are the charter's). Berks, on the
    // commissioners' entry, takes nothing from the placeholder entry (PIPE-expand step 2).
    const offices = officesOf(run, NORTHAMPTON);
    expect(
      offices.map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]),
    ).toEqual([
      ['Northampton County District Attorney', 'district-attorney', 1, 'tiger:county:42095', false],
      ['Northampton County Governing Body', 'county-commission', 1, 'tiger:county:42095', true],
    ]);
    const placeholder = offices.find((o) => o.placeholder);
    expect([
      placeholder?.term_years,
      placeholder?.seats_up_next,
      placeholder?.pay_annual_cents,
    ]).toEqual([null, null, null]);
    expect(electionsOf(run, placeholder?.slug ?? '')).toEqual([]);
    expect(
      officesOf(run, BERKS)
        .filter((o) => o.office_type_id === 'county-commission')
        .map((o) => o.title),
    ).toEqual(['Berks County Commissioners']);
  });

  it("Philadelphia takes its county officers on the city's own district", () => {
    const place = 'tiger:place:4260000';
    expect(familyOffices(run, PHILADELPHIA)).toEqual([
      ['Philadelphia City Commissioners', 'county-row-other', 3, place, false],
      ['Philadelphia District Attorney', 'district-attorney', 1, place, false],
      ['Philadelphia Register of Wills', 'county-row-other', 1, place, false],
      ['Philadelphia Sheriff', 'sheriff', 1, place, false],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 7 December 2026 (2 November 2025) to 1,095 days after
    // it. The commissioners and auditors are elected in 1955 and every fourth year (group A from
    // 2023), so in 2027: the municipal primary on the third Tuesday of May (18 May) per party and
    // the municipal election on 2 November. Philadelphia's district attorney is on group A from
    // 2025: the 2025 election (4 November; its 18 May primary is before the window) and 2029
    // (15 May, 6 November). The other row offices carry no cited years and no derived cycle in a
    // capture, so they get no election (D-923).
    const year2027 = [
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general',
    ];
    expect(dates(run, officeTitled(run, BERKS, 'Berks County Commissioners').slug)).toEqual(
      year2027,
    );
    expect(dates(run, officeTitled(run, FULTON, 'Fulton County Auditors').slug)).toEqual(year2027);
    expect(dates(small, officeTitled(small, SNYDER, 'Snyder County Auditors').slug)).toEqual(
      year2027,
    );
    expect(
      dates(run, officeTitled(run, PHILADELPHIA, 'Philadelphia District Attorney').slug),
    ).toEqual([
      '2025-11-04 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ]);
    for (const title of [
      'Philadelphia City Commissioners',
      'Philadelphia Register of Wills',
      'Philadelphia Sheriff',
    ]) {
      expect(dates(run, officeTitled(run, PHILADELPHIA, title).slug), title).toEqual(year2027);
    }
    // Berks County sheriff and controller have verified 4-year cycles; Berks treasurer remains open.
    expect(dates(run, officeTitled(run, BERKS, 'Berks County Sheriff').slug)).toEqual(year2027);
    expect(
      electionsOf(run, officeTitled(run, BERKS, 'Berks County Controller').slug).length,
    ).toBeGreaterThan(0);
    expect(electionsOf(run, officeTitled(run, BERKS, 'Berks County Treasurer').slug)).toEqual([]);
  });

  it("the 2027 commissioners' tracks follow the petition and paper windows", () => {
    // 2027: the 13th Tuesday before 18 May is 16 February and the 10th is 9 March (§§ 908,
    // 913(d)), no hour; the papers open on the 10th Wednesday, 10 March, and close on 1 August, a
    // Sunday, moved to Monday 2 August (1 Pa.C.S. § 1908).
    const elections = electionsOf(run, officeTitled(run, BERKS, 'Berks County Commissioners').slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-02-16', '2027-03-09', '2027-03-09', null]]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2027-03-10', '2027-08-02']]);
  });
});

// The statute pass (D-942): the merged template (every family's fragment with state.yaml) expanded
// over the same saved units with the registered module. Power ids and relevance are written by hand
// from the fragment's entries and the sections they quote.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'pa');
const LEGIS = 'https://www.legis.state.pa.us/WU01/LI/LI/';

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Pennsylvania statute pass, county', () => {
  let merged: PilotRun;
  let mergedSmall: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    const expandMerged = async (folder: string) =>
      runPilotExpansion({
        templatePath: STATE_TEMPLATE,
        rules: paRules,
        units: await loadPilotUnits(folder),
        today: TODAY,
        now: NOW,
      });
    merged = await expandMerged(UNITS);
    mergedSmall = await expandMerged(join(UNITS, 'fifth-to-seventh'));
  }, 120_000);

  function entry(typeKey: string, key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === typeKey)
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) throw new Error(`no ${typeKey} entry ${key}`);
    return found;
  }

  function mergedOffice(from: PilotRun, unit: string, title: string) {
    const found = officesOf(from, unit).filter((o) => o.title === title);
    if (found[0] === undefined || found.length !== 1) throw new Error(`no one office ${title}`);
    return found[0];
  }

  function powersOf(from: PilotRun, slug: string) {
    return from.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The commissioners: county zoning where a municipality has none (MPC sec. 602), LERTA
  // exemptions (sec. 4(a)), the prison board (61 Pa.C.S. § 1731), health appropriations
  // (§ 15701), the road tax (§ 16907), the tax rate (§ 14970(a)), the salary board (§ 14723(a)),
  // the retirement board (County Pension Law sec. 4(b)) and the county board of elections
  // (Election Code secs. 301 and 302(d)).
  const COMMISSION: [string, number][] = [
    ['zoning-land-use', 2],
    ['tax-abatements', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['local-transport-funding', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['pension-investment', 2],
    ['election-administration', 3],
    ['poll-worker-appointments', 2],
  ];
  const CONTROLLER: [string, number][] = [
    ['public-employee-bargaining', 2],
    ['pension-investment', 2],
  ];

  const CASES: [
    from: () => PilotRun,
    unit: string,
    title: string,
    typeKey: string,
    key: string,
    powers: [string, number][],
  ][] = [
    [
      () => merged,
      BERKS,
      'Berks County Commissioners',
      'county',
      'county-commissioners',
      COMMISSION,
    ],
    [
      () => merged,
      FULTON,
      'Fulton County Commissioners',
      'county',
      'county-commissioners',
      COMMISSION,
    ],
    [() => merged, BERKS, 'Berks County Sheriff', 'county', 'sheriff', [['jail-and-patrol', 2]]],
    [
      () => merged,
      BERKS,
      'Berks County District Attorney',
      'county',
      'district-attorney',
      [['charging-decisions', 3]],
    ],
    [
      () => merged,
      FULTON,
      'Fulton County Treasurer',
      'county',
      'treasurer',
      [
        ['public-fund-investment', 2],
        ['pension-investment', 2],
      ],
    ],
    [() => merged, BERKS, 'Berks County Controller', 'county', 'controller', CONTROLLER],
    [
      () => mergedSmall,
      BLAIR,
      'Blair County Controller',
      'county',
      'fifth-class-controller',
      CONTROLLER,
    ],
    [
      () => merged,
      PHILADELPHIA,
      'Philadelphia District Attorney',
      'city',
      'philadelphia-district-attorney',
      [['charging-decisions', 3]],
    ],
    [
      () => merged,
      PHILADELPHIA,
      'Philadelphia City Commissioners',
      'city',
      'philadelphia-city-commissioners',
      [
        ['election-administration', 3],
        ['poll-worker-appointments', 2],
      ],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [from, unit, title, typeKey, key, powers] of CASES) {
      const written = entry(typeKey, key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(from(), mergedOffice(from(), unit, title).slug);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const power of written.powers) {
        expect(power.source_url.startsWith(LEGIS), `${key} ${power.power}`).toBe(true);
        expect(power.quote.length, `${key} ${power.power}`).toBeGreaterThan(0);
      }
    }
    const da = powersOf(merged, mergedOffice(merged, BERKS, 'Berks County District Attorney').slug);
    expect(da.map((r) => [r.power_id, r.relevance, r.quote, r.source_url])).toEqual([
      [
        'charging-decisions',
        3,
        'The district attorney shall sign each bill of indictment and conduct in court each criminal and other prosecution, in the name of the Commonwealth or, if the Commonwealth is a party, that arises in the county for which the district attorney is elected',
        'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/16/16.HTM',
      ],
    ]);
    const elections = powersOf(
      merged,
      mergedOffice(merged, BERKS, 'Berks County Commissioners').slug,
    ).find((r) => r.power_id === 'election-administration');
    expect(elections?.source_url).toBe(
      'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM',
    );
    expect(entry('county', 'county-commissioners').powers[8]?.citation).toBe(
      'Election Code (1937 Act 320) sec. 301(a), (b)',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The commissioners' defaults that no section read grants are not carried.
    const commission = powersOf(
      merged,
      mergedOffice(merged, BERKS, 'Berks County Commissioners').slug,
    );
    expect(defaults.get('county-commission')?.has('local-wage-labor-standards')).toBe(true);
    expect(defaults.get('county-commission')?.has('building-energy-codes')).toBe(true);
    expect(commission.map((r) => r.power_id)).not.toContain('local-wage-labor-standards');
    expect(commission.map((r) => r.power_id)).not.toContain('building-energy-codes');
    expect(commission.every((r) => r.quote !== null)).toBe(true);
    // Philadelphia's sheriff carries 42 Pa.C.S. § 2921's quoted process-and-orders power in place
    // of the unquoted national default.
    expect(entry('city', 'philadelphia-sheriff').powers.map((p) => [p.power, p.relevance])).toEqual(
      [['jail-and-patrol', 2]],
    );
    const sheriff = powersOf(
      merged,
      mergedOffice(merged, PHILADELPHIA, 'Philadelphia Sheriff').slug,
    );
    expect(sheriff.map((r) => [r.power_id, r.relevance, r.source_url, r.quote !== null])).toEqual([
      [
        'jail-and-patrol',
        2,
        'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/42/00.029.021.000..HTM',
        true,
      ],
    ]);
    // Northampton's governing body, set by its charter, is a placeholder office: its template entry
    // carries the county commissioners' statute powers while the expanded placeholder office gets
    // no power rows, defaults included.
    expect(
      entry('county', 'home-rule-county-governing-body').powers.map((p) => [p.power, p.relevance]),
    ).toEqual(COMMISSION);
    const body = mergedOffice(merged, NORTHAMPTON, 'Northampton County Governing Body');
    expect(body.placeholder).toBe(true);
    expect(powersOf(merged, body.slug)).toEqual([]);
    // The coroner's type (county-row-other) has no national default, while the entry carries its
    // statutory salary-board and inquest-commitment powers (16 Pa.C.S. §§ 14725(a), 13930(a)).
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(entry('county', 'coroner').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-employee-bargaining', 2],
      ['jail-and-patrol', 1],
    ]);
    expect(
      powersOf(mergedSmall, mergedOffice(mergedSmall, SNYDER, 'Snyder County Coroner').slug).map(
        (r) => [r.power_id, r.relevance, r.quote !== null],
      ),
    ).toEqual([
      ['jail-and-patrol', 1, true],
      ['public-employee-bargaining', 2, true],
    ]);
  });

  it('terms start as the law says', () => {
    // Pa. Const. art. IX, sec. 4: county officers' terms begin "on the first Monday of January
    // next after their election".
    const rule = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    const constitution = 'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/00/00.HTM';
    for (const [typeKey, key] of [
      ['county', 'county-commissioners'],
      ['county', 'sheriff'],
      ['county', 'district-attorney'],
      ['county', 'treasurer'],
      ['county', 'coroner'],
      ['county', 'controller'],
      ['county', 'eighth-class-auditors'],
      ['county', 'eighth-class-prothonotary-clerk-register-recorder'],
      ['city', 'philadelphia-district-attorney'],
      ['city', 'philadelphia-city-commissioners'],
    ] as const) {
      const start = entry(typeKey, key).term_start;
      expect(start?.value, key).toEqual(rule);
      expect(start?.citation, key).toBe('Pa. Const. art. IX, sec. 4');
      expect(start?.source_url, key).toBe(constitution);
    }
    // No section read fixes when a home-rule county's governing body takes office;
    // municipal constables begin their 6-year terms on the first Monday in January following election.
    expect(entry('county', 'home-rule-county-governing-body').term_start).toBeNull();
    expect(entry('city', 'city-constable').term_start?.value).toEqual(rule);
    expect(entry('township', 'township-constable').term_start?.value).toEqual(rule);
  });
});
