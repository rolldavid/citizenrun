// Texas's template expanded in process over the captured rows of Travis County (48453) and Hays
// County (48209) with the state's own rules module (PIPE-state-pilots, D-080's scope). Expected
// values are written by hand from the template, the captured listing and the published fixtures.
import { join } from 'node:path';
import { TX_NOVEMBER_SPECIAL_DISTRICTS, txRules } from '@citizenrun/rules/states/tx';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { officeContests } from '../shared/contests.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FIXTURE_DIR = join(repoRoot(), 'pipeline/stages/pilots/__fixtures__/tx');
const TEMPLATE_PATH = join(repoRoot(), 'data/templates/tx');
const TRAVIS = 'census:191593';
const HAYS = 'census:175894';
const AUSTIN = 'census:176394';
const PARTIES = ['democratic', 'republican'] as const;

// Copied by hand from packages/rules/src/__fixtures__/tx/2026-uniform.fixtures.ts (the November
// 2026 uniform election and its city and school filing window).
const NOVEMBER_2026 = '2026-11-03';
const NOVEMBER_2026_WINDOW = {
  opens_on: '2026-07-18',
  closes_on: '2026-08-17',
  closes_time: '17:00',
};
// Copied by hand from packages/rules/src/__fixtures__/tx/2026-primary.fixtures.ts.
const PRIMARY_2026 = '2026-03-03';
const RUNOFF_2026 = '2026-05-26';
const GENERAL_2026 = '2026-11-03';
const PRIMARY_2028 = '2028-03-07';
// Copied by hand from data/templates/tx/special-districts.yaml, in the fragment's order.
const SPECIAL_DISTRICT_BLOCKS = [
  'municipal-utility-district',
  'water-control-and-improvement-district',
  'fresh-water-supply-district',
  'drainage-district-calhoun-matagorda-victoria',
  'drainage-district',
  'irrigation-district',
  'soil-and-water-conservation-district',
  'housing-authority',
  'emergency-communication-district',
  'housing-finance-corporation',
  'library-district',
  'emergency-services-district-one-county',
  'special-utility-district',
  'emergency-services-district-elected-counties',
  'emergency-services-district-more-than-one-county',
  'special-act-groundwater-district-var-4yr',
  'special-act-groundwater-district-3s-4yr',
  'special-act-groundwater-district-5s-2yr',
  'special-act-groundwater-district-5s-4yr',
  'special-act-groundwater-district-6s-4yr',
  'special-act-groundwater-district-7s-4yr',
  'special-act-groundwater-district-9s-4yr',
  'special-act-groundwater-district-11s-4yr',
  'special-act-combined-powers-district-5s-4yr',
  'special-act-combined-powers-district-7s-open',
  'special-act-hospital-district-var-open',
  'special-act-hospital-district-3s-open',
  'special-act-hospital-district-3s-2yr',
  'special-act-hospital-district-4s-3yr',
  'special-act-hospital-district-5s-open',
  'special-act-hospital-district-5s-2yr',
  'special-act-hospital-district-5s-3yr',
  'special-act-hospital-district-5s-4yr',
  'special-act-hospital-district-6s-open',
  'special-act-hospital-district-6s-3yr',
  'special-act-hospital-district-7s-open',
  'special-act-hospital-district-7s-3yr',
  'special-act-hospital-district-7s-4yr',
  'special-act-hospital-district-8s-2yr',
  'special-act-hospital-district-9s-open',
  'special-act-hospital-district-9s-2yr',
  'special-act-hospital-district-9s-3yr',
  'special-act-hospital-district-9s-4yr',
  'special-act-hospital-district-11s-open',
  'special-act-navigation-district-5s-2yr',
  'special-act-navigation-district-5s-4yr',
  'special-act-navigation-district-5s-6yr',
  'special-act-navigation-district-6s-6yr',
  'special-act-navigation-district-7s-2yr',
];
// The uniform May dates of the even years (Election Code § 41.001(a)(1)) for the water boards.
const MAY_EVEN = ['2026-05-02', '2028-05-06'];

let run: PilotRun;
let units: PilotUnits;
let fullTemplate: StateTemplate;

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const validated = validateTemplateText(await readTemplateFile(TEMPLATE_PATH), {
    state: 'TX',
    officeTypeIds,
    powerIds,
    rules: txRules,
    isFixture: false,
  });
  if (!validated.ok) {
    throw new Error('the Texas template does not validate');
  }
  fullTemplate = validated.template;
  units = await loadPilotUnits(FIXTURE_DIR);
  run = await runPilotExpansion({
    templatePath: TEMPLATE_PATH,
    rules: txRules,
    units,
    today: '2026-11-16',
    now: new Date('2026-11-16T12:00:00.000Z'),
  });
}, 120_000);

function typesOf(jurisdictionKey: string): string[] {
  return officesOf(run, jurisdictionKey)
    .map((o) => o.office_type_id)
    .sort();
}

describe('the Texas pilot expansion', () => {
  it('the template validates with the state module', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE_PATH), {
      state: 'TX',
      officeTypeIds,
      powerIds,
      rules: txRules,
      isFixture: false,
    });
    expect(result.ok).toBe(true);
    // The special-districts family's blocks, in the fragment's order (D-950).
    expect(fullTemplate.special_districts.map((b) => b.key)).toEqual(SPECIAL_DISTRICT_BLOCKS);
    expect(run.template.template.parties_with_primaries).toEqual([...PARTIES]);
  });

  it('the commissioners court of Travis County', () => {
    const offices = officesOf(run, TRAVIS);
    const judge = offices.filter((o) => o.office_type_id === 'county-executive');
    expect(judge.map((o) => [o.title, o.district_key, o.placeholder])).toEqual([
      ['Travis County Judge', 'tiger:county:48453', false],
    ]);
    const commissioners = offices
      .filter((o) => o.office_type_id === 'county-commission')
      .map((o) => [o.title, o.district_key, o.seats]);
    expect(commissioners).toEqual(
      [1, 2, 3, 4].map((n) => [
        `Travis County Commissioner, Precinct ${String(n)}`,
        `parent_fallback:${TRAVIS}:precinct-${String(n)}`,
        1,
      ]),
    );
    for (const [, districtKey] of commissioners) {
      const district = run.expand.districts.find((d) => d.source_key === districtKey);
      expect(district?.geometry_quality).toBe('parent_fallback');
    }
    // The row officers the template fixes for every county (the assessor-collector from 10,000),
    // with the county attorney (Const. art. 5, § 21; Travis has no criminal district attorney,
    // Gov't Code § 44.001) and the county surveyor (art. 16, § 44(a)).
    expect(
      offices
        .filter(
          (o) =>
            !['county-executive', 'county-commission', 'trial-judge'].includes(o.office_type_id),
        )
        .map((o) => [o.office_type_id, o.title])
        .sort(),
    ).toEqual([
      ['board-of-review', 'Travis County Appraisal District Board of Directors'],
      ['county-assessor', 'Travis County Tax Assessor-Collector'],
      ['county-clerk', 'Travis County Clerk'],
      ['county-row-other', 'Travis County Constable'],
      ['county-row-other', 'Travis County District Clerk'],
      ['county-row-other', 'Travis County Surveyor'],
      ['county-treasurer', 'Travis County Treasurer'],
      ['district-attorney', 'Travis County Attorney'],
      ['sheriff', 'Travis County Sheriff'],
    ]);
    // The county's courts at law and probate courts stand on its own county union (D-1009), so the
    // justice of the peace placeholder is the county's one trial-judge office.
    expect(
      offices
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.title, o.seats, o.district_key, o.placeholder])
        .sort(),
    ).toEqual([['Travis County Justice of the Peace', 1, 'tiger:county:48453', true]]);
    expect(offices).toHaveLength(15);
  });

  it('Hays County follows the cut rule', () => {
    // D-383's cut was not applied: every county keeps the county entries, so Hays (the 19th most
    // populous county) has Travis's offices by type, and its one placeholder is the justice of
    // the peace (its three courts at law, Gov't Code § 25.1071, stand on its county union).
    expect(typesOf(HAYS)).toEqual(typesOf(TRAVIS));
    expect(
      officesOf(run, HAYS)
        .filter((o) => o.placeholder)
        .map((o) => [o.office_type_id, o.title]),
    ).toEqual([['trial-judge', 'Hays County Justice of the Peace']]);
    expect(placeholderCount(run, 'county')).toBe(2);
  });

  it('special districts follow the family blocks', () => {
    const special = units.jurisdictions.filter((j) => j.kind === 'special_district');
    const active = special.filter((j) => j.census_active !== false);
    const inactive = special.filter((j) => j.census_active === false);
    // Counted by hand from the captured listing: 51 active in Hays, 110 in Travis; 5 and 3 inactive.
    expect(active).toHaveLength(161);
    expect(inactive).toHaveLength(8);
    const shapes = new Map<string, number>();
    for (const j of active) {
      const offices = officesOf(run, j.source_key);
      const shape = offices.map((o) => `${o.office_type_id}:${String(o.placeholder)}`).join(',');
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
    }
    // Counted by hand from the listing's names and functions: 108 MUD/WCID/FWSD water districts
    // with five directors each plus 1 special utility district (seat_count_known: false), six
    // library districts with five trustees, 26 units whose block says no board is elected (four
    // housing authorities, the Hays County Conservation District, the Capital Area Housing
    // Finance Corporation, and 20 single-county emergency services districts), and 20 units no
    // block names, left to their placeholder.
    expect(Object.fromEntries(shapes)).toEqual({
      'water-district-board:false': 109,
      'special-district-other:false': 6,
      '': 26,
      'special-district-other:true': 20,
    });
    const waterBoards = run.expand.offices.filter(
      (x) => x.office_type_id === 'water-district-board',
    );
    const sizedWater = waterBoards.filter((x) => x.seat_count_known !== false);
    const unsizedWater = waterBoards.filter((x) => x.seat_count_known === false);
    expect(sizedWater).toHaveLength(108);
    expect(unsizedWater).toHaveLength(1);
    for (const o of sizedWater) {
      expect([o.seats, o.term_years, o.partisan], o.title).toEqual([5, 4, false]);
      const expectedDates = TX_NOVEMBER_SPECIAL_DISTRICTS.has(o.jurisdiction_key)
        ? ['2026-11-03', '2028-11-07']
        : MAY_EVEN;
      expect(
        electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party]),
        o.title,
      ).toEqual(expectedDates.map((date) => [date, 'general', null]));
    }
    for (const o of unsizedWater) {
      expect([o.seats, o.term_years, o.partisan], o.title).toEqual([1, null, false]);
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    // A library district's board picks its own date (Local Gov't Code § 326.031): no contest.
    for (const o of run.expand.offices.filter((x) =>
      x.title.endsWith('Library District Trustee'),
    )) {
      expect([o.seats, o.term_years], o.title).toEqual([5, 2]);
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    for (const j of inactive) {
      expect(officesOf(run, j.source_key)).toEqual([]);
    }
    expect(placeholderCount(run, 'special_district')).toBe(20);
  });

  it('the 2026 uniform elections carry the published windows', () => {
    const district1 = officesOf(run, AUSTIN).find(
      (o) => o.title === 'Austin City Council Member, District 1',
    );
    expect(district1?.partisan).toBe(false);
    const november = electionsOf(run, district1?.slug ?? '').filter(
      (e) => e.election_date === NOVEMBER_2026,
    );
    expect(november.map((e) => [e.kind, e.party])).toEqual([['general', null]]);
    const tracks = tracksOf(run, november[0]?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])).toEqual([
      [
        'nonpartisan',
        NOVEMBER_2026_WINDOW.opens_on,
        NOVEMBER_2026_WINDOW.closes_on,
        NOVEMBER_2026_WINDOW.closes_time,
      ],
    ]);
  });

  it('party chairs stand on the primary ballot', () => {
    const party = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    expect(party).toEqual([
      'party:TX:48209:democratic',
      'party:TX:48209:republican',
      'party:TX:48453:democratic',
      'party:TX:48453:republican',
      'party:TX:state:democratic',
      'party:TX:state:republican',
    ]);
    for (const key of party.filter((k) => !k.includes(':state:'))) {
      const partyKey = key.split(':')[3];
      const offices = officesOf(run, key);
      expect(offices.map((o) => o.office_type_id).sort()).toEqual([
        'party-committee',
        'party-precinct-committee',
      ]);
      for (const o of offices) {
        expect(o.party_selection).toBe('primary_ballot');
        const primaries = electionsOf(run, o.slug).filter((e) => e.election_date === PRIMARY_2028);
        expect(primaries.map((e) => [e.kind, e.party])).toEqual([['primary', partyKey]]);
      }
    }
  });

  it('the 2026 primaries have their runoff', () => {
    const judge = officesOf(run, TRAVIS).find((o) => o.office_type_id === 'county-executive');
    const elections = electionsOf(run, judge?.slug ?? '');
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      [PRIMARY_2026, 'primary', 'democratic'],
      [PRIMARY_2026, 'primary', 'republican'],
      [RUNOFF_2026, 'primary_runoff', 'democratic'],
      [RUNOFF_2026, 'primary_runoff', 'republican'],
      [GENERAL_2026, 'general', null],
      ['2030-03-05', 'primary', 'democratic'],
      ['2030-03-05', 'primary', 'republican'],
      ['2030-05-28', 'primary_runoff', 'democratic'],
      ['2030-05-28', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    for (const runoff of elections.filter((e) => e.kind === 'primary_runoff')) {
      expect(runoff.turnout_class).toBe('runoff');
      expect(tracksOf(run, runoff.source_key)).toEqual([]);
    }
  });

  it('by-district seats are elected only in their own years (D-894)', () => {
    // Written by hand: the window runs from 2025-10-12 to 2029-11-15. Precincts 2 and 4 are on the
    // Secretary of State's 2026 list, Precincts 1 and 3 four years after 2024; Austin's Districts
    // 1, 3, 5, 8 and 9 are on its 2026 ballot and the other half in 2028.
    const generalsOf = (jurisdictionKey: string, title: string): string[] => {
      const office = officesOf(run, jurisdictionKey).find((o) => o.title === title);
      expect(office).toBeDefined();
      return electionsOf(run, office?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date)
        .sort();
    };
    for (const county of [TRAVIS, HAYS]) {
      const name = county === TRAVIS ? 'Travis' : 'Hays';
      for (const n of [1, 3]) {
        expect(generalsOf(county, `${name} County Commissioner, Precinct ${String(n)}`)).toEqual([
          '2028-11-07',
        ]);
      }
      for (const n of [2, 4]) {
        expect(generalsOf(county, `${name} County Commissioner, Precinct ${String(n)}`)).toEqual([
          GENERAL_2026,
          '2030-11-05',
        ]);
      }
    }
    for (const n of [1, 3, 5, 8, 9]) {
      expect(generalsOf(AUSTIN, `Austin City Council Member, District ${String(n)}`)).toEqual([
        NOVEMBER_2026,
        '2030-11-05',
      ]);
    }
    for (const n of [2, 4, 6, 7, 10]) {
      expect(generalsOf(AUSTIN, `Austin City Council Member, District ${String(n)}`)).toEqual([
        '2028-11-07',
      ]);
    }
  });

  it('a by-district office whose key no source gives has no contest and is counted (D-923)', () => {
    // Every by-district key of the two counties and Austin is cited. The offices counted are those
    // whose cycle no statute names (D-923): the 27 district courts that sit in the two counties, their
    // three county and probate court offices, the two justice of the peace placeholders, Austin
    // Community College's trustees, the 53rd district's attorney, the Travis County Attorney, the
    // Hays County Criminal District Attorney and the Employees Retirement System's trustee (no
    // public election), the six library boards (their own date) and the 28 city council
    // placeholders (each city's own date).
    const noCycle = run.expand.offices.filter(
      (o) =>
        ['trial-judge', 'community-college-board'].includes(o.office_type_id) &&
        electionsOf(run, o.slug).length === 0,
    );
    expect(noCycle).toHaveLength(31);
    const libraries = run.expand.offices.filter((o) =>
      o.title.endsWith('Library District Trustee'),
    );
    expect(libraries).toHaveLength(6);
    const councils = run.expand.offices.filter(
      (o) => o.office_type_id === 'city-council' && o.seat_count_known === false,
    );
    expect(councils).toHaveLength(28);
    const defaultMayors = run.expand.offices.filter(
      (o) => o.office_type_id === 'mayor' && !o.title.startsWith('Mayor of '),
    );
    expect(defaultMayors).toHaveLength(28);
    const specialUtilities = run.expand.offices.filter(
      (o) => o.office_type_id === 'water-district-board' && o.seat_count_known === false,
    );
    expect(specialUtilities).toHaveLength(1);
    const noElection = run.expand.offices.filter((o) =>
      ['district-attorney', 'pension-board', 'school-board'].includes(o.office_type_id),
    );
    expect(noElection).toHaveLength(15);
    const undatedNoElection = noElection.filter((o) => electionsOf(run, o.slug).length === 0);
    // Seven Travis/Hays school boards now carry verified AskTED term-end schedules (8 remain undated).
    expect(undatedNoElection).toHaveLength(8);
    expect(run.expand.counts['election_years_unknown']).toBe(
      noCycle.length +
        libraries.length +
        councils.length +
        defaultMayors.length +
        specialUtilities.length +
        undatedNoElection.length,
    );
    // The same commissioner under a key the module's table does not hold has no contest.
    const precinct = officesOf(run, TRAVIS).find(
      (o) => o.title === 'Travis County Commissioner, Precinct 2',
    );
    const ref = run.expand.officeRefs.find((r) => r.slug === precinct?.slug);
    if (ref === undefined) {
      throw new Error('no office ref for the commissioner');
    }
    expect(officeContests(ref, 'TX', txRules, '2026-11-16').yearsUnknown).toBe(false);
    expect(
      officeContests({ ...ref, template_key: 'county-commissioner' }, 'TX', txRules, '2026-11-16'),
    ).toEqual({ contests: [], yearsUnknown: true });
  });

  it('statute pay where the record has it', () => {
    // No statewide executive office has a figure: the General Appropriations Act's schedule of
    // exempt positions gives each listed amount as a rate not to exceed (a ceiling, D-317), and the
    // Lieutenant Governor is paid as a Senator with no figure of its own. Not known yet.
    const statewide = run.expand.officeRefs.filter(
      (ref) =>
        ref.jurisdiction_key === 'state:TX' &&
        ref.origin === 's04-expand' &&
        [
          'attorney-general',
          'comptroller',
          'governor',
          'land-commissioner',
          'lieutenant-governor',
        ].includes(ref.template_key ?? ''),
    );
    expect(statewide.map((ref) => ref.template_key).sort()).toEqual([
      'attorney-general',
      'comptroller',
      'governor',
      'land-commissioner',
      'lieutenant-governor',
    ]);
    // A State Board of Education member is not entitled to compensation (Educ. Code § 7.105(a)).
    const board = run.expand.offices.filter((o) => o.office_type_id === 'state-education-board');
    expect(board).toHaveLength(15);
    for (const office of board) {
      expect([office.pay_kind, office.pay_amount_cents], office.title).toEqual(['none', 0]);
    }
    for (const ref of statewide) {
      const office = run.expand.offices.find((o) => o.slug === ref.slug);
      expect(office, ref.slug).toBeDefined();
      const expected =
        ref.slug === 'tx-texas-lieutenant-governor'
          ? ['salary', 720000, 720000]
          : [null, null, null];
      expect(
        [office?.pay_kind, office?.pay_amount_cents, office?.pay_annual_cents],
        ref.slug,
      ).toEqual(expected);
    }
  });

  it('rules_plausible passed', () => {
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// Statute powers, constitutional eligibility, trial courts and district boards (D-319, D-321,
// D-923). Expected values are written by hand from the template and the sections it cites.
describe('the Texas template beyond the pilot scope', () => {
  const COUNTY_COURT = [
    'property-tax-levy',
    'tax-abatements',
    'zoning-land-use',
    'police-jail-budget',
    'public-health-programs',
    'public-employee-bargaining',
  ];
  const CITY_COUNCIL = [
    'zoning-land-use',
    'property-tax-levy',
    'tax-abatements',
    'police-jail-budget',
    'public-health-programs',
  ];
  /** The core offices whose statute powers the template writes, with the powers in order. */
  const POWERED: Readonly<Record<string, readonly string[]>> = {
    governor: ['state-legislation'],
    'lieutenant-governor': ['state-legislation'],
    'attorney-general': ['charging-decisions'],
    comptroller: ['public-fund-investment'],
    'land-commissioner': ['state-land-leasing'],
    'county-judge': COUNTY_COURT,
    'county-commissioner-precinct-1': COUNTY_COURT,
    'county-commissioner-precinct-4': COUNTY_COURT,
    'county-clerk': ['election-administration'],
    sheriff: ['jail-and-patrol'],
    'tax-assessor-collector': ['election-administration'],
    'dallas-mayor': CITY_COUNCIL,
    'dallas-council': CITY_COUNCIL,
    'austin-mayor': CITY_COUNCIL,
    'austin-council-district-3': CITY_COUNCIL,
    'el-paso-council-district-8': CITY_COUNCIL,
  };

  function entryByKey(key: string): OfficeEntry {
    const found = templateOfficeEntries(fullTemplate).find((e) => e.entry.key === key);
    if (found === undefined) {
      throw new Error(`no template entry ${key}`);
    }
    return found.entry;
  }

  it('statute powers carry quotes', () => {
    for (const [key, powers] of Object.entries(POWERED)) {
      const entry = entryByKey(key);
      expect(
        entry.powers.map((p) => p.power),
        key,
      ).toEqual(powers);
      for (const p of entry.powers) {
        expect(p.quote.length, `${key} ${p.power}`).toBeGreaterThan(20);
        expect(p.citation, `${key} ${p.power}`).toMatch(/^Tex\. /);
      }
    }
    // A mayor votes as a member of the council (Dallas ch. III, § 2(a); Austin art. II, § 1(B)),
    // so each of the council's powers is shared.
    for (const key of ['dallas-mayor', 'austin-mayor']) {
      expect(new Set(entryByKey(key).powers.map((p) => p.relevance)), key).toEqual(new Set([2]));
    }
    for (const chamber of fullTemplate.legislature) {
      expect(chamber.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
        ['state-legislation', 2, 'Tex. Const. art. 3, § 1'],
        ['state-health-law', 2, 'Tex. Const. art. 3, § 51-a(b)'],
        ['state-education-policy', 2, 'Tex. Const. art. 7, § 1'],
      ]);
    }
    // The expanded office carries the template's powers with their quotes, not the national map.
    const sheriff = officesOf(run, TRAVIS).find((o) => o.office_type_id === 'sheriff');
    const rows = run.expand.officePowers.filter((p) => p.office_key === sheriff?.slug);
    expect(rows.map((p) => [p.power_id, p.relevance, p.quote])).toEqual([
      ['jail-and-patrol', 3, 'The sheriff of each county is the keeper of the county jail.'],
    ]);
  });

  it('offices whose statutes grant no listed power keep an empty list', () => {
    // The Attorney General carries the constitutional civil-enforcement authority under
    // Tex. Const. art. 4, § 22.
    expect(entryByKey('attorney-general').powers).toEqual([
      {
        power: 'charging-decisions',
        relevance: 2,
        source_url: 'https://tcss.legis.texas.gov/resources/CN/htm/CN.4.htm',
        quote:
          'The Attorney General shall represent the State in all suits and pleas in the Supreme Court of the State in which the State may be a party, and shall especially inquire into the charter rights of all private corporations, and from time to time, in the name of the State, take such action in the courts as may be proper and necessary to prevent any private corporation from exercising any power or demanding or collecting any species of taxes, tolls, freight or wharfage not authorized by law.',
        citation: 'Tex. Const. art. 4, § 22',
      },
    ]);
    // The district clerk and El Paso's mayor (a non-voting member of the council): no section read
    // grants them a power of data/powers.yaml.
    for (const key of ['district-clerk', 'el-paso-mayor']) {
      expect(entryByKey(key).powers, key).toEqual([]);
    }
  });

  it('chambers carry constitutional eligibility', () => {
    const byType = new Map(fullTemplate.legislature.map((c) => [c.office_type, c]));
    const expected = [
      ['state-senate', '26', 'Tex. Const. art. 3, § 6'],
      ['state-house', '21', 'Tex. Const. art. 3, § 7'],
    ] as const;
    for (const [type, age, citation] of expected) {
      const chamber = byType.get(type);
      expect(chamber?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['min_age', citation],
        ['residency', citation],
        ['registered_voter', citation],
        ['other', citation],
      ]);
      expect(chamber?.eligibility.find((e) => e.kind === 'min_age')?.value).toBe(age);
    }
  });

  it('trial courts are offices on their districts', () => {
    // Gov't Code ch. 24: 519 district courts in force today (the 522nd's section takes effect on
    // 1 January 2027), ch. 25's two multicounty courts at law, and its 109 statutory county and
    // probate court entries (one per county and kind of court), each on a county union (D-1009).
    const statewideCourts = fullTemplate.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(statewideCourts).toHaveLength(630);
    expect(statewideCourts.filter((e) => e.key.startsWith('district-judge-'))).toHaveLength(519);
    expect(statewideCourts.every((e) => e.district !== null)).toBe(true);
    const countyCourts = statewideCourts.filter(
      (e) => !e.key.startsWith('district-judge-') && !e.key.startsWith('multicounty-'),
    );
    expect(countyCourts).toHaveLength(109);
    // Each county court sits on the union of its own county alone.
    const sets = new Map(fullTemplate.county_sets.map((set) => [set.id, set]));
    for (const entry of countyCourts) {
      const district = entry.district;
      const union = district !== null && 'county_union' in district ? district.county_union : '';
      expect(sets.get(union)?.counties, entry.key).toHaveLength(1);
    }
    // The courts fragment's 204 unions (172 of the family's and the 32 single-county unions the
    // county courts added) and the counties fragment's 82 district attorney unions.
    expect(fullTemplate.county_sets).toHaveLength(286);
    const county = fullTemplate.government_types.find((t) => t.key === 'county');
    expect(
      county?.offices.filter((e) => e.office_type === 'trial-judge' && e.placeholder !== true),
    ).toHaveLength(0);
    // In the capture: Travis's 21 single-county district courts on its own union, and Hays's
    // six district courts on the unions their sections give, each one seat with no election.
    const statewideJudges = run.expand.offices.filter(
      (o) => o.office_type_id === 'trial-judge' && o.jurisdiction_key === 'state:TX',
    );
    expect(statewideJudges).toHaveLength(30);
    // Gov't Code §§ 25.2291 and 25.1071: Travis's nine courts at law and two probate courts, and
    // Hays's three courts at law.
    expect(
      statewideJudges
        .filter((o) => !o.title.startsWith('District Judge'))
        .map((o) => [o.title, o.seats, o.district_key])
        .sort(),
    ).toEqual([
      ['Hays County Court at Law Judge', 3, 'county_union:TX:hays-county'],
      ['Travis County Court at Law Judge', 9, 'county_union:TX:travis-county'],
      ['Travis County Probate Court Judge', 2, 'county_union:TX:travis-county'],
    ]);
    const judges = statewideJudges.filter((o) => o.title.startsWith('District Judge'));
    expect(judges).toHaveLength(27);
    const onTravis = judges.filter((o) => o.district_key === 'county_union:TX:travis-county');
    expect(onTravis).toHaveLength(21);
    expect(onTravis.map((o) => o.title)).toContain('District Judge, 53rd Judicial District');
    const hays = judges
      .filter((o) => o.district_key !== 'county_union:TX:travis-county')
      .map((o) => [o.title, o.district_key])
      .sort();
    expect(hays).toEqual([
      ['District Judge, 207th Judicial District', 'county_union:TX:judicial-district-22'],
      ['District Judge, 22nd Judicial District', 'county_union:TX:judicial-district-22'],
      ['District Judge, 274th Judicial District', 'county_union:TX:judicial-district-274'],
      ['District Judge, 428th Judicial District', 'county_union:TX:hays-county'],
      ['District Judge, 453rd Judicial District', 'county_union:TX:hays-county'],
      ['District Judge, 483rd Judicial District', 'county_union:TX:hays-county'],
    ]);
    for (const o of judges) {
      expect([o.seats, o.term_years], o.title).toEqual([1, 4]);
    }
    for (const o of statewideJudges) {
      expect(o.term_years, o.title).toBe(4);
    }
    for (const judge of run.expand.offices.filter((o) => o.office_type_id === 'trial-judge')) {
      expect(judge.partisan, judge.title).toBe(true);
      if (judge.placeholder) {
        expect(
          electionsOf(run, judge.slug).map((e) => [e.election_date, e.kind, e.party]),
          judge.title,
        ).toEqual([
          ['2026-03-03', 'primary', 'democratic'],
          ['2026-03-03', 'primary', 'republican'],
          ['2026-05-26', 'primary_runoff', 'democratic'],
          ['2026-05-26', 'primary_runoff', 'republican'],
          ['2026-11-03', 'general', null],
          ['2028-03-07', 'primary', 'democratic'],
          ['2028-03-07', 'primary', 'republican'],
          ['2028-05-23', 'primary_runoff', 'democratic'],
          ['2028-05-23', 'primary_runoff', 'republican'],
          ['2028-11-07', 'general', null],
        ]);
      } else {
        expect(electionsOf(run, judge.slug), judge.title).toEqual([]);
      }
    }
  });

  it('every county gets the justice of the peace placeholder', () => {
    // PIPE-expand step 2 gives a placeholder entry only to a unit no other entry of the same
    // government type and office type serves; the county courts at law are statewide entries on
    // county unions (D-1009), so no county entry of the trial-judge type applies but this one.
    for (const county of [TRAVIS, HAYS]) {
      expect(
        officesOf(run, county)
          .filter((o) => o.placeholder)
          .map((o) => o.office_type_id),
      ).toEqual(['trial-judge']);
    }
    const jp = entryByKey('justice-of-the-peace');
    expect([jp.office_type, jp.placeholder, jp.schedule]).toEqual([
      'trial-judge',
      true,
      'tx_county_general',
    ]);
  });

  it('hospital districts are left to their placeholders', () => {
    // Health and Safety Code ch. 281 and 283 boards are appointed, ch. 282 elects five and ch. 286
    // as each creation petition says, and special-act districts as each act says; the listing
    // names no chapter, so no block is written and each unit keeps its placeholder.
    expect(fullTemplate.special_districts.map((b) => b.key)).not.toContain('hospital-district');
    const listing = new Map(units.listing.map((row) => [row.pid6, row]));
    const health = units.jurisdictions.filter(
      (j) =>
        j.kind === 'special_district' &&
        j.census_active !== false &&
        listing.get(j.census_id ?? '')?.function_name === '32 - HEALTH',
    );
    // Of the four 32 - HEALTH units in Hays/Travis, three are single-county ESDs appointed by
    // the county commissioners court (Health & Safety Code § 775.034 -> []), while the non-ESD
    // health center keeps its placeholder.
    expect(health).toHaveLength(4);
    const esds = health.filter((j) => /emergency service/i.test(j.name));
    const nonEsds = health.filter((j) => !/emergency service/i.test(j.name));
    expect(esds).toHaveLength(3);
    expect(nonEsds).toHaveLength(1);
    for (const j of esds) {
      expect(officesOf(run, j.source_key), j.name).toEqual([]);
    }
    for (const j of nonEsds) {
      expect(officesOf(run, j.source_key).map((o) => [o.office_type_id, o.placeholder])).toEqual([
        ['special-district-other', true],
      ]);
    }
  });

  it('junior college districts have trustees', () => {
    const acc = officesOf(run, 'census:191710');
    expect(acc.map((o) => [o.office_type_id, o.title, o.placeholder, o.seats])).toEqual([
      ['community-college-board', 'Austin Community College Trustee', false, 1],
    ]);
    expect(electionsOf(run, acc[0]?.slug ?? '')).toEqual([]);
    const type = fullTemplate.government_types.find((t) => t.key === 'junior-college-district');
    expect(type?.school_levels).toEqual(['04 - POST-SECONDARY']);
    expect(type?.elected.citation).toBe('Tex. Educ. Code § 130.082(f)');
    expect(placeholderCount(run, 'school_district')).toBe(0);
    expect(
      run.expand.offices.filter(
        (o) => o.seat_count_known === false && o.office_type_id === 'school-board',
      ),
    ).toHaveLength(11);
  });
});

// Each family's saved units expanded with the merged template (D-950). Expected values are written
// by hand from the fragments, the saved listing rows and the published fixtures.
describe('the merged template expands each family unit', () => {
  const FAMILIES = [
    'statewide',
    'counties',
    'municipal',
    'schools',
    'special-districts',
    'courts',
    'party',
  ] as const;
  type Family = (typeof FAMILIES)[number];
  type Row = [string, string, number, boolean];
  const runs = new Map<Family, PilotRun>();

  beforeAll(async () => {
    for (const family of FAMILIES) {
      runs.set(
        family,
        await runPilotExpansion({
          templatePath: TEMPLATE_PATH,
          rules: txRules,
          units: await loadPilotUnits(join(FIXTURE_DIR, family)),
          today: '2026-11-16',
          now: new Date('2026-11-16T12:00:00.000Z'),
        }),
      );
    }
  }, 240_000);

  function familyRun(family: Family): PilotRun {
    const found = runs.get(family);
    if (found === undefined) {
      throw new Error(`no run for ${family}`);
    }
    return found;
  }

  function rows(family: Family, key: string): Row[] {
    return officesOf(familyRun(family), key)
      .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  function dates(family: Family, key: string, title: string): string[] {
    const run = familyRun(family);
    const office = officesOf(run, key).find((o) => o.title === title);
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return electionsOf(run, office.slug).map((e) => e.election_date);
  }

  it('every family run passes its checks', () => {
    for (const family of FAMILIES) {
      const run = familyRun(family);
      expect(
        run.expand.checks.filter((c) => !c.passed).map((c) => c.name),
        family,
      ).toEqual([]);
      expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed, family).toBe(
        true,
      );
    }
  });

  it('the statewide family: the executive, the State Board and the appellate courts', () => {
    const types = new Map<string, number>();
    for (const o of officesOf(familyRun('statewide'), 'state:TX')) {
      types.set(o.office_type_id, (types.get(o.office_type_id) ?? 0) + 1);
    }
    // The saved unit is the state alone: no county, so no union-bound court or attorney applies.
    // The 21 statewide appellate places: 9 and 9 on the two high courts and the Fifteenth's 3.
    expect(Object.fromEntries(types)).toEqual({
      'attorney-general': 1,
      governor: 1,
      'oil-gas-land-commission': 2,
      'pension-board': 1,
      'state-appellate-judge': 21,
      'state-education-board': 15,
      'state-treasurer': 1,
      'statewide-executive-other': 2,
    });
  });

  it('the counties family: the row officers by population', () => {
    const DELTA = 'census:175873';
    const GALVESTON = 'census:175884';
    const common = (county: string): Row[] => [
      [`${county} County Clerk`, 'county-clerk', 1, false],
      [`${county} County Commissioner, Precinct 1`, 'county-commission', 1, false],
      [`${county} County Commissioner, Precinct 2`, 'county-commission', 1, false],
      [`${county} County Commissioner, Precinct 3`, 'county-commission', 1, false],
      [`${county} County Commissioner, Precinct 4`, 'county-commission', 1, false],
      [`${county} County Constable`, 'county-row-other', 1, false],
      [`${county} County District Clerk`, 'county-row-other', 1, false],
      [`${county} County Judge`, 'county-executive', 1, false],
      [`${county} County Justice of the Peace`, 'trial-judge', 1, true],
      [`${county} County Sheriff`, 'sheriff', 1, false],
    ];
    // Delta (under 10,000) has no assessor-collector of its own; Galveston abolished its treasurer.
    // Every county elects a surveyor (Const. art. 16, § 44(a)); Delta a county attorney (art. 5,
    // § 21) and Galveston a criminal district attorney (Gov't Code § 44.001).
    expect(rows('counties', DELTA)).toEqual(
      [
        ...common('Delta'),
        ['Delta County Attorney', 'district-attorney', 1, false] as Row,
        ['Delta County Surveyor', 'county-row-other', 1, false] as Row,
        ['Delta County Treasurer', 'county-treasurer', 1, false] as Row,
      ].sort((a, b) => a[0].localeCompare(b[0])),
    );
    expect(rows('counties', GALVESTON)).toEqual(
      [
        ...common('Galveston'),
        [
          'Galveston County Appraisal District Board of Directors',
          'board-of-review',
          3,
          false,
        ] as Row,
        ['Galveston County Criminal District Attorney', 'district-attorney', 1, false] as Row,
        ['Galveston County Surveyor', 'county-row-other', 1, false] as Row,
        ['Galveston County Tax Assessor-Collector', 'county-assessor', 1, false] as Row,
      ].sort((a, b) => a[0].localeCompare(b[0])),
    );
    expect(dates('counties', DELTA, 'Delta County Judge')).toEqual([
      PRIMARY_2026,
      PRIMARY_2026,
      RUNOFF_2026,
      RUNOFF_2026,
      GENERAL_2026,
      '2030-03-05',
      '2030-03-05',
      '2030-05-28',
      '2030-05-28',
      '2030-11-05',
    ]);
  });

  it('the municipal family: charter cities and the placeholder', () => {
    const HOUSTON = 'census:176169';
    const SAN_ANTONIO = 'census:175988';
    const QUINTANA = 'census:113552';
    const MUSTANG = 'census:176321';
    const houston = rows('municipal', HOUSTON);
    expect(houston).toHaveLength(18);
    expect(houston.filter((r) => r[1] === 'city-council')).toHaveLength(16);
    expect(houston.filter((r) => r[1] !== 'city-council')).toEqual([
      ['Houston City Controller', 'city-officer', 1, false],
      ['Mayor of Houston', 'mayor', 1, false],
    ]);
    expect(dates('municipal', HOUSTON, 'Mayor of Houston')).toEqual(['2027-11-02']);
    expect(rows('municipal', SAN_ANTONIO)).toHaveLength(11);
    expect(dates('municipal', SAN_ANTONIO, 'Mayor of San Antonio')).toEqual(['2029-11-06']);
    expect(rows('municipal', QUINTANA)).toEqual([
      ['Quintana town Governing Body', 'city-council', 1, false],
      ['Quintana town Mayor', 'mayor', 1, false],
    ]);
    expect(rows('municipal', MUSTANG)).toEqual([]);
  });

  it('the schools family: the unsized statutory district boards', () => {
    expect(rows('schools', 'census:213227')).toEqual([
      ['Austin Independent School District Board of Trustees', 'school-board', 1, false],
    ]);
    expect(rows('schools', 'census:191710')).toEqual([
      ['Austin Community College Trustee', 'community-college-board', 1, false],
    ]);
  });

  it('the special-districts family: the blocks by name and function', () => {
    const family = 'special-districts';
    expect(rows(family, 'census:135342')).toEqual([
      ['Cameron County Drainage District 1 Director', 'water-district-board', 3, false],
    ]);
    expect(dates(family, 'census:135342', 'Cameron County Drainage District 1 Director')).toEqual(
      MAY_EVEN,
    );
    // Calhoun, Matagorda and Victoria counties' drainage districts: two-year terms in odd years.
    expect(rows(family, 'census:157219')).toEqual([
      ['Calhoun County Drainage District 6 Director', 'water-district-board', 3, false],
    ]);
    expect(dates(family, 'census:157219', 'Calhoun County Drainage District 6 Director')).toEqual([
      '2027-05-01',
      '2029-05-05',
    ]);
    expect(rows(family, 'census:218469')).toEqual([
      ['Denton County Mud 4 Director', 'water-district-board', 5, false],
    ]);
    expect(rows(family, 'census:216707')).toEqual([
      ['Canyon Lake Community Library District Trustee', 'special-district-other', 5, false],
    ]);
    // Blocks that say no board is elected: an irrigation district, a soil and water conservation
    // district, a housing authority, an emergency communication district and a housing finance
    // corporation.
    for (const key of [
      'census:157229',
      'census:157336',
      'census:157349',
      'census:135386',
      'census:113820',
    ]) {
      expect(rows(family, key), key).toEqual([]);
    }
    // No block names a water improvement district (placeholder); a single-county ESD is appointed.
    expect(rows(family, 'census:135344').map((r) => r[3])).toEqual([true]);
    expect(rows(family, 'census:247027')).toEqual([]);
  });

  it('the courts family: county courts on their unions and the justice placeholder', () => {
    const state = officesOf(familyRun('courts'), 'state:TX').filter(
      (o) => o.office_type_id === 'trial-judge' && !o.title.startsWith('District Judge'),
    );
    expect(state.map((o) => [o.title, o.seats, o.district_key]).sort()).toEqual([
      ['Hays County Court at Law Judge', 3, 'county_union:TX:hays-county'],
      ['Travis County Court at Law Judge', 9, 'county_union:TX:travis-county'],
      ['Travis County Probate Court Judge', 2, 'county_union:TX:travis-county'],
    ]);
    for (const [key, county] of [
      ['census:191593', 'Travis'],
      ['census:175894', 'Hays'],
      ['census:175917', 'Loving'],
    ] as const) {
      expect(rows('courts', key).filter((r) => r[1] === 'trial-judge')).toEqual([
        [`${county} County Justice of the Peace`, 'trial-judge', 1, true],
      ]);
    }
  });

  it('the party family: chairs on the primary ballot', () => {
    const democrats = 'party:TX:48453:democratic';
    expect(rows('party', democrats)).toEqual([
      ['Travis County Democratic Party County Chair', 'party-committee', 1, false],
      ['Travis County Democratic Party Precinct Chair', 'party-precinct-committee', 1, false],
    ]);
    expect(dates('party', democrats, 'Travis County Democratic Party County Chair')).toEqual([
      PRIMARY_2026,
      RUNOFF_2026,
      PRIMARY_2028,
      '2028-05-23',
    ]);
  });
});

describe('Texas statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed, each reading on the merged
  // expansion over that family's saved units one value the family wrote, worked by hand from its
  // fragment and the section it quotes.
  const CODE = (page: string) => `https://tcss.legis.texas.gov/resources/${page}.htm`;
  const STATE = 'state:TX';
  const UNITS = {
    statewide: join(FIXTURE_DIR, 'statewide'),
    counties: join(FIXTURE_DIR, 'counties'),
    municipal: join(FIXTURE_DIR, 'municipal'),
    schools: join(FIXTURE_DIR, 'statute', 'schools'),
    'special-districts': join(FIXTURE_DIR, 'special-districts'),
    courts: join(FIXTURE_DIR, 'courts'),
    party: join(FIXTURE_DIR, 'party'),
  } as const;
  type Family = keyof typeof UNITS;
  type PowerRow = [string, number, string | null, string | null];
  const runs = new Map<Family, PilotRun>();

  beforeAll(async () => {
    for (const [family, dir] of Object.entries(UNITS) as [Family, string][]) {
      runs.set(
        family,
        await runPilotExpansion({
          templatePath: TEMPLATE_PATH,
          rules: txRules,
          units: await loadPilotUnits(dir),
          today: '2026-11-16',
          now: new Date('2026-11-16T12:00:00.000Z'),
        }),
      );
    }
  }, 240_000);

  function familyRun(family: Family): PilotRun {
    const found = runs.get(family);
    if (found === undefined) {
      throw new Error(`no run for ${family}`);
    }
    return found;
  }

  function office(family: Family, key: string, title: string) {
    const found = officesOf(familyRun(family), key).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(family: Family, key: string, title: string): PowerRow[] {
    const slug = office(family, key, title).slug;
    return familyRun(family)
      .expand.officePowers.filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('statewide: the Railroad Commission and the elected retirement trustee', () => {
    // Nat. Res. Code § 81.051(a): the commission's jurisdiction over wells and pipelines, 3; Util.
    // Code § 102.001(a): gas utility rates outside the cities that keep their own, 2.
    expect(powersOf('statewide', STATE, 'Railroad Commissioner')).toEqual([
      [
        'oil-gas-permits',
        3,
        '(a) The commission has jurisdiction over all: (1) common carrier pipelines defined in Section 111.002 of this code in Texas; (2) oil and gas wells in Texas;',
        CODE('NR/htm/NR.81'),
      ],
      [
        'utility-rates',
        2,
        '(a) The railroad commission has exclusive original jurisdiction over the rates and services of a gas utility: (1) that distributes natural gas or synthetic natural gas in: (A) areas outside a municipality; and (B) areas inside a municipality that surrenders its jurisdiction to the railroad commission under Section 103.003; and',
        CODE('UT/htm/UT.102'),
      ],
    ]);
    // Gov't Code § 815.003(c), (d): a trustee elected before 31 August 2027 starts on 1 September.
    const ers = familyRun('statewide').template.template.statewide.find(
      (e) => e.key === 'ers-elected-trustee',
    );
    const rule = ers?.term_start ?? null;
    expect(rule === null ? null : termStartDate(rule.value, 2027)).toBe('2027-09-01');
    expect(rule?.source_url).toBe(CODE('GV/htm/GV.815'));
  });

  it("counties: the treasurer's investments and the county attorney's prosecutions", () => {
    const DELTA = 'census:175873';
    // Local Gov't Code § 116.112(a): the commissioners court directs, the treasurer invests, 2.
    expect(powersOf('counties', DELTA, 'Delta County Treasurer')).toEqual([
      [
        'public-fund-investment',
        2,
        'The commissioners court may direct the county treasurer to withdraw any county funds deposited in a county depository that are not immediately required to pay obligations of the county and invest those funds as provided by this section',
        CODE('LG/htm/LG.116'),
      ],
    ]);
    // Code Crim. Proc. art. 2A.103(a): the county attorney prosecutes in the county's courts, 3.
    expect(powersOf('counties', DELTA, 'Delta County Attorney')).toEqual([
      [
        'charging-decisions',
        3,
        "Each county attorney shall attend the terms of court for trial courts other than district courts in the attorney's county and represent the state in all criminal cases under examination or prosecution in that county.",
        CODE('CR/htm/CR.2A'),
      ],
    ]);
  });

  it("municipal: Houston's council sets the city's electric rates", () => {
    // Util. Code § 33.001(a): original jurisdiction over an electric utility's rates, 2 (subject to
    // the title's limits). The council's eight rows by id.
    const HOUSTON = 'census:176169';
    const council = powersOf('municipal', HOUSTON, 'Houston City Council Member, District K');
    expect(council.find((r) => r[0] === 'utility-rates')).toEqual([
      'utility-rates',
      2,
      'To provide fair, just, and reasonable rates and adequate and efficient services, the governing body of a municipality has exclusive original jurisdiction over the rates, operations, and services of an electric utility in areas in the municipality, subject to the limitations imposed by this title.',
      CODE('UT/htm/UT.33'),
    ]);
    expect(council.map((r) => [r[0], r[1]])).toEqual([
      ['building-energy-codes', 2],
      ['police-jail-budget', 2],
      ['property-tax-levy', 3],
      ['public-health-programs', 2],
      ['rent-tenant-rules', 2],
      ['tax-abatements', 3],
      ['utility-rates', 2],
      ['zoning-land-use', 3],
    ]);
  });

  it('schools: trustees serve without pay, and the State Board sets the curriculum', () => {
    // Educ. Code § 11.061(d): "The trustees serve without compensation."
    const SHALLOWATER = 'census:118803';
    const board = office(
      'schools',
      SHALLOWATER,
      'Shallowater Independent School District Board of Trustees',
    );
    expect([board.pay_kind, board.pay_amount_cents, board.pay_period, board.pay_max_cents]).toEqual(
      ['none', 0, 'year', null],
    );
    // Educ. Code § 7.102(c)(4), 2, and § 43.003, 2.
    expect(powersOf('schools', STATE, 'State Board of Education, District 7')).toEqual([
      [
        'public-fund-investment',
        2,
        'The State Board of Education may invest the permanent school fund as authorized by Section 5(f), Article VII, Texas Constitution.',
        CODE('ED/htm/ED.43'),
      ],
      [
        'state-education-policy',
        2,
        'The board shall establish curriculum and graduation requirements.',
        CODE('ED/htm/ED.7'),
      ],
    ]);
  });

  it("special districts: a utility district's board sets its charges", () => {
    // Water Code § 49.212(a): the district's charges and fees, 3; § 49.107(b): the levy the voters
    // authorize, 2; §§ 49.056(b), 49.156(a): employees and depositories, 3.
    const DENTON_MUD_4 = 'census:218469';
    const rows = powersOf('special-districts', DENTON_MUD_4, 'Denton County Mud 4 Director');
    expect(rows.find((r) => r[0] === 'water-supply-rates')).toEqual([
      'water-supply-rates',
      3,
      'A district may adopt and enforce all necessary charges, mandatory fees, or rentals, in addition to taxes, for providing or making available any district facility or service',
      CODE('WA/htm/WA.49'),
    ]);
    expect(rows.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 2, CODE('WA/htm/WA.49')],
      ['public-employee-bargaining', 3, CODE('WA/htm/WA.49')],
      ['public-fund-investment', 3, CODE('WA/htm/WA.49')],
      ['water-supply-rates', 3, CODE('WA/htm/WA.49')],
    ]);
  });

  it('courts: the Court of Criminal Appeals sets bail on review, and terms start on 1 January', () => {
    // Code Crim. Proc. art. 44.04(h), 2 (the trial court sets bail pending appeal).
    expect(powersOf('courts', STATE, 'Presiding Judge, Court of Criminal Appeals')).toEqual([
      [
        'bail-and-sentencing',
        2,
        'If the defendant requests bail after a petition for discretionary review has been filed, the Court of Criminal Appeals shall determine the amount of bail.',
        CODE('CR/htm/CR.44'),
      ],
    ]);
    // Gov't Code § 601.003(a): a judge elected on 3 November 2026 takes office on 1 January 2027.
    const presiding = familyRun('courts').template.template.statewide.find(
      (e) => e.key === 'court-of-criminal-appeals-presiding-judge',
    );
    const rule = presiding?.term_start ?? null;
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-01');
    expect(rule?.source_url).toBe(CODE('GV/htm/GV.601'));
  });

  it("party: the county chair appoints the primary's judges, and no term start is written", () => {
    // Elec. Code § 171.024(a) and § 32.006(a), each 3, kept and grounded by the pass.
    const democrats = 'party:TX:48453:democratic';
    expect(
      powersOf('party', democrats, 'Travis County Democratic Party County Chair').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['party-nominations', 3, CODE('EL/htm/EL.171')],
      ['poll-worker-appointments', 3, CODE('EL/htm/EL.32')],
    ]);
    // § 171.022(c) starts the term on the 20th day after the runoff, which no rule form states.
    expect(
      familyRun('party').template.template.party_committee.offices.map((o) => [
        o.key,
        o.term_start,
      ]),
    ).toEqual([
      ['precinct-chair', null],
      ['county-chair', null],
    ]);
  });
});
