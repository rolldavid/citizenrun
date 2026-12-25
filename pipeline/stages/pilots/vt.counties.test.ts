// Vermont's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Addison County (50001), Chittenden County (50007) and Essex County (50009), with
// the counties part composed alone on the federal holiday list. Every expected value is written by
// hand from the fragment, the cited sections and the capture's listing rows; only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtRules } from '@citizenrun/rules/states/vt';
import {
  VT_COUNTY_FOUR_YEAR,
  VT_COUNTY_PARTISAN,
  VT_COUNTY_TWO_YEAR,
  vtCountiesPart,
} from '@citizenrun/rules/states/vt/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'counties');

const ADDISON = 'census:176533';
const CHITTENDEN = 'census:135927';
const ESSEX = 'census:114394';
const CAPTURED = [ADDISON, CHITTENDEN, ESSEX];

const federal = (year: number) => ({ state: 'VT', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Vermont part exports yet. A test-only part declares those ids, and only those,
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
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !vtCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !vtCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'VT', holidays: federal, parts: [vtCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'vt-counties-'));
  const templatePath = join(tmp, 'vt.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string | null];

/** The county's offices as [title, office type, seats, placeholder, district key], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officers(county: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} County High Bailiff`, 'county-row-other', 1, false, district],
    [`${county} County Sheriff`, 'sheriff', 1, false, district],
    [`${county} County State's Attorney`, 'district-attorney', 1, false, district],
  ];
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function elected(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'progressive'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 17 V.S.A. §§ 2351 and 2103(15): the window from 400 days before 15 December 2026 to 1,095 days
// after it holds the 2026 and 2028 elections; 2028 takes 2026's three major parties.
const ELECTED_2026 = elected('2026-08-11', '2026-11-03');
const ELECTED_2028 = elected('2028-08-08', '2028-11-07');

describe('Vermont counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'VT' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'VT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual(['sheriff', 'states-attorney', 'high-bailiff']);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      VT_COUNTY_FOUR_YEAR,
      VT_COUNTY_TWO_YEAR,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([VT_COUNTY_PARTISAN]);
    // 32 V.S.A. §§ 1182 and 1183 fix the sheriffs' and State's Attorneys' salaries; the high
    // bailiff has fees only (24 V.S.A. § 332).
    expect(whole.template.county_pay).toBe('mixed');
    expect(vtCountiesPart.countyPay).toBeDefined();
    expect(whole.template.county_sets).toEqual([]);
    // Every county office is elected at large in its own county: no entry is narrowed.
    expect(offices.every((o) => o.applies_to === null && o.district === null)).toBe(true);
  });

  it('county officers per county', () => {
    expect(countyOffices(ADDISON)).toEqual(officers('Addison', '50001'));
    expect(countyOffices(CHITTENDEN)).toEqual(officers('Chittenden', '50007'));
    expect(countyOffices(ESSEX)).toEqual(officers('Essex', '50009'));
  });

  it('elections follow the schedules', () => {
    // Vt. Const. ch. II, § 50: the sheriff and the State's Attorney for four years, elected in 2026
    // (the next, 2030, is past the window); § 43: the high bailiff biennially.
    for (const key of CAPTURED) {
      const county = officesOf(run, key)[0]?.title.split(' County')[0] ?? '';
      const elected2030 = [
        ['2030-08-13', 'primary', 'democratic'],
        ['2030-08-13', 'primary', 'progressive'],
        ['2030-08-13', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ];
      expect(electionDates(key, `${county} County Sheriff`)).toEqual([
        ...ELECTED_2026,
        ...elected2030,
      ]);
      expect(electionDates(key, `${county} County State's Attorney`)).toEqual([
        ...ELECTED_2026,
        ...elected2030,
      ]);
      expect(electionDates(key, `${county} County High Bailiff`)).toEqual([
        ...ELECTED_2026,
        ...ELECTED_2028,
      ]);
    }
  });

  it('party and independent filers have their own deadlines', () => {
    const bailiff = officeByTitle(CHITTENDEN, 'Chittenden County High Bailiff');
    const elections = electionsOf(run, bailiff.slug);
    const closes = (kind: string, date: string) => {
      const election = elections.find(
        (e) =>
          e.kind === kind &&
          e.election_date === date &&
          (kind === 'general' || e.party === 'republican'),
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [t.track, t.closes_on]);
    };
    expect(closes('primary', '2026-08-11')).toEqual([['party_primary', '2026-05-28']]);
    expect(closes('general', '2026-11-03')).toEqual([['independent', '2026-08-06']]);
    // 2028: the fourth Thursday after the first Monday in May, and the Thursday before the
    // primary (17 V.S.A. §§ 2356(a), 2402(d)(1)).
    expect(closes('primary', '2028-08-08')).toEqual([['party_primary', '2028-05-25']]);
    expect(closes('general', '2028-11-07')).toEqual([['independent', '2028-08-03']]);
  });

  it('statutory pay by county', () => {
    // 32 V.S.A. § 1182(a) and § 1183(a), in force from 12 July 2026.
    const pay = (key: string, title: string) => officeByTitle(key, title).pay_annual_cents;
    expect(pay(CHITTENDEN, 'Chittenden County Sheriff')).toBe(12_053_900);
    expect(pay(ADDISON, 'Addison County Sheriff')).toBe(11_390_200);
    expect(pay(CHITTENDEN, "Chittenden County State's Attorney")).toBe(16_107_600);
    expect(pay(ADDISON, "Addison County State's Attorney")).toBe(15_407_100);
    expect(pay(ESSEX, "Essex County State's Attorney")).toBe(11_555_700);
    expect(pay(ESSEX, 'Essex County High Bailiff')).toBeNull();
  });

  it('terms start on the first of February', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const entries = whole.template.government_types.flatMap((t) => t.offices);
    for (const key of ['sheriff', 'states-attorney']) {
      const rule = entries.find((o) => o.key === key)?.term_start;
      expect(
        rule === null || rule === undefined ? null : termStartDate(rule.value, 2026),
        key,
      ).toBe('2027-02-01');
    }
    expect(entries.find((o) => o.key === 'high-bailiff')?.term_start).toBeNull();
  });

  it('every county unit gets an office', () => {
    // The family's share of the full-state check is in the family record (14 county units, 0
    // uncovered); here, every captured county.
    for (const key of CAPTURED) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: each county officer's power is quoted from 24 V.S.A. chapter 5 as the General
// Assembly publishes it, and the terms from chapter II of the Constitution; every expected value is
// written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'vt');
const CHAPTER_5 = 'https://legislature.vermont.gov/statutes/section/24/005/';
const CONSTITUTION =
  'https://legislature.vermont.gov/statutes/constitution-of-the-state-of-vermont/';

type PowerRow = [string, number];

describe('Vermont statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: vtRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's county entry of this family with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return found;
  }

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const slug = found[0].slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  const COUNTIES: readonly [string, string][] = [
    [ADDISON, 'Addison'],
    [CHITTENDEN, 'Chittenden'],
    [ESSEX, 'Essex'],
  ];

  // 24 V.S.A. § 299: the sheriff keeps the peace, at relevance 2 because Vermont's sheriffs keep
  // no jail (commitments go to a State correctional facility, § 296) and police the towns that
  // contract with them (§ 291a); § 361(a): the State's Attorney prosecutes the county's offenses.
  const CASES: [office: string, key: string, powers: PowerRow[], citation: string][] = [
    ['Sheriff', 'sheriff', [['jail-and-patrol', 2]], '24 V.S.A. § 299'],
    ["State's Attorney", 'states-attorney', [['charging-decisions', 3]], '24 V.S.A. § 361(a)'],
  ];

  it('statute powers carry their quotes', () => {
    for (const [office, key, powers, citation] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      expect(
        written.powers.map((p) => p.citation),
        key,
      ).toEqual([citation]);
      for (const [unit, county] of COUNTIES) {
        const title = `${county} County ${office}`;
        const rows = powersOf(unit, title);
        expect(
          rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
          title,
        ).toEqual(written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]));
        for (const row of rows) {
          expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
          expect(row.source_url?.startsWith(CHAPTER_5), `${title} ${row.power_id}`).toBe(true);
        }
      }
    }
    expect(powersOf(CHITTENDEN, 'Chittenden County Sheriff').map((r) => r.quote)).toEqual([
      'A sheriff shall preserve the peace using force only as permitted pursuant to 20 V.S.A. chapter 151.',
    ]);
    expect(mergedEntry('sheriff').powers[0]?.source_url).toBe(`${CHAPTER_5}00299`);
    expect(mergedEntry('states-attorney').powers[0]?.source_url).toBe(`${CHAPTER_5}00361`);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The sheriff's list replaces the type's default: the same power, at the statute's relevance.
    expect([...(defaults.get('sheriff') ?? new Map<string, number>())]).toEqual([
      ['jail-and-patrol', 3],
    ]);
    const sheriff = powersOf(ESSEX, 'Essex County Sheriff');
    expect(sheriff.map((r): PowerRow => [r.power_id, r.relevance])).toEqual([
      ['jail-and-patrol', 2],
    ]);
    // The State's Attorney keeps the default's relevance, now quoted.
    const attorney = powersOf(ADDISON, "Addison County State's Attorney");
    expect(attorney.map((r): PowerRow => [r.power_id, r.relevance])).toEqual([
      ...(defaults.get('district-attorney') ?? new Map<string, number>()),
    ]);
    for (const row of [...sheriff, ...attorney]) {
      expect(row.quote, row.power_id).not.toBeNull();
    }
    // The high bailiff serves the writs the sheriff cannot (§ 332) and acts as sheriff only while
    // the sheriff is confined or the office is vacant (§ 333): no power of the list, and the type
    // has no national default, so no row.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(mergedEntry('high-bailiff').powers).toEqual([]);
    for (const [unit, county] of COUNTIES) {
      expect(powersOf(unit, `${county} County High Bailiff`), county).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // Vt. Const. ch. II, § 50: the sheriff's and the State's Attorney's four-year terms begin on
    // the first day of February after the election.
    const rules: [string, string][] = [
      [
        'sheriff',
        'Sheriffs shall be elected by the voters of their respective districts as established by law. Their term of office shall be four years and shall commence on the first day of February next after their election.',
      ],
      [
        'states-attorney',
        'State’s Attorneys shall be elected by the voters of their respective districts as established by law. Their term of office shall be four years and shall commence on the first day of February next after their election.',
      ],
    ];
    for (const [key, quote] of rules) {
      const start = mergedEntry(key).term_start;
      expect(start, key).toEqual({
        value: { month: 2, day: 1, nth_weekday: null, year_offset: 1 },
        source_url: CONSTITUTION,
        quote,
        citation: 'Vt. Const. ch. II, § 50',
      });
      const rule = start?.value;
      expect(rule === undefined ? null : termStartDate(rule, 2026), key).toBe('2027-02-01');
      expect(rule === undefined ? null : termStartDate(rule, 2030), key).toBe('2031-02-01');
    }
    // The high bailiff: ch. II, § 43 elects the office biennially, and neither the Constitution
    // nor 24 V.S.A. §§ 331 to 333 says when its term begins.
    expect(mergedEntry('high-bailiff').term_start).toBeNull();
  });
});
