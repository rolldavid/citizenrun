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
import { gaRules } from '@citizenrun/rules/states/ga';
import {
  GA_COUNTY_CLEC,
  GA_COUNTY_PARTISAN,
  gaCountiesPart,
} from '@citizenrun/rules/states/ga/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate, TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
      'echols-commission',
      'hall-commission-chairman',
      'hall-commission-districts',
      'mcduffie-commission-chairman',
      'mcduffie-commission-districts',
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
    expect(entry?.partisan?.value).toBe(true);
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
      partisan: true,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      seats_up_next: null,
      district_key: 'tiger:county:13129',
    });
    expect(Object.keys(office?.field_meta ?? {})).toEqual(['partisan']);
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

// The statute pass (D-941, D-942) on the merged template, data/templates/ga, expanded with the
// registered Georgia module over the same captured counties and consolidated governments. Every
// expected value is written by hand from the cited sections.
const CODE_TITLE = (title: number) =>
  `https://unicourt.github.io/cic-code-ga/transforms/ga/ocga/r86/gov.ga.ocga.title.${String(title)}.html`;
const CONSTITUTION =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0';
type PowerRow = [string, number, string];

/** The county governing authority's powers, in the entry's order. */
const COMMISSION_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, CONSTITUTION], // art. IX, sec. II, para. IV
  ['property-tax-levy', 3, CODE_TITLE(36)], // 36-5-22.1(a)(2)
  ['local-transport-funding', 2, CONSTITUTION], // art. IX, sec. II, para. III(a)(4), (9)
  ['police-jail-budget', 2, CODE_TITLE(36)], // 36-9-5(a)
  ['public-health-programs', 2, CONSTITUTION], // art. IX, sec. II, para. III(a)(3)
  ['building-energy-codes', 2, CONSTITUTION], // art. IX, sec. II, para. III(a)(12)
  ['public-fund-investment', 3, CODE_TITLE(36)], // 36-80-3(a)
  ['property-assessment', 1, CODE_TITLE(48)], // 48-5-290(b): appoints the board of tax assessors
];

/** The sheriff's: 42-4-4(a)(1). */
const SHERIFF_POWERS: readonly PowerRow[] = [['jail-and-patrol', 3, CODE_TITLE(42)]];

/** The solicitor-general's: 15-18-66(a)(3). */
const SOLICITOR_POWERS: readonly PowerRow[] = [['charging-decisions', 3, CODE_TITLE(15)]];

/** DeKalb County's act, as the Attorney General states it: terms begin on January 1 after the election. */
const JANUARY_FIRST_NEXT: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

describe('Georgia statute pass, county', () => {
  let merged: PilotRun;
  let mergedConsolidated: PilotRun;

  beforeAll(async () => {
    const templatePath = join(repoRoot(), 'data', 'templates', 'ga');
    merged = await runPilotExpansion({
      templatePath,
      rules: gaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    mergedConsolidated = await runPilotExpansion({
      templatePath,
      rules: gaRules,
      units: await loadPilotUnits(CONSOLIDATED_FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function officeIn(r: PilotRun, jurisdictionKey: string, title: string) {
    const found = officesOf(r, jurisdictionKey).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryIn(r: PilotRun, jurisdictionKey: string, title: string): OfficeEntry {
    const slug = officeIn(r, jurisdictionKey, title).slug;
    const ref = r.expand.officeRefs.find((x) => x.slug === slug);
    const found = r.template.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === ref?.template_key);
    if (found === undefined) {
      throw new Error(`no entry behind ${title}`);
    }
    return found;
  }

  function powerRowsIn(r: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeIn(r, jurisdictionKey, title).slug;
    return r.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The expansion's rows come in power id order, not the entry's.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [PilotRun, string, string, readonly PowerRow[]][] = [
      [merged, FULTON_COUNTY, 'Fulton County Board of Commissioners, Chairman', COMMISSION_POWERS],
      [
        merged,
        FULTON_COUNTY,
        'Fulton County Board of Commissioners, District 4',
        COMMISSION_POWERS,
      ],
      [merged, GORDON_COUNTY, 'Gordon County Sheriff', SHERIFF_POWERS],
      [merged, CLAYTON_COUNTY, 'Clayton County Sheriff', SHERIFF_POWERS],
      [mergedConsolidated, MACON_BIBB, 'Macon-Bibb County Sheriff', SHERIFF_POWERS],
      [merged, CLAYTON_COUNTY, 'Clayton County Solicitor-General', SOLICITOR_POWERS],
    ];
    for (const [r, key, title, powers] of expected) {
      const rows = powerRowsIn(r, key, title);
      expect(
        rows.map((row): PowerRow => [row.power_id, row.relevance, row.source_url ?? '']),
        title,
      ).toEqual([...powers].sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((row) => [row.power_id, row.quote, row.source_url]),
        title,
      ).toEqual(
        entryIn(r, key, title)
          .powers.map((p) => [p.power, p.quote, p.source_url])
          .sort(byPower),
      );
    }
    const levy = powerRowsIn(
      merged,
      FULTON_COUNTY,
      'Fulton County Board of Commissioners, Chairman',
    ).find((row) => row.power_id === 'property-tax-levy');
    expect(levy?.quote).toBe(
      'The governing authority of each county has original and exclusive jurisdiction over the following subject matters: The directing and controlling of all the property of the county, according to law, as the governing authority deems expedient; The levying of a general tax for general county purposes and a special tax for particular county purposes;',
    );
    expect(powerRowsIn(merged, GORDON_COUNTY, 'Gordon County Sheriff')[0]?.quote).toBe(
      'It shall be the duty of the sheriff: To take from the outgoing sheriff custody of the jail and the bodies of such persons as are confined therein, along with the warrant or cause of commitment;',
    );
    // The placeholder governing authority carries the body's statute powers; a placeholder office
    // expands no power row (PIPE-expand step 2).
    for (const [key, title] of [
      [GORDON_COUNTY, 'Gordon County Governing Authority'],
      [DEKALB_COUNTY, 'DeKalb County Governing Authority'],
    ] as const) {
      const placeholder = entryIn(merged, key, title);
      expect(placeholder.placeholder, title).toBe(true);
      expect(
        placeholder.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
        title,
      ).toEqual(COMMISSION_POWERS);
      expect(powerRowsIn(merged, key, title), title).toEqual([]);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The tax commissioner carries quoted statutory levy and waiver powers under O.C.G.A. Title 48,
    // replacing the unquoted national default.
    for (const [r, key, title] of [
      [merged, GORDON_COUNTY, 'Gordon County Tax Commissioner'],
      [merged, CLAYTON_COUNTY, 'Clayton County Tax Commissioner'],
      [
        mergedConsolidated,
        ATHENS_CLARKE,
        'Athens-Clarke County unified government Tax Commissioner',
      ],
    ] as const) {
      expect(
        entryIn(r, key, title).powers.map((p) => [p.power, p.relevance]),
        title,
      ).toEqual([
        ['property-tax-levy', 1],
        ['public-fund-investment', 1],
      ]);
      const found = powerRowsIn(r, key, title);
      expect(
        found.map((row) => [row.power_id, row.relevance]),
        title,
      ).toEqual([
        ['property-tax-levy', 1],
        ['public-fund-investment', 1],
      ]);
      expect(
        found.every((row) => row.quote !== null && row.source_url !== null),
        title,
      ).toBe(true);
    }
    // County row offices have no national default; each carries its grounded statutory duty: the
    // coroner executes process when the sheriff is disqualified or refuses (O.C.G.A. § 45-16-8),
    // the surveyor partitions lands and makes county surveys (O.C.G.A. § 36-7-8), the clerk of
    // superior court administers boards of equalization (O.C.G.A. § 48-5-311) and DeKalb's CEO
    // exercises executive-budget authority (O.C.G.A. § 36-81-4).
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(defaults.get('county-executive')).toBeUndefined();
    expect(entryIn(merged, GORDON_COUNTY, 'Gordon County Coroner').powers).toEqual([
      {
        power: 'jail-and-patrol',
        relevance: 1,
        source_url:
          'https://unicourt.github.io/cic-code-ga/transforms/ga/ocga/r86/gov.ga.ocga.title.45.html',
        quote:
          'If any person makes an affidavit stating (1) that a sheriff is disqualified from acting in any proceeding, which disqualification was not apparent at the outset of the proceeding, or (2) that a sheriff or his deputy refuses to serve a writ or other process, then the clerk of the court from which the process issues shall place the process in the hands of the coroner for execution.',
        citation: 'O.C.G.A. § 45-16-8 (release 86, 2022)',
      },
    ]);
    expect(entryIn(merged, CLAYTON_COUNTY, 'Clayton County Surveyor').powers).toEqual([
      {
        power: 'zoning-land-use',
        relevance: 1,
        source_url:
          'https://unicourt.github.io/cic-code-ga/transforms/ga/ocga/r86/gov.ga.ocga.title.36.html',
        quote:
          'It shall be the duty of the county surveyor: To observe punctually and carry into effect all such orders as he may receive from any officer who may lawfully command him; To partition lands, to make resurveys, to give plats of all surveys, and to administer all oaths required by law in such cases; To survey county lines and district lines and to make other surveys in which his county may be interested',
        citation: 'O.C.G.A. § 36-7-8 (release 86, 2022)',
      },
    ]);
    for (const [key, title, expected] of [
      [GORDON_COUNTY, 'Gordon County Coroner', [['jail-and-patrol', 1]]],
      [CLAYTON_COUNTY, 'Clayton County Surveyor', [['zoning-land-use', 1]]],
      [GORDON_COUNTY, 'Gordon County Clerk of Superior Court', [['assessment-appeals', 2]]],
      [DEKALB_COUNTY, 'DeKalb County Chief Executive Officer', [['police-jail-budget', 2]]],
    ] as const) {
      expect(
        entryIn(merged, key, title).powers.map((p) => [p.power, p.relevance]),
        title,
      ).toEqual(expected);
      expect(
        powerRowsIn(merged, key, title).map((row) => [row.power_id, row.relevance]),
        title,
      ).toEqual(expected);
    }
    // The governing authority's defaults that no section read grants are not carried beside the
    // statute's.
    const commissionDefaults = [...(defaults.get('county-commission')?.keys() ?? [])];
    const notCarried = [
      'tax-abatements',
      'local-wage-labor-standards',
      'public-employee-bargaining',
    ];
    for (const power of notCarried) {
      expect(commissionDefaults).toContain(power);
    }
    const chairman = powerRowsIn(
      merged,
      FULTON_COUNTY,
      'Fulton County Board of Commissioners, Chairman',
    );
    expect(chairman.map((row) => row.power_id).filter((p) => notCarried.includes(p))).toEqual([]);
    // Every row of an office whose entry names powers is the statute's, quoted.
    for (const key of [FULTON_COUNTY, CLAYTON_COUNTY]) {
      for (const office of officesOf(merged, key)) {
        if (entryIn(merged, key, office.title).powers.length === 0) {
          continue;
        }
        for (const row of powerRowsIn(merged, key, office.title)) {
          expect(row.quote, office.title).not.toBeNull();
          expect(row.source_url, office.title).not.toBeNull();
        }
      }
    }
  });

  it('terms start as the law says', () => {
    const ceo = entryIn(merged, DEKALB_COUNTY, 'DeKalb County Chief Executive Officer');
    expect(ceo.term_start).toEqual({
      value: JANUARY_FIRST_NEXT,
      source_url: 'https://law.georgia.gov/opinions/2000-3',
      quote:
        'The terms of office of these officers generally begin on January 1 following their election and run until December 31 four years later.',
      citation: 'Op. Att’y Gen. 2000-3, citing 1981 Ga. Laws 4304, secs. 3 and 5',
    });
    // A holder elected at the November 2026 election takes office on 1 January 2027.
    expect(termStartDate(JANUARY_FIRST_NEXT, 2026)).toBe('2027-01-01');
    // Georgia county officers and commissioners begin on January 1 following their election
    // (Op. Att’y Gen. 2000-3).
    for (const [r, key, title] of [
      [merged, GORDON_COUNTY, 'Gordon County Sheriff'],
      [merged, GORDON_COUNTY, 'Gordon County Clerk of Superior Court'],
      [merged, GORDON_COUNTY, 'Gordon County Tax Commissioner'],
      [merged, GORDON_COUNTY, 'Gordon County Coroner'],
      [merged, FULTON_COUNTY, 'Fulton County Board of Commissioners, Chairman'],
      [mergedConsolidated, MACON_BIBB, 'Macon-Bibb County Sheriff'],
    ] as const) {
      const start = entryIn(r, key, title).term_start;
      expect(start?.value, title).toEqual(JANUARY_FIRST_NEXT);
      expect(start?.citation, title).toBe('Op. Att’y Gen. 2000-3');
    }
  });

  it('county row offices serve the four years their statutes give', () => {
    for (const [key, title, citation] of [
      [GORDON_COUNTY, 'Gordon County Coroner', 'O.C.G.A. § 45-16-1(a) (release 86, 2022)'],
      [CLAYTON_COUNTY, 'Clayton County Surveyor', 'O.C.G.A. § 36-7-2(a) (release 86, 2022)'],
      [
        CLAYTON_COUNTY,
        'Clayton County Solicitor-General',
        'O.C.G.A. § 15-18-60(a)(1) (release 86, 2022)',
      ],
    ] as const) {
      expect(officeIn(merged, key, title).term_years, title).toBe(4);
      const entry = entryIn(merged, key, title);
      expect(entry.term_years?.value, title).toBe(4);
      expect(entry.term_years?.citation, title).toBe(citation);
    }
  });
});
