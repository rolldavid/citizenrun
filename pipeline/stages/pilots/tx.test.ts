// Texas's template expanded in process over the captured rows of Travis County (48453) and Hays
// County (48209) with the state's own rules module (PIPE-state-pilots, D-080's scope). Expected
// values are written by hand from the template, the captured listing and the published fixtures.
import { join } from 'node:path';
import { txRules } from '@citizenrun/rules/states/tx';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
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
});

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
    expect(run.template.template.special_districts).toEqual([]);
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
    // The row officers the template fixes for every county (the assessor-collector from 10,000).
    expect(
      offices
        .filter(
          (o) =>
            !['county-executive', 'county-commission', 'trial-judge'].includes(o.office_type_id),
        )
        .map((o) => [o.office_type_id, o.title])
        .sort(),
    ).toEqual([
      ['county-assessor', 'Travis County Tax Assessor-Collector'],
      ['county-clerk', 'Travis County Clerk'],
      ['county-row-other', 'Travis County District Clerk'],
      ['sheriff', 'Travis County Sheriff'],
    ]);
    // Gov't Code § 25.2291: nine county courts at law and two statutory probate courts.
    expect(
      offices
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.title, o.seats, o.district_key])
        .sort(),
    ).toEqual([
      ['Travis County Court at Law Judge', 9, 'tiger:county:48453'],
      ['Travis County Probate Court Judge', 2, 'tiger:county:48453'],
    ]);
    expect(offices).toHaveLength(11);
  });

  it('Hays County follows the cut rule', () => {
    // D-383's cut was not applied: every county keeps the county entries, so Hays (the 19th most
    // populous county) has Travis's offices by type and no placeholder.
    const nonCourt = (key: string): string[] => typesOf(key).filter((t) => t !== 'trial-judge');
    expect(nonCourt(HAYS)).toEqual(nonCourt(TRAVIS));
    expect(officesOf(run, HAYS).some((o) => o.placeholder)).toBe(false);
    // Gov't Code § 25.1071: three county courts at law and no statutory probate court.
    expect(
      officesOf(run, HAYS)
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.title, o.seats]),
    ).toEqual([['Hays County Court at Law Judge', 3]]);
    expect(placeholderCount(run, 'county')).toBe(0);
  });

  it('special districts are placeholders', () => {
    const special = units.jurisdictions.filter((j) => j.kind === 'special_district');
    const active = special.filter((j) => j.census_active !== false);
    const inactive = special.filter((j) => j.census_active === false);
    // Counted by hand from the captured listing: 51 active in Hays, 110 in Travis; 5 and 3 inactive.
    expect(active).toHaveLength(161);
    expect(inactive).toHaveLength(8);
    for (const j of active) {
      const offices = officesOf(run, j.source_key);
      expect(offices.map((o) => [o.office_type_id, o.placeholder])).toEqual([
        ['special-district-other', true],
      ]);
      expect(electionsOf(run, offices[0]?.slug ?? '')).toEqual([]);
    }
    for (const j of inactive) {
      expect(officesOf(run, j.source_key)).toEqual([]);
    }
    expect(placeholderCount(run, 'special_district')).toBe(161);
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
    ]);
    for (const key of party) {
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
        ]);
      }
    }
    for (const n of [1, 3, 5, 8, 9]) {
      expect(generalsOf(AUSTIN, `Austin City Council Member, District ${String(n)}`)).toEqual([
        NOVEMBER_2026,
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
    // three county and probate court offices and Austin Community College's trustees.
    const noCycle = run.expand.offices.filter((o) =>
      ['trial-judge', 'community-college-board'].includes(o.office_type_id),
    );
    expect(noCycle).toHaveLength(31);
    expect(run.expand.counts['election_years_unknown']).toBe(noCycle.length);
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
    // No statewide office has a figure: the General Appropriations Act's schedule of exempt
    // positions gives each listed amount as a rate not to exceed (a ceiling, D-317), and the
    // Lieutenant Governor is paid as a Senator with no figure of its own. Not known yet.
    const statewide = run.expand.officeRefs.filter(
      (ref) =>
        ref.jurisdiction_key === 'state:TX' &&
        ref.origin === 's04-expand' &&
        !(ref.template_key ?? '').startsWith('district-judge-'),
    );
    expect(statewide.map((ref) => ref.template_key).sort()).toEqual([
      'attorney-general',
      'comptroller',
      'governor',
      'land-commissioner',
      'lieutenant-governor',
    ]);
    for (const ref of statewide) {
      const office = run.expand.offices.find((o) => o.slug === ref.slug);
      expect(office, ref.slug).toBeDefined();
      expect(
        [office?.pay_kind, office?.pay_amount_cents, office?.pay_annual_cents],
        ref.slug,
      ).toEqual([null, null, null]);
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
    // The Attorney General, the district clerk and El Paso's mayor (a non-voting member of the
    // council): no section read grants them a power of data/powers.yaml.
    for (const key of ['attorney-general', 'district-clerk', 'el-paso-mayor']) {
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
    // 1 January 2027), and ch. 25's two multicounty courts at law, on 159 county unions, one per
    // distinct set of counties (the 1st multicounty court shares a district court's three counties).
    const statewideCourts = fullTemplate.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(statewideCourts).toHaveLength(521);
    expect(statewideCourts.filter((e) => e.key.startsWith('district-judge-'))).toHaveLength(519);
    expect(statewideCourts.every((e) => e.district !== null)).toBe(true);
    expect(fullTemplate.county_sets).toHaveLength(159);
    // Ch. 25: 109 statutory county and probate court entries, one per county and kind of court.
    const county = fullTemplate.government_types.find((t) => t.key === 'county');
    expect(
      county?.offices.filter((e) => e.office_type === 'trial-judge' && e.placeholder !== true),
    ).toHaveLength(109);
    // In the capture: Travis's 21 single-county district courts on its own union, and Hays's
    // six district courts on the unions their sections give, each one seat with no election.
    const judges = run.expand.offices.filter(
      (o) => o.office_type_id === 'trial-judge' && o.jurisdiction_key === 'state:TX',
    );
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
    for (const judge of run.expand.offices.filter((o) => o.office_type_id === 'trial-judge')) {
      expect(judge.partisan, judge.title).toBe(true);
      expect(electionsOf(run, judge.slug), judge.title).toEqual([]);
    }
  });

  it('a county with a statutory court gets no justice of the peace placeholder', () => {
    // PIPE-expand step 2 gives a placeholder entry only to a unit no other entry of the same
    // office type serves; Travis and Hays both have county courts at law (trial-judge).
    for (const county of [TRAVIS, HAYS]) {
      expect(officesOf(run, county).filter((o) => o.placeholder)).toEqual([]);
    }
    const jp = entryByKey('justice-of-the-peace');
    expect([jp.office_type, jp.placeholder, jp.schedule]).toEqual([
      'trial-judge',
      true,
      'tx_no_public_election',
    ]);
  });

  it('hospital districts are left to their placeholders', () => {
    // Health and Safety Code ch. 281 and 283 boards are appointed, ch. 282 elects five and ch. 286
    // as each creation petition says, and special-act districts as each act says; the listing
    // names no chapter, so no block is written and each unit keeps its placeholder.
    expect(fullTemplate.special_districts).toEqual([]);
  });

  it('junior college districts have trustees', () => {
    const acc = officesOf(run, 'census:191710');
    expect(acc.map((o) => [o.office_type_id, o.title, o.placeholder, o.seats])).toEqual([
      ['community-college-board', 'Austin Community College Trustee', true, 1],
    ]);
    expect(electionsOf(run, acc[0]?.slug ?? '')).toEqual([]);
    const type = fullTemplate.government_types.find((t) => t.key === 'junior-college-district');
    expect(type?.school_levels).toEqual(['04 - POST-SECONDARY']);
    expect(type?.elected.citation).toBe('Tex. Educ. Code § 130.082(f)');
    // The eleven independent school districts of the capture keep their school-board placeholders.
    expect(placeholderCount(run, 'school_district')).toBe(12);
    expect(
      run.expand.offices.filter((o) => o.placeholder && o.office_type_id === 'school-board'),
    ).toHaveLength(11);
  });
});
