// Georgia's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Fulton County (13121), DeKalb County (13089), Clayton County (13063) and Gordon
// County (13129), and of two consolidated governments the listing holds as city units (Macon-Bibb
// County and Athens-Clarke County unified government), with the counties part composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  GA_COUNTY_CLEC,
  GA_COUNTY_PARTISAN,
  gaCountiesPart,
} from '@citizenrun/rules/states/ga/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'counties');
const CONSOLIDATED_FIXTURE = join(FIXTURE, 'consolidated');
/** The municipal family's city type, which the consolidated officers' extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;

const FULTON_COUNTY = 'census:124409'; // population 1,090,354
const DEKALB_COUNTY = 'census:161744'; // population 770,307
const CLAYTON_COUNTY = 'census:124403'; // population 297,703
const GORDON_COUNTY = 'census:184797'; // population 60,765
const MACON_BIBB = 'census:102163'; // Macon-Bibb County
const ATHENS_CLARKE = 'census:161834'; // Athens-Clarke County unified government

const federal = (year: number) => ({ state: 'GA', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Georgia part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'municipality')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !gaCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !gaCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'GA', holidays: federal, parts: [gaCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let consolidatedRun: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ga-counties-'));
  const templatePath = join(tmp, 'ga.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
  consolidatedRun = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(CONSOLIDATED_FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function rowsOf(of: PilotRun, key: string): Row[] {
  return officesOf(of, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The constitutional officers every county elects (Ga. Const. art. IX, § I, ¶ III(a)). */
function constitutional(name: string): Row[] {
  return [
    [`${name} Clerk of Superior Court`, 'county-row-other', 1, false],
    [`${name} Sheriff`, 'sheriff', 1, false],
    [`${name} Tax Commissioner`, 'county-treasurer', 1, false],
  ];
}

function coroner(name: string): Row {
  return [`${name} Coroner`, 'county-row-other', 1, false];
}

function placeholderCommission(name: string): Row {
  return [`${name} Governing Authority`, 'county-commission', 1, true];
}

function officeByTitle(of: PilotRun, key: string, title: string) {
  const found = officesOf(of, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(
  of: PilotRun,
  key: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(of, officeByTitle(of, key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function partisanYear(
  primary: string,
  primaryRunoff: string,
  november: string,
  novemberRunoff: string,
): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [primaryRunoff, 'primary_runoff', 'democratic'],
    [primaryRunoff, 'primary_runoff', 'republican'],
    [november, 'general', null],
    [novemberRunoff, 'general_runoff', null],
  ];
}

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the county elections of 2026 and 2028: the general primary on the Tuesday 24 weeks before the
// November election (21-2-150), May 19, 2026 and May 23, 2028; each runoff 28 days later
// (21-2-501(a)(1)); the November elections of November 3, 2026 and November 7, 2028.
const ELECTED_2026 = partisanYear('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01');
const ELECTED_2028 = partisanYear('2028-05-23', '2028-06-20', '2028-11-07', '2028-12-05');
// From 2028, a consolidated law enforcement county's officers are elected with the general primary,
// with no prior primary (21-2-140(d)), and a runoff 28 days later.
const NONPARTISAN_2028: [string, string, string | null][] = [
  ['2028-05-23', 'general', null],
  ['2028-06-20', 'general_runoff', null],
];

describe('Georgia counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'GA' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'GA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual([
      'sheriff',
      'clerk-of-superior-court',
      'clayton-clerk-of-superior-court',
      'tax-commissioner',
      'clayton-tax-commissioner',
      'coroner',
      'fulton-commission-chairman',
      'fulton-commission-districts',
      'county-commission-placeholder',
      'dekalb-chief-executive-officer',
      'clayton-solicitor-general',
      'cobb-solicitor-general',
      'clayton-surveyor',
      'cobb-surveyor',
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      GA_COUNTY_CLEC,
      GA_COUNTY_PARTISAN,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual([
      GA_COUNTY_CLEC,
      GA_COUNTY_PARTISAN,
    ]);
    // Clayton County's offices other than its sheriff and governing authority take the schedule of
    // a county with no elected coroner (21-2-140(a)(1), (c)).
    expect(
      offices
        .filter((o) => o.schedule === GA_COUNTY_CLEC)
        .map((o) => [o.key, o.applies_to?.name_pattern]),
    ).toEqual([
      ['clayton-clerk-of-superior-court', '^Clayton County$'],
      ['clayton-tax-commissioner', '^Clayton County$'],
      ['clayton-solicitor-general', '^Clayton County$'],
      ['clayton-surveyor', '^Clayton County$'],
    ]);
    expect(whole.template.county_pay).toBe('local');
    expect(gaCountiesPart.countyPay).toBeUndefined();
    expect(whole.template.county_sets).toEqual([]);
  });

  it('the consolidated governments keep the constitutional county officers', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    // The municipal family writes the city type; this fragment extends it with three entries.
    expect(whole.stubbed).toContain('government_types:municipality');
    const city = whole.template.government_types.filter((t) => t.key === 'municipality');
    expect(city.map((t) => t.kind)).toEqual(['city']);
    const entries = city.flatMap((t) => t.offices);
    expect(entries.map((o) => [o.key, o.office_type])).toEqual([
      ['consolidated-sheriff', 'sheriff'],
      ['consolidated-clerk-of-superior-court', 'county-row-other'],
      ['consolidated-tax-commissioner', 'county-treasurer'],
    ]);
    const county = new Map(
      whole.template.government_types
        .filter((t) => t.kind === 'county')
        .flatMap((t) => t.offices)
        .map((o) => [o.key, o]),
    );
    for (const entry of entries) {
      expect(entry.applies_to).toEqual({
        name_pattern:
          '^(Athens-Clarke|Augusta-Richmond|Cusseta-Chattahoochee|Georgetown-Quitman|Webster) County (unified|consolidated) government|^(Columbus city|Macon-Bibb County)$',
        population_min: null,
        population_max: null,
      });
      // Each is the county type's entry of the same office, narrowed to the seven listing names.
      const own = county.get(entry.key.slice('consolidated-'.length));
      expect({ ...entry, key: own?.key, applies_to: own?.applies_to }, entry.key).toEqual(own);
    }
  });

  it('each consolidated government expands to its constitutional officers', () => {
    expect(rowsOf(consolidatedRun, MACON_BIBB)).toEqual(constitutional('Macon-Bibb County'));
    expect(rowsOf(consolidatedRun, ATHENS_CLARKE)).toEqual(
      constitutional('Athens-Clarke County unified government'),
    );
    expect(electionDates(consolidatedRun, MACON_BIBB, 'Macon-Bibb County Sheriff')).toEqual(
      ELECTED_2028,
    );
    expect(
      officesOf(consolidatedRun, ATHENS_CLARKE).every(
        (o) => o.district_key === 'tiger:concity:1303436',
      ),
    ).toBe(true);
    expect(consolidatedRun.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });

  it('the placeholder commission entry carries no count', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const entries = whole.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.placeholder === true);
    expect(entries.map((o) => o.key)).toEqual(['county-commission-placeholder']);
    const [entry] = entries;
    expect(entry?.office_type).toBe('county-commission');
    expect(entry?.applies_to).toBeNull();
    expect(entry?.seats).toEqual({
      arrangement: 'at_large',
      count: null,
      district_count: null,
      label_pattern: null,
    });
    expect(entry?.body_size).toBeNull();
    expect(entry?.stagger).toEqual([]);
    expect(entry?.term_years).toBeNull();
    expect(entry?.partisan).toBeNull();
    expect(entry?.schedule).toBe(GA_COUNTY_PARTISAN);
  });

  it('each saved unit expands to its offices', () => {
    // Fulton County: its seven-member Board of Commissioners (a chairman at large and six district
    // seats), the constitutional officers and the coroner of the general entry.
    expect(rowsOf(run, FULTON_COUNTY)).toEqual(
      [
        ...constitutional('Fulton County'),
        coroner('Fulton County'),
        ['Fulton County Board of Commissioners, Chairman', 'county-commission', 1, false] as Row,
        ...Array.from({ length: 6 }, (_, i): Row => [
          `Fulton County Board of Commissioners, District ${String(i + 1)}`,
          'county-commission',
          1,
          false,
        ]),
      ].sort(byTitle),
    );
    // DeKalb County: its chief executive officer, and its commission on the placeholder entry.
    expect(rowsOf(run, DEKALB_COUNTY)).toEqual(
      [
        ...constitutional('DeKalb County'),
        coroner('DeKalb County'),
        ['DeKalb County Chief Executive Officer', 'county-executive', 1, false] as Row,
        placeholderCommission('DeKalb County'),
      ].sort(byTitle),
    );
    // Clayton County: no coroner on its 2024 list; its solicitor-general and surveyor.
    expect(rowsOf(run, CLAYTON_COUNTY)).toEqual(
      [
        ...constitutional('Clayton County'),
        ['Clayton County Solicitor-General', 'district-attorney', 1, false] as Row,
        ['Clayton County Surveyor', 'county-row-other', 1, false] as Row,
        placeholderCommission('Clayton County'),
      ].sort(byTitle),
    );
    // Gordon County: no local act read, so its governing authority is the placeholder entry's.
    expect(rowsOf(run, GORDON_COUNTY)).toEqual(
      [
        ...constitutional('Gordon County'),
        coroner('Gordon County'),
        placeholderCommission('Gordon County'),
      ].sort(byTitle),
    );
  });

  it("a county's commission follows its act", () => {
    const chairman = officeByTitle(
      run,
      FULTON_COUNTY,
      'Fulton County Board of Commissioners, Chairman',
    );
    // The chairman's seat is its own entry, elected alone in its year: one of the board's seven.
    expect(chairman.body_size).toBe(1);
    const district1 = officeByTitle(
      run,
      FULTON_COUNTY,
      'Fulton County Board of Commissioners, District 1',
    );
    expect(district1.body_size).toBe(7);
    expect(chairman.term_years).toBe(4);
    expect(chairman.district_key).toBe('tiger:county:13121');
    // Elected in 2022 and every fourth year: 2026 in the window.
    expect(
      electionDates(run, FULTON_COUNTY, 'Fulton County Board of Commissioners, Chairman'),
    ).toEqual(ELECTED_2026);
    const district6 = officeByTitle(
      run,
      FULTON_COUNTY,
      'Fulton County Board of Commissioners, District 6',
    );
    expect(district6.district_key).toBe(`parent_fallback:${FULTON_COUNTY}:district-6`);
    // No source read says which district seats are up when: no year is guessed.
    expect(electionsOf(run, district6.slug)).toEqual([]);
    expect(officesOf(run, FULTON_COUNTY).filter((o) => o.placeholder)).toEqual([]);
  });

  it('a county without a read act gets a placeholder commission', () => {
    const commission = officesOf(run, GORDON_COUNTY).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(commission).toHaveLength(1);
    const [office] = commission;
    expect(office).toMatchObject({
      title: 'Gordon County Governing Authority',
      placeholder: true,
      seats: 1,
      body_size: null,
      term_years: null,
      partisan: null,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      seats_up_next: null,
      district_key: 'tiger:county:13129',
    });
    expect(office?.field_meta ?? {}).toEqual({});
    expect(run.expand.officePowers.filter((p) => p.office_key === office?.slug)).toEqual([]);
    // Its schedule dates the county elections of every even year (21-2-9(a)).
    expect(electionDates(run, GORDON_COUNTY, 'Gordon County Governing Authority')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // No step 3 placeholder titled with the county's name.
    expect(officesOf(run, GORDON_COUNTY).filter((o) => o.title === 'Gordon County')).toEqual([]);
  });

  it('county officers are elected in their dated years', () => {
    // The constitutional officers and the coroner: 2024 and every fourth year, so 2028.
    for (const office of ['Sheriff', 'Clerk of Superior Court', 'Tax Commissioner', 'Coroner']) {
      const title = `Gordon County ${office}`;
      expect(electionDates(run, GORDON_COUNTY, title), title).toEqual(ELECTED_2028);
    }
    expect(electionDates(run, CLAYTON_COUNTY, 'Clayton County Sheriff')).toEqual(ELECTED_2028);
  });

  it('a county with no elected coroner elects its officers without party from 2028', () => {
    for (const office of [
      'Clerk of Superior Court',
      'Tax Commissioner',
      'Solicitor-General',
      'Surveyor',
    ]) {
      const title = `Clayton County ${office}`;
      expect(electionDates(run, CLAYTON_COUNTY, title), title).toEqual(NONPARTISAN_2028);
    }
    const clerk = officeByTitle(run, CLAYTON_COUNTY, 'Clayton County Clerk of Superior Court');
    const general = electionsOf(run, clerk.slug).find((e) => e.kind === 'general');
    // The eleventh week before Tuesday May 23, 2028: noon Friday March 10; the write-in notice
    // seven days after qualifying closes.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['nonpartisan', '2028-03-10', '12:00'],
      ['write_in', '2028-03-17', null],
    ]);
  });

  it('the qualifying week closes at noon and the write-in notice in September', () => {
    const sheriff = officeByTitle(run, GORDON_COUNTY, 'Gordon County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // The Monday of the eleventh week before Tuesday May 23, 2028 is March 6; the Friday, March 10.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2028-03-06', '2028-03-10', '12:00']]);
    const november = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    // The thirty-fifth week before November 7, 2028 (March 6 to 10); the nomination petition from
    // the fourth Monday in June (June 26) to the second Tuesday in July (July 11); the write-in
    // notice by the Tuesday after the first Monday in September (September 5).
    expect(
      tracksOf(run, november?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2028-03-10', '12:00'],
      ['write_in', '2028-09-05', null],
    ]);
    const runoff = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
  });

  it('every county unit gets its offices', () => {
    for (const key of [FULTON_COUNTY, DEKALB_COUNTY, CLAYTON_COUNTY, GORDON_COUNTY]) {
      const types = new Set(officesOf(run, key).map((o) => o.office_type_id));
      expect(types.has('county-commission'), key).toBe(true);
      expect(types.has('sheriff'), key).toBe(true);
    }
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    for (const key of [FULTON_COUNTY, DEKALB_COUNTY, CLAYTON_COUNTY, GORDON_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2024-12-11', office.title).toBe(true);
          expect(election.election_date <= '2029-01-14', office.title).toBe(true);
          expect(['primary', 'primary_runoff', 'general', 'general_runoff']).toContain(
            election.kind,
          );
        }
      }
    }
  });
});
