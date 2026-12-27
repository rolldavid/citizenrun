// Iowa's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Polk County (19153, its own five supervisor districts), Johnson County (19103,
// five districts) and Story County (19169, three districts), each with years their own publications
// give, and Des Moines County (19057, a county whose board no read source sizes), with the counties part
// composed alone on the federal holiday list. Every expected value is written by hand from the
// fragment, the cited sections and the capture's listing rows; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import {
  IA_COUNTY_PARTISAN,
  IA_COUNTY_SUPERVISOR_DISTRICT,
  iaCountiesPart,
} from '@citizenrun/rules/states/ia/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { planOfficeSlugTransfers } from '../../lib/slug.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'counties');

const POLK_COUNTY = 'census:104326'; // population 516,185
const JOHNSON_COUNTY = 'census:185367'; // population 160,080
const STORY_COUNTY = 'census:126554'; // population 102,498
const DES_MOINES_COUNTY = 'census:126541'; // population 38,411
const CAPTURED = [POLK_COUNTY, JOHNSON_COUNTY, STORY_COUNTY, DES_MOINES_COUNTY];

const federal = (year: number) => ({ state: 'IA', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Iowa part exports yet. A test-only part declares those ids, and only those, with
 * no contests, so the merged template validates while every id of this fragment must be one the
 * counties part exports.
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
      (id) => !iaCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !iaCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'IA', holidays: federal, parts: [iaCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ia-counties-'));
  const templatePath = join(tmp, 'ia.yaml');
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

function districts(prefix: string, count: number): [string, string, number, boolean][] {
  return Array.from({ length: count }, (_, i): [string, string, number, boolean] => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The uniform officers of 39.17 every county elects. */
function officers(county: string): [string, string, number, boolean][] {
  return [
    [`${county} Attorney`, 'district-attorney', 1, false],
    [`${county} Auditor`, 'county-clerk', 1, false],
    [`${county} Recorder`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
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

// 43.7 and 39.1: the primaries of 2 June 2026 and 6 June 2028 (the parties of the last listed
// year, 2026) and the generals of 3 November 2026 and 7 November 2028; the window from 400 days
// before 16 November 2026 to 1,095 days after it holds 2026 and 2028.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-06-02', 'primary', 'democratic'],
  ['2026-06-02', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-06-06', 'primary', 'democratic'],
  ['2028-06-06', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Iowa counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'IA' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'IA',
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
    expect(offices).toHaveLength(24);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [IA_COUNTY_PARTISAN, IA_COUNTY_SUPERVISOR_DISTRICT].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([IA_COUNTY_PARTISAN]);
    expect([...iaCountiesPart.schedules].sort()).toEqual(
      [IA_COUNTY_PARTISAN, IA_COUNTY_SUPERVISOR_DISTRICT].sort(),
    );
    expect(iaCountiesPart.trackSets).toEqual([IA_COUNTY_PARTISAN]);
    // County officers' pay is set by each county (331.907), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(iaCountiesPart.countyPay).toBeUndefined();
  });

  it('each saved unit expands to its offices', () => {
    // Polk County: five supervisor districts (its own board's page), and the officers of 39.17.
    expect(countyOffices(POLK_COUNTY)).toEqual(
      [...districts('Polk County Board of Supervisors', 5), ...officers('Polk County')].sort(
        byTitle,
      ),
    );
    // Johnson and Story counties: one entry per district, each with its own years.
    expect(countyOffices(JOHNSON_COUNTY)).toEqual(
      [...districts('Johnson County Board of Supervisors', 5), ...officers('Johnson County')].sort(
        byTitle,
      ),
    );
    expect(countyOffices(STORY_COUNTY)).toEqual(
      [...districts('Story County Board of Supervisors', 3), ...officers('Story County')].sort(
        byTitle,
      ),
    );
    // Des Moines County: three or five supervisors under one of three plans (331.201, 331.203,
    // 331.206), which no read source fixes for it: the board's placeholder office.
    expect(countyOffices(DES_MOINES_COUNTY)).toEqual(
      [
        ['Des Moines County Board of Supervisors', 'county-commission', 1, true],
        ...officers('Des Moines County'),
      ].sort(byTitle),
    );
    for (const key of [POLK_COUNTY, JOHNSON_COUNTY, STORY_COUNTY]) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('supervisor districts sit on their county until a district layer exists', () => {
    const district = (key: string, title: string) => officeByTitle(key, title).district_key;
    const body = (key: string, title: string) => officeByTitle(key, title).body_size;
    expect(district(POLK_COUNTY, 'Polk County Board of Supervisors, District 5')).toBe(
      `parent_fallback:${POLK_COUNTY}:district-5`,
    );
    expect(district(JOHNSON_COUNTY, 'Johnson County Board of Supervisors, District 3')).toBe(
      `parent_fallback:${JOHNSON_COUNTY}:district-3`,
    );
    expect(body(POLK_COUNTY, 'Polk County Board of Supervisors, District 1')).toBe(5);
    expect(body(STORY_COUNTY, 'Story County Board of Supervisors, District 2')).toBe(3);
    // The placeholder office sits on the county's own district, with no body size.
    const placeholder = officeByTitle(DES_MOINES_COUNTY, 'Des Moines County Board of Supervisors');
    expect(placeholder.district_key).toBe('tiger:county:19057');
    expect(placeholder.body_size).toBeNull();
  });

  it('county officers are elected in their dated years', () => {
    // 39.17(1): the auditor and the sheriff from 1976 every four years, so in 2028; 39.17(2): the
    // treasurer, the recorder and the county attorney from 1974, so in 2026.
    for (const [key, name] of [
      [POLK_COUNTY, 'Polk County'],
      [DES_MOINES_COUNTY, 'Des Moines County'],
    ] as const) {
      expect(electionDates(key, `${name} Auditor`)).toEqual(ELECTED_2028);
      expect(electionDates(key, `${name} Sheriff`)).toEqual(ELECTED_2028);
      const elected2030 = [
        ['2030-06-04', 'primary', 'democratic'],
        ['2030-06-04', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ];
      expect(electionDates(key, `${name} Treasurer`)).toEqual([...ELECTED_2026, ...elected2030]);
      expect(electionDates(key, `${name} Recorder`)).toEqual([...ELECTED_2026, ...elected2030]);
      expect(electionDates(key, `${name} Attorney`)).toEqual([...ELECTED_2026, ...elected2030]);
    }
  });

  it('supervisors are elected in the years a cited source gives', () => {
    const johnson = (n: number) =>
      electionDates(JOHNSON_COUNTY, `Johnson County Board of Supervisors, District ${String(n)}`);
    const story = (n: number) =>
      electionDates(STORY_COUNTY, `Story County Board of Supervisors, District ${String(n)}`);
    // Johnson County: every district in 2026; districts 2, 3 and 4 again in 2028.
    const elected2030 = [
      ['2030-06-04', 'primary', 'democratic'],
      ['2030-06-04', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(johnson(1)).toEqual([...ELECTED_2026, ...elected2030]);
    expect(johnson(2)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    expect(johnson(4)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    expect(johnson(5)).toEqual([...ELECTED_2026, ...elected2030]);
    // Story County: every district in 2026; district 1 again in 2028 (the presidential cycle).
    expect(story(1)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    expect(story(2)).toEqual([...ELECTED_2026, ...elected2030]);
    expect(story(3)).toEqual([...ELECTED_2026, ...elected2030]);
    // Polk County's districts: no read source gives each district's years (D-923).
    for (let n = 1; n <= 5; n++) {
      expect(
        electionDates(POLK_COUNTY, `Polk County Board of Supervisors, District ${String(n)}`),
      ).toEqual([]);
    }
    // The placeholder board of a county elects at every general election (331.201(4)'s
    // staggered four-year terms), with the seats up not known.
    expect(electionDates(DES_MOINES_COUNTY, 'Des Moines County Board of Supervisors')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
  });

  it('county candidates file with the county auditor', () => {
    const sheriff = officeByTitle(DES_MOINES_COUNTY, 'Des Moines County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2028-03-06', '2028-03-24']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2028-03-06', '2028-06-06']]);
  });

  it('county pay is left to the county', () => {
    for (const key of CAPTURED) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('every county government of the listing has its offices', async () => {
    // The full-state check for this family's kind: the five officers of 39.17 apply to every
    // county (no applies_to), and the board's placeholder entry to every county no named entry
    // covers, so none of the 99 county units of the base load is left uncovered.
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const offices = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    const everywhere = offices.filter((o) => o.applies_to === null).map((o) => o.key);
    expect(everywhere.sort()).toEqual(
      [
        'county-attorney',
        'county-auditor',
        'county-commission-placeholder',
        'county-recorder',
        'county-treasurer',
        'sheriff',
      ].sort(),
    );
    const named = offices
      .map((o) => o.applies_to?.name_pattern)
      .filter((p): p is string => p !== undefined && p !== null);
    expect([...new Set(named)].sort()).toEqual(
      [
        '^(Adair|Adams|Cass|Chickasaw|Dickinson|Grundy|Guthrie|Humboldt|Kossuth|Lee|Lyon|Mitchell|Montgomery|Osceola|Palo Alto|Pocahontas|Sioux|Tama|Warren|Washington|Webster|Winneshiek) County$',
        '^(Benton|Clarke|Delaware|Jackson) County$',
        '^(Bremer|Butler|Calhoun|Cerro Gordo|Floyd|Franklin|Hamilton|Howard|Ida|Linn|Madison|Monona|Sac|Taylor|Winnebago|Worth) County$',
        "^(Buena Vista|Carroll|Cherokee|Dallas|Greene|Jones|Muscatine|O'Brien|Page|Plymouth|Woodbury|Wright) County$",
        '^Black Hawk County$',
        '^Johnson County$',
        '^Polk County$',
        '^Story County$',
      ].sort(),
    );
  });

  it('38 more plan-three counties expand by district and 16 plan-two counties keep countywide residence-district boards', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const countyEntries = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.office_type === 'county-commission' && o.placeholder !== true);

    const matching = (countyName: string) =>
      countyEntries.filter(
        (o) =>
          o.applies_to?.name_pattern !== null &&
          o.applies_to?.name_pattern !== undefined &&
          new RegExp(o.applies_to.name_pattern).test(countyName),
      );

    // Plan-three counties: Linn has 3 districts (not 5); Tama and Warren have 5 districts (not old 3).
    for (const [name, expected] of [
      ['Linn County', 3],
      ['Bremer County', 3],
      ['Tama County', 5],
      ['Warren County', 5],
      ['Sioux County', 5],
    ] as const) {
      const matched = matching(name);
      expect(matched, name).toHaveLength(1);
      expect(matched[0]?.seats.arrangement, name).toBe('by_district');
      expect(matched[0]?.seats.district_count?.value, name).toBe(expected);
      expect(matched[0]?.body_size?.value, name).toBe(expected);
    }

    // Plan-two counties: countywide board with residence district eligibility; Dallas, Page, Wright,
    // and Jones all have 5 seats, Benton has 3.
    for (const [name, expected] of [
      ['Benton County', 3],
      ['Dallas County', 5],
      ['Jones County', 5],
      ["O'Brien County", 5],
      ['Page County', 5],
      ['Wright County', 5],
    ] as const) {
      const matched = matching(name);
      expect(matched, name).toHaveLength(1);
      expect(matched[0]?.seats.arrangement, name).toBe('at_large');
      expect(matched[0]?.seats.count?.value, name).toBe(expected);
      expect(matched[0]?.body_size?.value, name).toBe(expected);
      expect(matched[0]?.elected_in_part?.value, name).toBe(true);
      expect(
        matched[0]?.eligibility.some((e) => e.citation === 'Iowa Code § 331.206(1)(b)'),
        name,
      ).toBe(true);
    }

    // 1-to-1 slug preservation carries a plan-two county's placeholder slug to its modeled board.
    const transfers = planOfficeSlugTransfers(
      new Map([
        [
          'census:126537|county-commission-placeholder|tiger:county:19011',
          'ia-benton-county-board-of-supervisors',
        ],
      ]),
      [
        {
          identity: 'census:126537|plan-2-supervisors-3|tiger:county:19011',
          base: 'ia-benton-county-board-of-supervisors',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:126537',
          jurisdictionKind: 'county',
          districtKey: 'tiger:county:19011',
        },
      ],
      {
        priorOffices: new Map([
          [
            'ia-benton-county-board-of-supervisors',
            {
              jurisdiction_key: 'census:126537',
              district_key: 'tiger:county:19011',
              office_type_id: 'county-commission',
              placeholder: true,
            },
          ],
        ]),
      },
    );
    expect(transfers).toEqual([
      {
        fromIdentity: 'census:126537|county-commission-placeholder|tiger:county:19011',
        toIdentity: 'census:126537|plan-2-supervisors-3|tiger:county:19011',
        slug: 'ia-benton-county-board-of-supervisors',
      },
    ]);
  });

  it('elections follow the schedules', () => {
    for (const key of CAPTURED) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2025-10-12', office.title).toBe(true);
          expect(election.election_date <= '2030-11-15', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
  });
});

// The statute pass (D-942): the merged template, data/templates/ia/, expanded with the registered
// module over the same saved county units. Every expected power, relevance and URL below is
// written by hand from the cited sections of the Iowa Code (2026).
const MERGED = join(repoRoot(), 'data', 'templates', 'ia');
const CODE = 'https://www.legis.iowa.gov/docs/code/';

type PowerRow = readonly [string, number, string];

/** The board of supervisors' powers every board entry carries. */
const BOARD: readonly PowerRow[] = [
  ['zoning-land-use', 3, `${CODE}335.3.pdf`],
  ['building-energy-codes', 2, `${CODE}331.304.pdf`],
  ['tax-abatements', 3, `${CODE}427B.1.pdf`],
  ['police-jail-budget', 2, `${CODE}331.658.pdf`],
  ['public-health-programs', 1, `${CODE}137.105.pdf`],
  ['local-transport-funding', 2, `${CODE}309.67.pdf`],
  ['property-tax-levy', 2, `${CODE}331.423.pdf`],
  ['public-employee-bargaining', 2, `${CODE}20.9.pdf`],
  ['election-administration', 2, `${CODE}331.383.pdf`],
];

describe('Iowa statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: iaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntry(key: string): OfficeEntry {
    const county = merged.template.template.government_types.find((t) => t.key === 'county');
    const entry = county?.offices.find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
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
      [
        POLK_COUNTY,
        'Polk County Board of Supervisors, District 2',
        'polk-board-of-supervisors',
        BOARD,
      ],
      [
        JOHNSON_COUNTY,
        'Johnson County Board of Supervisors, District 4',
        'johnson-supervisor-district-4',
        BOARD,
      ],
      [
        STORY_COUNTY,
        'Story County Board of Supervisors, District 1',
        'story-supervisor-district-1',
        BOARD,
      ],
      [
        DES_MOINES_COUNTY,
        'Des Moines County Sheriff',
        'sheriff',
        [['jail-and-patrol', 3, `${CODE}356.1.pdf`]],
      ],
      [
        POLK_COUNTY,
        'Polk County Attorney',
        'county-attorney',
        [['charging-decisions', 3, `${CODE}331.756.pdf`]],
      ],
      [
        STORY_COUNTY,
        'Story County Auditor',
        'county-auditor',
        [['election-administration', 2, `${CODE}47.2.pdf`]],
      ],
      [
        JOHNSON_COUNTY,
        'Johnson County Treasurer',
        'county-treasurer',
        [['public-fund-investment', 2, `${CODE}331.555.pdf`]],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      const rows = powerRows(jurisdiction, title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(sorted(expected));
      // Each row carries its entry's own quote, never a national default's empty one.
      const quotes = new Map(countyEntry(key).powers.map((p) => [p.power, p.quote]));
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
      }
    }
    // Two quotes as the Iowa Code gives them.
    expect(powerRows(DES_MOINES_COUNTY, 'Des Moines County Sheriff')[0]?.quote).toBe(
      'The jails in the several counties in the state shall be in the charge of the respective sheriffs and used as prisons:',
    );
    const levy = powerRows(POLK_COUNTY, 'Polk County Board of Supervisors, District 5').find(
      (p) => p.power_id === 'property-tax-levy',
    );
    expect(levy?.quote).toBe(
      'Annually, the board may certify basic levies, subject to the following limits:',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The recorder's type has no national default; its entry carries real estate transfer tax
    // collection under Iowa Code § 428A.5.
    const recorderPower = {
      power: 'property-tax-levy',
      relevance: 1,
      source_url: 'https://www.legis.iowa.gov/docs/code/428A.5.pdf',
      quote:
        'The amount of tax imposed by this chapter shall be paid to the county recorder in the county where the real property is located and the amount received shall appear on the face of the document or instrument.',
      citation: 'Iowa Code § 428A.5',
    };
    expect(countyEntry('county-recorder').powers).toEqual([recorderPower]);
    expect(
      powerRows(STORY_COUNTY, 'Story County Recorder').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [recorderPower.power, recorderPower.relevance, recorderPower.source_url, recorderPower.quote],
    ]);
    // A board entry with statute powers carries no default the pass could not quote: the national
    // county-commission default local-wage-labor-standards is gone (331.304(12)(a) bars a county
    // from setting wage and leave terms), and no row is left without its quote.
    for (const [jurisdiction, title] of [
      [POLK_COUNTY, 'Polk County Board of Supervisors, District 1'],
      [STORY_COUNTY, 'Story County Board of Supervisors, District 3'],
    ] as const) {
      const rows = powerRows(jurisdiction, title);
      expect(rows.map((p) => p.power_id)).not.toContain('local-wage-labor-standards');
      expect(rows.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
    }
    // The board's placeholder entry carries the statewide county board powers; its expanded
    // placeholder office still gets no power rows until a county's size and plan are cited.
    expect(countyEntry('county-commission-placeholder').powers).toHaveLength(9);
    expect(powerRows(DES_MOINES_COUNTY, 'Des Moines County Board of Supervisors')).toEqual([]);
    // The auditor's default election-rules-enforcement (statewide rules, 47.1) is not carried.
    expect(
      powerRows(DES_MOINES_COUNTY, 'Des Moines County Auditor').map((p) => p.power_id),
    ).toEqual(['election-administration']);
  });

  it('terms start as the law says', async () => {
    // Iowa Code 39.8 starts a county officer's term "on the first day of January following the
    // election which is not a Sunday or legal holiday" (roll off Sunday or holiday from Jan 1).
    const fragment = (await fragmentTemplateForTest(FRAGMENT)).template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices.map((o) => o.key));
    expect(fragment).toHaveLength(24);
    const rollJan1 = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'sunday_or_holiday',
      year_offset: 1,
    };
    for (const key of fragment) {
      const start = countyEntry(key).term_start;
      expect(start?.value, key).toEqual(rollJan1);
      expect(start?.citation, key).toBe('Iowa Code 39.8');
    }
  });
});
