// New York's template, the folder data/templates/ny/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the New York rules module's
// schedules: the primary is the fourth Tuesday in June (Election Law § 8-100(1)(a)), the general
// the Tuesday after the first Monday in November (§ 8-100(1)(c)); § 6-158 counts the designating
// window from the thirteenth Monday to the twelfth Thursday before the primary (the twelfth Monday
// in 2026), the opportunity-to-ballot petition to the eleventh Thursday, and the independent
// petitions from twenty-four to twenty-three weeks before the general; a fire district elects on
// the second Tuesday in December (Town Law § 175(1)) and its candidates file twenty days before
// (§ 176(7)).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { nyRules } from '@citizenrun/rules/states/ny';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ny');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = {
  statewide: 'statewide',
  counties: 'counties',
  municipal: 'municipal',
  schools: 'schools',
  'special-districts': join('special-districts', 'units'),
  courts: 'courts',
  party: 'party',
} as const;
type Capture = keyof typeof CAPTURES;

const STATE = 'state:NY';
const STATE_DISTRICT = 'tiger:state:36';
const ERIE = 'census:170419'; // a charter county with an elected executive and a legislature
const HAMILTON = 'census:170421'; // a county governed by a board of supervisors, no charter
const CHAUTAUQUA = 'census:170416'; // a county with a separately elected surrogate
const NEW_YORK_CITY = 'census:194805';
const DRYDEN_TOWN = 'census:131444';
const DRYDEN_VILLAGE = 'census:170665';
const ITHACA = 'census:208858'; // a city whose charter was not read
const ALBANY_SCHOOLS = 'census:181459';
const WYNANTSKILL = 'census:210697';
const BUFFALO_SCHOOLS = 'census:160434';
const COPAKE_FIRE = 'census:206847';
const FAIR_HARBOR_FIRE = 'census:205041'; // Fire Island: elects in July (Town Law § 175(1))
const BALDWIN_LIBRARY = 'census:153088'; // no block classifies a public library

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

const PARTIES = ['conservative', 'democratic', 'republican', 'working_families'] as const;

const runs = new Map<Capture, PilotRun>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byFirst);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

/** Each election of the office with its tracks: kind, the opening day and the closing day. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug)
    .map((e): ElectionRow => [
      e.election_date,
      e.kind,
      e.party,
      tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
    ])
    .sort(byFirst);
}

/** The four parties' primaries of one June, each with its designating and write-in tracks. */
function primaries(date: string, opens: string, closes: string, otb: string): ElectionRow[] {
  return PARTIES.map((party): ElectionRow => [
    date,
    'primary',
    party,
    [
      ['party_primary', opens, closes],
      ['write_in', null, otb],
    ],
  ]);
}

function general(date: string, opens: string, closes: string): ElectionRow {
  return [date, 'general', null, [['independent', opens, closes]]];
}

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const units = await loadPilotUnits(join(FIXTURE, folder));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: nyRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('New York, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NY',
      officeTypeIds,
      powerIds,
      rules: nyRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'NY',
      'New York',
      'ny',
    ]);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['township', 'township'],
      ['central-high-school-district', 'school_district'],
      ['community-college', 'school_district'],
      ['school-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The thirteen Supreme Court districts are the statewide entries on county unions, and each
    // names no Wikidata position (validator rule 6).
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions.map((e) => e.key)).toEqual(
      Array.from({ length: 13 }, (_, i) => `supreme-court-jd-${String(i + 1)}`),
    );
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    expect(template.county_pay).toBe('local');
    // The state committee member stays held (contract gap 12): the party block has the county
    // committee alone.
    expect(template.party_committee.offices.map((o) => o.key)).toEqual(['county-committee-member']);
    expect(template.party_committee.parties).toEqual([
      'democratic',
      'republican',
      'conservative',
      'working_families',
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2).
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'county-legislature', 'county-commission'],
      ['city', 'city-mayor', 'mayor'],
    ]);
    // Fire districts first (D-321), the three with another election day before the general block.
    expect(template.special_districts.map((s) => [s.key, s.elected.value])).toEqual([
      ['fire-island-fire-district', true],
      ['salisbury-fire-district', true],
      ['belfast-fire-district', true],
      ['fire-district', true],
      ['fire-protection-district', false],
      ['water-authority-great-neck-north', false],
      ['soil-water-conservation-district', false],
      ['consolidated-health-district', false],
      ['cooperative-library-system', false],
      ['library-resources-council', false],
      ['county-public-library-system', false],
      ['school-district-or-special-district-library', true],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('NY')).toBe(nyRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the four executive offices and the Teachers' Retirement System's member seats.
    const governor = officeByTitle(capture('statewide'), STATE, 'Governor of New York');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    expect(rows(capture('statewide'), STATE).map((r) => [r[1], r[2]])).toEqual([
      ['attorney-general', 1],
      ['governor', 1],
      ['statewide-executive-other', 1],
      ['state-treasurer', 1],
      ['pension-board', 3],
      ['pension-board', 1],
    ]);

    // Counties: Erie, a charter county with an elected executive and a legislature, beside the
    // constitutional officers (art. XIII, § 13(a)) and the courts family's five county judges
    // (Judiciary Law § 182).
    const erie = 'tiger:county:36029';
    expect(rows(capture('counties'), ERIE)).toEqual(
      (
        [
          ['Erie County Clerk', 'county-clerk', 1, false, erie],
          ['Erie County Court Judge', 'trial-judge', 5, false, erie],
          ['Erie County District Attorney', 'district-attorney', 1, false, erie],
          ['Erie County Executive', 'county-executive', 1, false, erie],
          ...Array.from({ length: 11 }, (_, i): Row => [
            `Erie County Legislator, District ${String(i + 1)}`,
            'county-commission',
            1,
            false,
            `parent_fallback:${ERIE}:district-${String(i + 1)}`,
          ]),
          ['Erie County Sheriff', 'sheriff', 1, false, erie],
        ] as Row[]
      ).sort(byFirst),
    );
    // Hamilton: a board of supervisors (no separate office), no charter, so the treasurer.
    const hamilton = 'tiger:county:36041';
    expect(rows(capture('counties'), HAMILTON)).toEqual([
      ['Hamilton County Clerk', 'county-clerk', 1, false, hamilton],
      ['Hamilton County Court Judge', 'trial-judge', 1, false, hamilton],
      ['Hamilton County District Attorney', 'district-attorney', 1, false, hamilton],
      ['Hamilton County Sheriff', 'sheriff', 1, false, hamilton],
      ['Hamilton County Treasurer', 'county-treasurer', 1, false, hamilton],
    ]);

    // Municipal: Dryden town's fixed officers, the courts family's two town justices and the town
    // council's placeholder office; Dryden village's mayor and four trustees (Village Law § 3-301).
    const dryden = 'tiger:cousub:3610920962';
    expect(rows(capture('municipal'), DRYDEN_TOWN)).toEqual([
      ['Dryden town Clerk', 'township-officer', 1, false, dryden],
      ['Dryden town Council', 'city-council', 1, false, dryden],
      ['Dryden town Superintendent of Highways', 'township-officer', 1, false, dryden],
      ['Dryden town Supervisor', 'township-board', 1, false, dryden],
      ['Town Justice of Dryden town', 'trial-judge', 2, false, dryden],
    ]);
    const village = 'tiger:place:3620951';
    expect(rows(capture('municipal'), DRYDEN_VILLAGE)).toEqual([
      ['Dryden village Mayor', 'mayor', 1, false, village],
      ['Dryden village Trustee', 'city-council', 4, false, village],
    ]);

    // Schools: Albany's seven (Educ. Law § 2502(2)); Wynantskill on the union free placeholder;
    // Buffalo's three at large and six subdistricts (§§ 2552, 2553).
    expect(rows(capture('schools'), ALBANY_SCHOOLS)).toEqual([
      [
        'Albany City School District Board of Education',
        'school-board',
        7,
        false,
        'tiger:unsd:3602460',
      ],
    ]);
    expect(rows(capture('schools'), WYNANTSKILL)).toEqual([
      [
        'Wynantskill Union Free School District Board of Education',
        'school-board',
        1,
        false,
        'tiger:unsd:3631830',
      ],
    ]);
    expect(rows(capture('schools'), BUFFALO_SCHOOLS)).toEqual([
      [
        'Buffalo City School District Board of Education At-Large Member',
        'school-board',
        3,
        false,
        'tiger:unsd:3605850',
      ],
      ...[1, 2, 3, 4, 5, 6].map((n): Row => [
        `Buffalo City School District Board of Education, Subdistrict ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${BUFFALO_SCHOOLS}:subdistrict-${String(n)}`,
      ]),
    ]);

    // Special districts: five commissioners and a treasurer (Town Law § 174(2)).
    const copake = `county_approx:${COPAKE_FIRE}`;
    expect(rows(capture('special-districts'), COPAKE_FIRE)).toEqual([
      ['Copake Fire District Board of Fire Commissioners', 'fire-district-board', 5, false, copake],
      ['Copake Fire District Treasurer', 'special-district-other', 1, false, copake],
    ]);

    // Courts: Chautauqua's separate surrogate (Judiciary Law § 185) beside its county court judge.
    const chautauqua = 'tiger:county:36013';
    expect(rows(capture('courts'), CHAUTAUQUA)).toEqual([
      ['Chautauqua County Clerk', 'county-clerk', 1, false, chautauqua],
      ['Chautauqua County Court Judge', 'trial-judge', 1, false, chautauqua],
      ['Chautauqua County District Attorney', 'district-attorney', 1, false, chautauqua],
      ['Chautauqua County Executive', 'county-executive', 1, false, chautauqua],
      ['Chautauqua County Legislature', 'county-commission', 1, true, chautauqua],
      ['Chautauqua County Sheriff', 'sheriff', 1, false, chautauqua],
      ['Chautauqua County Surrogate', 'trial-judge', 1, false, chautauqua],
    ]);

    // Party: one county committee placeholder per party in Erie County (PIPE-expand step 6).
    for (const party of PARTIES) {
      const key = `party:NY:36029:${party}`;
      expect(rows(capture('party'), key).map((r) => [r[1], r[2], r[3], r[4]])).toEqual([
        ['party-precinct-committee', 1, true, `county_approx:${key}`],
      ]);
    }
  });

  it('New York City takes its offices and the boroughs sit on their counties', () => {
    const run = capture('counties');
    const place = 'tiger:place:3651000';
    const borough = (name: string) => `county_union:NY:nyc-borough-${name}`;
    expect(
      officesOf(run, NEW_YORK_CITY)
        .filter((o) => !o.title.startsWith('New York city Council Member'))
        .map((o) => [o.title, o.office_type_id, o.seats, o.district_key])
        .sort(byFirst),
    ).toEqual([
      ['Bronx Borough President', 'county-executive', 1, borough('bronx')],
      ['Bronx County District Attorney', 'district-attorney', 1, borough('bronx')],
      ['Kings Borough President', 'county-executive', 1, borough('kings')],
      ['Kings County District Attorney', 'district-attorney', 1, borough('kings')],
      ['Kings County Surrogate', 'trial-judge', 2, 'county_union:NY:court-kings-county'],
      ['New York Borough President', 'county-executive', 1, borough('new-york')],
      ['New York County District Attorney', 'district-attorney', 1, borough('new-york')],
      ['New York County Surrogate', 'trial-judge', 2, 'county_union:NY:court-new-york-county'],
      ['New York city Comptroller', 'city-officer', 1, place],
      ['New York city Mayor', 'mayor', 1, place],
      ['New York city Public Advocate', 'city-officer', 1, place],
      ['Queens Borough President', 'county-executive', 1, borough('queens')],
      ['Queens County District Attorney', 'district-attorney', 1, borough('queens')],
      ['Richmond Borough President', 'county-executive', 1, borough('richmond')],
      ['Richmond County District Attorney', 'district-attorney', 1, borough('richmond')],
    ]);
    // The Council's fifty-one districts (Charter § 22).
    const council = officesOf(run, NEW_YORK_CITY).filter((o) =>
      o.title.startsWith('New York city Council Member'),
    );
    expect(council).toHaveLength(51);
    expect(new Set(council.map((o) => o.district_key)).size).toBe(51);
    expect(
      officeByTitle(run, NEW_YORK_CITY, 'New York city Council Member, District 51').district_key,
    ).toBe(`parent_fallback:${NEW_YORK_CITY}:district-51`);
    // The City's offices are elected in odd years (Charter §§ 4, 25): the 2025 general and the
    // 2029 primaries and general in the window.
    const cityYears: ElectionRow[] = [
      general('2025-11-04', '2025-05-20', '2025-05-27'),
      ...primaries('2029-06-26', '2029-04-02', '2029-04-05', '2029-04-12'),
      general('2029-11-06', '2029-05-22', '2029-05-29'),
    ];
    expect(elections(run, NEW_YORK_CITY, 'New York city Mayor')).toEqual(cityYears);
    expect(elections(run, NEW_YORK_CITY, 'Bronx Borough President')).toEqual(cityYears);
    // New York County's union is drawn in the saved units.
    expect(run.expand.districts.some((d) => d.source_key === borough('new-york'))).toBe(true);
  });

  it('an unread city gets a placeholder', () => {
    // The mayor and council are placeholders; the city court is the courts family's fixed entry
    // (Uniform City Court Act § 2104(d): "21 Ithaca, two full-time;").
    const place = 'tiger:place:3638077';
    expect(rows(capture('municipal'), ITHACA)).toEqual([
      ['City Court Judge of Ithaca city', 'trial-judge', 2, false, place],
      ['Ithaca city Council', 'city-council', 1, false, place],
      ['Ithaca city Mayor', 'mayor', 1, true, place],
    ]);
  });

  it('an unclassified special district gets a placeholder', () => {
    const [office, ...more] = officesOf(capture('special-districts'), BALDWIN_LIBRARY);
    expect(more).toEqual([]);
    expect([office?.office_type_id, office?.placeholder, office?.seats]).toEqual([
      'special-district-other',
      true,
      1,
    ]);
    expect(electionsOf(capture('special-districts'), office?.slug ?? '')).toEqual([]);
  });

  it('Supreme Court justices sit on their judicial districts', () => {
    const justices = officeByTitle(
      capture('courts'),
      STATE,
      'Justice of the Supreme Court, Eighth Judicial District',
    );
    // Judiciary Law § 140-a: "Eighth district, twenty-eight"; nominated by convention, so no
    // election until a source gives the seats' years (D-923).
    expect([
      justices.office_type_id,
      justices.seats,
      justices.placeholder,
      justices.district_key,
    ]).toEqual(['trial-judge', 28, false, 'county_union:NY:court-jd-8']);
    expect(electionsOf(capture('courts'), justices.slug)).toEqual([]);
  });

  it('the state committee member is held and never written', async () => {
    // Contract gap 12: the entry keyed state-committee-member is held, so no fragment writes it
    // and no capture's expansion has a state committee office.
    const text = await readTemplateFile(TEMPLATE);
    expect(text).not.toMatch(/key: '?state-committee-member'?/);
    for (const [, run] of runs) {
      expect(
        run.expand.offices.filter((o) => o.title.includes('State Committee')).map((o) => o.title),
      ).toEqual([]);
      expect(run.expand.offices.some((o) => o.office_type_id === 'party-committee')).toBe(false);
    }
  });

  it('elections follow the schedules', () => {
    // A town supervisor: the 2025 general the even-year act's § 5 carried, then the even years
    // (Town Law § 80 as amended); 2026 is the twelfth-Monday year of § 6-158(1-a).
    const townYears: ElectionRow[] = [
      general('2025-11-04', '2025-05-20', '2025-05-27'),
      ...primaries('2026-06-23', '2026-03-30', '2026-04-06', '2026-04-09'),
      general('2026-11-03', '2026-05-19', '2026-05-26'),
      ...primaries('2028-06-27', '2028-04-03', '2028-04-06', '2028-04-13'),
      general('2028-11-07', '2028-05-23', '2028-05-30'),
    ];
    expect(elections(capture('municipal'), DRYDEN_TOWN, 'Dryden town Supervisor')).toEqual(
      townYears,
    );
    // Albany's board: the third Tuesday of May each year; petitions on the twentieth day before
    // until July 1, 2027 (a Wednesday), then the thirtieth, a Sunday moved to the Monday.
    const albany = (date: string, closes: string): ElectionRow => [
      date,
      'general',
      null,
      [['nonpartisan', null, closes]],
    ];
    expect(
      elections(
        capture('schools'),
        ALBANY_SCHOOLS,
        'Albany City School District Board of Education',
      ),
    ).toEqual([
      albany('2026-05-19', '2026-04-29'),
      albany('2027-05-18', '2027-04-28'),
      albany('2028-05-16', '2028-04-17'),
      albany('2029-05-15', '2029-04-16'),
    ]);
    // Copake's commissioners: one seat each December, twenty days' notice.
    const copake = (date: string, closes: string): ElectionRow => [
      date,
      'general',
      null,
      [['nonpartisan', null, closes]],
    ];
    expect(
      elections(
        capture('special-districts'),
        COPAKE_FIRE,
        'Copake Fire District Board of Fire Commissioners',
      ).slice(0, 4),
    ).toEqual([
      copake('2025-12-09', '2025-11-19'),
      copake('2026-12-08', '2026-11-18'),
      copake('2027-12-14', '2027-11-24'),
      copake('2028-12-12', '2028-11-22'),
    ]);
    // Fair Harbor (Fire Island) elects on the second Tuesday of July: July 14, 2026.
    const fairHarbor = elections(
      capture('special-districts'),
      FAIR_HARBOR_FIRE,
      'Fair Harbor Fire District Board of Fire Commissioners',
    );
    expect(fairHarbor[0]).toEqual([
      '2026-07-14',
      'general',
      null,
      [['nonpartisan', null, '2026-06-24']],
    ]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

// The statute pass (D-942, D-950) on the merged folder: one value each family wrote in its fragment,
// read on the merged expansion over that family's saved units. Every expected value is written by
// hand from the fragments and the cited sections, all on the Senate's Open Legislation host.
describe('New York statute pass, merged', () => {
  const LAW = 'https://legislation.nysenate.gov/pdf/laws/';
  const JANUARY_FIRST_AFTER = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

  type PowerRow = [string, number, string | null];

  /** The office's power rows as `[power, relevance, source]`, by power id. */
  function powersOf(run: PilotRun, slug: string): PowerRow[] {
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url])
      .sort(byFirst);
  }

  function quoteOf(run: PilotRun, slug: string, power: string): string | null | undefined {
    return run.expand.officePowers.find((p) => p.office_key === slug && p.power_id === power)
      ?.quote;
  }

  /** The template output's entry of that key, wherever the fragment put it. */
  function entryOf(run: PilotRun, key: string) {
    const { template } = run.template;
    const found = [
      ...template.government_types.flatMap((g) => g.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
    ].filter((e) => e.key === key);
    expect(found, key).toHaveLength(1);
    return found[0];
  }

  it("statewide: the Comptroller's powers and the teacher members' term start", () => {
    // State Finance Law § 98 and Retirement and Social Security Law § 13(b); the teacher members'
    // term from the first day of February following the election (Education Law § 505(9)).
    const run = capture('statewide');
    const comptroller = officeByTitle(run, STATE, 'New York State Comptroller');
    expect(powersOf(run, comptroller.slug)).toEqual([
      ['pension-investment', 3, `${LAW}RSS13/`],
      ['public-fund-investment', 3, `${LAW}STF98/`],
    ]);
    expect(quoteOf(run, comptroller.slug, 'pension-investment')).toBe(
      'The comptroller shall be trustee of the several funds of the retirement system. Such funds shall be invested by the comptroller in securities in which he is authorized by law to invest the funds of the state',
    );
    const teachers = entryOf(run, 'nystrs-teacher-members');
    expect([teachers?.term_start?.value, teachers?.term_start?.citation]).toEqual([
      { month: 2, day: 1, nth_weekday: null, year_offset: 1 },
      'N.Y. Education Law § 505(9)',
    ]);
  });

  it("counties: Erie County's sheriff and district attorney", () => {
    // Correction Law § 500-c(1) and County Law § 700(1); the sheriff's term from the first day of
    // January next succeeding the election (County Law § 400(1)).
    const run = capture('counties');
    const sheriff = officeByTitle(run, ERIE, 'Erie County Sheriff');
    expect(powersOf(run, sheriff.slug)).toEqual([['jail-and-patrol', 3, `${LAW}COR500-C`]]);
    expect(quoteOf(run, sheriff.slug, 'jail-and-patrol')).toBe(
      'Except as provided in subdivision two of this section, the sheriff of each county shall have custody of the county jail of such county.',
    );
    const da = officeByTitle(run, ERIE, 'Erie County District Attorney');
    expect(powersOf(run, da.slug)).toEqual([['charging-decisions', 3, `${LAW}CNT700`]]);
    const entry = entryOf(run, 'sheriff');
    expect([entry?.term_start?.value, entry?.term_start?.citation]).toEqual([
      JANUARY_FIRST_AFTER,
      'N.Y. County Law § 400(1)',
    ]);
  });

  it("municipal: a town supervisor's powers and term start", () => {
    // Town Law §§ 261 and 64(1); the term from the first day of January next succeeding the
    // election (§ 24).
    const run = capture('municipal');
    const supervisor = officeByTitle(run, DRYDEN_TOWN, 'Dryden town Supervisor');
    expect(powersOf(run, supervisor.slug)).toEqual([
      ['public-fund-investment', 3, `${LAW}TWN64/`],
      ['zoning-land-use', 3, `${LAW}TWN261/`],
    ]);
    const entry = entryOf(run, 'town-supervisor');
    expect([entry?.term_start?.value, entry?.term_start?.citation]).toEqual([
      JANUARY_FIRST_AFTER,
      'N.Y. Town Law § 24',
    ]);
  });

  it("schools: Albany's board powers, and none on a placeholder board", () => {
    // Education Law §§ 2503(3) and 416(4), Real Property Tax Law § 485-b(7), Civil Service Law
    // § 201(11); a placeholder entry's office has no power rows (PIPE-expand step 2).
    const run = capture('schools');
    const albany = officeByTitle(
      run,
      ALBANY_SCHOOLS,
      'Albany City School District Board of Education',
    );
    expect(powersOf(run, albany.slug)).toEqual([
      ['property-tax-levy', 2, `${LAW}EDN416/`],
      ['public-employee-bargaining', 2, `${LAW}CVS201/`],
      ['school-governance', 3, `${LAW}EDN2503/`],
      ['school-tax-abatements', 2, `${LAW}RPT485-B/`],
    ]);
    const wynantskill = officeByTitle(
      run,
      WYNANTSKILL,
      'Wynantskill Union Free School District Board of Education',
    );
    expect(powersOf(run, wynantskill.slug).map((r) => [r[0], r[1]])).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
  });

  it("special districts: Copake's fire commissioners and treasurer", () => {
    // Town Law §§ 181(4), 176(18-a) and 177; General Municipal Law § 11(2)(a) for the treasurer;
    // the term from the first day of January next after the election (Public Officers Law § 4(1)).
    const run = capture('special-districts');
    const board = officeByTitle(
      run,
      COPAKE_FIRE,
      'Copake Fire District Board of Fire Commissioners',
    );
    expect(powersOf(run, board.slug)).toEqual([
      ['property-tax-levy', 2, `${LAW}TWN181/`],
      ['public-employee-bargaining', 3, `${LAW}TWN176/`],
      ['public-fund-investment', 3, `${LAW}TWN177/`],
    ]);
    const treasurer = officeByTitle(run, COPAKE_FIRE, 'Copake Fire District Treasurer');
    expect(powersOf(run, treasurer.slug)).toEqual([['public-fund-investment', 2, `${LAW}GMU11/`]]);
    const entry = entryOf(run, 'fire-district-commissioners');
    expect([entry?.term_start?.value, entry?.term_start?.citation]).toEqual([
      JANUARY_FIRST_AFTER,
      'N.Y. Public Officers Law § 4(1)',
    ]);
  });

  it("courts: the Eighth District's justices and Ithaca's city court judges", () => {
    // Real Property Tax Law § 702(1) and Criminal Procedure Law § 530.40 for the Supreme Court;
    // Criminal Procedure Law § 530.20 and Real Property Actions Law § 701(1) for a city court,
    // whose two full-time judges (Uniform City Court Act § 2104(d)) serve ten years (§ 2104(b)(3)).
    const justices = officeByTitle(
      capture('courts'),
      STATE,
      'Justice of the Supreme Court, Eighth Judicial District',
    );
    expect(powersOf(capture('courts'), justices.slug)).toEqual([
      ['assessment-appeals', 2, `${LAW}RPT702`],
      ['bail-and-sentencing', 3, `${LAW}CPL530.40`],
    ]);
    const run = capture('municipal');
    const city = officeByTitle(run, ITHACA, 'City Court Judge of Ithaca city');
    expect([city.office_type_id, city.seats, city.term_years, city.placeholder]).toEqual([
      'trial-judge',
      2,
      10,
      false,
    ]);
    expect(powersOf(run, city.slug)).toEqual([
      ['bail-and-sentencing', 3, `${LAW}CPL530.20`],
      ['housing-court', 2, `${LAW}RPA701`],
    ]);
    expect(
      (city.eligibility ?? [])
        .filter((e) => e.source_url === `${LAW}UCT2104`)
        .map((e) => [e.kind, e.value])
        .sort(byFirst),
    ).toEqual([
      ['other', 'admitted to practice law in New York for at least five years'],
      [
        'outside_employment_ban',
        'no practice of law, arbitration or other interfering professional business',
      ],
      ['residency', 'resident of the city'],
    ]);
  });

  it("party: the county committee member's citizenship row", () => {
    // Election Law § 6-122(1); §§ 2-106(4) and 2-112(1)(b) fix no day a term begins.
    const PARTY_NAMES: Readonly<Record<(typeof PARTIES)[number], string>> = {
      conservative: 'Conservative',
      democratic: 'Democratic',
      republican: 'Republican',
      working_families: 'Working Families',
    };
    const run = capture('party');
    for (const party of PARTIES) {
      const office = officeByTitle(
        run,
        `party:NY:36029:${party}`,
        `Erie County ${PARTY_NAMES[party]} Party County Committee Member`,
      );
      expect(
        (office.eligibility ?? [])
          .filter((e) => e.source_url === `${LAW}ELN6-122/`)
          .map((e) => [e.kind, e.value]),
        party,
      ).toEqual([['other', 'a citizen of the state of New York']]);
    }
    expect(run.template.template.party_committee.offices.map((e) => [e.key, e.term_start])).toEqual(
      [['county-committee-member', null]],
    );
  });
});
