// Indiana's municipal family (D-950): the fragment `data/templates/in/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over saved units of Allen
// County (18003: Fort Wayne city, Huntertown town, Grabill town), Lake County (18089: North
// township) and Marion County (18097: Indianapolis city (balance), Rocky Ripple town, Center
// township). Every expected value below is written by hand from the fragment, its cited sources,
// the saved listing rows and the published calendars, never computed by the code under test. Only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { inHolidays } from '@citizenrun/rules/states/in/holidays';
import { inMunicipalPart } from '@citizenrun/rules/states/in/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'municipal');

const INDIANAPOLIS = 'census:207957'; // Indianapolis city (balance), population 891,484
const FORT_WAYNE = 'census:163465'; // Fort Wayne city, population 273,203
const HUNTERTOWN = 'census:204408'; // Huntertown town, population 11,481
const GRABILL = 'census:163466'; // Grabill town, population 1,162
const ROCKY_RIPPLE = 'census:126057'; // Rocky Ripple town (Marion County), population 651
const NORTH = 'census:126202'; // North township (Lake County)
const CENTER = 'census:183879'; // Center township (Marion County)

/**
 * The sections `fragmentTemplateForTest` stubs from the fixture template name ids this part does
 * not export; a test-only part answers exactly those with no contest and no track, so the
 * composition validates and only this family's offices carry dates.
 */
function stubbedSectionsPart(template: StateTemplate): StateRulesPart {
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
    family: 'stub',
    schedules: [...schedules].filter((id) => !inMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !inMunicipalPart.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  const rules = composeStateRules({
    state: 'IN',
    holidays: inHolidays,
    parts: [stubbedSectionsPart(fragment.template), inMunicipalPart],
  });
  dir = await mkdtemp(join(tmpdir(), 'in-municipal-'));
  const templatePath = join(dir, 'in.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function primaryAndGeneral(may: string, nov: string): [string, string, string | null][] {
  return [
    [may, 'primary', 'democratic'],
    [may, 'primary', 'republican'],
    [nov, 'general', null],
  ];
}

const MUNICIPAL_2027 = primaryAndGeneral('2027-05-04', '2027-11-02');

describe('Indiana municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'IN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...inMunicipalPart.schedules, ...inMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality and township types', () => {
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        [
          'indianapolis-mayor',
          'indianapolis-city-county-council',
          'city-mayor',
          'city-common-council',
          'city-clerk',
          'town-council',
          'town-clerk-treasurer',
        ],
      ],
      ['township', 'township', [3], ['township-trustee', 'township-board']],
    ]);
  });

  it('Marion County and Indianapolis take the consolidated offices', () => {
    // The mayor and the City-County Council's twenty-five districts (IC 36-3-4-3), and no city
    // common council or clerk: the consolidated city's name ends "(balance)".
    const indianapolis = rows(INDIANAPOLIS);
    expect(indianapolis.length).toBe(26);
    expect(indianapolis.filter((r) => r[1] === 'mayor')).toEqual([
      ['Indianapolis Mayor', 'mayor', 1, false],
    ]);
    const council = indianapolis.filter((r) => r[1] === 'city-council');
    expect(council.length).toBe(25);
    expect(council.every((r) => r[2] === 1 && !r[3])).toBe(true);
    expect(council.map((r) => r[0])).toContain('Indianapolis City-County Council, District 25');
    expect(dates(INDIANAPOLIS, 'Indianapolis Mayor')).toEqual(MUNICIPAL_2027);
    expect(dates(INDIANAPOLIS, 'Indianapolis City-County Council, District 7')).toEqual(
      MUNICIPAL_2027,
    );
  });

  it("a city's council follows its class", () => {
    // The class is each city's own status (IC 36-4-1-1), so the common council is the placeholder;
    // the mayor and the clerk or clerk-treasurer are one office each (IC 3-8-1-26, IC 36-4-10-2).
    expect(rows(FORT_WAYNE)).toEqual([
      ['Fort Wayne city Clerk or Clerk-Treasurer', 'city-officer', 1, false],
      ['Fort Wayne city Common Council', 'city-council', 1, true],
      ['Fort Wayne city Mayor', 'mayor', 1, false],
    ]);
    expect(dates(FORT_WAYNE, 'Fort Wayne city Mayor')).toEqual(MUNICIPAL_2027);
    expect(dates(FORT_WAYNE, 'Fort Wayne city Common Council')).toEqual(MUNICIPAL_2027);
    // The declaration for the May 4, 2027 primary: January 6 to noon, February 5 (2027 calendar).
    const [primary] = electionsOf(run, office(FORT_WAYNE, 'Fort Wayne city Mayor').slug);
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-01-06', '2027-02-05', '12:00']]);
  });

  it('a town gets its council and clerk-treasurer; a small town has no primary', () => {
    for (const [key, name] of [
      [HUNTERTOWN, 'Huntertown town'],
      [GRABILL, 'Grabill town'],
      [ROCKY_RIPPLE, 'Rocky Ripple town'],
    ] as const) {
      expect(rows(key)).toEqual([
        [`${name} Clerk-Treasurer`, 'city-officer', 1, false],
        [`${name} Council`, 'city-council', 1, true],
      ]);
      // The placeholder office carries no act-on value, the entry's cited term included (PIPE-expand
      // step 2).
      expect(office(key, `${name} Council`).term_years).toBeNull();
    }
    // 3,500 or more, or in Marion County: the municipal primary (IC 3-8-5-2).
    expect(dates(HUNTERTOWN, 'Huntertown town Council')).toEqual(MUNICIPAL_2027);
    expect(dates(ROCKY_RIPPLE, 'Rocky Ripple town Council')).toEqual(MUNICIPAL_2027);
    // Fewer: town conventions, on declarations filed by noon, August 1 (August 2 in 2027).
    expect(dates(GRABILL, 'Grabill town Clerk-Treasurer')).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    const [general] = electionsOf(run, office(GRABILL, 'Grabill town Clerk-Treasurer').slug);
    expect(tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2027-07-15'],
      ['party_primary', '2027-08-02'],
      ['write_in', '2027-07-06'],
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // Indianapolis has its own sourced council entry, so the city-council placeholder entry gives it
    // nothing; Fort Wayne and the towns have no sourced count and get one office from it.
    expect(rows(INDIANAPOLIS).filter((r) => r[3])).toEqual([]);
    for (const [key, title, place] of [
      [FORT_WAYNE, 'Fort Wayne city Common Council', 'tiger:place:1825000'],
      [HUNTERTOWN, 'Huntertown town Council', 'tiger:place:1835266'],
    ] as const) {
      const council = office(key, title);
      expect(council.office_type_id, title).toBe('city-council');
      expect(council.placeholder, title).toBe(true);
      expect(council.seats, title).toBe(1);
      expect(council.body_size, title).toBeNull();
      expect(council.term_years, title).toBeNull();
      expect(council.pay_annual_cents, title).toBeNull();
      expect(council.seats_up_next, title).toBeNull();
      expect(Object.keys(council.field_meta), title).toEqual(['partisan']);
      expect(council.district_key, title).toBe(place);
      expect(
        run.expand.officePowers.filter((p) => p.office_key === council.slug),
        title,
      ).toEqual([]);
      expect(dates(key, title), title).toEqual(MUNICIPAL_2027);
    }
  });

  it('a township gets a trustee and a board', () => {
    expect(rows(NORTH)).toEqual([
      ['North township Board', 'township-board', 3, false],
      ['North township Trustee', 'township-officer', 1, false],
    ]);
    const TOWNSHIP_2026 = primaryAndGeneral('2026-05-05', '2026-11-03');
    expect(dates(NORTH, 'North township Trustee')).toEqual(TOWNSHIP_2026);
    expect(dates(NORTH, 'North township Board')).toEqual(TOWNSHIP_2026);
    const trustee = office(NORTH, 'North township Trustee');
    expect([trustee.term_years, trustee.partisan]).toEqual([4, true]);
  });

  it("Marion County's township board is elected in 2028", () => {
    // The board's seven members are a local exception on the three-member entry; its trustee is
    // elected with every other trustee in 2026.
    expect(dates(CENTER, 'Center township Trustee')).toEqual(
      primaryAndGeneral('2026-05-05', '2026-11-03'),
    );
    expect(dates(CENTER, 'Center township Board')).toEqual(
      primaryAndGeneral('2028-05-02', '2028-11-07'),
    );
  });

  it('every saved unit gets an office', () => {
    for (const key of [
      INDIANAPOLIS,
      FORT_WAYNE,
      HUNTERTOWN,
      GRABILL,
      ROCKY_RIPPLE,
      NORTH,
      CENTER,
    ]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
