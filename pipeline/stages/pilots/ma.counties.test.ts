// Massachusetts's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over
// the captured rows of Barnstable County (25001), Bristol County (25005), Dukes County (25007) and
// Norfolk County (25021), four of the five county governments of the Census listing, with the
// counties part composed alone on the federal holiday list. Every expected value is written by hand
// from the fragment, the cited sections and the capture's rows; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import {
  MA_COUNTY_ASSEMBLY,
  MA_COUNTY_PARTY,
  MA_COUNTY_STATE,
  maCountiesPart,
} from '@citizenrun/rules/states/ma/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma', 'counties');

const BRISTOL_COUNTY = 'census:128097';
const NORFOLK_COUNTY = 'census:128100';
const BARNSTABLE_COUNTY = 'census:166435';
const DUKES_COUNTY = 'census:212030';
const CAPTURED = [BRISTOL_COUNTY, NORFOLK_COUNTY, BARNSTABLE_COUNTY, DUKES_COUNTY];

/** Barnstable County's towns, each a county subdivision of the base load (the charter, s. 2-1). */
const DELEGATE_TOWNS = [
  'Barnstable',
  'Bourne',
  'Brewster',
  'Chatham',
  'Dennis',
  'Eastham',
  'Falmouth',
  'Harwich',
  'Mashpee',
  'Orleans',
  'Provincetown',
  'Sandwich',
  'Truro',
  'Wellfleet',
  'Yarmouth',
];

/** All 21 Massachusetts registry of deeds districts are now present (including all three Berkshire districts). */
const BERKSHIRE_REGISTRY_KEYS = [
  'berkshire-register-of-deeds-northern',
  'berkshire-register-of-deeds-middle',
  'berkshire-register-of-deeds-southern',
];

/** The state's jurisdiction, which holds the counties fragment's statewide entries. */
const STATE = 'state:MA';

const federal = (year: number) => ({ state: 'MA', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Massachusetts part exports yet. A test-only part declares those ids, and only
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
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !maCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !maCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MA', holidays: federal, parts: [maCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ma-counties-'));
  const templatePath = join(tmp, 'ma.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

type Row = [string, string, number, boolean];

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function elected(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// St. 2025, c. 34 and c. 54, s. 62; from 2028 the seventh Tuesday before the state election
// (c. 53, s. 28). The window from 400 days before 16 November 2026 holds 2026 and 2028.
const ELECTED_2026 = elected('2026-09-01', '2026-11-03');
const ELECTED_2028 = elected('2028-09-19', '2028-11-07');

describe('Massachusetts counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MA' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'MA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    // 4 commissions, 3 treasurers, 4 registers of deeds and 15 assembly delegates.
    expect(offices).toHaveLength(27);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([MA_COUNTY_STATE]);
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual([
      MA_COUNTY_ASSEMBLY,
      MA_COUNTY_PARTY,
    ]);
    // The sheriffs' salaries are fixed (c. 37, s. 17) and the other offices' are not (D-317).
    expect(whole.template.county_pay).toBe('mixed');
    expect(maCountiesPart.countyPay).toBeDefined();
    const delegateSets = DELEGATE_TOWNS.map((town) =>
      `ma-barnstable-delegate-${town}`.toLowerCase(),
    );
    const setIds = whole.template.county_sets.map((set) => set.id);
    expect([...setIds].filter((id) => id.startsWith('ma-barnstable-delegate-')).sort()).toEqual(
      [...delegateSets].sort(),
    );
    for (const set of whole.template.county_sets.filter((s) => delegateSets.includes(s.id))) {
      expect(set.counties, set.id).toEqual([expect.stringMatching(/^25001\d{5}$/)]);
    }
    // The county offices of the counties with no government and the districts of towns:
    // 14 sheriffs, 14 registers of probate, 16 clerks, 17 registers of deeds (including all 3
    // Berkshire districts) and 11 district attorneys, each on a county set of the fragment.
    const statewide = whole.template.statewide.filter((o) => o.schedule === MA_COUNTY_STATE);
    expect(statewide).toHaveLength(72);
    const types = new Map<string, number>();
    for (const o of statewide) {
      types.set(o.office_type, (types.get(o.office_type) ?? 0) + 1);
      expect(o.track_set, o.key).toBe(MA_COUNTY_PARTY);
      expect(setIds, o.key).toContain(o.district?.county_union);
    }
    expect(Object.fromEntries(types)).toEqual({
      sheriff: 14,
      'county-row-other': 47,
      'district-attorney': 11,
    });
    for (const key of BERKSHIRE_REGISTRY_KEYS) {
      expect(statewide.map((o) => o.key)).toContain(key);
    }
  });

  it('a county government takes its commissioners', () => {
    expect(countyOffices(NORFOLK_COUNTY)).toEqual(
      [
        ['Norfolk County Commissioner', 'county-commission', 3, false],
        ['Norfolk County Register of Deeds', 'county-row-other', 1, false],
        ['Norfolk County Treasurer', 'county-treasurer', 1, false],
      ].sort(byTitle),
    );
    expect(countyOffices(BRISTOL_COUNTY)).toEqual(
      [
        ['Bristol County Commissioner', 'county-commission', 3, false],
        ['Bristol County Treasurer', 'county-treasurer', 1, false],
      ].sort(byTitle),
    );
    // Dukes County: seven commissioners; its treasurer is appointed (St. 2020, c. 166).
    expect(countyOffices(DUKES_COUNTY)).toEqual(
      [
        ['Dukes County Commissioner', 'county-commission', 7, false],
        ['Dukes County Register of Deeds', 'county-row-other', 1, false],
      ].sort(byTitle),
    );
    // Barnstable County: its charter's regional commissioners and assembly delegates, and its
    // register of deeds; its treasurer is appointed (the charter, s. 4-2).
    expect(countyOffices(BARNSTABLE_COUNTY)).toEqual(
      [
        ['Barnstable County Regional Commissioner', 'county-commission', 3, false],
        ['Barnstable County Register of Deeds', 'county-row-other', 1, false],
        ...DELEGATE_TOWNS.map((town): Row => [
          `Barnstable County Assembly Delegate, ${town}`,
          'county-commission',
          1,
          false,
        ]),
      ].sort(byTitle),
    );
    for (const key of CAPTURED) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('every county government of the listing has its offices', async () => {
    // The full-state check for this family's kind: the five county units of the base load (their
    // names as stage 1 sets them) each take at least one entry, so none is left uncovered.
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const offices = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    const units = [
      'Barnstable County',
      'Bristol County',
      'Dukes County',
      'Norfolk County',
      'Plymouth County',
    ];
    const uncovered = units.filter(
      (name) =>
        !offices.some(
          (o) =>
            o.applies_to?.name_pattern != null && new RegExp(o.applies_to.name_pattern).test(name),
        ),
    );
    expect(uncovered).toEqual([]);
  });

  it('a town-set office sits on its towns', () => {
    const bourne = officeByTitle(BARNSTABLE_COUNTY, 'Barnstable County Assembly Delegate, Bourne');
    expect(bourne.district_key).toBe('county_union:MA:ma-barnstable-delegate-bourne');
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_union:MA:ma-barnstable-delegate-bourne',
    );
    expect(district?.population).toBeNull();
    expect(district?.geometry_quality).toBe('exact');
    // Every other office stands on its county.
    expect(officeByTitle(NORFOLK_COUNTY, 'Norfolk County Commissioner').district_key).not.toContain(
      'county_union:',
    );
  });

  it('a sheriff sits on its county set', () => {
    // The state's office on the county union of one county (c. 54, s. 159), as each captured
    // county's sheriff; Barnstable's sheriff is elected in 2028 (1926 and every sixth year).
    const sheriffs = run.expand.offices
      .filter((o) => o.office_type_id === 'sheriff')
      .map((o) => [o.title, o.jurisdiction_key, o.district_key, o.seats])
      .sort(byTitle);
    expect(sheriffs).toEqual(
      ['Barnstable', 'Bristol', 'Dukes', 'Norfolk'].map((county) => [
        `${county} County Sheriff`,
        STATE,
        `county_union:MA:ma-county-${county.toLowerCase()}`,
        1,
      ]),
    );
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_union:MA:ma-county-norfolk',
    );
    expect(district?.geometry_quality).toBe('exact');
    expect(electionDates(STATE, 'Barnstable County Sheriff')).toEqual(ELECTED_2028);
    // The Cape and Islands district attorney stands on the three counties' union (c. 12, s. 13).
    expect(officeByTitle(STATE, 'District Attorney, Cape and Islands District').district_key).toBe(
      'county_union:MA:ma-da-cape-and-islands',
    );
  });

  it('all three Berkshire registry of deeds districts are distinct in the fragment', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const berkshireSets = whole.template.county_sets.filter((s) =>
      s.id.startsWith('ma-registry-berkshire-'),
    );
    expect(berkshireSets.map((s) => [s.id, s.counties.length])).toEqual([
      ['ma-registry-berkshire-northern', 11],
      ['ma-registry-berkshire-middle', 12],
      ['ma-registry-berkshire-southern', 9],
    ]);
    // All 32 Berkshire municipalities appear in exactly one Berkshire registry district.
    const allTowns = berkshireSets.flatMap((s) => s.counties);
    expect(new Set(allTowns).size).toBe(32);
    expect(allTowns).toHaveLength(32);
  });

  it('elections follow the schedules', () => {
    // c. 54, s. 158: one commissioner in 2026, two in 2028.
    expect(electionDates(NORFOLK_COUNTY, 'Norfolk County Commissioner')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // After 16 November 2026 the next election is 7 November 2028, with group A's two seats up.
    expect(officeByTitle(NORFOLK_COUNTY, 'Norfolk County Commissioner').seats_up_next).toBe(2);
    // c. 54, s. 160: the treasurers in 2026; s. 157: the registers in 2024 and 2030, outside the
    // window.
    expect(electionDates(BRISTOL_COUNTY, 'Bristol County Treasurer')).toEqual([
      ...ELECTED_2026,
      ['2032-09-14', 'primary', 'democratic'],
      ['2032-09-14', 'primary', 'republican'],
      ['2032-11-02', 'general', null],
    ]);
    expect(electionDates(NORFOLK_COUNTY, 'Norfolk County Register of Deeds')).toEqual([
      ['2030-09-17', 'primary', 'democratic'],
      ['2030-09-17', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // Dukes County's two-year commissioners stand at each state election.
    expect(electionDates(DUKES_COUNTY, 'Dukes County Commissioner')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Barnstable's delegates: the state election only, every second year.
    expect(electionDates(BARNSTABLE_COUNTY, 'Barnstable County Assembly Delegate, Truro')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('party and unenrolled candidates have their own tracks', () => {
    const commissioner = officeByTitle(NORFOLK_COUNTY, 'Norfolk County Commissioner');
    const primary = electionsOf(run, commissioner.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-09-01',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.petition_due, t.closes_on]),
    ).toEqual([['party_primary', '2026-04-28', '2026-05-26']]);
    const general = electionsOf(run, commissioner.slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.petition_due, t.closes_on]),
    ).toEqual([['independent', '2026-04-28', '2026-05-26']]);
    const truro = officeByTitle(BARNSTABLE_COUNTY, 'Barnstable County Assembly Delegate, Truro');
    const [delegateGeneral] = electionsOf(run, truro.slug);
    expect(
      tracksOf(run, delegateGeneral?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
      ]),
    ).toEqual([['nonpartisan', '2026-07-21', '2026-08-18']]);
  });
});

// The statute pass on the merged template (D-942): every family's fragment together, expanded over
// the same captured county rows with the state's composed rules.
const MERGED = join(repoRoot(), 'data', 'templates', 'ma');
const LAWS = 'https://malegislature.gov/Laws/GeneralLaws/';
const CHARTER =
  'https://www.capecod.gov/wp-content/uploads/2022/06/Current-Home-Rule-Charter-2010.pdf';

type PowerRow = readonly [string, number, string];

/** A county board under the General Laws: roads, county salaries and the county tax. */
const COMMISSIONERS: readonly PowerRow[] = [
  ['local-transport-funding', 2, `${LAWS}PartI/TitleXIV/Chapter82/Section1`],
  ['property-tax-levy', 2, `${LAWS}PartI/TitleVI/Chapter35/Section30`],
  ['public-employee-bargaining', 2, `${LAWS}PartI/TitleVI/Chapter35/Section53`],
];

describe('Massachusetts statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: maRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const template = merged.template.template;
    const found = [
      ...template.government_types.flatMap((t) => t.offices),
      ...template.statewide,
    ].filter((o) => o.key === key);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return first;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function sorted(rows: readonly PowerRow[]): PowerRow[] {
    return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    const cases: readonly (readonly [string, string, string, readonly PowerRow[]])[] = [
      [NORFOLK_COUNTY, 'Norfolk County Commissioner', 'norfolk-county-commissioner', COMMISSIONERS],
      // Dukes County's seven commissioners hold the General Laws' county powers too.
      [DUKES_COUNTY, 'Dukes County Commissioner', 'dukes-county-commissioner', COMMISSIONERS],
      // The charter gives the regional commissioners the county commissioners' powers (s. 3-1(a));
      // the county tax is replaced by the regional assessment the assembly sets (s. 5A-1).
      [
        BARNSTABLE_COUNTY,
        'Barnstable County Regional Commissioner',
        'barnstable-regional-commissioner',
        [['local-transport-funding', 2, `${LAWS}PartI/TitleXIV/Chapter82/Section1`]],
      ],
      [
        BARNSTABLE_COUNTY,
        'Barnstable County Assembly Delegate, Truro',
        'barnstable-assembly-delegate-truro',
        [['property-tax-levy', 2, CHARTER]],
      ],
      [
        BRISTOL_COUNTY,
        'Bristol County Treasurer',
        'bristol-county-treasurer',
        [['public-fund-investment', 2, `${LAWS}PartI/TitleVI/Chapter35/Section22`]],
      ],
      [
        STATE,
        'Norfolk County Sheriff',
        'norfolk-sheriff',
        [['jail-and-patrol', 3, `${LAWS}PartI/TitleXVIII/Chapter126/Section16`]],
      ],
      [
        STATE,
        'Dukes County Sheriff',
        'dukes-sheriff',
        [['jail-and-patrol', 3, `${LAWS}PartI/TitleXVIII/Chapter126/Section16`]],
      ],
      // The attorney general takes control of a case when present (c. 12, s. 27): a shared power.
      [
        STATE,
        'District Attorney, Cape and Islands District',
        'district-attorney-cape-and-islands',
        [['charging-decisions', 2, `${LAWS}PartI/TitleII/Chapter12/Section27`]],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      const rows = powerRows(jurisdiction, title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(sorted(expected));
      // Each row carries its entry's own quote, never a national default's empty one.
      const quotes = new Map(entry(key).powers.map((p) => [p.power, p.quote]));
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
      }
    }
    // Two quotes as the General Laws give them.
    expect(powerRows(STATE, 'Bristol County Sheriff')[0]?.quote).toBe(
      'The sheriff shall have custody and control of the jails in his county, and, except in Suffolk county, of the houses of correction therein, and of all prisoners committed thereto, and shall keep the same himself or by his deputy as jailer, superintendent or keeper, and shall be responsible for them.',
    );
    const levy = powerRows(NORFOLK_COUNTY, 'Norfolk County Commissioner').find(
      (p) => p.power_id === 'property-tax-levy',
    );
    expect(levy?.quote).toBe(
      'The amount which the county commissioners of each county, except Suffolk and Nantucket, shall levy as the county tax shall be as voted by the county commissioners and approved by the advisory board on county expenditures',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // County row offices (`county-row-other`) have no national default; each carries its grounded
    // statutory duties: the register of deeds enforces subdivision-control endorsements (M.G.L.
    // c. 41, § 81X) and appoints an assistant register (M.G.L. c. 36, § 4), the register of
    // probate sits on the county board of examiners (M.G.L. c. 54, § 122), and the clerk of courts
    // admits to bail (M.G.L. c. 276, § 57) and sits on the board of examiners (c. 54, § 122).
    expect(entry('norfolk-register-of-deeds').powers).toEqual([
      {
        power: 'zoning-land-use',
        relevance: 1,
        source_url:
          'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVII/Chapter41/Section81X',
        quote:
          'No register of deeds shall record any plan showing a division of a tract of land into two or more lots, and ways, whether existing or proposed, providing access thereto, in a city or town in which the subdivision control law is in force unless (1) such plan bears an endorsement of the planning board of such city or town that such plan has been approved by such planning board',
        citation: 'M.G.L. c. 41, § 81X',
      },
      {
        power: 'public-employee-bargaining',
        relevance: 1,
        source_url: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVI/Chapter36/Section4',
        quote:
          'Each register, with the approval of the superior court, may appoint an assistant register of deeds, removable at his pleasure, for whose official acts he shall be responsible',
        citation: 'M.G.L. c. 36, § 4',
      },
    ]);
    expect(entry('norfolk-register-of-probate').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['election-administration', 1],
    ]);
    expect(
      powerRows(NORFOLK_COUNTY, 'Norfolk County Register of Deeds').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      [
        'public-employee-bargaining',
        1,
        'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVI/Chapter36/Section4',
      ],
      [
        'zoning-land-use',
        1,
        'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVII/Chapter41/Section81X',
      ],
    ]);
    expect(
      powerRows(STATE, 'Norfolk County Register of Probate').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      [
        'election-administration',
        1,
        'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter54/Section122',
      ],
    ]);
    expect(
      powerRows(STATE, 'Norfolk County Clerk of Courts').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        2,
        'https://malegislature.gov/Laws/GeneralLaws/PartIV/TitleII/Chapter276/Section57',
      ],
      [
        'election-administration',
        1,
        'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter54/Section122',
      ],
    ]);
    // A commissioner entry with statute powers carries no default the pass could not quote: the
    // county chapters grant no zoning, building code, abatement, wage standard, jail budget or
    // health power, so those national defaults are gone.
    for (const [jurisdiction, title] of [
      [BRISTOL_COUNTY, 'Bristol County Commissioner'],
      [BARNSTABLE_COUNTY, 'Barnstable County Regional Commissioner'],
      [BARNSTABLE_COUNTY, 'Barnstable County Assembly Delegate, Bourne'],
    ] as const) {
      const board = powerRows(jurisdiction, title);
      for (const dropped of [
        'zoning-land-use',
        'building-energy-codes',
        'tax-abatements',
        'local-wage-labor-standards',
        'police-jail-budget',
        'public-health-programs',
      ]) {
        expect(
          board.map((p) => p.power_id),
          `${title} ${dropped}`,
        ).not.toContain(dropped);
      }
      expect(board.length, title).toBeGreaterThan(0);
      expect(board.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
    }
  });

  it('terms start as the law says', async () => {
    const firstWednesdayNextYear = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'wed' },
      year_offset: 1,
    };
    const cases: readonly (readonly [string, string, string, number])[] = [
      // Set by the wave (c. 34, s. 4; c. 35, s. 1; c. 37, s. 1), kept by the pass.
      [
        'norfolk-county-commissioner',
        `${LAWS}PartI/TitleVI/Chapter34/Section4`,
        'M.G.L. c. 34, § 4',
        4,
      ],
      [
        'bristol-county-treasurer',
        `${LAWS}PartI/TitleVI/Chapter35/Section1`,
        'M.G.L. c. 35, § 1',
        6,
      ],
      ['dukes-sheriff', `${LAWS}PartI/TitleVI/Chapter37/Section1`, 'M.G.L. c. 37, § 1', 6],
      // Written by the pass, with the term the same sentence gives.
      [
        'district-attorney-cape-and-islands',
        `${LAWS}PartI/TitleII/Chapter12/Section12`,
        'M.G.L. c. 12, § 12',
        4,
      ],
      [
        'norfolk-register-of-probate',
        `${LAWS}PartIII/TitleI/Chapter217/Section4`,
        'M.G.L. c. 217, § 4',
        6,
      ],
      [
        'dukes-clerk-of-courts',
        `${LAWS}PartIII/TitleI/Chapter221/Section3`,
        'M.G.L. c. 221, § 3',
        6,
      ],
      [
        'barnstable-clerk-of-courts',
        `${LAWS}PartIII/TitleI/Chapter221/Section3`,
        'M.G.L. c. 221, § 3',
        6,
      ],
    ];
    for (const [key, url, citation, years] of cases) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual(firstWednesdayNextYear);
      expect([rule?.source_url, rule?.citation], key).toEqual([url, citation]);
      expect(entry(key).term_years?.value, key).toBe(years);
    }
    // Every district attorney, register of probate and clerk of the fragment, the counties outside
    // the capture and Suffolk's three clerks included, has its section's rule (c. 12, s. 12;
    // c. 217, s. 4; c. 221, s. 3).
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const ruled = whole.template.statewide.filter(
      (o) =>
        o.office_type === 'district-attorney' ||
        o.key.endsWith('-register-of-probate') ||
        o.key.includes('-clerk-of-'),
    );
    expect(ruled).toHaveLength(41);
    for (const o of ruled) {
      expect(o.term_start?.value, o.key).toEqual(firstWednesdayNextYear);
      expect(o.term_years?.value, o.key).toBe(o.office_type === 'district-attorney' ? 4 : 6);
    }
    // Barnstable's charter officers begin on the first business day in January (roll from Jan 1),
    // and Dukes County's commissioners begin on the first Wednesday in January (M.G.L. c. 34, § 4).
    const firstBusinessDayNextYear = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'weekend_or_holiday',
      year_offset: 1,
    } as const;
    for (const key of ['barnstable-regional-commissioner', 'barnstable-assembly-delegate-truro']) {
      expect(entry(key).term_start?.value, key).toEqual(firstBusinessDayNextYear);
    }
    expect(entry('dukes-county-commissioner').term_start?.value).toEqual(firstWednesdayNextYear);
    // A district attorney elected on 3 November 2026 enters office on 6 January 2027, the first
    // Wednesday of the year after the election.
    const rule = entry('district-attorney-cape-and-islands').term_start;
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-06');
    expect(electionDates(STATE, 'District Attorney, Cape and Islands District')).toEqual([
      ...ELECTED_2026,
      ['2030-09-17', 'primary', 'democratic'],
      ['2030-09-17', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });
});
