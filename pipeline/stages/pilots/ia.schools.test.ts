// Iowa's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of counties 19013, 19083, 19113 and 19153 with the family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import { iaSchoolsPart } from '@citizenrun/rules/states/ia/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'school-board',
  'dmacc-board-of-directors',
  'kirkwood-board-of-trustees',
  'community-college-board-nine-districts',
  'community-college-board-eight-districts',
  'community-college-board-seven-districts',
  'community-college-board-five-districts',
  'community-college-board-placeholder',
]);

const NORTH_LINN = 'census:104614'; // 03, North Linn Community School District (Linn)
const ALDEN = 'census:179419'; // 01, Alden Community School District (Hardin), elementary only
const DMACC = 'census:126839'; // 04, Des Moines Area Community College (Polk)
const KIRKWOOD = 'census:179443'; // 04, Kirkwood Community College (Linn)
const HAWKEYE = 'census:179370'; // 04, Hawkeye Community College (Black Hawk)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

function composed(template: StateTemplate): StateRules {
  return composeStateRules({
    state: 'IA',
    holidays: (year) => ({ state: 'IA', year, holidays: federalHolidays(year) }),
    parts: [iaSchoolsPart, stubbedSectionsPart(template, iaSchoolsPart)],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'ia-schools-'));
  const templatePath = join(scratch, 'ia.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function districtSeats(
  name: string,
  body: string,
): readonly (readonly [string, string, number, boolean])[] {
  return Array.from(
    { length: 9 },
    (_, i) =>
      ['community-college-board', `${name} ${body}, District ${String(i + 1)}`, 1, false] as const,
  );
}

describe('IA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'IA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly { offices: readonly { schedule: string; track_set: string }[] }[];
    };
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...iaSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...iaSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(
      expect.arrayContaining([
        ['school-district', true],
        ['merged-area', true],
      ]),
    );
  });

  it('a school district gets its board', () => {
    // The general-law board of five directors (277.23(1)), elementary-only districts included.
    expect(own(NORTH_LINN)).toEqual([
      ['school-board', 'North Linn Community School District Board of Directors', 5, false],
    ]);
    expect(own(ALDEN)).toEqual([
      ['school-board', 'Alden Community School District Board of Directors', 5, false],
    ]);
    const board = officeTitled('North Linn Community School District Board of Directors');
    expect(board.partisan).toBe(false);
    expect(board.term_years).toBe(4);
    expect(board.body_size).toBe(5);
    expect(board.pay_annual_cents).toBe(0);
  });

  it('a community college with its own districts', () => {
    // Nine director districts each (the colleges' own board pages), one director each (260C.11).
    expect(own(DMACC)).toEqual(
      districtSeats('Des Moines Area Community College', 'Board of Directors'),
    );
    expect(own(KIRKWOOD)).toEqual(districtSeats('Kirkwood Community College', 'Board of Trustees'));
    // The director districts are not a layer of the capture: each seat sits on a parent fallback.
    const seat = officeTitled('Des Moines Area Community College Board of Directors, District 4');
    expect(seat.district_key).toBe(`parent_fallback:${DMACC}:district-4`);
    expect(seat.term_years).toBe(4);
    expect(seat.body_size).toBe(9);
  });

  it('every community college expands to one seat per director district', () => {
    // Hawkeye elects nine directors from nine director districts under Iowa Code 260C.11.
    expect(own(HAWKEYE)).toEqual(districtSeats('Hawkeye Community College', 'Board of Directors'));
    const seat = officeTitled('Hawkeye Community College Board of Directors, District 3');
    expect(seat.district_key).toBe(`parent_fallback:${HAWKEYE}:district-3`);
    expect(seat.seats).toBe(1);
    expect(seat.body_size).toBe(9);
    expect(seat.term_years).toBe(4);
    expect(seat.partisan).toBe(false);
    expect(seat.placeholder).toBe(false);

    // All 13 newly sized merged areas match their exact district counts (106 seats total; 124
    // across all 15 Iowa community colleges) with official citations.
    const entries = new Map(
      templateOfficeEntries(fragment.template).map(({ entry }) => [entry.key, entry]),
    );
    const expectedColleges: readonly (readonly [string, string, number])[] = [
      ['Des Moines Area Community College', 'dmacc-board-of-directors', 9],
      ['Kirkwood Community College', 'kirkwood-board-of-trustees', 9],
      ['Eastern Iowa Community College', 'community-college-board-nine-districts', 9],
      ['Hawkeye Community College', 'community-college-board-nine-districts', 9],
      ['Indian Hills Community College', 'community-college-board-nine-districts', 9],
      ['Iowa Central Community College', 'community-college-board-nine-districts', 9],
      ['Iowa Western Community College', 'community-college-board-nine-districts', 9],
      ['North Iowa Area Community College', 'community-college-board-nine-districts', 9],
      ['Northeast Iowa Cmnty College District', 'community-college-board-nine-districts', 9],
      ['Western Iowa Technical Community College', 'community-college-board-nine-districts', 9],
      ['Southwestern Community College', 'community-college-board-eight-districts', 8],
      ['Iowa Lakes Community College', 'community-college-board-seven-districts', 7],
      ['Iowa Valley Community College District', 'community-college-board-seven-districts', 7],
      ['Northwest Iowa Community College', 'community-college-board-seven-districts', 7],
      ['Southeastern Community College', 'community-college-board-five-districts', 5],
    ];
    const sizedEntries = [
      'dmacc-board-of-directors',
      'kirkwood-board-of-trustees',
      'community-college-board-nine-districts',
      'community-college-board-eight-districts',
      'community-college-board-seven-districts',
      'community-college-board-five-districts',
    ].map((key) => {
      const entry = entries.get(key);
      if (entry === undefined) {
        throw new Error(`missing entry ${key}`);
      }
      expect(entry.seats.arrangement, key).toBe('by_district');
      expect(entry.seats.district_count?.source_url, key).toBeTruthy();
      expect(entry.seats.district_count?.quote, key).toBeTruthy();
      return [key, entry] as const;
    });
    let totalSeats = 0;
    for (const [collegeName, expectedKey, expectedDistricts] of expectedColleges) {
      const matched = sizedEntries.filter(([, entry]) =>
        new RegExp(entry.applies_to?.name_pattern ?? '').test(collegeName),
      );
      expect(
        matched.map(([key]) => key),
        collegeName,
      ).toEqual([expectedKey]);
      expect(matched[0]?.[1].seats.district_count?.value, collegeName).toBe(expectedDistricts);
      expect(matched[0]?.[1].body_size?.value, collegeName).toBe(expectedDistricts);
      totalSeats += expectedDistricts;
    }
    expect(totalSeats).toBe(124);
  });

  it('elections follow the schedules', () => {
    // The at-large board is elected in part at each regular school election (277.1; D-993 item
    // 1): 4 November 2025, 2 November 2027 and 6 November 2029, seats up not known.
    const board = officeTitled('North Linn Community School District Board of Directors');
    const elections = electionsOf(run, board.slug);
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // Each takes nomination papers from the 71st to 5 p.m. on the 47th day before it.
    const filing = elections.map((e) =>
      tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    );
    expect(filing).toEqual([
      [['nonpartisan', '2025-08-25', '2025-09-18', '17:00']],
      [['nonpartisan', '2027-08-23', '2027-09-16', '17:00']],
      [['nonpartisan', '2029-08-27', '2029-09-20', '17:00']],
    ]);
    // A by-district board with no cited cycle per district is elected in no contest (D-923).
    expect(
      electionsOf(
        run,
        officeTitled('Kirkwood Community College Board of Trustees, District 1').slug,
      ),
    ).toEqual([]);
  });
});

describe('Iowa statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of counties 19013, 19083, 19113 and 19153 and their school units.
  const MERGED = join(repoRoot(), 'data', 'templates', 'ia');
  const CODE = 'https://www.legis.iowa.gov/docs/code/';
  const COLLEGE_KEYS = [
    'dmacc-board-of-directors',
    'kirkwood-board-of-trustees',
    'community-college-board-nine-districts',
    'community-college-board-eight-districts',
    'community-college-board-seven-districts',
    'community-college-board-five-districts',
    'community-college-board-placeholder',
  ] as const;
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: iaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'ia'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? [])
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // A district board operates, controls and supervises its schools (274.3(1)), certifies its
    // district management levy for the county to levy (298.4(1)), elects its teachers and makes
    // its contracts (279.12(1)) and selects the depository of its funds (12C.4).
    expect(
      entries.get('school-board')?.powers.map((p) => [p.power, p.relevance, p.source_url]),
    ).toEqual([
      ['school-governance', 3, `${CODE}274.3.pdf`],
      ['property-tax-levy', 2, `${CODE}298.4.pdf`],
      ['public-employee-bargaining', 2, `${CODE}279.12.pdf`],
      ['public-fund-investment', 3, `${CODE}12C.4.pdf`],
    ]);
    expect(entries.get('school-board')?.powers[0]?.quote).toBe(
      'The board of directors of a school district shall operate, control, and supervise all public schools located within its district boundaries and may exercise any broad and implied power, not inconsistent with the laws of the general assembly and administrative rules adopted by state agencies pursuant thereto, related to the operation, control, and supervision of those public schools.',
    );
    // A merged area's board makes policy within the state board's (260C.14(5)), certifies an
    // equipment levy under a cap (260C.28(1)) and sets the area superintendent's salary
    // (260C.14(8)); the type has no national default.
    for (const key of COLLEGE_KEYS) {
      expect(
        entries.get(key)?.powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual([
        ['school-governance', 2, 'Iowa Code § 260C.14(5)'],
        ['property-tax-levy', 2, 'Iowa Code § 260C.28(1)'],
        ['public-employee-bargaining', 2, 'Iowa Code § 260C.14(8)'],
      ]);
    }
    expect(entries.get('kirkwood-board-of-trustees')?.powers[1]?.quote).toBe(
      'Annually, the board of directors may certify for levy a tax on taxable property in the merged area at a rate not exceeding three cents per thousand dollars of assessed valuation for equipment replacement for the community college.',
    );
    // Every office of an entry gets the entry's rows, each with its quote and source.
    for (const title of [
      'North Linn Community School District Board of Directors',
      'Alden Community School District Board of Directors',
    ]) {
      const rows = powersOf(title);
      expect(rows, title).toEqual(listed('school-board'));
      expect(
        rows.map((p) => [p[0], p[1]]),
        title,
      ).toEqual([
        ['property-tax-levy', 2],
        ['public-employee-bargaining', 2],
        ['public-fund-investment', 3],
        ['school-governance', 3],
      ]);
    }
    expect(powersOf('Des Moines Area Community College Board of Directors, District 4')).toEqual(
      listed('dmacc-board-of-directors'),
    );
    expect(powersOf('Kirkwood Community College Board of Trustees, District 9')).toEqual(
      listed('kirkwood-board-of-trustees'),
    );
    expect(powersOf('Hawkeye Community College Board of Directors, District 3')).toEqual(
      listed('community-college-board-nine-districts'),
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The listed powers replace the type's defaults: the school-tax-abatements default is not
    // carried, since no section of chapters 274, 279 and 298 gives a board a say over an
    // abatement, and no row is left without its quote.
    const rows = powersOf('North Linn Community School District Board of Directors');
    expect(rows.map((p) => p[0])).not.toContain('school-tax-abatements');
    expect(rows.filter((p) => p[2] === null)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // A district board organizes at its first regular meeting after the canvass (279.1, 277.28:
    // 0-to-30-day window), and a merged area director's term begins at the organizational meeting
    // (260C.11(1): 0-to-45-day window).
    expect(entries.get('school-board')?.term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 30 },
    });
    for (const key of COLLEGE_KEYS) {
      expect(entries.get(key)?.term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'days_after_election', days: 0 },
        not_after: { kind: 'days_after_election', days: 45 },
      });
    }
  });

  it('school and district pay and ceilings', () => {
    // 277.27: a director receives no compensation from the board, so the district boards carry
    // none, 0 a year; 260C.12(2): a merged area director "may be eligible to receive per diem
    // compensation" with no amount and no cap, so the college boards keep { local: true }. No
    // statute read sets a maximum, so no office has one.
    expect(entries.get('school-board')?.pay).toMatchObject({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
    });
    expect(entries.get('dmacc-board-of-directors')?.pay).toEqual({ local: true });
    expect(entries.get('kirkwood-board-of-trustees')?.pay).toEqual({ local: true });
    const pay = (title: string) => {
      const office = mergedOffice(title);
      return [
        office.pay_kind,
        office.pay_amount_cents,
        office.pay_period,
        office.pay_annual_cents,
        office.pay_max_cents,
        office.pay_max_period,
      ];
    };
    expect(pay('North Linn Community School District Board of Directors')).toEqual([
      'none',
      0,
      'year',
      0,
      null,
      null,
    ]);
    expect(pay('Kirkwood Community College Board of Trustees, District 1')).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('elected superintendents, regents and township officers', () => {
    // A district's board employs its superintendent (279.20(1)), an area education agency's board
    // its administrator (273.3), and the Governor appoints the Director of the Department of
    // Education (256.8), the State Board of Education (256.3(1)) and the Board of Regents (262.2):
    // no entry and no office of these types.
    const types = new Set(['school-superintendent', 'university-regent', 'state-education-board']);
    expect([...entries.values()].filter((o) => types.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});
