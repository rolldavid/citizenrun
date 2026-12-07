// Pennsylvania's municipal family (D-950): the fragment `data/templates/pa/municipal.yaml` checked
// alone, its ids against the family's rules part, which of its entries each kind of unit takes by
// its listing name (PIPE-expand step 2), and the fragment expanded over eight saved units with the
// family's part on the federal holiday list. Every expected value below is written by hand from the
// fragment, the saved units and its cited sections, never computed by the code under test. Only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paMunicipalPart } from '@citizenrun/rules/states/pa/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const PITTSBURGH = 'census:133470';
const MCKEESPORT = 'census:213139';
const SEWICKLEY_HEIGHTS = 'census:111885';
const KILBUCK = 'census:112092';
const MOUNT_LEBANON = 'census:133655';
const BLOOMSBURG = 'census:173905';
const SCRANTON = 'census:133567';
const PHILADELPHIA = 'census:133602';
const FAMILY_TYPES = new Set([
  'mayor',
  'city-council',
  'township-board',
  'city-officer',
  'township-officer',
]);

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/**
 * The part on the federal holiday list, with the ids of the sections fragmentTemplateForTest takes
 * from the fixture template answered with no contest and no track: no assertion reads them.
 */
function rulesFor(template: FragmentTemplate['template']): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !paMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !paMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'PA',
    holidays: (year) => ({ state: 'PA', year, holidays: federalHolidays(year) }),
    parts: [paMunicipalPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'pa-municipal-'));
  const templatePath = join(dir, 'pa.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: rulesFor(fragment.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The family's offices of a saved unit: title, type, seats, district, placeholder. */
function familyOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no ${title}`);
  }
  return found;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function typeOf(key: 'city' | 'township') {
  const found = fragment.template.government_types.find((t) => t.key === key);
  if (found === undefined) {
    throw new Error(`no government type ${key}`);
  }
  return found;
}

function holds(entry: OfficeEntry, name: string): boolean {
  const pattern = entry.applies_to?.name_pattern ?? null;
  return pattern === null || patternMatches(pattern, name);
}

/**
 * The entries a unit of the type takes by its name: every ordinary entry whose `applies_to` holds,
 * and a `placeholder: true` entry only where no other entry of its office type does (PIPE-expand
 * step 2). Population bounds are not used by this fragment.
 */
function entriesFor(key: 'city' | 'township', name: string): string[] {
  const offices = typeOf(key).offices;
  const ordinary = offices.filter((e) => e.placeholder !== true && holds(e, name));
  const types = new Set(ordinary.map((e) => e.office_type));
  const placeholders = offices.filter(
    (e) => e.placeholder === true && holds(e, name) && !types.has(e.office_type),
  );
  return [...ordinary, ...placeholders].map((e) => e.key).sort();
}

describe('Pennsylvania municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'PA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment, and each entry's id is the part's", () => {
    const entries = fragment.template.government_types.flatMap((t) => t.offices);
    const named = new Set(entries.flatMap((o) => [o.schedule, o.track_set]));
    for (const id of [...paMunicipalPart.schedules, ...paMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
    const exported = new Set([...paMunicipalPart.schedules, ...paMunicipalPart.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
  });

  it('a borough gets council, mayor, tax collector and auditors', () => {
    // 8 Pa.C.S. § 806(a): a mayor, a tax collector, three auditors and seven members of council.
    // The constable is the counties family's office (county-row-other).
    expect(entriesFor('city', 'Ambler borough')).toEqual([
      'borough-auditors',
      'borough-council',
      'borough-mayor',
      'borough-tax-collector',
    ]);
    const council = typeOf('city').offices.find((e) => e.key === 'borough-council');
    expect([council?.seats.count?.value, council?.term_years?.value]).toEqual([7, 4]);
  });

  it('a city of the third class gets its mayor, council, controller and treasurer', () => {
    // 11 Pa.C.S. § 10701(a)(1).
    expect(entriesFor('city', 'Allentown city')).toEqual([
      'city-controller',
      'city-council',
      'city-mayor',
      'city-treasurer',
    ]);
    const council = typeOf('city').offices.find((e) => e.key === 'city-council');
    expect(council?.stagger.map((g) => [g.seats, g.every])).toEqual([
      [2, 4],
      [2, 4],
    ]);
  });

  it('Philadelphia takes its council by district and at large, and the mayor placeholder', () => {
    expect(entriesFor('city', 'Philadelphia city')).toEqual([
      'municipal-mayor',
      'philadelphia-council-at-large',
      'philadelphia-council-district',
    ]);
    const district = typeOf('city').offices.find((e) => e.key === 'philadelphia-council-district');
    expect([district?.seats.district_count?.value, district?.seats.label_pattern]).toEqual([
      10,
      'District {n}',
    ]);
  });

  it('a city whose class this family does not place gets the placeholder mayor and council', () => {
    for (const name of ['Pittsburgh city', 'Scranton city', 'Bloomsburg town']) {
      expect(entriesFor('city', name), name).toEqual(['municipal-council', 'municipal-mayor']);
    }
  });

  it('a second class township gets three supervisors, a tax collector and three auditors', () => {
    // 53 P.S. § 65402(a); one supervisor and one auditor at each municipal election, six-year
    // terms (§§ 65403, 65404); the tax collector in 1993 and every four years after (§ 65406).
    expect(entriesFor('township', 'Upper Mifflin township')).toEqual([
      'township-auditors',
      'township-supervisors',
      'township-tax-collector',
    ]);
    const offices = typeOf('township').offices;
    const supervisors = offices.find((e) => e.key === 'township-supervisors');
    expect([supervisors?.seats.count?.value, supervisors?.term_years?.value]).toEqual([3, 6]);
    const collector = offices.find((e) => e.key === 'township-tax-collector');
    expect(collector?.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 1993 }]);
  });

  it('every placeholder entry is shaped as validator rule 3 requires', () => {
    const placeholders = fragment.template.government_types
      .flatMap((t) => t.offices)
      .filter((e) => e.placeholder === true);
    expect(placeholders.map((e) => e.key)).toEqual(['municipal-mayor', 'municipal-council']);
    for (const e of placeholders) {
      expect([
        e.applies_to,
        e.seats.arrangement,
        e.seats.count,
        e.seats.district_count,
        e.seats.label_pattern,
        e.body_size,
        e.stagger,
      ]).toEqual([null, 'at_large', null, null, null, null, []]);
    }
  });

  it('each saved unit expands to its offices', () => {
    // A borough: § 806(a)'s mayor, seven council members, tax collector and three auditors.
    const sewickley = 'tiger:place:4269400';
    expect(familyOffices(SEWICKLEY_HEIGHTS)).toEqual([
      ['Sewickley Heights borough Auditor', 'city-officer', 3, sewickley, false],
      ['Sewickley Heights borough Council', 'city-council', 7, sewickley, false],
      ['Sewickley Heights borough Mayor', 'mayor', 1, sewickley, false],
      ['Sewickley Heights borough Tax Collector', 'city-officer', 1, sewickley, false],
    ]);
    // A city of the third class: § 10701(a)(1)'s mayor, four council members, controller and
    // treasurer.
    const mckeesport = 'tiger:place:4246256';
    expect(familyOffices(MCKEESPORT)).toEqual([
      ['McKeesport city Controller', 'city-officer', 1, mckeesport, false],
      ['McKeesport city Council', 'city-council', 4, mckeesport, false],
      ['McKeesport city Mayor', 'mayor', 1, mckeesport, false],
      ['McKeesport city Treasurer', 'city-officer', 1, mckeesport, false],
    ]);
    // A township on the second class entries (§ 65402(a)), on its county subdivision.
    const kilbuck = 'tiger:cousub:4200339624';
    expect(familyOffices(KILBUCK)).toEqual([
      ['Kilbuck township Auditor', 'township-officer', 3, kilbuck, false],
      ['Kilbuck township Board of Supervisors', 'township-board', 3, kilbuck, false],
      ['Kilbuck township Tax Collector', 'township-officer', 1, kilbuck, false],
    ]);
  });

  it('Philadelphia takes its council by district and at large, and the mayor placeholder', () => {
    // The charter's seven members at large and ten district members (District 1 to District 10 on
    // parent_fallback districts, no ward layer), and the mayor from the placeholder entry.
    const offices = familyOffices(PHILADELPHIA);
    expect(offices.filter((o) => o[0] === 'Philadelphia city Council Member at Large')).toEqual([
      [
        'Philadelphia city Council Member at Large',
        'city-council',
        7,
        'tiger:place:4260000',
        false,
      ],
    ]);
    const districts = offices.filter((o) => String(o[0]).includes(', District '));
    expect(districts).toHaveLength(10);
    expect(districts.map((o) => o[3])).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) => `parent_fallback:census:133602:district-${String(n)}`,
      ),
    );
    expect(districts.every((o) => o[2] === 1 && o[4] === false)).toBe(true);
    expect(offices.filter((o) => o[1] === 'mayor')).toEqual([
      ['Philadelphia city Mayor', 'mayor', 1, 'tiger:place:4260000', true],
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // Pittsburgh, Scranton, a home-rule municipality and Bloomsburg match no fixed entry, so each
    // takes one mayor and one council office from the placeholder entries: placeholder true, one
    // seat, every act-on field null, on the unit's own district (08 section 5.6 rule 2).
    const cases: [string, string, string][] = [
      [PITTSBURGH, 'Pittsburgh city', 'tiger:place:4261000'],
      [SCRANTON, 'Scranton city', 'tiger:place:4269000'],
      [MOUNT_LEBANON, 'Mount Lebanon municipality', 'tiger:place:4251794'],
      [BLOOMSBURG, 'Bloomsburg town', 'tiger:place:4207128'],
    ];
    for (const [key, name, district] of cases) {
      expect(familyOffices(key), name).toEqual([
        [`${name} Council`, 'city-council', 1, district, true],
        [`${name} Mayor`, 'mayor', 1, district, true],
      ]);
      for (const o of officesOf(run, key)) {
        expect([o.term_years, o.seats_up_next, o.pay_annual_cents], o.title).toEqual([
          null,
          null,
          null,
        ]);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 2 November 2025 to 6 December 2029. Municipal offices are elected at
    // the odd-year municipal election (§ 2752): the primary on the third Tuesday of May (2027: 18
    // May; 2029: 15 May) per party and the election on the Tuesday after the first Monday of
    // November (2025: 4 November; 2027: 2 November; 2029: 6 November). The 2025 primary is before
    // the window.
    const all = [
      '2025-11-04 general',
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ];
    // Supervisors and auditors: one seat in each of groups A (2021), B (2023) and C (2025) every
    // six years, so a seat at each municipal election.
    expect(dates(officeTitled(KILBUCK, 'Kilbuck township Board of Supervisors').slug)).toEqual(all);
    expect(
      dates(officeTitled(SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Auditor').slug),
    ).toEqual(all);
    // The township tax collector: 1993 and every four years after, so 2025 and 2029.
    expect(dates(officeTitled(KILBUCK, 'Kilbuck township Tax Collector').slug)).toEqual([
      '2025-11-04 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ]);
    // A third class city council: two seats in 2025 and every four years, two in 2027.
    expect(dates(officeTitled(MCKEESPORT, 'McKeesport city Council').slug)).toEqual(all);
    // A placeholder office takes every contest its schedule gives.
    expect(dates(officeTitled(PITTSBURGH, 'Pittsburgh city Mayor').slug)).toEqual(all);
    // A four-year office with no cited years (the borough mayor and council, the city's
    // controller, Philadelphia's council) gets none rather than a guessed year (D-923).
    for (const [key, title] of [
      [SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Mayor'],
      [SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Council'],
      [MCKEESPORT, 'McKeesport city Controller'],
      [PHILADELPHIA, 'Philadelphia city Council Member at Large'],
    ] as const) {
      expect(electionsOf(run, officeTitled(key, title).slug), title).toEqual([]);
    }
  });

  it("the 2027 supervisors' tracks follow the petition and paper windows", () => {
    // 2027: the 13th Tuesday before 18 May is 16 February and the 10th is 9 March; the papers open
    // on 10 March and close on 1 August, a Sunday, moved to Monday 2 August (1 Pa.C.S. § 1908).
    const elections = electionsOf(
      run,
      officeTitled(KILBUCK, 'Kilbuck township Board of Supervisors').slug,
    );
    const primary = elections.find(
      (e) => e.election_date === '2027-05-18' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.petition_due,
        t.closes_on,
      ]),
    ).toEqual([['party_primary', '2027-02-16', '2027-03-09', '2027-03-09']]);
    const general = elections.find((e) => e.election_date === '2027-11-02');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2027-03-10', '2027-08-02']]);
  });

  it('the listing names of a borough and a city that lack their kind word take the class entries', () => {
    // The listing gives the borough of South New Castle as a CDP name and the city of Clairton as
    // a municipality name (POLITICAL_CODE_DESCRIPTION BOROUGH and CITY).
    expect(entriesFor('city', 'South New Castle CDP')).toEqual([
      'borough-auditors',
      'borough-council',
      'borough-mayor',
      'borough-tax-collector',
    ]);
    expect(entriesFor('city', 'Clairton municipality')).toEqual([
      'city-controller',
      'city-council',
      'city-mayor',
      'city-treasurer',
    ]);
    expect(entriesFor('city', 'Mount Lebanon municipality')).toEqual([
      'municipal-council',
      'municipal-mayor',
    ]);
  });
});
