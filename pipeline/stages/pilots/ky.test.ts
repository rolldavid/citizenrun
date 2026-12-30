// Kentucky's template, the folder data/templates/ky/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the calendars the fixtures
// reproduce: the primary on the first Tuesday after the third Monday in May (KRS 118.025(3)),
// 19 May 2026 and 16 May 2028, and 18 May 2027 for the constitutional officers; the general on
// 3 November 2026, 2 November 2027 and 7 November 2028 (KRS 118.025(4)); the party filing window
// from the first Wednesday after the first Monday in November to the first Friday following the
// first Monday in January (KRS 118.165): 5 November 2025 to 9 January 2026, 4 November 2026 to
// 8 January 2027, 3 November 2027 to 7 January 2028; the independent's statement of candidacy by
// 1 April (KRS 118.367(1)); the nonpartisan petition by the first Tuesday after the first Monday in
// June (KRS 118.365): 2 June 2026, 6 June 2028; the write-in declaration by the fourth Monday in
// August, 24 August 2026, or in a presidential year the Monday after the Friday following the
// first Tuesday in September, 11 September 2028 (KRS 117.265(2), 118.215(1)).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { kyRules } from '@citizenrun/rules/states/ky';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ky');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky');
/** Each family's saved units, by the folder that holds them (the counties family keeps the two consolidated governments apart). */
const CAPTURES = [
  'statewide',
  'counties',
  'counties/consolidated',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:KY';
const STATE_DISTRICT = 'tiger:state:21';
const ADAIR = 'census:165733'; // a fiscal court of magistrates
const KENTON = 'census:190349'; // a fiscal court of three commissioners (KRS 67.060)
const WARREN = 'census:127567';
const LOUISVILLE = 'census:165866'; // Louisville/Jefferson County metro government
const LEXINGTON = 'census:165831'; // Lexington-Fayette urban county
const JEFFERSONTOWN = 'census:165865'; // a city of the general form
const BOYLE_SCHOOLS = 'census:116666'; // a county school district, five divisions
const DANVILLE_SCHOOLS = 'census:116667'; // an independent school district, at large
const JEFFERSON_SCHOOLS = 'census:179668'; // the county containing a city of the first class
const HENDERSON_SWCD = 'census:148996'; // soil and water conservation district (elected)
const PLEASURE_RIDGE_FIRE = 'census:149008'; // fire protection district: not elected by the public
const HENDERSON_WATER = 'census:127708'; // water district: appointed
const KNOX_HOSPITAL = 'census:249537'; // hospital district: appointed
const LOUISVILLE_MSD = 'census:149014'; // metropolitan sewer district: appointed
const KNOX_UTILITY_COMMISSION = 'census:105514'; // no block classifies it
const JEFFERSON_DEMOCRATS = 'party:KY:21111:democratic';
const JEFFERSON_REPUBLICANS = 'party:KY:21111:republican';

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
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: kyRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

// A partisan office of the 2026 cycle: each party's primary with the January filing, the general
// with the independent's statement of candidacy due 1 April 2026.
const PARTISAN_2026: ElectionRow[] = [
  ['2026-05-19', 'primary', 'democratic', [['party_primary', '2025-11-05', '2026-01-09']]],
  ['2026-05-19', 'primary', 'republican', [['party_primary', '2025-11-05', '2026-01-09']]],
  ['2026-11-03', 'general', null, [['independent', '2025-11-05', '2026-04-01']]],
];
// A constitutional officer of the odd-year cycle (Ky. Const. sec. 95): 2027.
const STATEWIDE_2027: ElectionRow[] = [
  ['2027-05-18', 'primary', 'democratic', [['party_primary', '2026-11-04', '2027-01-08']]],
  ['2027-05-18', 'primary', 'republican', [['party_primary', '2026-11-04', '2027-01-08']]],
  ['2027-11-02', 'general', null, [['independent', '2026-11-04', '2027-04-01']]],
];
// A nonpartisan board elected each even year: the petition by the June Tuesday.
const NONPARTISAN_GENERAL = (year: 2026 | 2028): ElectionRow =>
  year === 2026
    ? ['2026-11-03', 'general', null, [['nonpartisan', '2025-11-05', '2026-06-02']]]
    : ['2028-11-07', 'general', null, [['nonpartisan', '2027-11-03', '2028-06-06']]];

describe('Kentucky, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'KY',
      officeTypeIds,
      powerIds,
      rules: kyRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'KY',
      'Kentucky',
      'ky',
    ]);
    // The counties family's county officers and its consolidated governments' county officers on
    // the municipal family's city type; the municipal family's cities; the schools family's boards.
    expect(
      template.government_types.map((g) => [g.key, g.kind, g.elected.value, g.offices.length]),
    ).toEqual([
      ['county', 'county', true, 28],
      ['municipality', 'city', true, 33],
      ['school-district', 'school_district', true, 7],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The counties family's 57 circuits for the Commonwealth's attorneys and the courts family's
    // 123 sets (7 Supreme Court districts, 57 circuits, 59 judicial districts).
    expect(template.county_sets).toHaveLength(180);
    // 7 constitutional officers, 3 pension boards, 57 Commonwealth's attorneys and 130 courts.
    expect(template.statewide).toHaveLength(197);
    const onUnions = template.statewide.filter((e) => e.district?.county_union !== undefined);
    expect(onUnions).toHaveLength(187);
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    // D-321's order: fire, water, hospital, soil and water first; only the conservation
    // districts' supervisors are elected by the public.
    expect(template.special_districts.map((b) => b.key).slice(0, 5)).toEqual([
      'fire-protection-district',
      'water-district',
      'water-commission',
      'hospital-district',
      'soil-and-water-conservation-district',
    ]);
    expect(template.special_districts).toHaveLength(15);
    expect(template.special_districts.filter((b) => b.elected.value).map((b) => b.key)).toEqual([
      'soil-and-water-conservation-district',
    ]);
    expect(template.county_pay).toBe('mixed');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect([template.party_committee.selection.value, template.party_committee.unit]).toEqual([
      'party_meeting',
      'county',
    ]);
    expect(template.party_committee.offices.map((o) => [o.key, o.office_type])).toEqual([
      ['county-executive-committee-member', 'party-committee'],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('KY')).toBe(kyRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the constitutional officers and the retirement systems' member-elected trustees.
    expect(rows(capture('statewide'), STATE)).toEqual(
      (
        [
          ['Attorney General of Kentucky', 'attorney-general', 1, false, STATE_DISTRICT],
          [
            'Auditor of Public Accounts of Kentucky',
            'statewide-executive-other',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'Commissioner of Agriculture of Kentucky',
            'statewide-executive-other',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'County Employees Retirement System Board of Trustees, elected members',
            'pension-board',
            3,
            false,
            STATE_DISTRICT,
          ],
          ['Governor of Kentucky', 'governor', 1, false, STATE_DISTRICT],
          [
            'Kentucky Retirement Systems Board of Trustees, elected members',
            'pension-board',
            3,
            false,
            STATE_DISTRICT,
          ],
          [
            'Lieutenant Governor of Kentucky',
            'statewide-executive-other',
            1,
            false,
            STATE_DISTRICT,
          ],
          ['Secretary of State of Kentucky', 'secretary-of-state', 1, false, STATE_DISTRICT],
          ['State Treasurer of Kentucky', 'state-treasurer', 1, false, STATE_DISTRICT],
          [
            "Teachers' Retirement System of the State of Kentucky Board of Trustees, elected members",
            'pension-board',
            7,
            false,
            STATE_DISTRICT,
          ],
        ] as Row[]
      ).sort(byFirst),
    );

    // Counties: the county officers of Ky. Const. sec. 99 and the circuit court clerk, the
    // property valuation administrator, and the fiscal court's magistrates on the placeholder
    // entry (three to eight districts, each county's).
    const adair = 'tiger:county:21001';
    expect(rows(capture('counties'), ADAIR)).toEqual(
      (
        [
          ['Adair County Attorney', 'district-attorney', 1, false, adair],
          ['Adair County Circuit Court Clerk', 'county-row-other', 1, false, adair],
          ['Adair County Clerk', 'county-clerk', 1, false, adair],
          ...Array.from({ length: 7 }, (_, i): Row => [
            `Adair County Constable, District ${String(i + 1)}`,
            'county-row-other',
            1,
            false,
            `parent_fallback:${ADAIR}:district-${String(i + 1)}`,
          ]),
          ['Adair County Coroner', 'county-row-other', 1, false, adair],
          ['Adair County Jailer', 'county-row-other', 1, false, adair],
          ['Adair County Judge/Executive', 'county-executive', 1, false, adair],
          ...Array.from({ length: 7 }, (_, i): Row => [
            `Adair County Magistrate, District ${String(i + 1)}`,
            'county-commission',
            1,
            false,
            `parent_fallback:${ADAIR}:district-${String(i + 1)}`,
          ]),
          ['Adair County Property Valuation Administrator', 'county-assessor', 1, false, adair],
          ['Adair County Sheriff', 'sheriff', 1, false, adair],
          ['Adair County Surveyor', 'county-row-other', 1, false, adair],
        ] as Row[]
      ).sort(byFirst),
    );

    // The consolidated governments: the county officers the counties family keeps on them (no
    // judge/executive and no jailer) beside the municipal family's metro and urban county offices.
    const concity = 'tiger:concity:2148003';
    const louisville = rows(capture('counties/consolidated'), LOUISVILLE);
    expect(louisville.filter((r) => r[1] !== 'city-council')).toEqual(
      (
        [
          ['Jefferson County Attorney', 'district-attorney', 1, false, concity],
          ['Jefferson County Circuit Court Clerk', 'county-row-other', 1, false, concity],
          ['Jefferson County Clerk', 'county-clerk', 1, false, concity],
          [
            'Jefferson County Commissioner, District A',
            'county-commission',
            1,
            false,
            `parent_fallback:${LOUISVILLE}:district-a`,
          ],
          [
            'Jefferson County Commissioner, District B',
            'county-commission',
            1,
            false,
            `parent_fallback:${LOUISVILLE}:district-b`,
          ],
          [
            'Jefferson County Commissioner, District C',
            'county-commission',
            1,
            false,
            `parent_fallback:${LOUISVILLE}:district-c`,
          ],
          ...Array.from({ length: 3 }, (_, i): Row => [
            `Jefferson County Constable, District ${String(i + 1)}`,
            'county-row-other',
            1,
            false,
            `parent_fallback:${LOUISVILLE}:district-${String(i + 1)}`,
          ]),
          ['Jefferson County Coroner', 'county-row-other', 1, false, concity],
          ['Jefferson County Judge/Executive', 'county-executive', 1, false, concity],
          ...Array.from({ length: 3 }, (_, i): Row => [
            `Jefferson County Justice of the Peace, District ${String(i + 1)}`,
            'county-row-other',
            1,
            false,
            `parent_fallback:${LOUISVILLE}:district-${String(i + 1)}`,
          ]),
          [
            'Jefferson County Property Valuation Administrator',
            'county-assessor',
            1,
            false,
            concity,
          ],
          ['Jefferson County Sheriff', 'sheriff', 1, false, concity],
          ['Jefferson County Surveyor', 'county-row-other', 1, false, concity],
          ['Louisville/Jefferson County metro government Mayor', 'mayor', 1, false, concity],
        ] as Row[]
      ).sort(byFirst),
    );
    // Twenty-six council districts (KRS 67C.103).
    expect(louisville.filter((r) => r[1] === 'city-council')).toEqual(
      Array.from({ length: 26 }, (_, i): Row => [
        `Louisville/Jefferson County metro government Council Member, District ${String(i + 1)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${LOUISVILLE}:district-${String(i + 1)}`,
      ]).sort(byFirst),
    );
    const lexington = rows(capture('counties/consolidated'), LEXINGTON);
    const place = 'tiger:place:2146027';
    expect(lexington.filter((r) => !r[4].startsWith('parent_fallback:'))).toEqual(
      (
        [
          ['Fayette County Attorney', 'district-attorney', 1, false, place],
          ['Fayette County Circuit Court Clerk', 'county-row-other', 1, false, place],
          ['Fayette County Clerk', 'county-clerk', 1, false, place],
          ['Fayette County Coroner', 'county-row-other', 1, false, place],
          ['Fayette County Judge/Executive', 'county-executive', 1, false, place],
          ['Fayette County Property Valuation Administrator', 'county-assessor', 1, false, place],
          ['Fayette County Sheriff', 'sheriff', 1, false, place],
          ['Fayette County Surveyor', 'county-row-other', 1, false, place],
          [
            'Lexington-Fayette urban county Council Member At-Large',
            'city-council',
            3,
            false,
            place,
          ],
          ['Lexington-Fayette urban county Mayor', 'mayor', 1, true, place],
        ] as Row[]
      ).sort(byFirst),
    );
    // Twelve council districts, three county commissioners, three justices of the peace, and three county constables.
    expect(
      lexington.filter((r) => r[1] === 'city-council' && r[4].startsWith('parent_fallback:')),
    ).toHaveLength(12);
    expect(
      lexington.filter((r) => r[1] === 'county-commission' && r[4].startsWith('parent_fallback:')),
    ).toEqual(
      Array.from({ length: 3 }, (_, i): Row => [
        `Fayette County Commissioner, District ${String(i + 1)}`,
        'county-commission',
        1,
        false,
        `parent_fallback:${LEXINGTON}:district-${String(i + 1)}`,
      ]),
    );
    expect(
      lexington.filter((r) => r[1] === 'county-row-other' && r[4].startsWith('parent_fallback:')),
    ).toEqual(
      [
        ...Array.from({ length: 3 }, (_, i): Row => [
          `Fayette County Constable, District ${String(i + 1)}`,
          'county-row-other',
          1,
          false,
          `parent_fallback:${LEXINGTON}:district-${String(i + 1)}`,
        ]),
        ...Array.from({ length: 3 }, (_, i): Row => [
          `Fayette County Justice of the Peace, District ${String(i + 1)}`,
          'county-row-other',
          1,
          false,
          `parent_fallback:${LEXINGTON}:district-${String(i + 1)}`,
        ]),
      ].sort(byFirst),
    );
    // The municipal family's own capture gives the two governments the same metro and urban
    // county offices it gave them alone.
    expect(
      rows(capture('municipal'), LOUISVILLE).filter(
        (r) => r[1] === 'mayor' || r[1] === 'city-council',
      ),
    ).toEqual(louisville.filter((r) => r[1] === 'mayor' || r[1] === 'city-council'));

    // Municipal: a general-form city's mayor and its legislative body on the placeholder entry.
    const jeffersontown = 'tiger:place:2140222';
    expect(rows(capture('municipal'), JEFFERSONTOWN)).toEqual([
      ['Jeffersontown city City Legislative Body', 'city-council', 1, false, jeffersontown],
      ['Jeffersontown city Mayor', 'mayor', 1, false, jeffersontown],
    ]);

    // Schools: a county district's five divisions, an independent district's board at large.
    expect(rows(capture('schools'), BOYLE_SCHOOLS)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Boyle County School District Board of Education Member, Division ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${BOYLE_SCHOOLS}:division-${String(n)}`,
      ]),
    );
    expect(rows(capture('schools'), DANVILLE_SCHOOLS)).toEqual([
      [
        'Danville Independent School District Board of Education',
        'school-board',
        5,
        false,
        'tiger:unsd:2101440',
      ],
    ]);

    // Special districts: the conservation district's seven supervisors; appointed districts with
    // no office; a district no block classifies on step 3's placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, HENDERSON_SWCD)).toEqual([
      [
        'Henderson County Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        7,
        false,
        `county_approx:${HENDERSON_SWCD}`,
      ],
    ]);
    for (const key of [PLEASURE_RIDGE_FIRE, HENDERSON_WATER, KNOX_HOSPITAL, LOUISVILLE_MSD]) {
      expect(rows(districts, key), key).toEqual([]);
    }
    expect(rows(districts, KNOX_UTILITY_COMMISSION)).toEqual([
      [
        'Knox County Utility Commission',
        'special-district-other',
        1,
        true,
        `county_approx:${KNOX_UTILITY_COMMISSION}`,
      ],
    ]);

    // Party: one county executive committee member per county and party, the placeholder entry.
    for (const [key, label] of [
      [JEFFERSON_DEMOCRATS, 'Democratic'],
      [JEFFERSON_REPUBLICANS, 'Republican'],
    ] as const) {
      expect(rows(capture('party'), key)).toEqual([
        [
          `Jefferson County ${label} Party Executive Committee Member`,
          'party-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('magistrates sit on the fiscal court', () => {
    // A magistrate or a commissioner is a member of the fiscal court: county-commission (KRS 67.060).
    expect(
      officesOf(capture('counties'), KENTON)
        .filter((o) => o.office_type_id === 'county-commission')
        .map((o) => [o.title, o.placeholder, o.district_key])
        .sort(byFirst),
    ).toEqual(
      [1, 2, 3].map((n) => [
        `Kenton County Commissioner, District ${String(n)}`,
        false,
        `parent_fallback:${KENTON}:district-${String(n)}`,
      ]),
    );
  });

  it("commonwealth's attorneys sit on their circuit's county union", () => {
    // The counties capture holds Adair, Kenton, Robertson and Warren: the Twenty-ninth, Sixteenth,
    // Eighteenth and Eighth circuits (KRS 23A.020).
    const onUnions = officesOf(capture('counties'), STATE).filter((o) =>
      o.district_key.startsWith('county_union:'),
    );
    expect(
      onUnions
        .filter((o) => o.office_type_id === 'district-attorney')
        .map((o) => [o.title, o.district_key])
        .sort(byFirst),
    ).toEqual([
      ["Commonwealth's Attorney, Eighteenth Judicial Circuit", 'county_union:KY:ca-circuit-18'],
      ["Commonwealth's Attorney, Eighth Judicial Circuit", 'county_union:KY:ca-circuit-8'],
      ["Commonwealth's Attorney, Sixteenth Judicial Circuit", 'county_union:KY:ca-circuit-16'],
      ["Commonwealth's Attorney, Twenty-ninth Judicial Circuit", 'county_union:KY:ca-circuit-29'],
    ]);
    // The courts family's circuit judges stand on the same circuits, on their own sets.
    expect(
      onUnions
        .filter((o) => o.title.startsWith('Circuit Judge'))
        .map((o) => [o.title, o.seats, o.district_key])
        .sort(byFirst),
    ).toEqual([
      ['Circuit Judge, Eighteenth Judicial Circuit', 2, 'county_union:KY:court-circuit-18'],
      ['Circuit Judge, Eighth Judicial Circuit', 5, 'county_union:KY:court-circuit-8'],
      ['Circuit Judge, Sixteenth Judicial Circuit', 6, 'county_union:KY:court-circuit-16'],
      ['Circuit Judge, Twenty-ninth Judicial Circuit', 1, 'county_union:KY:court-circuit-29'],
    ]);
    // Elected in 2024 for six years (Ky. Const. sec. 97): next regular election is 2030.
    expect(
      elections(capture('counties'), STATE, "Commonwealth's Attorney, Eighth Judicial Circuit"),
    ).toEqual([
      ['2030-05-21', 'primary', 'democratic', [['party_primary', '2029-11-07', '2030-01-11']]],
      ['2030-05-21', 'primary', 'republican', [['party_primary', '2029-11-07', '2030-01-11']]],
      ['2030-11-05', 'general', null, [['independent', '2029-11-07', '2030-04-01']]],
    ]);
  });

  it('elections follow the schedules', () => {
    // A constitutional officer on the odd-year cycle; the Lieutenant Governor on the slate, the
    // general only with no track; the pension trustees with none.
    expect(elections(capture('statewide'), STATE, 'Attorney General of Kentucky')).toEqual(
      STATEWIDE_2027,
    );
    expect(elections(capture('statewide'), STATE, 'Lieutenant Governor of Kentucky')).toEqual([
      ['2027-11-02', 'general', null, []],
    ]);
    expect(
      elections(
        capture('statewide'),
        STATE,
        'Kentucky Retirement Systems Board of Trustees, elected members',
      ),
    ).toEqual([]);
    // County officers and the fiscal court in 2026, the four-year county cycle.
    for (const office of ['Clerk', 'Sheriff', 'Judge/Executive', 'Magistrate, District 1']) {
      const title = `Warren County ${office}`;
      expect(elections(capture('counties'), WARREN, title), title).toEqual(PARTISAN_2026);
    }
    // The circuit court clerk, elected in 2024 for six years: next regular election is 2030.
    expect(elections(capture('counties'), WARREN, 'Warren County Circuit Court Clerk')).toEqual([
      ['2030-05-21', 'primary', 'democratic', [['party_primary', '2029-11-07', '2030-01-11']]],
      ['2030-05-21', 'primary', 'republican', [['party_primary', '2029-11-07', '2030-01-11']]],
      ['2030-11-05', 'general', null, [['independent', '2029-11-07', '2030-04-01']]],
    ]);
    // A general-form city's two-year legislative body (statutory partisan default under
    // KRS 83A.045(1) unless nonpartisan ordinance adopted), in 2026 and 2028.
    expect(
      elections(capture('municipal'), JEFFERSONTOWN, 'Jeffersontown city City Legislative Body'),
    ).toEqual([
      ['2026-05-19', 'primary', 'democratic', [['party_primary', '2025-11-05', '2026-01-09']]],
      ['2026-05-19', 'primary', 'republican', [['party_primary', '2025-11-05', '2026-01-09']]],
      ['2026-11-03', 'general', null, [['independent', '2025-11-05', '2026-06-02']]],
      ['2028-05-16', 'primary', 'democratic', [['party_primary', '2027-11-03', '2028-01-07']]],
      ['2028-05-16', 'primary', 'republican', [['party_primary', '2027-11-03', '2028-01-07']]],
      ['2028-11-07', 'general', null, [['independent', '2027-11-03', '2028-06-06']]],
    ]);
    // A judge on the nonpartisan ballot: the primary with no party, the write-in on the general.
    expect(
      elections(capture('special-districts'), STATE, 'District Judge, First Judicial District'),
    ).toEqual([
      ['2026-05-19', 'primary', null, [['nonpartisan', '2025-11-05', '2026-01-09']]],
      ['2026-11-03', 'general', null, [['write_in', '2025-11-05', '2026-08-24']]],
    ]);
    // An independent school board, every even year, with the petition and the write-in.
    const withWriteIn = (row: ElectionRow, writeIn: string): ElectionRow => [
      row[0],
      row[1],
      row[2],
      [...row[3], ['write_in', row[3][0]?.[1] ?? null, writeIn]],
    ];
    expect(
      elections(
        capture('schools'),
        DANVILLE_SCHOOLS,
        'Danville Independent School District Board of Education',
      ),
    ).toEqual([
      withWriteIn(NONPARTISAN_GENERAL(2026), '2026-08-24'),
      withWriteIn(NONPARTISAN_GENERAL(2028), '2028-09-11'),
    ]);
    // The large school district elects all five divisions in 2026; divisions 4 and 5 again in
    // 2028.
    expect(
      elections(
        capture('schools'),
        JEFFERSON_SCHOOLS,
        'Jefferson County School District Board of Education Member, Division 1',
      ),
    ).toEqual([withWriteIn(NONPARTISAN_GENERAL(2026), '2026-08-24')]);
    // The conservation supervisors every even year, by petition alone.
    expect(
      elections(
        capture('special-districts'),
        HENDERSON_SWCD,
        'Henderson County Conservation District Board of Supervisors',
      ),
    ).toEqual([NONPARTISAN_GENERAL(2026), NONPARTISAN_GENERAL(2028)]);
    // Party-meeting committees and step 3's placeholders get no election.
    expect(
      elections(
        capture('party'),
        JEFFERSON_DEMOCRATS,
        'Jefferson County Democratic Party Executive Committee Member',
      ),
    ).toEqual([]);
    expect(
      elections(
        capture('special-districts'),
        KNOX_UTILITY_COMMISSION,
        'Knox County Utility Commission',
      ),
    ).toEqual([]);
  });

  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(CAPTURES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Kentucky statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed in a value (the party
  // fragment gained only an explicit null term start), each reading on the merged expansion over
  // that family's saved units the power rows the family wrote, worked by hand from its fragment
  // and the section it quotes.
  const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
  const CONSTITUTION =
    'https://apps.legislature.ky.gov/Law/Constitution/Constitution/ViewConstitution?rsn=';
  const VETO =
    'All ordinances adopted by the council shall be submitted to the mayor who shall within ten (10) days after submission either approve the ordinance by affixing his signature or disapprove it by returning it to the council together with a statement of his objections.';
  const BOARD_POWERS =
    'Each board shall exercise generally all powers prescribed by law in the administration of its public school system, appoint the superintendent of schools, and fix the compensation of employees.';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(name: Capture, key: string, title: string): PowerRow[] {
    const run = capture(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('statewide: the Attorney General directs prosecutions and the Treasurer sits on two boards', () => {
    // KRS 15.200(1), 2 (the Commonwealth's and county attorneys charge).
    expect(powersOf('statewide', STATE, 'Attorney General of Kentucky')).toEqual([
      [
        'charging-decisions',
        2,
        'the Attorney General may intervene, participate in, or direct any investigation or criminal action, or portions thereof, within the Commonwealth of Kentucky necessary to enforce the laws of the Commonwealth.',
        `${KRS}51426`,
      ],
    ]);
    // KRS 161.250(1)(b) (the teachers' retirement board) and 42.500(1)(a) (the State Investment
    // Commission, which the Treasurer chairs), 2 each.
    expect(
      powersOf('statewide', STATE, 'State Treasurer of Kentucky').map((r) => [r[0], r[1], r[3]]),
    ).toEqual([
      ['pension-investment', 2, `${KRS}56060`],
      ['public-fund-investment', 2, `${KRS}51389`],
    ]);
  });

  it("counties: the fiscal court's commissioners hold six powers, and the sheriff patrols", () => {
    // KRS 67.080(2)(b) and (d), 68.090(1), 64.530(1) (3: the fiscal court fixes every county
    // employee's pay), 67.083(3)(d) and (k): a commission county's member of the fiscal court.
    expect(
      powersOf('counties', KENTON, 'Kenton County Commissioner, District 1').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['local-transport-funding', 2, `${KRS}23687`],
      ['police-jail-budget', 2, `${KRS}23687`],
      ['property-tax-levy', 2, `${KRS}24061`],
      ['public-employee-bargaining', 3, `${KRS}43614`],
      ['public-health-programs', 2, `${KRS}58142`],
      ['zoning-land-use', 2, `${KRS}58142`],
    ]);
    // KRS 117.035(1), (2)(a) (a member of the county board of elections) and 70.150(1), 2 each.
    const sheriff = powersOf('counties', WARREN, 'Warren County Sheriff');
    expect(sheriff.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['election-administration', 2, `${KRS}54634`],
      ['jail-and-patrol', 2, `${KRS}24209`],
    ]);
    expect(sheriff[1]?.[2]).toBe(
      'The sheriff of each county and his deputies shall patrol all public roads in his county, and direct, regulate and control the traffic on such roads so as to maintain a maximum degree of safety.',
    );
    // Magistrates carry the same fiscal-court powers as county commissioners.
    expect(
      powersOf('counties', ADAIR, 'Adair County Magistrate, District 1').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['local-transport-funding', 2, `${KRS}23687`],
      ['police-jail-budget', 2, `${KRS}23687`],
      ['property-tax-levy', 2, `${KRS}24061`],
      ['public-employee-bargaining', 3, `${KRS}43614`],
      ['public-health-programs', 2, `${KRS}58142`],
      ['zoning-land-use', 2, `${KRS}58142`],
    ]);
  });

  it("municipal: a general-form city's mayor vetoes ordinances and appoints the city's employees", () => {
    // KRS 83A.130(6), one veto passage for three powers, and 83A.130(9), 2 each.
    expect(powersOf('municipal', JEFFERSONTOWN, 'Jeffersontown city Mayor')).toEqual([
      ['property-tax-levy', 2, VETO, `${KRS}25182`],
      [
        'public-employee-bargaining',
        2,
        'The mayor shall be the appointing authority with power to appoint and remove all city employees, including police officers, except as tenure and terms of employment are protected by statute, ordinance or contract and except for employees of the council.',
        `${KRS}25182`,
      ],
      ['rent-tenant-rules', 2, VETO, `${KRS}25182`],
      ['zoning-land-use', 2, VETO, `${KRS}25182`],
    ]);
    // The legislative body entry has seat_count_known: false and expands its statutory powers.
    expect(
      powersOf('municipal', JEFFERSONTOWN, 'Jeffersontown city City Legislative Body').map((r) => [
        r[0],
        r[1],
      ]),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['public-power-governance', 2],
      ['rent-tenant-rules', 2],
      ['water-supply-rates', 2],
      ['zoning-land-use', 2],
    ]);
  });

  it('schools: an independent board governs its schools and levies the school tax', () => {
    // KRS 160.290(1), 3 and 2 (one sentence for one body's two powers), and 160.460(1), 2; the
    // type's `school-tax-abatements` default is not carried.
    expect(
      powersOf(
        'schools',
        DANVILLE_SCHOOLS,
        'Danville Independent School District Board of Education',
      ),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        "All school taxes shall be levied by the board of education of each school district. The tax-levying authority shall levy an ad valorem tax within the limits prescribed in KRS 160.470, which will obtain for the school district the amount of money needed as shown in the district's working budget submitted under KRS 160.461.",
        `${KRS}57652`,
      ],
      ['public-employee-bargaining', 2, BOARD_POWERS, `${KRS}3700`],
      ['school-governance', 3, BOARD_POWERS, `${KRS}3700`],
    ]);
  });

  it("special districts: the conservation supervisors plan the district's soil conservation", () => {
    // KRS 262.310, 3: the board's own plans.
    expect(
      powersOf(
        'special-districts',
        HENDERSON_SWCD,
        'Henderson County Conservation District Board of Supervisors',
      ),
    ).toEqual([
      [
        'soil-water-conservation',
        3,
        'The board may develop comprehensive plans for the conservation of soil resources and for the control and prevention of soil erosion within the district.',
        `${KRS}12740`,
      ],
    ]);
  });

  it('courts: circuit judges try felonies and district judges misdemeanours, both hear detainers', () => {
    // Ky. Const. § 110(2)(b), 3, and KRS 383.270, 2, on every circuit; KRS 24A.110(2), 3, and
    // 383.210(1), 2, on every judicial district. Kenton County is in the Sixteenth of each.
    expect(
      powersOf('courts', STATE, 'Circuit Judge, Sixteenth Judicial Circuit').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['bail-and-sentencing', 3, `${CONSTITUTION}121`],
      ['housing-court', 2, `${KRS}35713`],
    ]);
    expect(powersOf('courts', STATE, 'District Judge, Sixteenth Judicial District')).toEqual([
      [
        'bail-and-sentencing',
        3,
        'The District Court has exclusive jurisdiction to make a final disposition of any charge or a public offense denominated as a misdemeanor or violation, except where the charge is joined with an indictment for a felony, and all violations of county, urban-county, or city ordinances and, prior to trial, to commit the defendant to jail or hold him to bail or other form of pretrial release.',
        `${KRS}20690`,
      ],
      [
        'housing-court',
        2,
        'Upon complaint by a person aggrieved by a forcible entry or detainer to the District Court of the county in which the land or tenement, or a principal part thereof, lies, a warrant shall issue to the sheriff or any constable',
        `${KRS}35701`,
      ],
    ]);
  });
});
