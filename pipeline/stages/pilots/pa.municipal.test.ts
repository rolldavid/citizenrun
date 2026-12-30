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
import { paRules } from '@citizenrun/rules/states/pa';
import { paMunicipalPart } from '@citizenrun/rules/states/pa/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'municipal');
const MERGED = join(repoRoot(), 'data', 'templates', 'pa');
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

function holds(entry: OfficeEntry, name: string, unitKey?: string): boolean {
  const narrow = entry.applies_to;
  if (narrow === null) return true;
  if (narrow.unit_keys !== undefined) {
    if (unitKey === undefined || !narrow.unit_keys.includes(unitKey)) return false;
  }
  if (narrow.exclude_unit_keys !== undefined && unitKey !== undefined) {
    if (narrow.exclude_unit_keys.includes(unitKey)) return false;
  }
  const pattern = narrow.name_pattern ?? null;
  return pattern === null || patternMatches(pattern, name);
}

/**
 * The entries a unit of the type takes by its name (and optional unit key): every ordinary entry
 * whose `applies_to` holds, and a `placeholder: true` entry only where no other entry of its
 * office type does (PIPE-expand step 2). Population bounds are not used by this fragment.
 */
function entriesFor(key: 'city' | 'township', name: string, unitKey?: string): string[] {
  const offices = typeOf(key).offices;
  const ordinary = offices.filter((e) => e.placeholder !== true && holds(e, name, unitKey));
  const types = new Set(ordinary.map((e) => e.office_type));
  const placeholders = offices.filter(
    (e) => e.placeholder === true && holds(e, name, unitKey) && !types.has(e.office_type),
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

  it('Philadelphia takes its council by district and at large, and its charter mayor', () => {
    expect(entriesFor('city', 'Philadelphia city')).toEqual([
      'philadelphia-council-at-large',
      'philadelphia-council-district',
      'philadelphia-mayor',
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

  it('a second class township gets three supervisors, a tax collector and three auditors; a first class township gets commissioners and tax collector', () => {
    // 53 P.S. § 65402(a); one supervisor and one auditor at each municipal election, six-year
    // terms (§§ 65403, 65404); the tax collector in 1993 and every four years after (§ 65406).
    expect(entriesFor('township', 'Upper Mifflin township')).toEqual([
      'township-auditors',
      'township-supervisors',
      'township-tax-collector',
    ]);
    // First Class Township Code (73 Pa.C.S. § 1703): Board of Commissioners and Tax Collector,
    // strictly disjoint from Second Class Township entries.
    expect(entriesFor('township', 'Upper Darby township', 'census:174437')).toEqual([
      'first-class-township-commissioners',
      'first-class-township-tax-collector',
    ]);
    const offices = typeOf('township').offices;
    const supervisors = offices.find((e) => e.key === 'township-supervisors');
    expect([supervisors?.seats.count?.value, supervisors?.term_years?.value]).toEqual([3, 6]);
    const collector = offices.find((e) => e.key === 'township-tax-collector');
    expect(collector?.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 1993 }]);
    const commissioners = offices.find((e) => e.key === 'first-class-township-commissioners');
    expect([commissioners?.seats.count?.value, commissioners?.term_years?.value]).toEqual([5, 4]);
    expect(commissioners?.applies_to?.unit_keys).toHaveLength(91);
    expect(supervisors?.applies_to?.exclude_unit_keys).toEqual(
      commissioners?.applies_to?.unit_keys,
    );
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
    // Sewickley Heights borough appoints an independent auditor under 8 Pa.C.S. § 1005(7) and
    // elects no borough auditors (verified from 2023 and 2025 Allegheny County ballots).
    const sewickley = 'tiger:place:4269400';
    expect(familyOffices(SEWICKLEY_HEIGHTS)).toEqual([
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

  it('Philadelphia takes its council by district and at large, and its charter mayor', () => {
    // The charter's seven members at large and ten district members (District 1 to District 10 on
    // parent_fallback districts, no ward layer), and the mayor from its own entry (charter § 3-200).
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
      ['Philadelphia city Mayor', 'mayor', 1, 'tiger:place:4260000', false],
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
    // Supervisors: one seat in each of groups A (2021), B (2023) and C (2025) every six years, so a
    // seat at each municipal election. Borough councils: elected in part at each municipal election
    // under 8 Pa.C.S. § 811.
    expect(dates(officeTitled(KILBUCK, 'Kilbuck township Board of Supervisors').slug)).toEqual(all);
    expect(
      dates(officeTitled(SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Council').slug),
    ).toEqual(all);
    // Borough auditors carry no fixed stagger in the template so no 2027 race is invented without
    // per-borough ballot history; Sewickley Heights itself appoints an independent auditor.
    expect(typeOf('city').offices.find((e) => e.key === 'borough-auditors')?.stagger).toEqual([]);
    expect(
      officesOf(run, SEWICKLEY_HEIGHTS).some(
        (o) => o.title === 'Sewickley Heights borough Auditor',
      ),
    ).toBe(false);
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
    // Verified borough, third-class city, and Philadelphia four-year offices now carry their exact cycles.
    expect(
      dates(officeTitled(MCKEESPORT, 'McKeesport city Controller').slug),
      'McKeesport city Controller',
    ).toEqual([
      '2025-11-04 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ]);
    expect(
      dates(officeTitled(PHILADELPHIA, 'Philadelphia city Council Member at Large').slug),
      'Philadelphia city Council Member at Large',
    ).toEqual([
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general',
    ]);
    // Sewickley Heights borough mayor is unmapped in the verified cycle table and stays blank.
    expect(
      electionsOf(run, officeTitled(SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Mayor').slug),
    ).toEqual([]);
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

    // Borough council 2027 primary tracks match the borough/township petition window.
    const councilPrimary = electionsOf(
      run,
      officeTitled(SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Council').slug,
    ).find((e) => e.election_date === '2027-05-18' && e.party === 'democratic');
    expect(
      tracksOf(run, councilPrimary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
      ]),
    ).toEqual([['party_primary', '2027-02-16', '2027-03-09']]);
  });

  it('borough and township eligibility carry grounded statutory rules, bars, tax collector requirements, military service, and null for unknown offices', () => {
    const PALEGIS_8 =
      'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM&ttl=08&iFrame=true';
    const ACT_69 = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1933/0/0069..HTM';
    const TITLE_73 = 'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/73/73.HTM';
    const ACT_394 = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1945/0/0394..HTM';

    // Borough council ward residency asks for 1 year in the borough + present residence in ward,
    // NOT 1 year in the ward (8 Pa.C.S. § 801(a)(2)), and includes active military service (53 Pa.C.S. § 1142).
    const council = officeTitled(SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Council');
    const councilResidency = council.eligibility?.find((e) => e.kind === 'residency');
    expect(councilResidency?.value).toContain('currently residing in the ward');
    expect(councilResidency?.value).not.toContain('borough (or ward');
    expect(councilResidency?.value).toContain('53 Pa.C.S. § 1142');

    // Every active Sewickley Heights borough office carries residency, voter, and the three
    // statutory incompatibility bars; borough-auditors carries the same rules on its template entry.
    for (const title of [
      'Sewickley Heights borough Mayor',
      'Sewickley Heights borough Council',
      'Sewickley Heights borough Tax Collector',
    ]) {
      const items = officeTitled(SEWICKLEY_HEIGHTS, title).eligibility ?? [];
      expect(
        items.filter((e) => e.source_url === PALEGIS_8).map((e) => e.kind),
        title,
      ).toEqual([
        'residency',
        'registered_voter',
        'outside_employment_ban',
        'outside_employment_ban',
        'outside_employment_ban',
      ]);
      expect(items.find((e) => e.kind === 'residency')?.value, title).toContain(
        '53 Pa.C.S. § 1142',
      );
      expect(
        items.every((e) => e.quote && e.quote.length > 0),
        title,
      ).toBe(true);
    }

    // Second Class Township offices carry Second Class Township Code (Act 69) residency/voter
    // rules, military service protection, and incompatible-office bans; First Class Township
    // entries carry 73 Pa.C.S. § 1701.
    for (const title of [
      'Kilbuck township Board of Supervisors',
      'Kilbuck township Tax Collector',
      'Kilbuck township Auditor',
    ]) {
      const items = officeTitled(KILBUCK, title).eligibility ?? [];
      expect(
        items.filter((e) => e.kind === 'residency').map((e) => e.source_url),
        title,
      ).toEqual([ACT_69]);
      expect(
        items.filter((e) => e.kind === 'registered_voter').map((e) => e.source_url),
        title,
      ).toEqual([ACT_69]);
      expect(
        items.filter((e) => e.kind === 'outside_employment_ban'),
        title,
      ).toHaveLength(2);
      expect(
        items
          .filter((e) => e.kind === 'residency')
          .every((e) => e.value.includes('53 Pa.C.S. § 1142')),
        title,
      ).toBe(true);
    }
    const firstClassComm = typeOf('township').offices.find(
      (e) => e.key === 'first-class-township-commissioners',
    );
    expect(
      firstClassComm?.eligibility.filter((e) => e.kind === 'residency').map((e) => e.source_url),
    ).toEqual([TITLE_73]);

    // Both borough and township tax collectors carry the State Police record report & state exam (1945 Act 394 §§ 4.5, 4.6).
    for (const [unitKey, title] of [
      [SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Tax Collector'],
      [KILBUCK, 'Kilbuck township Tax Collector'],
    ] as const) {
      const taxItems = (officeTitled(unitKey, title).eligibility ?? []).filter(
        (e) => e.source_url === ACT_394,
      );
      expect(
        taxItems.map((e) => e.kind),
        title,
      ).toEqual(['other', 'other']);
      expect(taxItems[0]?.value, title).toContain('State Police criminal history');
      expect(taxItems[1]?.value, title).toContain('qualification examination');
    }

    // Third-class city council (11 Pa.C.S.) and Philadelphia Mayor (Home Rule Charter) carry
    // grounded eligibility rules.
    expect(
      (officeTitled(MCKEESPORT, 'McKeesport city Council').eligibility ?? []).map((e) => e.kind),
    ).toEqual(['min_age', 'residency', 'outside_employment_ban']);
    expect(
      (officeTitled(PHILADELPHIA, 'Philadelphia city Mayor').eligibility ?? []).map((e) => e.kind),
    ).toEqual(['min_age', 'residency', 'resign_to_run']);

    // Offices without statutory rules in this fragment expand to null (never an empty list).
    for (const [unitKey, title] of [
      [PITTSBURGH, 'Pittsburgh city Council'],
      [MOUNT_LEBANON, 'Mount Lebanon municipality Council'],
    ] as const) {
      expect(officeTitled(unitKey, title).eligibility, title).toBeNull();
    }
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

// The statute pass (D-942): each borough, city and township entry of a core type carries the
// powers its statute grants, with the granting sentence; each entry whose statute fixes the day a
// term begins carries it; the township tax collector and auditors are township officers (O-K).
// Philadelphia's council and mayor entries take the same from the Home Rule Charter.
// Run on the merged template with the registered module, over this family's saved units.
type PowerRow = [power: string, relevance: number];

const BOROUGH_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 3],
  ['tax-abatements', 2],
  ['water-supply-rates', 3],
  ['public-power-governance', 3],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['public-employee-bargaining', 2],
  ['public-fund-investment', 3],
];
// The mayor's approval or veto of every ordinance and of the tax ordinance (8 Pa.C.S. § 3301.3),
// and the mayor's control of the police force (§ 1123.1(a)).
const BOROUGH_MAYOR: readonly PowerRow[] = [
  ['zoning-land-use', 2],
  ['property-tax-levy', 2],
  ['police-jail-budget', 2],
];
const CITY_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 3],
  ['tax-abatements', 2],
  ['water-supply-rates', 3],
  ['public-power-governance', 3],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['public-employee-bargaining', 2],
  ['public-fund-investment', 3],
];
// The mayor of a city of the third class sits on council and has no veto (11 Pa.C.S. §§ 11002,
// 11018.2(b)); the chief of police obeys the mayor's orders (§ 12007).
const CITY_MAYOR: readonly PowerRow[] = [
  ['zoning-land-use', 2],
  ['property-tax-levy', 2],
  ['police-jail-budget', 2],
];
const SUPERVISORS: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 3],
  ['tax-abatements', 2],
  ['water-supply-rates', 3],
  ['police-jail-budget', 3],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['public-employee-bargaining', 2],
  ['public-fund-investment', 3],
];
// Philadelphia's council, from its Home Rule Charter: the Planning Commission's recommendation
// before any zoning bill (§ 2-307), the revenue ordinance that balances the budget (§ 2-302), the
// operating budget's appropriations (§ 2-300(2)), minimum wage ordinances (§ 2-309(5)), contract
// disclosures of campaign contributions (§ 2-309(3)), landlord and tenant ordinances the Fair
// Housing Commission enforces (§ 4-2600(a)) and the water rate board (§ 5-801).
const PHILADELPHIA_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 2],
  ['police-jail-budget', 2],
  ['local-wage-labor-standards', 2],
  ['local-campaign-finance', 2],
  ['rent-tenant-rules', 2],
  ['water-supply-rates', 2],
];
const PHILADELPHIA_MAYOR: readonly PowerRow[] = [
  ['police-jail-budget', 2],
  ['public-employee-bargaining', 2],
];
const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'borough-mayor': BOROUGH_MAYOR,
  'borough-council': BOROUGH_COUNCIL,
  'borough-tax-collector': [['public-fund-investment', 1]],
  'borough-auditors': [['public-fund-investment', 2]],
  'borough-controller': [['public-fund-investment', 2]],
  'city-mayor': CITY_MAYOR,
  'city-council': CITY_COUNCIL,
  'city-controller': [['pension-investment', 2]],
  'city-treasurer': [['public-fund-investment', 2]],
  'philadelphia-mayor': PHILADELPHIA_MAYOR,
  'philadelphia-council-at-large': PHILADELPHIA_COUNCIL,
  'philadelphia-council-district': PHILADELPHIA_COUNCIL,
  'municipal-mayor': BOROUGH_MAYOR,
  'municipal-council': BOROUGH_COUNCIL,
  'township-supervisors': SUPERVISORS,
  'township-tax-collector': [['public-fund-investment', 1]],
  'township-auditors': [['public-employee-bargaining', 1]],
  'first-class-township-commissioners': [['tax-abatements', 2]],
  'first-class-township-tax-collector': [['public-fund-investment', 1]],
};
const SOURCE_HOSTS = ['https://www.palegis.us/', 'https://www.legis.state.pa.us/'];
// Philadelphia's entries cite the Home Rule Charter as American Legal Publishing prints it, or the
// First Class City Government Law on legis.state.pa.us.
const CHARTER_HOSTS = ['https://codelibrary.amlegal.com/codes/philadelphia/'];
/** The hosts an entry's quoted rows may cite. */
function hostsFor(key: string): readonly string[] {
  return key.startsWith('philadelphia-') ? [...CHARTER_HOSTS, ...SOURCE_HOSTS] : SOURCE_HOSTS;
}
// The first Monday of January after the November municipal election (8 Pa.C.S. § 806(b); 11
// Pa.C.S. § 10701(a)(2); 53 P.S. §§ 65403(a), 65404(a), 65406(a); Philadelphia Home Rule Charter
// §§ 2-100, 3-400).
const FIRST_MONDAY_OF_JANUARY_AFTER = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Pennsylvania statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;
  let ownKeys: Set<string>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: paRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal') as {
      government_types: { offices: { key: string }[] }[];
    };
    ownKeys = new Set(own.government_types.flatMap((t) => t.offices.map((o) => o.key)));
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key && ownKeys.has(o.key));
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!ownKeys.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(
            hostsFor(o.key).some((host) => p.source_url.startsWith(host)),
            p.source_url,
          ).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [string, string, string][] = [
      [SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Mayor', 'borough-mayor'],
      [SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Council', 'borough-council'],
      [SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Tax Collector', 'borough-tax-collector'],
      [MCKEESPORT, 'McKeesport city Mayor', 'city-mayor'],
      [MCKEESPORT, 'McKeesport city Council', 'city-council'],
      [MCKEESPORT, 'McKeesport city Treasurer', 'city-treasurer'],
      [KILBUCK, 'Kilbuck township Board of Supervisors', 'township-supervisors'],
      [KILBUCK, 'Kilbuck township Tax Collector', 'township-tax-collector'],
      [KILBUCK, 'Kilbuck township Auditor', 'township-auditors'],
      [PHILADELPHIA, 'Philadelphia city Council Member at Large', 'philadelphia-council-at-large'],
      [
        PHILADELPHIA,
        'Philadelphia city Council Member, District 1',
        'philadelphia-council-district',
      ],
    ];
    for (const [jurisdiction, title, key] of cases) {
      const expected = STATUTE_POWERS[key] ?? [];
      expect(powerRows(jurisdiction, title), title).toEqual(
        byPower(
          entry(key).powers.map(
            (p, i) => [expected[i]?.[0] ?? '', expected[i]?.[1], p.quote, p.source_url] as const,
          ),
        ),
      );
    }
    // One quote checked by hand: the borough council's tax levy (8 Pa.C.S. § 1302(a)).
    const levy = powerRows(SEWICKLEY_HEIGHTS, 'Sewickley Heights borough Council').find(
      (r) => r[0] === 'property-tax-levy',
    );
    expect(levy?.[2]?.startsWith('The council of the borough shall have power')).toBe(true);
    // And one from the charter: Philadelphia's minimum wage ordinances (§ 2-309(5)).
    const wage = powerRows(PHILADELPHIA, 'Philadelphia city Council Member at Large').find(
      (r) => r[0] === 'local-wage-labor-standards',
    );
    expect(wage?.[2]).toBe(
      "Council's power to enact Minimum Wage and Benefits Ordinances is hereby confirmed",
    );
  });

  it('defaults stay where the pass wrote no powers', () => {
    // Philadelphia's mayor carries quoted First Class City executive powers (53 P.S. §§ 12121,
    // 12122); a third-class city controller carries pension-investment from 11 Pa.C.S. § 14341(a);
    // a placeholder office has no expanded power rows even though its template entry records them.
    expect(entry('philadelphia-mayor').powers.map((p) => [p.power, p.relevance])).toEqual(
      PHILADELPHIA_MAYOR,
    );
    expect(
      powerRows(PHILADELPHIA, 'Philadelphia city Mayor').map((r) => [
        r[0],
        r[1],
        r[2] !== null,
        r[3],
      ]),
    ).toEqual([
      [
        'police-jail-budget',
        2,
        true,
        'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1919/0/0274..HTM',
      ],
      [
        'public-employee-bargaining',
        2,
        true,
        'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1919/0/0274..HTM',
      ],
    ]);
    expect(
      powerRows(MCKEESPORT, 'McKeesport city Controller').map((r) => [r[0], r[1], r[2] !== null]),
    ).toEqual([['pension-investment', 2, true]]);
    expect(powerRows(PITTSBURGH, 'Pittsburgh city Mayor')).toEqual([]);
    expect(powerRows(PITTSBURGH, 'Pittsburgh city Council')).toEqual([]);
  });

  it('terms start as the law says', () => {
    const citations: Readonly<Record<string, string>> = {
      'borough-mayor': '8 Pa.C.S. § 806(b)',
      'borough-council': '8 Pa.C.S. § 806(b)',
      'borough-tax-collector': '8 Pa.C.S. § 806(b)',
      'borough-auditors': '8 Pa.C.S. § 806(b)',
      'borough-controller': '8 Pa.C.S. § 806(b)',
      'city-mayor': '11 Pa.C.S. § 10701(a)(2)',
      'city-council': '11 Pa.C.S. § 10701(a)(2)',
      'city-controller': '11 Pa.C.S. § 10701(a)(2)',
      'city-treasurer': '11 Pa.C.S. § 10701(a)(2)',
      'township-supervisors': '53 P.S. § 65403(a)',
      'township-auditors': '53 P.S. § 65404(a)',
      'township-tax-collector': '53 P.S. § 65406(a)',
      'philadelphia-council-at-large': 'Philadelphia Home Rule Charter § 2-100',
      'philadelphia-council-district': 'Philadelphia Home Rule Charter § 2-100',
      'philadelphia-mayor': 'Philadelphia Home Rule Charter § 3-400',
    };
    for (const [key, citation] of Object.entries(citations)) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([
        FIRST_MONDAY_OF_JANUARY_AFTER,
        citation,
      ]);
      expect(
        hostsFor(key).some((host) => start?.source_url.startsWith(host) === true),
        key,
      ).toBe(true);
    }
    // The November 2025 election seats its officers on Monday 5 January 2026; the 2027 election on
    // Monday 3 January 2028.
    const borough = entry('borough-council').term_start?.value;
    expect(borough === undefined ? null : termStartDate(borough, 2025)).toBe('2026-01-05');
    const township = entry('township-supervisors').term_start?.value;
    expect(township === undefined ? null : termStartDate(township, 2027)).toBe('2028-01-03');
    // A Philadelphia mayor elected in November 2027 (charter § 3-200: 1951 and every fourth year)
    // and the council elected with the mayor take office on Monday 3 January 2028.
    for (const key of ['philadelphia-mayor', 'philadelphia-council-district']) {
      const start = entry(key).term_start?.value;
      expect(start === undefined ? null : termStartDate(start, 2027), key).toBe('2028-01-03');
    }
    // The bodies each unit sets are not read for a term start.
    for (const key of ['municipal-mayor', 'municipal-council']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    const firstClassKeys = entry('first-class-township-tax-collector').applies_to?.unit_keys ?? [];
    expect(firstClassKeys).toHaveLength(91);
    for (const key of ['township-tax-collector', 'township-auditors']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set], key).toEqual([
        'township-officer',
        'pa_muni_regular',
        'pa_muni_borough_township',
      ]);
      const noAuditorCharterTownships = [
        'census:133657',
        'census:133708',
        'census:174196',
        'census:174208',
        'census:174322',
        'census:174559',
        'census:174629',
        'census:202491',
        'census:205766',
        'census:209294',
        'census:209387',
      ];
      const expectedExcluded =
        key === 'township-auditors'
          ? [
              ...firstClassKeys.filter((k) => k !== 'census:112089' && k !== 'census:194878'),
              ...noAuditorCharterTownships,
            ].sort()
          : firstClassKeys;
      expect(e.applies_to?.exclude_unit_keys, key).toEqual(expectedExcluded);
    }
    expect(
      officesOf(merged, KILBUCK)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder, o.district_key])
        .sort(),
    ).toEqual([
      ['Kilbuck township Auditor', 3, false, 'tiger:cousub:4200339624'],
      ['Kilbuck township Tax Collector', 1, false, 'tiger:cousub:4200339624'],
    ]);
    // Collecting tax does not confer levy authority, though Local Tax Collection Law § 5.2
    // governs the official municipal deposit account (72 P.S. § 5511.5b). Under § 901(a), the
    // auditors set pay for supervisors in their capacity as township employees.
    expect(powerRows(KILBUCK, 'Kilbuck township Tax Collector')).toEqual([
      [
        'public-fund-investment',
        1,
        expect.stringContaining('No payment of taxes shall be deposited'),
        'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1945/0/0394..HTM',
      ],
    ]);
    expect(powerRows(KILBUCK, 'Kilbuck township Auditor')).toEqual([
      [
        'public-employee-bargaining',
        1,
        expect.stringContaining('for supervisors employed by the township'),
        'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1933/0/0069..HTM',
      ],
    ]);
    // The supervisors and the taxing authorities fix the tax collector's pay within a share of the
    // taxes collected (72 P.S. § 5511.35(a)); the supervisors' own pay is set by ordinance within
    // the caps of 53 P.S. § 65606(a); township auditors' pay is likewise marked local.
    const pay = (key: string) => [entry(key).pay, entry(key).pay_range];
    expect(pay('township-tax-collector')).toEqual([{ local: true }, null]);
    expect(pay('township-supervisors')).toEqual([{ local: true }, null]);
    expect(pay('township-auditors')).toEqual([{ local: true }, null]);
  });

  it('models verified Pennsylvania borough auditors, controllers, and non-elected municipal offices', async () => {
    const tablePath = join(repoRoot(), 'data', 'pa-borough-auditors.yaml');
    const table = parseYaml(await readFile(tablePath, 'utf8'), 'pa-borough-auditors.yaml') as {
      boroughs: { unit_key: string; status: string; seats: number }[];
      protected_ballot_offices: { unit_key: string; unit: string; office: string }[];
      reviewed_offices: { unit_key: string; unit: string; office: string; status: string }[];
    };
    const byStatus = (st: string) => table.boroughs.filter((b) => b.status === st);
    expect(table.boroughs).toHaveLength(952);
    expect(byStatus('three_auditors')).toHaveLength(159);
    expect(byStatus('one_controller')).toHaveLength(10);
    expect(byStatus('none')).toHaveLength(765);
    expect(byStatus('ended_after_2023')).toHaveLength(8);
    expect(byStatus('hold')).toHaveLength(8);
    expect(byStatus('borough_ended')).toHaveLength(2);
    expect(table.protected_ballot_offices).toHaveLength(42);
    expect(table.reviewed_offices).toHaveLength(97);
    expect(
      table.reviewed_offices.filter((r) => r.status === 'elected' || r.status === 'elected_copy'),
    ).toHaveLength(52);
    expect(table.reviewed_offices.filter((r) => r.status === 'not_elected')).toHaveLength(29);
    expect(table.reviewed_offices.filter((r) => r.status === 'open')).toHaveLength(16);

    const auditors = entry('borough-auditors');
    const controller = entry('borough-controller');
    const auditorExcluded = new Set(auditors.applies_to?.exclude_unit_keys ?? []);
    const controllerUnits = new Set(controller.applies_to?.unit_keys ?? []);

    // 765 none + 10 controller + 8 ended after 2023 + 2 merged boroughs = 785 excluded.
    expect(auditorExcluded.size).toBe(785);
    expect(controllerUnits.size).toBe(10);
    expect([controller.seats.count?.value, controller.term_years?.value]).toEqual([1, 4]);

    // Every confirmed three-auditor borough (159) and held borough (8) remains on borough-auditors.
    for (const row of [...byStatus('three_auditors'), ...byStatus('hold')]) {
      expect(auditorExcluded.has(row.unit_key), row.unit_key).toBe(false);
      expect(controllerUnits.has(row.unit_key), row.unit_key).toBe(false);
    }
    // Every one-controller borough (10) gets borough-controller and not borough-auditors.
    for (const row of byStatus('one_controller')) {
      expect(auditorExcluded.has(row.unit_key), row.unit_key).toBe(true);
      expect(controllerUnits.has(row.unit_key), row.unit_key).toBe(true);
    }
    // Every non-electing, post-2023-ended, and merged borough gets neither auditors nor controller.
    for (const row of [
      ...byStatus('none'),
      ...byStatus('ended_after_2023'),
      ...byStatus('borough_ended'),
    ]) {
      expect(auditorExcluded.has(row.unit_key), row.unit_key).toBe(true);
      expect(controllerUnits.has(row.unit_key), row.unit_key).toBe(false);
    }

    // All 42 ballot-confirmed protected offices remain active (38 borough auditors, East Deer &
    // O'Hara township auditors, Duquesne & Aliquippa city controllers).
    const townshipAuditorExcl = new Set(
      entry('township-auditors').applies_to?.exclude_unit_keys ?? [],
    );
    const cityControllerExcl = new Set(
      entry('city-controller').applies_to?.exclude_unit_keys ?? [],
    );
    for (const row of table.protected_ballot_offices) {
      if (row.unit.endsWith('borough')) {
        expect(auditorExcluded.has(row.unit_key), row.unit).toBe(false);
      } else if (row.unit.endsWith('township')) {
        expect(townshipAuditorExcl.has(row.unit_key), row.unit).toBe(false);
      } else {
        expect(cityControllerExcl.has(row.unit_key), row.unit).toBe(false);
      }
    }

    // Verified non-elected borough and third-class city mayors are excluded while open doubt
    // boroughs (Ashville, Norristown) stay untouched.
    const boroughMayorExcl = new Set(entry('borough-mayor').applies_to?.exclude_unit_keys ?? []);
    const cityMayorExcl = new Set(entry('city-mayor').applies_to?.exclude_unit_keys ?? []);
    expect([...boroughMayorExcl].sort()).toEqual([
      'census:174091',
      'census:187275',
      'census:209234',
    ]);
    expect([...cityMayorExcl].sort()).toEqual(['census:133587', 'census:174047', 'census:205261']);
    expect(boroughMayorExcl.has('census:139783')).toBe(false); // Ashville borough (open)
    expect(boroughMayorExcl.has('census:174061')).toBe(false); // Norristown borough (open)

    // Spot-check McKees Rocks (controller) and Adamstown (auditors) through entriesFor.
    expect(entriesFor('city', 'McKees Rocks borough', 'census:209220')).toEqual([
      'borough-controller',
      'borough-council',
      'borough-mayor',
      'borough-tax-collector',
    ]);
    expect(entriesFor('city', 'Adamstown borough', 'census:133568')).toEqual([
      'borough-auditors',
      'borough-council',
      'borough-mayor',
      'borough-tax-collector',
    ]);
  });
});
