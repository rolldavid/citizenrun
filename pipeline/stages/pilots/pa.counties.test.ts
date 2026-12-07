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
  PA_COUNTY_MUNICIPAL,
  PA_COUNTY_PARTISAN,
  paCountiesPart,
} from '@citizenrun/rules/states/pa/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
  const ordinary = countyType().offices.filter((e) => e.placeholder !== true && holds(e));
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

/** The fiscal office and the court and records offices by class (16 Pa.C.S. §§ 12301, 14102). */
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
      return [
        `${name} Controller`,
        `${name} Prothonotary and Clerk of Courts`,
        `${name} Register of Wills and Clerk of Orphans' Court`,
        `${name} Recorder of Deeds`,
      ];
    case '6':
    case '7':
      return [
        `${name} Auditors`,
        `${name} Prothonotary and Clerk of Courts`,
        `${name} Register of Wills, Recorder of Deeds and Clerk of Orphans' Court`,
      ];
    case '8':
      return [
        `${name} Auditors`,
        `${name} Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds`,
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
    expect(offices).toHaveLength(28);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([PA_COUNTY_MUNICIPAL]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([PA_COUNTY_PARTISAN]);
    expect(paCountiesPart.schedules).toEqual([PA_COUNTY_MUNICIPAL]);
    expect(paCountiesPart.trackSets).toEqual([PA_COUNTY_PARTISAN]);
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
        const expected = HOME_RULE.has(short)
          ? [`${name} Governing Body`]
          : [...everyCounty(name), ...byClass(name, cls)];
        expect(titlesFor(name), name).toEqual(expected.sort());
      }
    }
    // A home-rule county matches no fixed entry of the type, so it takes the placeholder entry's
    // office for its governing body (08 section 5.6 rule 2), and nothing else.
    expect(titlesFor('Allegheny County')).toEqual(['Allegheny County Governing Body']);
    expect(titlesFor('Northampton County')).toEqual(['Northampton County Governing Body']);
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
      ['Northampton County Governing Body', 'county-commission', 1, 'tiger:county:42095', true],
    ]);
    const [only] = offices;
    expect([only?.term_years, only?.seats_up_next, only?.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
    expect(electionsOf(run, only?.slug ?? '')).toEqual([]);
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
    for (const title of [
      'Berks County Sheriff',
      'Berks County Treasurer',
      'Berks County Controller',
    ]) {
      expect(electionsOf(run, officeTitled(run, BERKS, title).slug), title).toEqual([]);
    }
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
