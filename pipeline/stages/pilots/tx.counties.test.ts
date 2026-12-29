// Texas's counties fragment, alone (D-950, D-951): checked as a fragment, composed with the base
// module (whose ids every entry names) and the counties part, and expanded over four saved units
// (Galveston, whose treasurer's office the constitution abolishes; Delta, Franklin and Hopkins,
// whose voters elect the 8th Judicial District's district attorney). Every expected value is
// written by hand from the fragment, the saved units and the cited sources; only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txRules } from '@citizenrun/rules/states/tx';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import {
  TX_COUNTIES_BASE_SCHEDULES,
  TX_COUNTIES_BASE_TRACK_SETS,
  txCountiesPart,
} from '@citizenrun/rules/states/tx/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { parseYaml } from '../../lib/yaml.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'counties.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'counties');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
/** The saved units. */
const DELTA = 'census:175873';
const GALVESTON = 'census:175884';
const HOPKINS = 'census:175897';
const FRANKLIN = 'census:209533';
/** The offices the counties family gives, so the stubbed sections' offices are left out. */
const FAMILY_TYPES = new Set([
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'county-row-other',
]);
/** The milestone 2 keys of the county type, kept in their order (PIPE-slugs). */
const MILESTONE_2_KEYS = [
  'county-judge',
  'county-commissioner-precinct-1',
  'county-commissioner-precinct-2',
  'county-commissioner-precinct-3',
  'county-commissioner-precinct-4',
  'county-clerk',
  'district-clerk',
  'sheriff',
  'tax-assessor-collector',
];
/**
 * The row offices written after the treasurer, once the merged county type had room for them: the
 * criminal district attorneys (Gov't Code § 44.001), the county attorneys (Const. art. V, § 21) and
 * the county surveyor (Const. art. XVI, § 44(a)).
 */
const ROW_OFFICE_KEYS = [
  'criminal-district-attorney-1',
  'criminal-district-attorney-2',
  'criminal-district-attorney-3',
  'county-attorney-1',
  'county-attorney-2',
  'county-attorney-3',
  'county-attorney-4',
  'county-attorney-5',
  'county-attorney-6',
  'county-attorney-7',
  'county-attorney-8',
  'county-attorney-civil',
  'county-surveyor',
  'constable',
  'appraisal-district-director',
];

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids that neither the
 * base nor the counties part exports. A test-only part declares those ids, and only those, with no
 * contests, so the merged template validates while every id of this fragment is the base's.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !txBaseRules.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !txBaseRules.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'TX',
    holidays: (year) => txBaseRules.holidays(year),
    base: txBaseRules,
    parts: [txCountiesPart, stubs],
  });
}

let fragmentText: string;
let fragment: StateTemplate;
let wholeText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = parseYaml(fragmentText, 'counties.yaml') as StateTemplate;
  const whole = await fragmentTemplateForTest(FRAGMENT);
  wholeText = whole.text;
  template = whole.template;
  rules = withStubbedIds(template);
  dir = await mkdtemp(join(tmpdir(), 'tx-counties-'));
  const templatePath = join(dir, 'tx.yaml');
  await writeFile(templatePath, serializeTemplate(template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function countyType() {
  const types = template.government_types.filter((t) => t.kind === 'county');
  expect(types).toHaveLength(1);
  const [county] = types;
  if (county === undefined) {
    throw new Error('no county type');
  }
  return county;
}

/** The family's offices of one saved unit: title, type, seats, district, placeholder. */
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

/** The titles PIPE-expand step 2 gives a county unit of this name and population. */
function titlesFor(name: string, population: number): string[] {
  const holds = (entry: StateTemplate['statewide'][number]) => {
    const pattern = entry.applies_to?.name_pattern ?? null;
    const min = entry.applies_to?.population_min ?? null;
    return (
      (pattern === null || patternMatches(pattern, name)) && (min === null || population >= min)
    );
  };
  return countyType()
    .offices.filter((e) => e.placeholder !== true && holds(e))
    .map((entry) =>
      entry.title
        .replace('{jurisdiction}', name)
        .replace('{label}', entry.seats.label_pattern ?? ''),
    )
    .sort();
}

describe('Texas counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'TX' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(wholeText, {
      state: 'TX',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names only the base's ids", () => {
    const entries = [...countyType().offices, ...fragment.statewide];
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...TX_COUNTIES_BASE_SCHEDULES].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...TX_COUNTIES_BASE_TRACK_SETS].sort(),
    );
    expect(txCountiesPart.schedules).toEqual([]);
    expect(txCountiesPart.trackSets).toEqual([]);
    // Each commissioners court sets its officers' pay (Local Gov't Code § 152.013, D-317).
    expect(fragment.county_pay).toBe('local');
    expect(txCountiesPart.countyPay).toBeUndefined();
  });

  it('the milestone 2 county offices are kept and the treasurer and row offices are added', () => {
    const fragmentCounty = fragment.government_types.find((t) => t.key === 'county');
    expect(fragmentCounty?.offices.map((o) => o.key)).toEqual([
      ...MILESTONE_2_KEYS,
      'county-treasurer',
      ...ROW_OFFICE_KEYS,
    ]);
    const treasurer = fragmentCounty?.offices.find((o) => o.key === 'county-treasurer');
    // Tex. Const. art. XVI, § 44(a): a treasurer in each county for four years; § 44(b), (d),
    // Appendix Note 1(k), and TLC Constamend1876.pdf: ten counties abolished the office;
    // Local Gov't Code § 83.001: elected with the governor (2026, 2030).
    expect(treasurer?.office_type).toBe('county-treasurer');
    expect(treasurer?.applies_to?.name_pattern).toBe(
      '^(?!(?:Andrews|Bee|Bexar|Collin|El Paso|Fayette|Galveston|Gregg|Nueces|Tarrant) County$)',
    );
    expect(treasurer?.term_years?.value).toBe(4);
    expect(treasurer?.term_years?.citation).toBe('Tex. Const. art. 16, § 44(a)');
    expect(treasurer?.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 2026 }]);
    expect([treasurer?.schedule, treasurer?.track_set]).toEqual([
      'tx_county_general',
      'tx_partisan',
    ]);
  });

  it('district attorneys stand on the counties their section names', () => {
    const das = fragment.statewide;
    expect(das).toHaveLength(82);
    const sets = new Map(fragment.county_sets.map((s) => [s.id, s]));
    expect(sets.size).toBe(fragment.county_sets.length);
    for (const da of das) {
      expect(da.office_type, da.key).toBe('district-attorney');
      expect(da.key, da.key).toMatch(/^district-attorney-[a-z0-9-]+$/);
      expect(da.seats.count?.citation, da.key).toMatch(/^Tex\. Gov't Code § 43\.1\d*$/);
      expect(da.seats.count?.quote, da.key).toMatch(/^The voters of .+ elect a district attorney/);
      // Const. art. V, § 21: four years. No text read gives their years, so no election (D-923).
      expect(da.term_years?.value, da.key).toBe(4);
      expect(da.term_years?.citation, da.key).toBe('Tex. Const. art. 5, § 21');
      expect([da.schedule, da.stagger], da.key).toEqual(['tx_no_public_election', []]);
      expect(da.wikidata_position, da.key).toBeNull();
      const union = da.district?.county_union ?? '';
      expect(union, da.key).toMatch(/^da-/);
      const set = sets.get(union);
      expect(
        set?.counties.every((g) => /^48\d{3}$/.test(g)),
        da.key,
      ).toBe(true);
    }
    expect(fragment.county_sets.every((s) => s.id.startsWith('da-'))).toBe(true);
    // § 43.104: the 8th Judicial District's attorney, elected by Delta, Franklin and Hopkins.
    const eighth = das.find((d) => d.key === 'district-attorney-8');
    expect(eighth?.title).toBe('District Attorney, 8th Judicial District');
    expect(sets.get(eighth?.district?.county_union ?? '')?.counties).toEqual([
      '48119',
      '48159',
      '48223',
    ]);
    // § 43.119 names two districts; § 43.180 and § 43.182 name counties, not a district.
    expect(das.find((d) => d.key === 'district-attorney-33')?.title).toBe(
      'District Attorney, 33rd and 424th Judicial Districts',
    );
    expect(das.find((d) => d.key === 'district-attorney-harris-county')?.title).toBe(
      'Harris County District Attorney',
    );
    expect(das.find((d) => d.key === 'district-attorney-kleberg-kenedy')?.title).toBe(
      'District Attorney for Kleberg and Kenedy Counties',
    );
    // A district by number takes the composition the courts family cites (Gov't Code ch. 24).
    const second = sets.get('da-judicial-district-2');
    expect(second?.citation).toBe("Tex. Gov't Code § 24.102(a)");
    expect(second?.counties).toEqual(['48073']);
  });

  it('each county gets the offices its population and the constitution give', () => {
    // The family's share of the full-state check: the county judge, commissioners, clerks and
    // sheriff apply to every county unit, so none is left without an office.
    expect(countyType().offices.filter((o) => o.applies_to === null).length).toBeGreaterThan(0);
    const fixed = [
      'Commissioner, Precinct 1',
      'Commissioner, Precinct 2',
      'Commissioner, Precinct 3',
      'Commissioner, Precinct 4',
      'Clerk',
      'District Clerk',
      'Judge',
      'Sheriff',
    ];
    const titles = (name: string, extra: string[]) =>
      [...fixed, ...extra].map((t) => `${name} ${t}`).sort();
    // Galveston elects a criminal district attorney (Gov't Code § 44.001), so no county attorney
    // (art. V, § 21); every county elects a surveyor (art. XVI, § 44(a)).
    expect(titlesFor('Galveston County', 367_407)).toEqual(
      titles('Galveston County', [
        'Appraisal District Board of Directors',
        'Constable',
        'Criminal District Attorney',
        'Surveyor',
        'Tax Assessor-Collector',
      ]),
    );
    // Tex. Tax Code § 6.0301(a) + Tex. Gov't Code § 311.005(3): Wise County was 68,631 in the
    // 2020 federal decennial census, so it is excluded even when post-2020 estimates exceed 75,000.
    expect(titlesFor('Wise County', 78_097)).not.toContain(
      'Wise County Appraisal District Board of Directors',
    );
    expect(titlesFor('Hopkins County', 38_784)).toEqual(
      titles('Hopkins County', [
        'Attorney',
        'Constable',
        'Surveyor',
        'Tax Assessor-Collector',
        'Treasurer',
      ]),
    );
    // Under 10,000 the sheriff is the assessor-collector (art. VIII, § 14(b)).
    expect(titlesFor('Delta County', 5_647)).toEqual(
      titles('Delta County', ['Attorney', 'Constable', 'Surveyor', 'Treasurer']),
    );
    // Mills, Reagan, and Roberts counties abolished the office of Constable (Tex. Const. art. 5, § 18(e)).
    for (const abolished of ['Mills County', 'Reagan County', 'Roberts County']) {
      expect(titlesFor(abolished, 5_000), abolished).not.toContain(`${abolished} Constable`);
    }
  });

  it('omits county surveyor in the 14 Texas counties that constitutionally abolished the office', () => {
    const surveyor = countyType().offices.find((o) => o.key === 'county-surveyor');
    expect(surveyor).toBeDefined();
    if (surveyor === undefined) return;
    const abolished: readonly [string, string][] = [
      ['census:135035', 'Collin County'],
      ['census:175871', 'Dallas County'],
      ['census:175874', 'Denton County'],
      ['census:175879', 'El Paso County'],
      ['census:183772', 'Henderson County'],
      ['census:135067', 'Randall County'],
      ['census:175853', 'Bexar County'],
      ['census:175860', 'Cass County'],
      ['census:194114', 'Ector County'],
      ['census:113485', 'Garza County'],
      ['census:175891', 'Harris County'],
      ['census:183774', 'Smith County'],
      ['census:175958', 'Webb County'],
      ['census:175919', 'McLennan County'],
    ];
    for (const [unitKey, countyName] of abolished) {
      expect(titlesFor(countyName, 500_000), countyName).not.toContain(`${countyName} Surveyor`);
      expect(appliesTo(surveyor, 'county-surveyor', countyName, 500_000, unitKey), unitKey).toBe(
        false,
      );
      expect(
        appliesTo(surveyor, 'county-surveyor', 'Other County', 500_000, unitKey),
        unitKey,
      ).toBe(false);
    }
    expect(appliesTo(surveyor, 'county-surveyor', 'Galveston County', 367_407, GALVESTON)).toBe(
      true,
    );
    expect(appliesTo(surveyor, 'county-surveyor', 'Hopkins County', 38_784, HOPKINS)).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    const galveston = 'tiger:county:48167';
    // The commissioners sit on their precincts, which no loaded layer draws: each is the county's
    // parent fallback district (milestone 2's entries).
    const precinct = (n: number) => `parent_fallback:census:175884:precinct-${String(n)}`;
    expect(familyOffices(GALVESTON)).toEqual([
      [
        'Galveston County Appraisal District Board of Directors',
        'board-of-review',
        3,
        galveston,
        false,
      ],
      ['Galveston County Clerk', 'county-clerk', 1, galveston, false],
      ['Galveston County Commissioner, Precinct 1', 'county-commission', 1, precinct(1), false],
      ['Galveston County Commissioner, Precinct 2', 'county-commission', 1, precinct(2), false],
      ['Galveston County Commissioner, Precinct 3', 'county-commission', 1, precinct(3), false],
      ['Galveston County Commissioner, Precinct 4', 'county-commission', 1, precinct(4), false],
      ['Galveston County Constable', 'county-row-other', 1, galveston, false],
      ['Galveston County Criminal District Attorney', 'district-attorney', 1, galveston, false],
      ['Galveston County District Clerk', 'county-row-other', 1, galveston, false],
      ['Galveston County Judge', 'county-executive', 1, galveston, false],
      ['Galveston County Sheriff', 'sheriff', 1, galveston, false],
      ['Galveston County Surveyor', 'county-row-other', 1, galveston, false],
      ['Galveston County Tax Assessor-Collector', 'county-assessor', 1, galveston, false],
    ]);
    expect(
      familyOffices(HOPKINS)
        .filter(([, type]) => type === 'county-treasurer' || type === 'county-assessor')
        .sort(),
    ).toEqual([
      ['Hopkins County Tax Assessor-Collector', 'county-assessor', 1, 'tiger:county:48223', false],
      ['Hopkins County Treasurer', 'county-treasurer', 1, 'tiger:county:48223', false],
    ]);
    expect(
      familyOffices(DELTA)
        .filter(([, type]) => type === 'county-treasurer' || type === 'county-assessor')
        .sort(),
    ).toEqual([['Delta County Treasurer', 'county-treasurer', 1, 'tiger:county:48119', false]]);
    expect(familyOffices(FRANKLIN).map(([title]) => title)).toContain('Franklin County Treasurer');
  });

  it("the 8th Judicial District's attorney sits on its three counties", () => {
    const das = officesOf(run, 'state:TX').filter((o) => o.office_type_id === 'district-attorney');
    expect(das.map((o) => [o.title, o.seats, o.placeholder, o.term_years])).toEqual([
      ['District Attorney, 8th Judicial District', 1, false, 4],
    ]);
    // No text read gives the district attorneys' years: no election (D-923).
    expect(electionsOf(run, das[0]?.slug ?? '')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 9 December 2026 to 1,095 days after it. The treasurer is
    // elected with the governor (Local Gov't Code § 83.001): the 2026 primaries, runoffs and general
    // election; the next, in 2030, is after the window.
    const treasurer = officeTitled(HOPKINS, 'Hopkins County Treasurer');
    expect(dates(treasurer.slug)).toEqual([
      '2026-03-03 primary democratic',
      '2026-03-03 primary republican',
      '2026-05-26 primary_runoff democratic',
      '2026-05-26 primary_runoff republican',
      '2026-11-03 general',
      '2030-03-05 primary democratic',
      '2030-03-05 primary republican',
      '2030-05-28 primary_runoff democratic',
      '2030-05-28 primary_runoff republican',
      '2030-11-05 general',
    ]);
    const general = electionsOf(run, treasurer.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.petition_due]),
    ).toEqual([['independent', '2025-12-08', '2026-06-25']]);
  });
});

const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'tx');
const STATUTES = 'https://tcss.legis.texas.gov/resources/';
/** Gov't Code § 601.003(a): a county or district term begins on January 1 after the election. */
const JANUARY_FIRST = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Texas statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: txRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) throw new Error(`no county entry ${key}`);
    return found;
  }

  /**
   * The family's district attorney entries (Gov't Code ch. 43), from the fragment: the expansion's
   * template keeps only those whose county union meets a saved unit.
   */
  function districtAttorneys() {
    return fragment.statewide;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powerRows(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // Local Gov't Code § 116.112(a): the commissioners court may direct the treasurer to invest
    // county funds, so the treasurer shares the decision.
    const treasurer = countyEntry('county-treasurer');
    expect(treasurer.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['public-fund-investment', 2, "Tex. Local Gov't Code § 116.112(a)"],
    ]);
    expect(treasurer.powers[0]?.source_url).toBe(`${STATUTES}LG/htm/LG.116.htm`);
    expect(powerRows(mergedOffice(HOPKINS, 'Hopkins County Treasurer').slug)).toEqual(
      treasurer.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]),
    );
    // Code Crim. Proc. art. 2A.102(a): each district attorney represents the state in every
    // criminal case of the district courts of the district.
    const das = districtAttorneys();
    expect(das).toHaveLength(82);
    for (const da of das) {
      expect(
        da.powers.map((p) => [p.power, p.relevance, p.citation, p.source_url]),
        da.key,
      ).toEqual([
        [
          'charging-decisions',
          3,
          'Tex. Code Crim. Proc. art. 2A.102(a)',
          `${STATUTES}CR/htm/CR.2A.htm`,
        ],
      ]);
      expect(da.powers[0]?.quote, da.key).toBe(
        "Each district attorney shall represent the state in all criminal cases in the district courts of the attorney's district and in appeals from those cases.",
      );
    }
    const eighth = mergedOffice('state:TX', 'District Attorney, 8th Judicial District');
    const eighthEntry = das.find((d) => d.key === 'district-attorney-8');
    expect(powerRows(eighth.slug)).toEqual(
      (eighthEntry?.powers ?? []).map((p) => [p.power, p.relevance, p.quote, p.source_url]),
    );
    // Code Crim. Proc. art. 2A.103(a): the county attorney represents the state in the criminal
    // cases of the county's courts below the district courts. Each saved county elects one.
    const general = ROW_OFFICE_KEYS.filter((key) => /^county-attorney-\d+$/.test(key));
    for (const key of general) {
      expect(
        countyEntry(key).powers.map((p) => [p.power, p.relevance, p.citation, p.source_url]),
        key,
      ).toEqual([
        [
          'charging-decisions',
          3,
          'Tex. Code Crim. Proc. art. 2A.103(a)',
          `${STATUTES}CR/htm/CR.2A.htm`,
        ],
      ]);
    }
    for (const [unit, title] of [
      [HOPKINS, 'Hopkins County Attorney'],
      [DELTA, 'Delta County Attorney'],
      [FRANKLIN, 'Franklin County Attorney'],
    ] as const) {
      const entry = general
        .map((key) => countyEntry(key))
        .find((e) =>
          patternMatches(e.applies_to?.name_pattern ?? '', title.replace(' Attorney', '')),
        );
      expect(entry, title).toBeDefined();
      expect(powerRows(mergedOffice(unit, title).slug), title).toEqual(
        (entry?.powers ?? []).map((p) => [p.power, p.relevance, p.quote, p.source_url]),
      );
    }
  });

  it('county attorneys and criminal district attorneys stand where the law elects them', () => {
    const names = (key: string) =>
      (/^\^\((.*)\) County\$$/.exec(countyEntry(key).applies_to?.name_pattern ?? '')?.[1] ?? '')
        .split('|')
        .filter((name) => name !== '');
    const criminal = ROW_OFFICE_KEYS.filter((key) => key.startsWith('criminal-')).flatMap(names);
    const county = ROW_OFFICE_KEYS.filter((key) => key.startsWith('county-attorney-')).flatMap(
      names,
    );
    // Gov't Code § 44.001 names 50 counties; art. V, § 21 elects a county attorney in every other
    // county, each county in one entry only.
    expect(criminal).toHaveLength(50);
    expect(county).toHaveLength(254 - 50);
    expect(new Set([...criminal, ...county]).size).toBe(254);
    // Gov't Code §§ 45.168, 45.171, 45.179, 45.193, 45.201, 45.261, 45.270, 45.340 and 45.341 give
    // these county attorneys civil matters: art. 2A.103(a) is not quoted for them, and their entry
    // writes no power.
    expect(names('county-attorney-civil')).toEqual([
      'Ector',
      'El Paso',
      'Fort Bend',
      'Grimes',
      'Harris',
      'Matagorda',
      'Montgomery',
      'Webb',
      'Wharton',
    ]);
    expect(countyEntry('county-attorney-civil').powers).toEqual([]);
    for (const key of ROW_OFFICE_KEYS.filter(
      (k) => k !== 'county-surveyor' && k !== 'constable' && k !== 'appraisal-district-director',
    )) {
      const entry = countyEntry(key);
      expect([entry.office_type, entry.schedule, entry.track_set], key).toEqual([
        'district-attorney',
        'tx_no_public_election',
        'tx_partisan',
      ]);
    }
    // Art. XVI, § 44(a): a surveyor in each county except the 14 that constitutionally abolished it.
    const surveyor = countyEntry('county-surveyor');
    expect([
      surveyor.office_type,
      surveyor.applies_to?.name_pattern,
      surveyor.applies_to?.exclude_unit_keys?.length,
      surveyor.schedule,
    ]).toEqual([
      'county-row-other',
      '^(?!(?:Bexar|Cass|Collin|Dallas|Denton|Ector|El Paso|Garza|Harris|Henderson|McLennan|Randall|Smith|Webb) County$)',
      14,
      'tx_county_general',
    ]);
    // Art. V, § 18(a), (e): a constable in each justice precinct, abolished in Mills, Reagan, and Roberts.
    const constable = countyEntry('constable');
    expect([
      constable.office_type,
      constable.applies_to?.name_pattern,
      constable.schedule,
      constable.seat_count_known,
    ]).toEqual([
      'county-row-other',
      '^(?!(?:Mills|Reagan|Roberts) County$)',
      'tx_county_general',
      false,
    ]);
    // Tex. Tax Code §§ 6.0301, 6.032, 6.04: three elected directors of a nine-member unpaid
    // appraisal district board in the 50 counties of 75,000+ in the 2020 decennial census.
    const appraisal = countyEntry('appraisal-district-director');
    const appraisalCounties = (
      /^\^\(\?:(.*)\) County\$$/.exec(appraisal.applies_to?.name_pattern ?? '')?.[1] ?? ''
    )
      .split('|')
      .filter((name) => name !== '');
    expect(appraisalCounties).toHaveLength(50);
    expect(appraisalCounties).not.toContain('Wise');
    expect([
      appraisal.office_type,
      appraisal.applies_to?.population_min,
      appraisal.seats.count?.value,
      appraisal.body_size?.value,
      appraisal.term_years?.value,
      appraisal.schedule,
      appraisal.track_set,
      appraisal.partisan?.value,
      appraisal.elected_in_part?.value,
    ]).toEqual(['board-of-review', 75_000, 3, 9, 4, 'tx_county_general', 'tx_local', false, true]);
    expect(appraisal.pay).toMatchObject({ kind: 'none', amount_cents: 0, period: 'year' });
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The treasurer's and the district attorney's defaults are each granted by the statute, so each
    // is carried with its relevance and now with its quote.
    for (const [type, unit, title] of [
      ['county-treasurer', HOPKINS, 'Hopkins County Treasurer'],
      ['district-attorney', 'state:TX', 'District Attorney, 8th Judicial District'],
    ] as const) {
      const rows = powerRows(mergedOffice(unit, title).slug);
      expect(
        rows.map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual([...(defaults.get(type) ?? [])]);
      expect(
        rows.every(([, , quote]) => typeof quote === 'string' && quote.length > 0),
        title,
      ).toBe(true);
    }
    // Criminal district attorneys carry Tex. Code Crim. Proc. art. 2A.102(a) (charging-decisions,
    // relevance 3), replacing the unquoted national default with a statutory quote.
    const cdaPower = {
      power: 'charging-decisions',
      relevance: 3,
      citation: 'Tex. Code Crim. Proc. art. 2A.102(a)',
      source_url: `${STATUTES}CR/htm/CR.2A.htm`,
      quote:
        "Each district attorney shall represent the state in all criminal cases in the district courts of the attorney's district and in appeals from those cases.",
    };
    expect(countyEntry('criminal-district-attorney-1').powers).toEqual([cdaPower]);
    expect(
      powerRows(mergedOffice(GALVESTON, 'Galveston County Criminal District Attorney').slug),
    ).toEqual([[cdaPower.power, cdaPower.relevance, cdaPower.quote, cdaPower.source_url]]);
    // The district clerk's type has no default and its entry no power: it has no rows.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(countyEntry('district-clerk').powers).toEqual([]);
    expect(powerRows(mergedOffice(HOPKINS, 'Hopkins County District Clerk').slug)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Gov't Code § 601.003(a) on the county treasurer and on each district attorney.
    const rule = (key: string, start: StateTemplate['statewide'][number]['term_start']) => {
      expect(start?.value, key).toEqual(JANUARY_FIRST);
      expect(start?.citation, key).toBe("Tex. Gov't Code § 601.003(a)");
      expect(start?.source_url, key).toBe(`${STATUTES}GV/htm/GV.601.htm`);
    };
    rule('county-treasurer', countyEntry('county-treasurer').term_start);
    for (const key of ROW_OFFICE_KEYS.filter((k) => k !== 'appraisal-district-director')) {
      rule(key, countyEntry(key).term_start);
    }
    const appraisalStart = countyEntry('appraisal-district-director').term_start;
    expect(appraisalStart?.value).toEqual(JANUARY_FIRST);
    expect(appraisalStart?.citation).toBe('Tex. Tax Code § 6.0301(e)');
    expect(appraisalStart?.source_url).toBe(`${STATUTES}TX/htm/TX.6.htm`);
    for (const da of districtAttorneys()) {
      rule(da.key, da.term_start);
    }
    // All county officers begin on January 1 under Tex. Gov't Code § 601.003(a).
    for (const key of MILESTONE_2_KEYS) {
      rule(key, countyEntry(key).term_start);
    }
  });
});
