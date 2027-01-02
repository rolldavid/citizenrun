// South Carolina's template, the folder data/templates/sc/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the South Carolina rules module's
// schedules: the party primaries are held on the second Tuesday in June of each even year and the
// second primaries two weeks later (S.C. Code § 7-13-15), the general election on the first
// Tuesday after the first Monday in November (§ 7-13-10); a party candidate files from noon on
// 16 March to noon on 30 March (§ 7-11-15(A); from 2027, to noon on 25 March, moved off a weekend
// to the next business day: Saturday 25 March 2028 to Monday 27 March); a petition is due by noon
// on 15 July, or the Monday after when 15 July is a Saturday or Sunday (§ 7-13-351: Saturday
// 15 July 2028 to Monday 17 July); a conservation commissioner's petition is due on 15 July, moved
// only off a Sunday (§ 48-9-1220); a school trustee's statement of candidacy by noon on 15 August
// (§ 7-13-352). Stage 2 ran before the state had a template, so its refs carry no schedule; the
// statewide run gives four of them what stage 2 gives a ref from the template's legislature and
// federal entries, written by hand, as the statewide family's test does.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sc');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = {
  statewide: 'statewide',
  counties: 'counties',
  municipal: 'municipal',
  schools: 'schools',
  'special-districts-a': join('special-districts', 'a'),
  'special-districts-b': join('special-districts', 'b'),
  courts: 'courts',
  party: 'party',
} as const;
type Capture = keyof typeof CAPTURES;

const STATE = 'state:SC';
const STATE_DISTRICT = 'tiger:state:45';
const ALLENDALE = 'census:134409'; // a county whose council's form was not read
const BERKELEY = 'census:174851';
const GREENVILLE = 'census:134413';
const HORRY = 'census:134414';
const MCCORMICK = 'census:174863'; // a county whose council's form was not read
const CHARLESTON = 'census:174889';
const COLUMBIA = 'census:174959';
const MCCLELLANVILLE = 'census:174890'; // a town whose council was not read
const CHARLESTON_SCHOOLS = 'census:118585';
const BERKELEY_SCHOOLS = 'census:182728';
const GREENVILLE_SCHOOLS = 'census:210917'; // a school district whose act gives no label pattern
const GREENVILLE_SWCD = 'census:112920';
const IRMO_FIRE = 'census:156624'; // a special purpose district: no block classifies it
const GREENVILLE_ARENA = 'census:156598'; // an unclassified special district
const SPARTANBURG_REGIONAL_HEALTH = 'census:156651';
const HOUSING_AUTHORITY = 'census:134496'; // an appointed board: no office

/** What stage 2 gives a ref from the template (PIPE-known-bodies), by district, written by hand. */
const FROM_TEMPLATE: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Every Senate district: group A, elected 2024 and every four years (S.C. Const. art. III, § 6).
  'tiger:sldu:45001': {
    schedule: 'sc_senate',
    track_set: 'sc_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Every House district, every second year (art. III, § 2).
  'tiger:sldl:45001': {
    schedule: 'sc_state_federal',
    track_set: 'sc_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:4501': { schedule: 'sc_state_federal', track_set: 'sc_partisan', partisan: true },
};

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

const runs = new Map<Capture, PilotRun>();
/** The saved units' jurisdiction keys, by capture. */
const savedUnits = new Map<Capture, ReadonlySet<string>>();
let statewideRefs: readonly OfficeRefRow[] = [];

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

function electionsOfSlug(run: PilotRun, slug: string): ElectionRow[] {
  return electionsOf(run, slug)
    .map((e): ElectionRow => [
      e.election_date,
      e.kind,
      e.party,
      tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
    ])
    .sort(byFirst);
}

/** Each election of the office with its tracks: kind, the opening day and the closing day. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  return electionsOfSlug(run, officeByTitle(run, jurisdictionKey, title).slug);
}

/** A partisan office's even year: both parties' primaries, their runoffs and the general. */
function partisanYear(
  primary: string,
  runoff: string,
  general: string,
  filing: [string, string],
  petition: string,
): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic', [['party_primary', ...filing]]],
    [primary, 'primary', 'republican', [['party_primary', ...filing]]],
    [runoff, 'primary_runoff', 'democratic', []],
    [runoff, 'primary_runoff', 'republican', []],
    [general, 'general', null, [['independent', null, petition]]],
  ];
}

// 2026: the primaries on 9 June, the runoffs on 23 June, the general on 3 November; filing from
// 16 to 30 March (a Monday), the petition by 15 July (a Wednesday).
const Y2026 = partisanYear(
  '2026-06-09',
  '2026-06-23',
  '2026-11-03',
  ['2026-03-16', '2026-03-30'],
  '2026-07-15',
);
// 2028: the primaries on 13 June, the runoffs on 27 June, the general on 7 November; filing from
// 16 March to 25 March, a Saturday, moved to Monday 27 March; 15 July is a Saturday, so the
// petition is due on Monday 17 July.
const Y2028 = partisanYear(
  '2028-06-13',
  '2028-06-27',
  '2028-11-07',
  ['2028-03-16', '2028-03-27'],
  '2028-07-17',
);

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const loaded = await loadPilotUnits(join(FIXTURE, folder));
    savedUnits.set(name, new Set(loaded.jurisdictions.map((j) => j.source_key)));
    let units = loaded;
    if (name === 'statewide') {
      statewideRefs = loaded.knownRefs.map((ref) => {
        const own = FROM_TEMPLATE[ref.district_key];
        if (own !== undefined) {
          return { ...ref, ...own };
        }
        // The U.S. Senate seat of the class elected in 2026.
        if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
          return { ...ref, schedule: 'sc_state_federal', track_set: 'sc_partisan', partisan: true };
        }
        return ref;
      });
      units = { ...loaded, knownRefs: statewideRefs };
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: scRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

function refSlug(districtKey: string): string {
  const found = statewideRefs.filter((r) => r.district_key === districtKey);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ref on ${districtKey}, got ${String(found.length)}`);
  }
  return only.slug;
}

describe('South Carolina, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'SC',
      officeTypeIds,
      powerIds,
      rules: scRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'SC',
      'South Carolina',
      'sc',
    ]);
    expect(template.government_types.map((g) => [g.key, g.kind, g.offices.length])).toEqual([
      ['county', 'county', 17],
      ['municipality', 'city', 29],
      ['school-district', 'school_district', 8],
    ]);
    // The Senate every four years from 2024 (art. III, § 6), the House every second year (§ 2).
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.district_groups.map((g) => [g.group, g.every, g.first]),
      ]),
    ).toEqual([
      ['state-senate', [['A', 4, 2024]]],
      ['state-house', [['A', 2, 2024]]],
    ]);
    // Statewide: the seven constitutional officers, the sixteen circuit solicitors on their
    // county unions and the State Superintendent of Education.
    expect(template.statewide).toHaveLength(24);
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions.map((e) => e.key)).toEqual(
      Array.from({ length: 16 }, (_, i) => `solicitor-circuit-${String(i + 1)}`),
    );
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.parties).toHaveLength(9);
    expect(template.party_committee.offices.map((o) => o.key)).toEqual([
      'county-chairman',
      'state-committee-member',
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2): the county council and
    // the municipal council. School districts with no entry take step 3's placeholder.
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'county-commission-placeholder', 'county-commission'],
      ['county', 'fairfield-county-council', 'county-commission'],
      ['municipality', 'city-council-even-november-1', 'city-council'],
      ['municipality', 'city-council-even-november-2', 'city-council'],
      ['municipality', 'city-council-even-november-3', 'city-council'],
      ['municipality', 'city-council-odd-november-1', 'city-council'],
      ['municipality', 'city-council-odd-november-2', 'city-council'],
      ['municipality', 'city-council-odd-november-3', 'city-council'],
      ['municipality', 'city-council-odd-november-4', 'city-council'],
      ['municipality', 'city-council-odd-november-5', 'city-council'],
      ['municipality', 'city-council-odd-november-6', 'city-council'],
      ['municipality', 'city-council-odd-november-7', 'city-council'],
      ['municipality', 'city-council-odd-november-8', 'city-council'],
      ['municipality', 'city-council-odd-november-9', 'city-council'],
      ['municipality', 'city-council-odd-november-10', 'city-council'],
      ['municipality', 'city-council-odd-november-11', 'city-council'],
      ['municipality', 'city-council-odd-november-12', 'city-council'],
      ['municipality', 'city-council-odd-november-13', 'city-council'],
      ['municipality', 'city-council-odd-november-14', 'city-council'],
      ['municipality', 'city-council-odd-november-15', 'city-council'],
      ['municipality', 'city-council-even-april-1', 'city-council'],
      ['municipality', 'city-council-even-april-2', 'city-council'],
      ['municipality', 'city-council-odd-april', 'city-council'],
      ['municipality', 'city-council-odd-november-4yr', 'city-council'],
      ['municipality', 'city-council-placeholder', 'city-council'],
    ]);
    // Conservation districts and elected/part-elected special purpose districts are elected.
    expect(template.special_districts.map((s) => [s.key, s.elected.value])).toEqual([
      ['elected-rural-community-water-district', true],
      ['rural-community-water-district', false],
      ['joint-municipal-water-system', false],
      ['pioneer-rural-water-district', false],
      ['soil-and-water-conservation-district', true],
      ['watershed-conservation-district', true],
      ['housing-authority', false],
      ['regional-transportation-authority', false],
      ['joint-municipal-electric-agency', false],
      ['special-purpose-district', false],
      ['special-purpose-district-2', true],
      ['special-purpose-district-part-elected', true],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('SC')).toBe(scRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the constitutional officers and the State Superintendent of Education.
    expect(
      rows(capture('statewide'), STATE).filter((r) => r[4] === STATE_DISTRICT && r[2] === 1),
    ).toEqual([
      ['Attorney General of South Carolina', 'attorney-general', 1, false, STATE_DISTRICT],
      ['Governor of South Carolina', 'governor', 1, false, STATE_DISTRICT],
      [
        'Lieutenant Governor of South Carolina',
        'statewide-executive-other',
        1,
        false,
        STATE_DISTRICT,
      ],
      ['Secretary of State of South Carolina', 'secretary-of-state', 1, false, STATE_DISTRICT],
      [
        'South Carolina Commissioner of Agriculture',
        'statewide-executive-other',
        1,
        false,
        STATE_DISTRICT,
      ],
      ['South Carolina Comptroller General', 'state-treasurer', 1, false, STATE_DISTRICT],
      ['South Carolina State Treasurer', 'state-treasurer', 1, false, STATE_DISTRICT],
      ['State Superintendent of Education', 'state-education-board', 1, false, STATE_DISTRICT],
    ]);

    // Counties: Greenville's twelve council districts, its elected officers and the courts
    // family's judge of probate; no office from the council's placeholder entry.
    const greenville = 'tiger:county:45045';
    expect(rows(capture('counties'), GREENVILLE)).toEqual(
      [
        ['Greenville County Auditor', 'county-clerk', 1, false, greenville],
        ['Greenville County Clerk of Court', 'county-row-other', 1, false, greenville],
        ['Greenville County Coroner', 'county-row-other', 1, false, greenville],
        ...Array.from({ length: 12 }, (_, i): Row => [
          `Greenville County Council, District ${String(i + 17)}`,
          'county-commission',
          1,
          false,
          `parent_fallback:${GREENVILLE}:district-${String(i + 17)}`,
        ]),
        ['Greenville County Probate Judge', 'trial-judge', 1, false, greenville],
        ['Greenville County Sheriff', 'sheriff', 1, false, greenville],
        ['Greenville County Treasurer', 'county-treasurer', 1, false, greenville],
      ].sort(byFirst),
    );
    // Horry's chairman and Berkeley's supervisor, elected at large where the county's form gives one.
    expect(rows(capture('counties'), HORRY).filter((r) => r[1] === 'county-executive')).toEqual([
      ['Horry County Council Chairman', 'county-executive', 1, false, 'tiger:county:45051'],
    ]);
    expect(rows(capture('counties'), BERKELEY).filter((r) => r[1] === 'county-executive')).toEqual([
      ['Berkeley County Supervisor', 'county-executive', 1, false, 'tiger:county:45015'],
    ]);
    // A county whose form was not read: exactly one council office from the placeholder entry,
    // beside its elected officers and its judge of probate.
    for (const [run, key, name, district] of [
      [capture('counties'), ALLENDALE, 'Allendale County', 'tiger:county:45005'],
      [capture('courts'), MCCORMICK, 'McCormick County', 'tiger:county:45065'],
    ] as const) {
      expect(rows(run, key)).toEqual([
        [`${name} Auditor`, 'county-clerk', 1, false, district],
        [`${name} Clerk of Court`, 'county-row-other', 1, false, district],
        [`${name} Coroner`, 'county-row-other', 1, false, district],
        [`${name} Council`, 'county-commission', 1, true, district],
        [`${name} Probate Judge`, 'trial-judge', 1, false, district],
        [`${name} Sheriff`, 'sheriff', 1, false, district],
        [`${name} Treasurer`, 'county-treasurer', 1, false, district],
      ]);
    }
    // The solicitors of the circuits the counties capture reaches, each on its circuit's union.
    expect(rows(capture('counties'), STATE).filter((r) => r[1] === 'district-attorney')).toEqual(
      [9, 13, 14, 15]
        .map((n): Row => [
          `Solicitor, ${String(n)}th Judicial Circuit`,
          'district-attorney',
          1,
          false,
          `county_union:SC:solicitor-circuit-${String(n)}`,
        ])
        .sort(byFirst),
    );

    // Municipal: Charleston's mayor, twelve council districts and its Commissioners of Public
    // Works; Columbia's mayor, four districts and two members at large.
    const charleston = 'tiger:place:4513330';
    expect(rows(capture('municipal'), CHARLESTON)).toEqual(
      [
        ...Array.from({ length: 12 }, (_, i): Row => [
          `Charleston city City Council, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${CHARLESTON}:district-${String(i + 1)}`,
        ]),
        ['Charleston city Commissioner of Public Works', 'city-officer', 3, false, charleston],
        ['Charleston city Mayor', 'mayor', 1, false, charleston],
      ].sort(byFirst),
    );
    const columbia = 'tiger:place:4516000';
    expect(rows(capture('municipal'), COLUMBIA)).toEqual([
      ['Columbia city City Council, At-Large', 'city-council', 2, false, columbia],
      ...[1, 2, 3, 4].map((n): Row => [
        `Columbia city City Council, District ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${COLUMBIA}:district-${String(n)}`,
      ]),
      ['Columbia city Mayor', 'mayor', 1, false, columbia],
    ]);
    // A town whose council was not read: its mayor and the council placeholder entry's office.
    const mcclellanville = 'tiger:place:4543585';
    expect(rows(capture('municipal'), MCCLELLANVILLE)).toEqual([
      ['McClellanville town Mayor', 'mayor', 1, false, mcclellanville],
      ['McClellanville town Municipal Council', 'city-council', 1, true, mcclellanville],
    ]);

    // Schools: Charleston's nine trustees by district; Berkeley's eight districts and one member
    // at large; Greenville on step 3's placeholder.
    expect(rows(capture('schools'), CHARLESTON_SCHOOLS)).toEqual(
      Array.from({ length: 9 }, (_, i): Row => [
        `Charleston County School District Board of Trustees, District ${String(i + 1)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${CHARLESTON_SCHOOLS}:district-${String(i + 1)}`,
      ]),
    );
    expect(rows(capture('schools'), BERKELEY_SCHOOLS)).toEqual([
      [
        'Berkeley County School District Board of Education, At Large',
        'school-board',
        1,
        false,
        'tiger:unsd:4501170',
      ],
      ...Array.from({ length: 8 }, (_, i): Row => [
        `Berkeley County School District Board of Education, District ${String(i + 1)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${BERKELEY_SCHOOLS}:district-${String(i + 1)}`,
      ]),
    ]);
    expect(rows(capture('schools'), GREENVILLE_SCHOOLS)).toEqual([
      ['Greenville County School District', 'school-board', 1, true, 'tiger:unsd:4502310'],
    ]);

    // Special districts: three commissioners elected at large (§ 48-9-1220); a fire district,
    // a health services district and an arena district on step 3's placeholder; an appointed
    // housing authority with no office.
    expect(rows(capture('special-districts-a'), GREENVILLE_SWCD)).toEqual([
      [
        'Greenville County Soil Conservation District Commissioners',
        'soil-water-conservation-board',
        3,
        false,
        `county_approx:${GREENVILLE_SWCD}`,
      ],
    ]);
    // Appointed special purpose districts get no office; an unclassified district takes step 3's
    // placeholder.
    for (const [run, key] of [
      [capture('special-districts-a'), IRMO_FIRE],
      [capture('special-districts-a'), GREENVILLE_ARENA],
    ] as const) {
      expect(rows(run, key)).toEqual([]);
    }
    expect(rows(capture('special-districts-b'), SPARTANBURG_REGIONAL_HEALTH)).toEqual([
      [
        'Spartanburg Regional Health Services District',
        'special-district-other',
        1,
        true,
        `county_approx:${SPARTANBURG_REGIONAL_HEALTH}`,
      ],
    ]);
    expect(savedUnits.get('special-districts-a')?.has(HOUSING_AUTHORITY)).toBe(true);
    expect(rows(capture('special-districts-a'), HOUSING_AUTHORITY)).toEqual([]);

    // Party: a chairman and a state committee member per county and certified party, elected by
    // the party's county convention (§ 7-9-80).
    for (const party of [
      'alliance',
      'constitution',
      'democratic',
      'forward',
      'green',
      'libertarian',
      'republican',
      'united_citizens',
      'workers',
    ]) {
      for (const county of ['45005', '45045']) {
        const key = `party:SC:${county}:${party}`;
        expect(
          rows(capture('party'), key).map((r) => [r[1], r[2], r[3], r[4]]),
          key,
        ).toEqual([
          ['party-committee', 1, false, `county_approx:${key}`],
          ['party-committee', 1, false, `county_approx:${key}`],
        ]);
      }
    }
  });

  it("no judge or commission office from the General Assembly's elections", () => {
    for (const [name, run] of runs) {
      const types = new Set(run.expand.offices.map((o) => o.office_type_id));
      for (const type of ['state-appellate-judge', 'utility-commission']) {
        expect(types.has(type), `${name}: ${type}`).toBe(false);
      }
    }
  });

  it('elections follow the schedules', () => {
    const y2030: ElectionRow[] = [
      ['2030-06-11', 'primary', 'democratic', [['party_primary', '2030-03-18', '2030-03-25']]],
      ['2030-06-11', 'primary', 'republican', [['party_primary', '2030-03-18', '2030-03-25']]],
      ['2030-06-25', 'primary_runoff', 'democratic', []],
      ['2030-06-25', 'primary_runoff', 'republican', []],
      ['2030-11-05', 'general', null, [['independent', null, '2030-07-15']]],
    ];
    // The constitutional officers: 2026 (S.C. Const. art. IV, § 3). The Lieutenant Governor is
    // elected jointly with the Governor at the general and files no paper of its own.
    expect(elections(capture('statewide'), STATE, 'Governor of South Carolina')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(elections(capture('statewide'), STATE, 'Lieutenant Governor of South Carolina')).toEqual(
      [
        ['2026-11-03', 'general', null, []],
        ['2030-11-05', 'general', null, []],
      ],
    );
    expect(elections(capture('statewide'), STATE, 'State Superintendent of Education')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    // Every Senate seat in 2028; every House district and congressional district in 2026 and 2028.
    expect(electionsOfSlug(capture('statewide'), refSlug('tiger:sldu:45001'))).toEqual(Y2028);
    expect(electionsOfSlug(capture('statewide'), refSlug('tiger:sldl:45001'))).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(electionsOfSlug(capture('statewide'), refSlug('tiger:cd:4501'))).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // Greenville's sheriff in 2028 (2024 and every fourth year); Horry's chairman, Berkeley's
    // supervisor and the judges of probate in 2026.
    expect(elections(capture('counties'), GREENVILLE, 'Greenville County Sheriff')).toEqual(Y2028);
    expect(elections(capture('counties'), HORRY, 'Horry County Council Chairman')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(elections(capture('counties'), BERKELEY, 'Berkeley County Supervisor')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(elections(capture('courts'), GREENVILLE, 'Greenville County Probate Judge')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    // A council on the placeholder entry: the partisan elections of every even year.
    for (const [run, key, title] of [
      [capture('counties'), ALLENDALE, 'Allendale County Council'],
      [capture('courts'), MCCORMICK, 'McCormick County Council'],
    ] as const) {
      expect(elections(run, key, title)).toEqual([...Y2026, ...Y2028]);
    }
    // The members by district carry no year (D-923), and the auditor and treasurer no election.
    for (const title of [
      'Greenville County Council, District 17',
      'Greenville County Auditor',
      'Greenville County Treasurer',
    ]) {
      expect(elections(capture('counties'), GREENVILLE, title), title).toEqual([]);
    }
    // Charleston, Columbia and McClellanville council seats follow the odd-year November schedule
    // (S.C. Code §§ 5-15-45, 5-15-50(B)-(D)); default mayors and Charleston's 6-year CPW without
    // per-seat stagger stay undated.
    for (const key of [CHARLESTON, COLUMBIA, MCCLELLANVILLE]) {
      for (const office of officesOf(capture('municipal'), key)) {
        const dates = electionsOf(capture('municipal'), office.slug).map((e) => e.election_date);
        expect(dates, office.title).toEqual(
          office.office_type_id === 'city-council' ? ['2027-11-02', '2029-11-06'] : [],
        );
      }
    }
    // Berkeley's member at large: 2024 and every fourth year, the statement due 15 August 2028.
    expect(
      elections(
        capture('schools'),
        BERKELEY_SCHOOLS,
        'Berkeley County School District Board of Education, At Large',
      ),
    ).toEqual([['2028-11-07', 'general', null, [['nonpartisan', null, '2028-08-15']]]]);
    // Conservation commissioners: each general election, the petition on 15 July (Saturday
    // 15 July 2028 is not moved).
    expect(
      elections(
        capture('special-districts-a'),
        GREENVILLE_SWCD,
        'Greenville County Soil Conservation District Commissioners',
      ),
    ).toEqual([
      ['2026-11-03', 'general', null, [['nonpartisan', null, '2026-07-15']]],
      ['2028-11-07', 'general', null, [['nonpartisan', null, '2028-07-15']]],
    ]);
    // A placeholder office has no election, and a party committee none.
    const [greenvilleSchools] = officesOf(capture('schools'), GREENVILLE_SCHOOLS);
    expect(electionsOf(capture('schools'), greenvilleSchools?.slug ?? '')).toEqual([]);
    const [spartanburgHealth] = officesOf(
      capture('special-districts-b'),
      SPARTANBURG_REGIONAL_HEALTH,
    );
    expect(electionsOf(capture('special-districts-b'), spartanburgHealth?.slug ?? '')).toEqual([]);
    for (const office of capture('party').expand.offices.filter(
      (o) => o.office_type_id === 'party-committee',
    )) {
      expect(electionsOf(capture('party'), office.slug), office.title).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('South Carolina statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed, each reading on the merged
  // expansion over that family's saved units one value the family wrote, worked by hand from its
  // fragment and the section it quotes. The courts fragment is unchanged by the pass, and the
  // party fragment gained a comment only.
  const CODE = (chapter: string) => `https://www.scstatehouse.gov/code/${chapter}.php`;
  const CONST = (article: string) => `https://www.scstatehouse.gov/scconstitution/${article}.pdf`;

  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(run: PilotRun, jurisdictionKey: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byFirst);
  }

  it("statewide: the Treasurer's investments and the chambers' term start", () => {
    // S.C. Code § 11-9-660(A) (the Treasurer invests the State's funds, 3) and § 9-16-315(A)(2)
    // (one member of the Retirement System Investment Commission, 1).
    const statewide = capture('statewide');
    const treasurer = powersOf(statewide, STATE, 'South Carolina State Treasurer');
    expect(treasurer.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['pension-investment', 1, CODE('t09c016')],
      ['public-fund-investment', 3, CODE('t11c009')],
    ]);
    expect(treasurer[1]?.[2]).toBe(
      'The State Treasurer has full power to invest and reinvest all funds of the State in any of the following:',
    );
    // S.C. Const. art. III, § 10: the Monday after the general election, the second Monday of
    // November of the election year, on both chambers.
    for (const chamber of statewide.template.template.legislature) {
      expect(
        [chamber.term_start?.value, chamber.term_start?.source_url, chamber.term_start?.citation],
        chamber.office_type,
      ).toEqual([
        { month: 11, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 0 },
        CONST('A03'),
        'S.C. Const. art. III, § 10',
      ]);
    }
  });

  it("counties: Greenville's council abatements and Berkeley's council term start", () => {
    // S.C. Code § 12-44-40(A): the county adopts the fee agreement's ordinance, 3.
    const counties = capture('counties');
    const council = powersOf(counties, GREENVILLE, 'Greenville County Council, District 17');
    expect(council.find((r) => r[0] === 'tax-abatements')).toEqual([
      'tax-abatements',
      3,
      'To obtain the benefits provided by this chapter, the sponsor and the county must enter into a fee agreement requiring the payment of the fee described in Section 12-44-50. The county must adopt an ordinance approving the fee agreement with the sponsor.',
      CODE('t12c044'),
    ]);
    // § 4-9-90: the council-supervisor form's article fixes no start, so the second of January.
    const berkeley = counties.template.template.government_types
      .find((g) => g.key === 'county')
      ?.offices.find((o) => o.key === 'berkeley-county-council')?.term_start;
    expect([berkeley?.value, berkeley?.citation]).toEqual([
      { month: 1, day: 2, nth_weekday: null, year_offset: 1 },
      'S.C. Code § 4-9-90',
    ]);
  });

  it("municipal: Charleston's council levies taxes", () => {
    // S.C. Code § 5-7-260(3), on each Charleston district seat, 3.
    expect(
      powersOf(capture('municipal'), CHARLESTON, 'Charleston city City Council, District 1').find(
        (r) => r[0] === 'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'Adopt budgets, levy taxes, except as otherwise provided with respect to the property tax levied by adoption of a budget, pursuant to public notice;',
      CODE('t05c007'),
    ]);
  });

  it("schools: Charleston's trustees govern the district's schools", () => {
    // S.C. Code § 59-19-90(7) (3) and (2) (teachers' pay under the county board's supervision, 2).
    const schools = capture('schools');
    const trustees = powersOf(
      schools,
      CHARLESTON_SCHOOLS,
      'Charleston County School District Board of Trustees, District 9',
    );
    expect(trustees.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['public-employee-bargaining', 2, CODE('t59c019')],
      ['school-governance', 3, CODE('t59c019')],
    ]);
    expect(trustees[1]?.[2]).toBe(
      'Manage and control local educational interests of its district, with the exclusive authority to operate or not to operate any public school or schools',
    );
    // A board on step 3's placeholder carries no power row.
    expect(powersOf(schools, GREENVILLE_SCHOOLS, 'Greenville County School District')).toEqual([]);
  });

  it("special districts: a conservation district's commissioners", () => {
    // S.C. Code §§ 48-9-1270(1) and 48-9-1250, each 3.
    expect(
      powersOf(
        capture('special-districts-a'),
        GREENVILLE_SWCD,
        'Greenville County Soil Conservation District Commissioners',
      ).map((r) => [r[0], r[1], r[3]]),
    ).toEqual([
      ['public-employee-bargaining', 3, CODE('t48c009')],
      ['soil-water-conservation', 3, CODE('t48c009')],
    ]);
  });
});
