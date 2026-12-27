// Iowa's special-district fragment checked alone and expanded in process over saved units (one or
// more special districts per block, four that no block classifies, and three counties for the
// extension council and the hospital trustees) with the family's own rules part, before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment, the
// saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import { iaSpecialDistrictsPart } from '@citizenrun/rules/states/ia/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ia',
  'special-districts',
);

// Three counties, for the extension council and the hospital trustees.
const POLK = 'census:104326';
const POTTAWATTAMIE = 'census:190184';
const WAYNE = 'census:126555';
// One or more special districts per block.
const POLK_SWCD = 'census:104556';
const EAST_POTTAWATTAMIE_SWCD = 'census:147948';
const WEST_POTTAWATTAMIE_SWCD = 'census:147950';
const FOX_CREEK_WATER = 'census:204497';
const LAKE_PANORAMA_RIZ = 'census:218776';
const XENIA_RURAL_WATER = 'census:147752';
const VAN_HORNE_FIRE = 'census:126739';
const POLK_E911 = 'census:147924';
const EVANSDALE_HOUSING = 'census:126740';
const BEAVER_CREEK_WMA = 'census:247703';
const PIGEON_CREEK_DRAINAGE = 'census:126802';
const LOUISA_LEVEE = 'census:126781';
const POLK_AVIATION = 'census:104558';
// Additional classified special districts (28E agreements, fire/housing extra unit keys, and
// elected sanitary, EMS and recreational lake districts).
const GREEN_MOUNTAIN_LIGHTING = 'census:239969';
const LAKEWOOD_LAKE = 'census:147978';
const SHEFFIELD_EMS = 'census:147820';
const LINN_FIRE_1 = 'census:147866';
const CLEAR_LAKE_SANITARY = 'census:147761';
const METRO_WASTE = 'census:224839';
const CENTRAL_IOWA_HOUSING = 'census:147923';

const FAMILY_KEYS = new Set([
  'county-agricultural-extension-council',
  'county-public-hospital-trustees',
  'county-public-hospital-trustees-five',
  'county-public-hospital-trustees-polk',
  'county-public-hospital-trustees-placeholder',
  'benefited-water-district-trustees',
  'soil-and-water-conservation-district-commissioners',
  'rural-improvement-zone-trustees',
  'sanitary-district-board',
  'emergency-medical-services-district-board',
  'recreational-lake-district-board',
]);

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(iaSpecialDistrictsPart.schedules);
  const trackSets = new Set(iaSpecialDistrictsPart.trackSets);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'IA',
    holidays: (year) => ({ state: 'IA', year, holidays: federalHolidays(year) }),
    parts: [iaSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ia-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ia.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

/** The office types of this family's entries and of the special-district placeholder. */
const FAMILY_TYPES = new Set([
  'soil-water-conservation-board',
  'water-district-board',
  'hospital-district-board',
  'special-district-other',
]);

/** This family's offices of a unit (the fixture county type's own office is left out). */
function familyOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => FAMILY_TYPES.has(o.office_type_id));
}

function offices(jurisdictionKey: string): Row[] {
  return familyOffices(jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return familyOffices(jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

/** The general elections from 400 days before TODAY to 1,095 days after it (39.1). */
const GENERALS: [string, string, string | null][] = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
];

describe('Iowa special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'IA' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template, stubbed } = await fragmentTemplateForTest(FRAGMENT);
    const entries = [
      ...template.special_districts.flatMap((b) => b.offices),
      ...template.government_types.flatMap((t) => t.offices).filter((o) => FAMILY_KEYS.has(o.key)),
    ];
    expect(stubbed).toContain('government_types:county');
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...iaSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...iaSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321, then the other kinds by unit count', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['benefited-fire-district', false],
      ['benefited-water-district', true],
      ['rural-water-district', false],
      ['soil-and-water-conservation-district', true],
      ['joint-911-service-board', false],
      ['municipal-housing-agency', false],
      ['watershed-management-authority', false],
      ['drainage-or-levee-district', false],
      ['rural-improvement-zone', true],
      ['airport-authority', false],
      ['body-made-by-a-28e-agreement', false],
      ['sanitary-district', true],
      ['regional-transit-district', false],
      ['emergency-medical-services-district', true],
      ['recreational-lake-district', true],
    ]);
  });

  it('a soil and water district gets its commissioners', () => {
    // 161A.5(2)(a): five commissioners, on the district's own area.
    for (const [key, name] of [
      [POLK_SWCD, 'Polk County Soil Conservation District'],
      [EAST_POTTAWATTAMIE_SWCD, 'East Pottawattamie County Soil Conservation District'],
      [WEST_POTTAWATTAMIE_SWCD, 'West Pottawattamie County Soil Conservation District'],
    ] as const) {
      expect(offices(key), key).toEqual([
        [
          `${name} Commissioners`,
          'soil-water-conservation-board',
          5,
          false,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('a county gets its extension council, except Pottawattamie', () => {
    // 176A.4 and 176A.5: nine members for each county but Pottawattamie, whose two extension
    // districts are not units. Polk also elects seven hospital trustees for six-year terms (347.9(3)).
    expect(offices(POLK)).toEqual([
      [
        'Polk County Agricultural Extension Council',
        'special-district-other',
        9,
        false,
        'tiger:county:19153',
      ],
      ['Polk County Hospital Trustees', 'hospital-district-board', 7, false, 'tiger:county:19153'],
    ]);
    expect(offices(POTTAWATTAMIE)).toEqual([]);
  });

  it('a county whose elected hospital board size is confirmed gets its non-placeholder trustees', () => {
    // 347.9 and 347.25: elected trustees, five or seven as verified per county hospital, on the
    // county's own district, with the general election's schedule and track set.
    expect(offices(WAYNE)).toEqual([
      [
        'Wayne County Agricultural Extension Council',
        'special-district-other',
        9,
        false,
        'tiger:county:19185',
      ],
      ['Wayne County Hospital Trustees', 'hospital-district-board', 7, false, 'tiger:county:19185'],
    ]);
    const [trustees] = familyOffices(WAYNE).filter(
      (o) => o.office_type_id === 'hospital-district-board',
    );
    expect(trustees?.partisan).toBe(false);
    expect(trustees?.term_years).toBe(4);
    expect(trustees?.seats_up_next).toBeNull();
    expect(trustees === undefined ? [] : electionsOf(run, trustees.slug)).toHaveLength(
      GENERALS.length,
    );
    const [polkTrustees] = familyOffices(POLK).filter(
      (o) => o.office_type_id === 'hospital-district-board',
    );
    expect(polkTrustees?.seats).toBe(7);
    expect(polkTrustees?.term_years).toBe(6);
    expect(polkTrustees?.placeholder).toBe(false);
  });

  it('a voter-elected board with no statutory date gets its trustees', () => {
    // 357.13: three trustees; 357H.6: five trustees.
    expect(offices(FOX_CREEK_WATER)).toEqual([
      [
        'Fox Creek Benefited Water District Board of Trustees',
        'water-district-board',
        3,
        false,
        `county_approx:${FOX_CREEK_WATER}`,
      ],
    ]);
    expect(offices(LAKE_PANORAMA_RIZ)).toEqual([
      [
        'Lake Panorama Rural Improvement Zone Board of Trustees',
        'special-district-other',
        5,
        false,
        `county_approx:${LAKE_PANORAMA_RIZ}`,
      ],
    ]);
  });

  it('a member-, landowner- or appointed district gets no office', () => {
    // Members (357A.7), the board of supervisors (357B.2), member agencies (34A.3, 466B.24,
    // 330A.5), the mayor (403A.5) or landowners (468.510) choose these boards.
    for (const key of [
      XENIA_RURAL_WATER,
      VAN_HORNE_FIRE,
      POLK_E911,
      EVANSDALE_HOUSING,
      BEAVER_CREEK_WMA,
      PIGEON_CREEK_DRAINAGE,
      LOUISA_LEVEE,
      POLK_AVIATION,
    ]) {
      expect(officesOf(run, key), key).toEqual([]);
    }
  });

  it('sanitary, EMS and recreational lake districts get their boards; 28E and appointed districts get none', () => {
    expect(offices(LAKEWOOD_LAKE)).toEqual([
      [
        'Lakewood Benefited Recreational Lake District Board',
        'special-district-other',
        7,
        false,
        `county_approx:${LAKEWOOD_LAKE}`,
      ],
    ]);
    expect(offices(SHEFFIELD_EMS)).toEqual([
      [
        'Sheffield Emergency Medical Services District Board',
        'special-district-other',
        3,
        false,
        `county_approx:${SHEFFIELD_EMS}`,
      ],
    ]);
    expect(offices(CLEAR_LAKE_SANITARY)).toEqual([
      [
        'Clear Lake Sanitary District Board',
        'water-district-board',
        1,
        false,
        `county_approx:${CLEAR_LAKE_SANITARY}`,
      ],
    ]);
    for (const key of [GREEN_MOUNTAIN_LIGHTING, LINN_FIRE_1, METRO_WASTE, CENTRAL_IOWA_HOUSING]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules: every general election, part of the board', () => {
    // Commissioners, council members, and hospital trustees are elected in part at each general
    // election with no source giving a unit's split (D-993 item 1): every general election, seats
    // up unknown.
    for (const key of [POLK_SWCD, EAST_POTTAWATTAMIE_SWCD]) {
      expect(elections(key), key).toEqual(GENERALS);
      for (const office of familyOffices(key)) {
        expect(office.seats_up_next, key).toBeNull();
      }
    }
    expect(elections(POLK), POLK).toEqual([...GENERALS, ...GENERALS]);
    for (const office of familyOffices(POLK)) {
      expect(office.seats_up_next, POLK).toBeNull();
    }
    // Locally dated boards and the placeholders have no election.
    for (const key of [FOX_CREEK_WATER, LAKE_PANORAMA_RIZ, LINN_FIRE_1, METRO_WASTE]) {
      expect(elections(key), key).toEqual([]);
    }
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/ia), expanded with the
// registered Iowa module over this family's saved units. Every expected value is written by hand
// from the fragment's cited sections of the Iowa Code.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ia');
const CODE = 'https://www.legis.iowa.gov/docs/code/';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

const SWCD_POWERS: readonly PowerRow[] = [
  [
    'soil-water-conservation',
    3,
    'To carry out preventive and control measures within the district, including but not limited to crop rotations, engineering operations, methods of cultivation, the growing of vegetation, changes in use of land, and the measures listed in section 161A.2',
    `${CODE}161A.pdf`,
  ],
];

const EXTENSION_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'The extension council of each extension district shall, at a meeting held before April 30, estimate the amount of money required to be raised by taxation for financing the county agricultural extension education program authorized in this chapter.',
    `${CODE}176A.pdf`,
  ],
  [
    'public-employee-bargaining',
    2,
    'to employ such other personnel as it shall determine necessary for the conduct of the business of the extension district, and to fix the compensation for all such personnel in cooperation with the extension service and in accordance with the memorandum of understanding entered into with such extension service.',
    `${CODE}176A.pdf`,
  ],
  [
    'public-fund-investment',
    3,
    'The treasurer of the extension council with the approval of the council may invest agricultural extension education funds retained by the council and not needed for current expenses in the manner authorized for treasurers of political subdivisions under section 12C.1.',
    `${CODE}176A.pdf`,
  ],
];

const WATER_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'The trustees of a benefited water district located in a county with a population of two hundred fifty thousand or less shall have power to levy an annual tax not to exceed thirteen and one-half cents per thousand dollars of assessed value of all taxable property in the district, for the maintenance of the system.',
    `${CODE}357.pdf`,
  ],
  [
    'water-supply-rates',
    3,
    'It is intended that the trustees may so operate the utility as will best serve the users, and they are expressly authorized to buy and sell water, to fix the rates to consumers and make all contracts reasonable or necessary to accomplish the purpose of this chapter',
    `${CODE}357.pdf`,
  ],
];

const ZONE_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'The board of trustees shall adjust the annual standby tax levy for each year to reflect the amount of revenues in the special fund and the amount of principal and interest which is due in that year.',
    `${CODE}357H.pdf`,
  ],
];

const HOSPITAL_PAY = {
  kind: 'none',
  amount_cents: 0,
  period: 'year',
  source_url: `${CODE}347.pdf`,
  quote:
    'A trustee shall not receive any compensation for services performed under this chapter, but a trustee shall be reimbursed for actual and necessary expenses incurred in the performance of the trustee’s duties.',
  citation: 'Iowa Code § 347.19',
};

describe('Iowa statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: iaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged run's one office of a unit with this title. */
  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string): PowerRow[] {
    const slug = office(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  }

  function payOf(jurisdictionKey: string, title: string) {
    const o = office(jurisdictionKey, title);
    return [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_max_cents, o.pay_max_period];
  }

  /** This family's entries in the merged template. */
  function familyEntries() {
    const template = merged.template.template;
    return [
      ...template.government_types.flatMap((t) => t.offices).filter((o) => FAMILY_KEYS.has(o.key)),
      ...template.special_districts.flatMap((b) => b.offices),
    ];
  }

  function hospitalEntry() {
    const [entry] = familyEntries().filter((o) => o.key === 'county-public-hospital-trustees');
    return entry;
  }

  it('statute powers carry their quotes', () => {
    // 161A.7(1)(c): the commissioners' list replaces the type's one default, which it carries
    // (soil-water-conservation, 3) now with its quote.
    expect(powersOf(POLK_SWCD, 'Polk County Soil Conservation District Commissioners')).toEqual(
      SWCD_POWERS,
    );
    // 176A.8 and 176A.10: special-district-other has no default, so these rows are the council's
    // only powers, in every county that has a council.
    expect(powersOf(POLK, 'Polk County Agricultural Extension Council')).toEqual(EXTENSION_POWERS);
    expect(powersOf(WAYNE, 'Wayne County Agricultural Extension Council')).toEqual(
      EXTENSION_POWERS,
    );
    // 357.25 and 357.26: the trustees' list carries the type's default (water-supply-rates, 3).
    expect(
      powersOf(FOX_CREEK_WATER, 'Fox Creek Benefited Water District Board of Trustees'),
    ).toEqual(WATER_POWERS);
    // 357H.8(4): the zone's standby levy.
    expect(
      powersOf(LAKE_PANORAMA_RIZ, 'Lake Panorama Rural Improvement Zone Board of Trustees'),
    ).toEqual(ZONE_POWERS);
    // 347.13: verified non-placeholder hospital boards carry their three statutory powers.
    expect(hospitalEntry()?.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['public-hospital-governance', 3, 'Iowa Code § 347.13(1)'],
      ['property-tax-levy', 3, 'Iowa Code § 347.13(12)'],
      ['public-fund-investment', 3, 'Iowa Code § 347.13(7)'],
    ]);
    expect(powersOf(WAYNE, 'Wayne County Hospital Trustees')).toEqual([
      [
        'property-tax-levy',
        3,
        'Fix the amount necessary for the improvement and maintenance of the hospital and for support of ambulance service during the ensuing fiscal year, and certify the amount to the county auditor before April 30 of each year, subject to any limitation in section 347.7.',
        `${CODE}347.pdf`,
      ],
      [
        'public-fund-investment',
        3,
        'Manage and control the hospital’s funds in accordance with chapter 540A. In addition to investments permitted under section 12B.10, county hospital investments may include common stocks.',
        `${CODE}347.pdf`,
      ],
      [
        'public-hospital-governance',
        3,
        'A board of hospital trustees’ duties shall include all of the following: 1. Engage in all activities necessary to manage, control, and govern the hospital unless otherwise prohibited under this chapter.',
        `${CODE}347.pdf`,
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // Iowa Code 39.8 starts even-year soil conservation, agricultural extension, and county
    // hospital trustee terms on the first day of January not a Sunday or legal holiday; rural
    // improvement zones start immediately after election and certification (357H.6, 0-to-15-day
    // window). Benefited water districts (357.13) carry no fixed start date.
    const entries = familyEntries();
    expect(entries.map((o) => o.key).sort()).toEqual([...FAMILY_KEYS].sort());
    const rollJan1 = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'sunday_or_holiday',
      year_offset: 1,
    };
    const rollKeys = new Set([
      'soil-and-water-conservation-district-commissioners',
      'county-agricultural-extension-council',
      'county-public-hospital-trustees',
      'county-public-hospital-trustees-five',
      'county-public-hospital-trustees-polk',
      'county-public-hospital-trustees-placeholder',
    ]);
    for (const entry of entries) {
      if (rollKeys.has(entry.key)) {
        expect(entry.term_start?.value, entry.key).toEqual(rollJan1);
        expect(entry.term_start?.citation, entry.key).toBe('Iowa Code 39.8');
      } else if (entry.key === 'rural-improvement-zone-trustees') {
        expect(entry.term_start?.value, entry.key).toEqual({
          kind: 'window',
          not_before: { kind: 'days_after_election', days: 0 },
          not_after: { kind: 'days_after_election', days: 15 },
        });
        expect(entry.term_start?.citation, entry.key).toBe('Iowa Code 357H.6');
      } else {
        expect(entry.term_start, entry.key).toBeNull();
      }
    }
  });

  it('school and district pay and ceilings', () => {
    // 161A.6(3), 176A.9(6), 347.19, 357.25 and 357H.7: each board serves without pay, as its
    // statute states; none sets a maximum.
    for (const [key, title] of [
      [POLK_SWCD, 'Polk County Soil Conservation District Commissioners'],
      [POLK, 'Polk County Agricultural Extension Council'],
      [POLK, 'Polk County Hospital Trustees'],
      [WAYNE, 'Wayne County Hospital Trustees'],
      [FOX_CREEK_WATER, 'Fox Creek Benefited Water District Board of Trustees'],
      [LAKE_PANORAMA_RIZ, 'Lake Panorama Rural Improvement Zone Board of Trustees'],
    ] as const) {
      expect(payOf(key, title), title).toEqual(['none', 0, 'year', null, null]);
    }
    expect(hospitalEntry()?.pay).toEqual(HOSPITAL_PAY);
  });
});
