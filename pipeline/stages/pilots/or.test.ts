// Oregon's template, the folder data/templates/or/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Oregon rules module's
// schedules: the primary is the third Tuesday in May (ORS 254.056(2)), the general the Tuesday
// after the first Monday in November (254.056(1)), the regular district election the third Tuesday
// in May of odd years (255.335(1)), and the filing windows count back from them.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { orRules } from '@citizenrun/rules/states/or';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'or');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or');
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

const STATE = 'state:OR';
const STATE_DISTRICT = 'tiger:state:41';
const MARION = 'census:133199'; // a board of commissioners (ORS 203.240)
const HARNEY = 'census:193955'; // a county court (ORS 203.111)
const MULTNOMAH = 'census:173621'; // a home-rule charter county
const PORTLAND = 'census:211254';
const GRESHAM = 'census:173685'; // no charter read: the council's placeholder entry
const PORTLAND_COLLEGE = 'census:133442';
const PORTLAND_SCHOOLS = 'census:182453'; // the school board's count is set per district
const FIRE = 'census:133284'; // Deschutes County Rural Fire Protection District 2
const IRRIGATION = 'census:154714'; // Arnold Irrigation District: landowners vote (545.002(3))
const UNCLASSIFIED = 'census:252614'; // Tumalo Basin Sewer Disrict: no block classifies it
const MULTNOMAH_DEMOCRATS = 'party:OR:41051:democratic';

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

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
  return electionsOf(run, office.slug).map((e): ElectionRow => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
  ]);
}

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const units = await loadPilotUnits(join(FIXTURE, folder));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: orRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

// The 2026 windows: a declaration from the 250th day (September 11, 2025) to the 70th day (March
// 10, 2026) before the May 19 primary (ORS 249.037(1)), an elected incumbent's by the 77th (March
// 3, ORS 260.034); a certificate of nomination from the 15th day after the primary (June 3) to the
// 70th day before the November 3 general (August 25, ORS 249.722(1)), an incumbent's by August 18.
const DECLARATION_2026: TrackRow[] = [
  ['incumbent', '2025-09-11', '2026-03-03'],
  ['party_primary', '2025-09-11', '2026-03-10'],
];
const NONPARTISAN_2026: TrackRow[] = [
  ['incumbent', '2025-09-11', '2026-03-03'],
  ['nonpartisan', '2025-09-11', '2026-03-10'],
];
const CERTIFICATE_2026: TrackRow[] = [
  ['incumbent', '2026-06-03', '2026-08-18'],
  ['independent', '2026-06-03', '2026-08-25'],
];
// The 2028 windows: the primary is May 16, 2028; the 250th day before it is September 9, 2027,
// the 70th March 7 and the 77th February 29 (a leap year).
const NONPARTISAN_2028: TrackRow[] = [
  ['incumbent', '2027-09-09', '2028-02-29'],
  ['nonpartisan', '2027-09-09', '2028-03-07'],
];

describe('Oregon, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules: orRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['OR', 'Oregon', 'or']);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['school-district', 'school_district'],
      ['community-college-district', 'school_district'],
      ['education-service-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // Five elected executives (no lieutenant governor), the Supreme Court, the Court of Appeals,
    // the Tax Court and the circuit courts of the 27 judicial districts (ORS 3.012(1)).
    expect(template.statewide).toHaveLength(35);
    expect(template.county_sets).toHaveLength(27);
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions).toHaveLength(27);
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    // D-321's order: fire, then the water kinds, then health and soil and water.
    expect(template.special_districts).toHaveLength(29);
    expect(template.special_districts.slice(0, 2).map((b) => b.key)).toEqual([
      'rural-fire-protection-district',
      'domestic-water-supply-district',
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.selection.value).toBe('primary_ballot');
    expect(template.party_committee.seats_rule.value).toMatch(/^one or more seats per precinct/);
    expect(template.party_committee.offices.map((o) => o.office_type)).toEqual([
      'party-precinct-committee',
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('OR')).toBe(orRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor and the Commissioner of the Bureau of Labor and Industries on the
    // state, with the courts family's three statewide courts.
    expect(rows(capture('statewide'), STATE)).toEqual([
      ['Attorney General of Oregon', 'attorney-general', 1, false, STATE_DISTRICT],
      [
        'Commissioner of the Bureau of Labor and Industries',
        'labor-commissioner',
        1,
        false,
        STATE_DISTRICT,
      ],
      ['Governor of Oregon', 'governor', 1, false, STATE_DISTRICT],
      ['Judge of the Oregon Court of Appeals', 'state-appellate-judge', 13, false, STATE_DISTRICT],
      ['Judge of the Oregon Tax Court', 'trial-judge', 1, false, STATE_DISTRICT],
      ['Justice of the Oregon Supreme Court', 'state-appellate-judge', 7, false, STATE_DISTRICT],
      ['Oregon Secretary of State', 'secretary-of-state', 1, false, STATE_DISTRICT],
      ['Oregon State Treasurer', 'state-treasurer', 1, false, STATE_DISTRICT],
    ]);

    // Counties: Marion's board of three (203.240(1)(b)), the four officers of 204.005(1), district
    // attorney (8.610), and justice of the peace (51.210); Harney's county court plus justice of
    // the peace; Multnomah's charter board placeholder plus Auditor, District Attorney, and Sheriff.
    const marion = 'tiger:county:41047';
    expect(rows(capture('counties'), MARION)).toEqual([
      ['Marion County Assessor', 'county-assessor', 1, false, marion],
      ['Marion County Board of Commissioners', 'county-commission', 3, false, marion],
      ['Marion County Clerk', 'county-clerk', 1, false, marion],
      ['Marion County District Attorney', 'district-attorney', 1, false, marion],
      ['Marion County Justice of the Peace', 'justice-of-the-peace', 1, false, marion],
      ['Marion County Sheriff', 'sheriff', 1, false, marion],
      ['Marion County Treasurer', 'county-treasurer', 1, false, marion],
    ]);
    const harney = 'tiger:county:41025';
    expect(rows(capture('counties'), HARNEY)).toEqual([
      ['Harney County Assessor', 'county-assessor', 1, false, harney],
      ['Harney County Clerk', 'county-clerk', 1, false, harney],
      ['Harney County Court, Commissioners', 'county-commission', 2, false, harney],
      ['Harney County District Attorney', 'district-attorney', 1, false, harney],
      ['Harney County Judge', 'county-executive', 1, false, harney],
      ['Harney County Justice of the Peace', 'justice-of-the-peace', 1, false, harney],
      ['Harney County Sheriff', 'sheriff', 1, false, harney],
      ['Harney County Treasurer', 'county-treasurer', 1, false, harney],
    ]);
    const multnomah = 'tiger:county:41051';
    expect(rows(capture('counties'), MULTNOMAH)).toEqual([
      ['Multnomah County Auditor', 'county-row-other', 1, false, multnomah],
      ['Multnomah County Board of Commissioners, Chair', 'county-commission', 1, false, multnomah],
      [
        'Multnomah County Commissioner, District 1',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-1`,
      ],
      [
        'Multnomah County Commissioner, District 2',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-2`,
      ],
      [
        'Multnomah County Commissioner, District 3',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-3`,
      ],
      [
        'Multnomah County Commissioner, District 4',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-4`,
      ],
      ['Multnomah County District Attorney', 'district-attorney', 1, false, multnomah],
      ['Multnomah County Sheriff', 'sheriff', 1, false, multnomah],
    ]);

    // Municipal: Portland's charter offices (four districts of three councilors, charter 2-102);
    // Gresham on the council's placeholder entry.
    const portland = 'tiger:place:4159000';
    expect(rows(capture('municipal'), PORTLAND)).toEqual([
      ['Portland city Auditor', 'city-officer', 1, false, portland],
      ...[1, 2, 3, 4].map((n): Row => [
        `Portland city Council, District ${String(n)}`,
        'city-council',
        3,
        false,
        `parent_fallback:${PORTLAND}:district-${String(n)}`,
      ]),
      ['Portland city Mayor', 'mayor', 1, false, portland],
    ]);
    expect(rows(capture('municipal'), GRESHAM)).toEqual([
      ['Gresham city Council', 'city-council', 1, false, 'tiger:place:4131250'],
    ]);

    // Schools: the community college's seven members (341.275(1)); a school district's board of
    // five or seven (332.011) on PIPE-expand step 3's placeholder.
    expect(rows(capture('schools'), PORTLAND_COLLEGE)).toEqual([
      [
        'Portland Cmty College Board of Education',
        'community-college-board',
        7,
        false,
        `county_approx:${PORTLAND_COLLEGE}`,
      ],
    ]);
    expect(rows(capture('schools'), PORTLAND_SCHOOLS)).toEqual([
      ['Portland School District 1J', 'school-board', 1, true, 'tiger:unsd:4110040'],
    ]);

    // Special districts: a fire district's five directors (478.210(1)); an irrigation district
    // (landowners vote) gets no office; an unclassified district gets the placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, FIRE)).toEqual([
      [
        'Deschutes County Rural Fire Protection District 2 Board of Directors',
        'fire-district-board',
        5,
        false,
        `county_approx:${FIRE}`,
      ],
    ]);
    expect(rows(districts, IRRIGATION)).toEqual([]);
    expect(rows(districts, UNCLASSIFIED)).toEqual([
      [
        'Tumalo Basin Sewer Disrict',
        'special-district-other',
        1,
        true,
        `county_approx:${UNCLASSIFIED}`,
      ],
    ]);

    // Party: one precinct committeeperson office per county and major party (ORS 248.015(1)),
    // the placeholder entry with one seat in place of the per-precinct count.
    for (const [party, label] of [
      ['democratic', 'Democratic'],
      ['republican', 'Republican'],
    ] as const) {
      const key = `party:OR:41051:${party}`;
      expect(rows(capture('party'), key)).toEqual([
        [
          `Multnomah County ${label} Party Precinct Committeeperson`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('circuit judges sit on their county union', () => {
    const judges = capture('courts');
    const fourth = officeByTitle(
      judges,
      STATE,
      'Judge of the Circuit Court, Fourth Judicial District',
    );
    expect([fourth.office_type_id, fourth.seats, fourth.district_key]).toEqual([
      'trial-judge',
      38,
      'county_union:OR:court-district-4',
    ]);
    // The seventh district: Gilliam, Hood River, Sherman, Wasco and Wheeler, four judges.
    const seventh = officeByTitle(
      judges,
      STATE,
      'Judge of the Circuit Court, Seventh Judicial District',
    );
    expect([seventh.seats, seventh.district_key]).toEqual([4, 'county_union:OR:court-district-7']);
  });

  it('elections follow the schedules', () => {
    // The Governor (2022 and every four years, art. V, § 1): both major parties' primaries and the
    // general of 2026.
    const declaration2030: TrackRow[] = [
      ['incumbent', '2029-09-13', '2030-03-05'],
      ['party_primary', '2029-09-13', '2030-03-12'],
    ];
    expect(elections(capture('statewide'), STATE, 'Governor of Oregon')).toEqual([
      ['2026-05-19', 'primary', 'democratic', DECLARATION_2026],
      ['2026-05-19', 'primary', 'republican', DECLARATION_2026],
      ['2026-11-03', 'general', null, CERTIFICATE_2026],
      ['2030-05-21', 'primary', 'democratic', declaration2030],
      ['2030-05-21', 'primary', 'republican', declaration2030],
      [
        '2030-11-05',
        'general',
        null,
        [
          ['incumbent', '2030-06-05', '2030-08-20'],
          ['independent', '2030-06-05', '2030-08-27'],
        ],
      ],
    ]);
    const nonpartisan2030: ElectionRow[] = [
      [
        '2030-05-21',
        'primary',
        null,
        [
          ['incumbent', '2029-09-13', '2030-03-05'],
          ['nonpartisan', '2029-09-13', '2030-03-12'],
        ],
      ],
      ['2030-11-05', 'general', null, []],
    ];
    // The Labor Commissioner: the nonpartisan primary and the general, which needs no filing.
    expect(
      elections(capture('statewide'), STATE, 'Commissioner of the Bureau of Labor and Industries'),
    ).toEqual([
      ['2026-05-19', 'primary', null, NONPARTISAN_2026],
      ['2026-11-03', 'general', null, []],
      ...nonpartisan2030,
    ]);
    // Marion's district attorney, elected in 2022 and so again in 2026 (the 2022 abstract).
    expect(elections(capture('counties'), MARION, 'Marion County District Attorney')).toEqual([
      ['2026-05-19', 'primary', null, NONPARTISAN_2026],
      ['2026-11-03', 'general', null, []],
      ...nonpartisan2030,
    ]);
    // A county commissioner on the partisan ballot, elected in part at each even-year election.
    expect(
      elections(capture('counties'), MARION, 'Marion County Board of Commissioners').slice(0, 3),
    ).toEqual([
      ['2026-05-19', 'primary', 'democratic', DECLARATION_2026],
      ['2026-05-19', 'primary', 'republican', DECLARATION_2026],
      ['2026-11-03', 'general', null, CERTIFICATE_2026],
    ]);
    // A city council at the even-year general, filed from June 3 to August 25, 2026 (221.180(2)).
    expect(elections(capture('municipal'), GRESHAM, 'Gresham city Council')[0]).toEqual([
      '2026-11-03',
      'general',
      null,
      [
        ['incumbent', '2026-06-03', '2026-08-18'],
        ['nonpartisan', '2026-06-03', '2026-08-25'],
      ],
    ]);
    // A district board on May 18, 2027: filed from February 6 to March 18 (61 days before, the
    // window opening 40 days before that, 255.235(2)(a)), an incumbent by March 11.
    const districtMay2027: ElectionRow = [
      '2027-05-18',
      'general',
      null,
      [
        ['incumbent', '2027-02-06', '2027-03-11'],
        ['nonpartisan', '2027-02-06', '2027-03-18'],
      ],
    ];
    expect(
      elections(
        capture('special-districts'),
        FIRE,
        'Deschutes County Rural Fire Protection District 2 Board of Directors',
      )[0],
    ).toEqual(districtMay2027);
    expect(
      elections(
        capture('schools'),
        PORTLAND_COLLEGE,
        'Portland Cmty College Board of Education',
      )[0],
    ).toEqual(districtMay2027);
    // Circuit judges: the nonpartisan primary and the general of each even year.
    expect(
      elections(capture('courts'), STATE, 'Judge of the Circuit Court, Fourth Judicial District'),
    ).toEqual([
      ['2026-05-19', 'primary', null, NONPARTISAN_2026],
      ['2026-11-03', 'general', null, []],
      ['2028-05-16', 'primary', null, NONPARTISAN_2028],
      ['2028-11-07', 'general', null, []],
    ]);
    // Precinct committeepersons on their party's primary ballot, the write-in declaration due by
    // 8 p.m. on the election day (248.019(1)).
    expect(
      elections(
        capture('party'),
        MULTNOMAH_DEMOCRATS,
        'Multnomah County Democratic Party Precinct Committeeperson',
      ),
    ).toEqual([
      [
        '2026-05-19',
        'primary',
        'democratic',
        [
          ['party_primary', '2025-09-11', '2026-03-10'],
          ['write_in', null, '2026-05-19'],
        ],
      ],
      [
        '2028-05-16',
        'primary',
        'democratic',
        [
          ['party_primary', '2027-09-09', '2028-03-07'],
          ['write_in', null, '2028-05-16'],
        ],
      ],
    ]);
    // Multnomah charter board uses the charter schedule (no modeled cycle yet); school district placeholder carries the May district schedule.
    expect(
      elections(capture('counties'), MULTNOMAH, 'Multnomah County Board of Commissioners, Chair'),
    ).toEqual([]);
    expect(
      elections(capture('schools'), PORTLAND_SCHOOLS, 'Portland School District 1J')[0],
    ).toEqual(districtMay2027);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Oregon statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed, each reading on the merged
  // expansion over that family's saved units one value the family wrote, worked by hand from its
  // fragment and the section it quotes.
  const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';
  const CONSTITUTION = 'https://www.oregonlegislature.gov/bills_laws/Pages/OrConst.aspx';
  const FIRST_MONDAY_OF_JANUARY_AFTER = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'mon' },
    year_offset: 1,
  };

  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(run: PilotRun, jurisdictionKey: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byFirst);
  }

  it("statewide: the Labor Commissioner's enforcement and the chambers' qualifications", () => {
    // ORS 651.050(1): the Commissioner causes the employment laws to be enforced, 3 (the default's
    // 2 is not carried).
    expect(
      powersOf(capture('statewide'), STATE, 'Commissioner of the Bureau of Labor and Industries'),
    ).toEqual([
      [
        'labor-law-enforcement',
        3,
        'The Commissioner of the Bureau of Labor and Industries shall cause to be enforced: (1) All laws regulating the employment of adults and minors.',
        `${ORS}ors651.html`,
      ],
    ]);
    // Or. Const. art. IV, § 8(4) is a new eligibility row on both chambers; art. II, § 10 moved
    // from eligibility to the chambers' one job restriction.
    const chambers = capture('statewide').template.template.legislature;
    expect(chambers.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    for (const chamber of chambers) {
      expect(
        chamber.eligibility.map((e) => [e.kind, e.citation]),
        chamber.office_type,
      ).toEqual([
        ['min_age', 'Or. Const. art. IV, § 8(2)'],
        ['other', 'Or. Const. art. IV, § 8(1)(a)(A)'],
        ['residency', 'Or. Const. art. IV, § 8(1)(a)(B)'],
        ['other', 'Or. Const. art. IV, § 8(4)'],
        ['other', 'Or. Const. art. IV, § 15'],
      ]);
      expect(
        chamber.job_restrictions.map((r) => [r.kind, r.source_url, r.citation]),
        chamber.office_type,
      ).toEqual([['outside_employment_ban', CONSTITUTION, 'Or. Const. art. II, § 10']]);
    }
    // Or. Const. art. IV, § 4(1); art. V, § 4; ORS 176.010: the Governor's term begins on the
    // second Monday in January following the election (11 January 2027 after 2026).
    const governor = capture('statewide').template.template.statewide.find(
      (e) => e.key === 'governor',
    );
    const govStart = governor?.term_start ?? null;
    expect(govStart?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    });
    expect(govStart?.source_url).toBe(CONSTITUTION);
    expect(govStart === null ? null : termStartDate(govStart.value, 2026)).toBe('2027-01-11');
  });

  it("counties: the district attorney's prosecutions and the board's nine rows", () => {
    // ORS 8.660(1): the district attorney conducts every prosecution in the county, 3.
    expect(powersOf(capture('counties'), MARION, 'Marion County District Attorney')).toEqual([
      [
        'charging-decisions',
        3,
        '(1) The district attorney shall attend the terms of all courts having jurisdiction of public offenses within the district attorney’s county, and, except as otherwise provided in this section, conduct, on behalf of the state, all prosecutions for such offenses therein.',
        `${ORS}ors008.html`,
      ],
    ]);
    // A board of commissioners carries the governing body's nine rows, each on its own chapter;
    // `building-energy-codes` is not carried (ORS 455.040(1)).
    expect(
      powersOf(capture('counties'), MARION, 'Marion County Board of Commissioners').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['assessment-appeals', 1, `${ORS}ors309.html`],
      ['local-transport-funding', 2, `${ORS}ors368.html`],
      ['local-wage-labor-standards', 2, `${ORS}ors653.html`],
      ['police-jail-budget', 2, `${ORS}ors169.html`],
      ['property-tax-levy', 2, `${ORS}ors294.html`],
      ['public-employee-bargaining', 2, `${ORS}ors204.html`],
      ['public-health-programs', 2, `${ORS}ors431.html`],
      ['tax-abatements', 2, `${ORS}ors285C.html`],
      ['zoning-land-use', 3, `${ORS}ors215.html`],
    ]);
    // ORS 204.020(1): the sheriff's term begins on the first Monday of January after the election.
    const county = capture('counties').template.template.government_types.find(
      (g) => g.key === 'county',
    );
    const sheriff = county?.offices.find((o) => o.key === 'sheriff');
    expect(sheriff?.term_start?.value).toEqual(FIRST_MONDAY_OF_JANUARY_AFTER);
    expect(sheriff?.term_start?.source_url).toBe(`${ORS}ors204.html`);
  });

  it("municipal: Portland's council levies the city's taxes, and a placeholder council takes none", () => {
    // Portland City Charter § 7-110: the Council levies the taxes, 3; the other eight rows by id.
    const district1 = powersOf(capture('municipal'), PORTLAND, 'Portland city Council, District 1');
    expect(district1.find((r) => r[0] === 'property-tax-levy')).toEqual([
      'property-tax-levy',
      3,
      'The Council shall, subject to applicable statutory provisions and at the time provided by law, levy upon all property not exempt from taxation, taxes for the coming fiscal year',
      'https://www.portland.gov/charter/7/1/110',
    ]);
    expect(district1.map((r) => [r[0], r[1]])).toEqual([
      ['local-campaign-finance', 2],
      ['local-transport-funding', 2],
      ['local-wage-labor-standards', 2],
      ['police-jail-budget', 2],
      ['property-tax-levy', 3],
      ['public-employee-bargaining', 2],
      ['tax-abatements', 2],
      ['utility-rates', 2],
      ['zoning-land-use', 3],
    ]);
    // The council entry (seat_count_known: false) expands its seven statutory powers.
    expect(
      powersOf(capture('municipal'), GRESHAM, 'Gresham city Council').map((r) => [r[0], r[1]]),
    ).toEqual([
      ['local-wage-labor-standards', 2],
      ['police-jail-budget', 2],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['tax-abatements', 2],
      ['utility-rates', 2],
      ['zoning-land-use', 3],
    ]);
  });

  it("schools: a community college board's supervision, levy and employees", () => {
    const chapter341 = `${ORS}ors341.html`;
    expect(
      powersOf(capture('schools'), PORTLAND_COLLEGE, 'Portland Cmty College Board of Education'),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        'Subject to the Local Budget Law (ORS 294.305 to 294.565) and sections 11 and 11b, Article XI of the Oregon Constitution, each community college district shall prepare annually an estimate of the amount of funds necessary to carry out the purposes of the district and may levy a tax upon all assessable property in the district.',
        chapter341,
      ],
      [
        'public-employee-bargaining',
        2,
        'Subject to ORS chapters 238 and 238A, employ administrative officers, professional personnel and other employees, define their duties, terms and conditions of employment and prescribe compensation therefor, pursuant to ORS 243.650 to 243.809.',
        chapter341,
      ],
      [
        'school-governance',
        3,
        'The board of education of a community college district shall be responsible for the general supervision and control of any and all community colleges operated by the district.',
        chapter341,
      ],
    ]);
    // A school district's step 3 placeholder carries no power row.
    expect(powersOf(capture('schools'), PORTLAND_SCHOOLS, 'Portland School District 1J')).toEqual(
      [],
    );
  });

  it("special districts: a fire district board's rows wait on grounded quotes", () => {
    // ORS 478.410(1), 478.260(1) and 478.390 are written only where each quote is grounded (the
    // expand stage's district scope); the saved run carries no grounding marks, so no rows.
    expect(
      powersOf(
        capture('special-districts'),
        FIRE,
        'Deschutes County Rural Fire Protection District 2 Board of Directors',
      ),
    ).toEqual([]);
    // An unclassified district's placeholder carries none.
    expect(
      powersOf(capture('special-districts'), UNCLASSIFIED, 'Tumalo Basin Sewer Disrict'),
    ).toEqual([]);
  });

  it('courts: a circuit judge sentences, and every judge starts on the first Monday of January', async () => {
    // ORS 137.010(1) (3) and ORS 105.110 (2, shared with the justices of the peace).
    expect(
      powersOf(
        capture('courts'),
        STATE,
        'Judge of the Circuit Court, Fourth Judicial District',
      ).map((r) => [r[0], r[1], r[3]]),
    ).toEqual([
      ['bail-and-sentencing', 3, `${ORS}ors137.html`],
      ['housing-court', 2, `${ORS}ors105.html`],
    ]);
    // ORS 305.412: the Tax Court decides value, 2; neither trial-judge default is carried.
    expect(
      powersOf(capture('courts'), STATE, 'Judge of the Oregon Tax Court').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([['assessment-appeals', 2, `${ORS}ors305.html`]]);
    // ORS 1.305 on all 30 court entries of the merged template.
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules: orRules,
      isFixture: false,
    });
    const statewide = result.ok ? result.template.statewide : [];
    const courts = statewide.filter(
      (e) => e.office_type === 'state-appellate-judge' || e.office_type === 'trial-judge',
    );
    expect(courts).toHaveLength(30);
    for (const entry of courts) {
      expect(entry.term_start?.value, entry.key).toEqual(FIRST_MONDAY_OF_JANUARY_AFTER);
      expect(entry.term_start?.source_url, entry.key).toBe(`${ORS}ors001.html`);
    }
  });

  it('party: a precinct committeeperson carries seven eligibility rows and a 35-day term start', () => {
    const office = officeByTitle(
      capture('party'),
      MULTNOMAH_DEMOCRATS,
      'Multnomah County Democratic Party Precinct Committeeperson',
    );
    // In kind order: ORS 248.017(1); 248.015(2) twice; 249.046(1), 248.015(4) (the pass);
    // 248.015(1); 248.017(2) (the pass).
    expect((office.eligibility ?? []).map((e) => [e.kind, e.source_url])).toEqual([
      ['min_age', `${ORS}ors248.html`],
      ['registered_voter', `${ORS}ors248.html`],
      ['party_member', `${ORS}ors248.html`],
      ['party_member', `${ORS}ors249.html`],
      ['party_member', `${ORS}ors248.html`],
      ['other', `${ORS}ors248.html`],
      ['other', `${ORS}ors248.html`],
    ]);
    // ORS 248.015(6): the 35th day after the primary starts the precinct committeeperson term.
    expect(
      capture('party').template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual([
      [
        'precinct-committeeperson',
        {
          value: { kind: 'days_after_election', days: 35, nth_weekday: null },
          source_url: `${ORS}ors248.html`,
          quote:
            'The term of office of a precinct committeeperson is from the 35th day after the date of the primary election until the 35th day after the date of the next following primary election.',
          citation: 'ORS 248.015(6)',
        },
      ],
    ]);
  });
});
