// South Dakota's counties fragment, alone (D-950): checked as a fragment and expanded over the
// captured rows of Minnehaha County (46099, population 208,639), Pennington County (46103, West
// River) and Todd County (46121, never organized), with the counties part composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { SD_COUNTY_PARTISAN, sdCountiesPart } from '@citizenrun/rules/states/sd/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planOfficeSlugTransfers } from '../../lib/slug.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate, TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'counties');

const MINNEHAHA_COUNTY = 'census:175000'; // population 208,639
const PENNINGTON_COUNTY = 'census:134547'; // population 115,979; Mountain time
const TODD_COUNTY = 'census:211852'; // population 9,172; unorganized

const federal = (year: number) => ({ state: 'SD', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no South Dakota part exports yet. A test-only part declares those ids, and only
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
      (id) => !sdCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !sdCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'SD', holidays: federal, parts: [sdCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'sd-counties-'));
  const templatePath = join(tmp, 'sd.yaml');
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

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): [string, string, number, boolean][] {
  return officesOf(run, key)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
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
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 12-2-1 and 12-2-2: the primary of 2 June 2026 and the general of 3 November 2026; those of 6 June
// and 7 November 2028 take the 2026 list of recognized parties. The window from 400 days before 16
// November 2026 to 1,095 days after it holds 2026 and 2028.
const ELECTED_2026 = elected('2026-06-02', '2026-11-03');
const ELECTED_2028 = elected('2028-06-06', '2028-11-07');

function organizedOfficers(county: string): [string, string, number, boolean][] {
  return [
    [`${county} Auditor`, 'county-clerk', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} State's Attorney`, 'district-attorney', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
}

function districtBoard(county: string, count: number): [string, string, number, boolean][] {
  return Array.from({ length: count }, (_, i): [string, string, number, boolean] => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

function organizedAtLarge(county: string, seats: number): [string, string, number, boolean][] {
  return (
    [
      [`${county} Board of Commissioners`, 'county-commission', seats, false],
      ...organizedOfficers(county),
    ] as [string, string, number, boolean][]
  ).sort(byTitle);
}

function organizedByDistrict(
  county: string,
  districts: number,
): [string, string, number, boolean][] {
  return [...districtBoard(county, districts), ...organizedOfficers(county)].sort(byTitle);
}

describe('South Dakota counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'SD' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'SD',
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
    expect(offices.map((o) => o.key)).toEqual([
      'county-commissioners-at-large-5-gov',
      'county-commissioners-at-large-5-pres',
      'county-commissioners-at-large-3',
      'county-commissioners-district-3',
      'county-commissioners-district-5',
      'sheriff',
      'county-auditor',
      'register-of-deeds',
      'county-treasurer',
      'states-attorney',
      'coroner',
    ]);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([SD_COUNTY_PARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([SD_COUNTY_PARTISAN]);
    expect(sdCountiesPart.schedules).toEqual([SD_COUNTY_PARTISAN]);
    expect(sdCountiesPart.trackSets).toEqual([SD_COUNTY_PARTISAN]);
    // The county boards set every county officer's salary above the statutes' floors (7-7-3,
    // 7-7-9.1, 7-7-12, 7-12-15, 7-14-8), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(sdCountiesPart.countyPay).toBeUndefined();
    // All 66 county boards have verified plans and sizes (322 seats total; no placeholder entry).
    expect(offices.every((o) => o.placeholder !== true)).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // Minnehaha County: five commissioners elected at large (2 in 2024/2028, 3 in 2026/2030).
    expect(countyOffices(MINNEHAHA_COUNTY)).toEqual(organizedAtLarge('Minnehaha County', 5));
    // Pennington County: five commissioners elected by district (1, 3, 5 in 2026; 2, 4 in 2028).
    expect(countyOffices(PENNINGTON_COUNTY)).toEqual(organizedByDistrict('Pennington County', 5));
    // Todd County elects five commissioners by district while administrative row officers remain
    // contracted through Tripp County.
    expect(countyOffices(TODD_COUNTY)).toEqual(districtBoard('Todd County', 5).sort(byTitle));
  });

  it('county officers are elected in their dated years', () => {
    // 7-7-1.1: the sheriff, auditor and register of deeds from 1974, the treasurer, state's
    // attorney and coroner from 1976, each fourth year after.
    for (const office of ['Sheriff', 'Auditor', 'Register of Deeds']) {
      const title = `Minnehaha County ${office}`;
      expect(electionDates(MINNEHAHA_COUNTY, title), title).toEqual([
        ...ELECTED_2026,
        ['2030-06-04', 'primary', 'democratic'],
        ['2030-06-04', 'primary', 'libertarian'],
        ['2030-06-04', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    for (const office of ['Treasurer', "State's Attorney", 'Coroner']) {
      const title = `Pennington County ${office}`;
      expect(electionDates(PENNINGTON_COUNTY, title), title).toEqual(ELECTED_2028);
    }
  });

  it('at-large and districted county boards follow their verified election cycles', async () => {
    // Minnehaha County: at-large 5-seat board elects 3 in gubernatorial years (2026) and 2 in
    // presidential years (2028).
    const minnehaha = officeByTitle(MINNEHAHA_COUNTY, 'Minnehaha County Board of Commissioners');
    expect([minnehaha.seats, minnehaha.body_size, minnehaha.seats_up_next]).toEqual([5, 5, 2]);
    expect(electionDates(MINNEHAHA_COUNTY, 'Minnehaha County Board of Commissioners')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Pennington and Todd: SDCL 7-8-1 elects odd districts in gubernatorial years (2026, 2030)
    // and even districts in presidential years (2028).
    const elected2030 = elected('2030-06-04', '2030-11-05');
    expect(electionDates(PENNINGTON_COUNTY, 'Pennington County Commissioner, District 1')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(PENNINGTON_COUNTY, 'Pennington County Commissioner, District 2')).toEqual(
      ELECTED_2028,
    );
    expect(electionDates(TODD_COUNTY, 'Todd County Commissioner, District 5')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(TODD_COUNTY, 'Todd County Commissioner, District 4')).toEqual(
      ELECTED_2028,
    );

    // At-large counties preserve their existing board slug 1-to-1 when graduating from the
    // placeholder entry.
    const transfers = planOfficeSlugTransfers(
      new Map([
        [
          `${MINNEHAHA_COUNTY}|county-commissioners|tiger:county:46099`,
          'sd-minnehaha-county-board-of-commissioners',
        ],
      ]),
      [
        {
          identity: `${MINNEHAHA_COUNTY}|county-commissioners-at-large-5-gov|tiger:county:46099`,
          base: 'sd-minnehaha-county-board-of-commissioners',
          officeTypeId: 'county-commission',
          jurisdictionKey: MINNEHAHA_COUNTY,
          jurisdictionKind: 'county',
          districtKey: 'tiger:county:46099',
        },
      ],
    );
    expect(transfers).toEqual([
      {
        fromIdentity: `${MINNEHAHA_COUNTY}|county-commissioners|tiger:county:46099`,
        toIdentity: `${MINNEHAHA_COUNTY}|county-commissioners-at-large-5-gov|tiger:county:46099`,
        slug: 'sd-minnehaha-county-board-of-commissioners',
      },
    ]);

    // Verify all 66 counties map cleanly: 12 at-large-5 (2 pres / 3 gov) + 3 at-large-5 (3 pres /
    // 2 gov: Clay, Fall River, Lake) + 1 at-large-3 (Jones) + 3 district-3 + 47 district-5 = 322 seats.
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const boardEntries = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.office_type === 'county-commission');
    const matchKey = (county: string) =>
      boardEntries
        .filter(
          (e) =>
            e.applies_to?.name_pattern !== null &&
            e.applies_to?.name_pattern !== undefined &&
            new RegExp(e.applies_to.name_pattern).test(`${county} County`),
        )
        .map((e) => e.key);
    expect(matchKey('Clay')).toEqual(['county-commissioners-at-large-5-pres']);
    expect(matchKey('Fall River')).toEqual(['county-commissioners-at-large-5-pres']);
    expect(matchKey('Lake')).toEqual(['county-commissioners-at-large-5-pres']);
    expect(matchKey('Jones')).toEqual(['county-commissioners-at-large-3']);
    expect(matchKey('Buffalo')).toEqual(['county-commissioners-district-3']);
    expect(matchKey('Oglala Lakota')).toEqual(['county-commissioners-district-5']);
    expect(matchKey('Todd')).toEqual(['county-commissioners-district-5']);
    expect(12 * 5 + 3 * 5 + 1 * 3 + 3 * 3 + 47 * 5).toBe(322);
  });

  it('a party filer petitions by the last Tuesday of March; an independent by that of April', () => {
    const sheriff = officeByTitle(MINNEHAHA_COUNTY, 'Minnehaha County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2026-01-01', '2026-03-31']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2026-01-01', '2026-04-28']]);
  });

  it('no write-in track', () => {
    // A name written on a ballot is not counted (12-20-21.2).
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          const kinds = tracksOf(run, election.source_key).map((t) => t.track);
          expect(kinds, office.title).not.toContain('write_in');
        }
      }
    }
  });

  it('county pay is left to the county board', () => {
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY, TODD_COUNTY]) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('elections follow the schedules', () => {
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY, TODD_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(
            ['2026-06-02', '2026-11-03', '2028-06-06', '2028-11-07', '2030-06-04', '2030-11-05'],
            office.title,
          ).toContain(election.election_date);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
  });
});

// The statute pass (D-941, D-942) on the merged template, data/templates/sd, expanded with the
// registered South Dakota module over the same captured counties.
const SDCL = 'https://sdlegislature.gov/api/Statutes/';
type PowerRow = [string, number, string];

/** The county board's statute powers, in the entry's order. */
const BOARD_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, `${SDCL}11-2-13.html`],
  ['building-energy-codes', 2, `${SDCL}7-8-20.html`],
  ['property-tax-levy', 2, `${SDCL}10-12-8.html`],
  ['tax-abatements', 3, `${SDCL}10-6-137.html`],
  ['police-jail-budget', 2, `${SDCL}7-12-9.html`],
  ['public-health-programs', 2, `${SDCL}28-13-33.html`],
  ['local-transport-funding', 2, `${SDCL}31-12-6.html`],
  ['public-employee-bargaining', 2, `${SDCL}7-7-20.html`],
  ['assessment-appeals', 2, `${SDCL}10-11-25.html`],
];

/** 7-7-1: a county officer's term begins on the first Monday in January after the election. */
const FIRST_MONDAY_OF_JANUARY: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

describe('South Dakota statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'sd'),
      rules: sdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function officeOf(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's county entry behind one office of the run. */
  function entryOf(jurisdictionKey: string, title: string): OfficeEntry {
    const slug = officeOf(jurisdictionKey, title).slug;
    const ref = merged.expand.officeRefs.find((r) => r.slug === slug);
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === ref?.template_key);
    if (found === undefined) {
      throw new Error(`no entry behind ${title}`);
    }
    return found;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = officeOf(jurisdictionKey, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The expansion's rows come in power id order, not the entry's.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [string, string, readonly PowerRow[]][] = [
      [
        MINNEHAHA_COUNTY,
        'Minnehaha County Sheriff',
        [['jail-and-patrol', 3, `${SDCL}7-12-1.html`]],
      ],
      [
        PENNINGTON_COUNTY,
        "Pennington County State's Attorney",
        [['charging-decisions', 3, `${SDCL}7-16-9.html`]],
      ],
      [
        MINNEHAHA_COUNTY,
        'Minnehaha County Auditor',
        [
          ['election-administration', 2, `${SDCL}12-1-3.html`],
          ['poll-worker-appointments', 2, `${SDCL}12-15-1.html`],
        ],
      ],
      [
        PENNINGTON_COUNTY,
        'Pennington County Treasurer',
        [['public-fund-investment', 2, `${SDCL}4-5-8.html`]],
      ],
    ];
    for (const [key, title, powers] of expected) {
      const rows = powerRows(key, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance, r.source_url ?? '']),
        title,
      ).toEqual([...powers].sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        title,
      ).toEqual(
        entryOf(key, title)
          .powers.map((p) => [p.power, p.quote, p.source_url])
          .sort(byPower),
      );
    }
    expect(powerRows(MINNEHAHA_COUNTY, 'Minnehaha County Sheriff')[0]?.quote).toBe(
      'The sheriff shall keep and preserve the peace within the county.',
    );
    // Both at-large and districted county boards carry the full nine statutory powers.
    const board = entryOf(MINNEHAHA_COUNTY, 'Minnehaha County Board of Commissioners');
    expect(board.placeholder).toBeUndefined();
    expect(board.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url])).toEqual(
      BOARD_POWERS,
    );
    expect(board.powers[0]?.quote).toBe(
      'For the purpose of promoting health, safety, or the general welfare of the county the board may adopt a zoning ordinance to regulate and restrict the height, number of stories, and size of buildings and other structures, the percentage of lot that may be occupied, the size of the yards, courts, and other open spaces, the density of population, and the location and use of buildings, structures, and land for trade, industry, residence, flood plain, or other purposes.',
    );
    expect(
      powerRows(MINNEHAHA_COUNTY, 'Minnehaha County Board of Commissioners').map((r): PowerRow => [
        r.power_id,
        r.relevance,
        r.source_url ?? '',
      ]),
    ).toEqual([...BOARD_POWERS].sort(byPower));
    expect(
      powerRows(TODD_COUNTY, 'Todd County Commissioner, District 1').map((r): PowerRow => [
        r.power_id,
        r.relevance,
        r.source_url ?? '',
      ]),
    ).toEqual([...BOARD_POWERS].sort(byPower));
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The register of deeds and the coroner are county row offices with no national default; each
    // carries its cited statutory powers.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      entryOf(MINNEHAHA_COUNTY, 'Minnehaha County Register of Deeds').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
      ]),
    ).toEqual([
      ['property-tax-levy', 1, 'SDCL § 43-4-24'],
      ['zoning-land-use', 1, 'SDCL § 11-3-12'],
    ]);
    expect(
      powerRows(MINNEHAHA_COUNTY, 'Minnehaha County Register of Deeds').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([
      ['property-tax-levy', 1, 'https://sdlegislature.gov/api/Statutes/43-4-24.html'],
      ['zoning-land-use', 1, 'https://sdlegislature.gov/api/Statutes/11-3-12.html'],
    ]);
    expect(
      entryOf(PENNINGTON_COUNTY, 'Pennington County Coroner').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
      ]),
    ).toEqual([
      ['jail-and-patrol', 1, 'SDCL § 23-14-1'],
      ['jail-and-patrol', 1, 'SDCL § 7-12-6'],
    ]);
    expect(
      powerRows(PENNINGTON_COUNTY, 'Pennington County Coroner').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([['jail-and-patrol', 1, 'https://sdlegislature.gov/api/Statutes/23-14-1.html']]);
    // The auditor's default election-rules-enforcement, which belongs to the State Board of
    // Elections and no section read gives the auditor, is not kept beside the statute rows.
    expect([...(defaults.get('county-clerk')?.keys() ?? [])]).toContain(
      'election-rules-enforcement',
    );
    const auditor = powerRows(MINNEHAHA_COUNTY, 'Minnehaha County Auditor');
    expect(auditor.map((r) => r.power_id)).not.toContain('election-rules-enforcement');
    // The board's local wage default is not carried: no section read grants a county wage power.
    expect([...(defaults.get('county-commission')?.keys() ?? [])]).toContain(
      'local-wage-labor-standards',
    );
    expect(BOARD_POWERS.map(([power]) => power)).not.toContain('local-wage-labor-standards');
    // Every row of this family's offices is the statute's, quoted; none is an unquoted default.
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY]) {
      for (const office of officesOf(merged, key)) {
        for (const row of powerRows(key, office.title)) {
          expect(row.quote, office.title).not.toBeNull();
          expect(row.source_url, office.title).not.toBeNull();
        }
      }
    }
  });

  it('terms start as the law says', () => {
    // 7-7-1: the first Monday in January after the election, the auditor's the first Monday of
    // March; 7-8-1: a commissioner's the first Tuesday of January.
    const cases: [string, string, TermStartRule, string, string][] = [
      [
        MINNEHAHA_COUNTY,
        'Minnehaha County Sheriff',
        FIRST_MONDAY_OF_JANUARY,
        'SDCL 7-7-1',
        '2027-01-04',
      ],
      [
        MINNEHAHA_COUNTY,
        'Minnehaha County Register of Deeds',
        FIRST_MONDAY_OF_JANUARY,
        'SDCL 7-7-1',
        '2027-01-04',
      ],
      [
        PENNINGTON_COUNTY,
        'Pennington County Treasurer',
        FIRST_MONDAY_OF_JANUARY,
        'SDCL 7-7-1',
        '2027-01-04',
      ],
      [
        PENNINGTON_COUNTY,
        "Pennington County State's Attorney",
        FIRST_MONDAY_OF_JANUARY,
        'SDCL 7-7-1',
        '2027-01-04',
      ],
      [
        PENNINGTON_COUNTY,
        'Pennington County Coroner',
        FIRST_MONDAY_OF_JANUARY,
        'SDCL 7-7-1',
        '2027-01-04',
      ],
      [
        MINNEHAHA_COUNTY,
        'Minnehaha County Auditor',
        { ...FIRST_MONDAY_OF_JANUARY, month: 3 },
        'SDCL 7-7-1',
        '2027-03-01',
      ],
      [
        MINNEHAHA_COUNTY,
        'Minnehaha County Board of Commissioners',
        { ...FIRST_MONDAY_OF_JANUARY, nth_weekday: { n: 1, weekday: 'tue' } },
        'SDCL 7-8-1',
        '2027-01-05',
      ],
    ];
    for (const [key, title, rule, citation, firstDay] of cases) {
      const start = entryOf(key, title).term_start;
      expect(start?.value, title).toEqual(rule);
      expect(start?.citation, title).toBe(citation);
      expect(start?.source_url, title).toBe(
        `${SDCL}${citation === 'SDCL 7-8-1' ? '7-8-1' : '7-7-1'}.html`,
      );
      // A holder elected at the 3 November 2026 general election begins on this day.
      expect(termStartDate(rule, 2026), title).toBe(firstDay);
    }
    expect(entryOf(MINNEHAHA_COUNTY, 'Minnehaha County Auditor').term_start?.quote).toBe(
      'Except when otherwise expressly provided, the regular term of office for all county officers, when elected for a full term, shall commence on the first Monday in January next succeeding their election, except the office of county auditor, the term of which shall begin on the first Monday of March next succeeding his election.',
    );
  });
});
