// South Dakota's counties fragment, alone (D-950): checked as a fragment and expanded over the
// captured rows of Minnehaha County (46099, population 208,639), Pennington County (46103, West
// River) and Todd County (46121, never organized), with the counties part composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { SD_COUNTY_PARTISAN, sdCountiesPart } from '@citizenrun/rules/states/sd/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'counties');

const MINNEHAHA_COUNTY = 'census:175000'; // population 208,639
const PENNINGTON_COUNTY = 'census:134547'; // population 115,979; Mountain time
const TODD_COUNTY = 'census:211852'; // population 9,172; unorganized

const federal = (year: number) => ({ state: 'SD', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no South Dakota part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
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
      (id) => !sdCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !sdCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'SD', holidays: federal, parts: [sdCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'sd-counties-'));
  const templatePath = join(tmp, 'sd.yaml');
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

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): [string, string, number, boolean][] {
  return officesOf(run, key)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort(byTitle);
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
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 12-2-1 and 12-2-2: the primary of 2 June 2026 and the general of 3 November 2026; those of 6 June
// and 7 November 2028 take the 2026 list of recognized parties. The window from 400 days before 16
// November 2026 to 1,095 days after it holds 2026 and 2028.
const ELECTED_2026 = elected('2026-06-02', '2026-11-03');
const ELECTED_2028 = elected('2028-06-06', '2028-11-07');

function organized(county: string): [string, string, number, boolean][] {
  return [
    [`${county} Auditor`, 'county-clerk', 1, false],
    [`${county} Board of Commissioners`, 'county-commission', 1, true],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} State's Attorney`, 'district-attorney', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ].sort(byTitle) as [string, string, number, boolean][];
}

describe('South Dakota counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'SD' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'SD',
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
    expect(offices.map((o) => o.key)).toEqual([
      'county-commissioners',
      'sheriff',
      'county-auditor',
      'register-of-deeds',
      'county-treasurer',
      'states-attorney',
      'coroner',
    ]);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([SD_COUNTY_PARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([SD_COUNTY_PARTISAN]);
    expect(sdCountiesPart.schedules).toEqual([SD_COUNTY_PARTISAN]);
    expect(sdCountiesPart.trackSets).toEqual([SD_COUNTY_PARTISAN]);
    // The county boards set every county officer's salary above the statutes' floors (7-7-3,
    // 7-7-9.1, 7-7-12, 7-12-15, 7-14-8), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(sdCountiesPart.countyPay).toBeUndefined();
    // The commission's size is each county's (7-8-1: three to seven), so its entry is the
    // placeholder of PIPE-expand step 2.
    expect(offices[0]?.placeholder).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    expect(countyOffices(MINNEHAHA_COUNTY)).toEqual(organized('Minnehaha County'));
    expect(countyOffices(PENNINGTON_COUNTY)).toEqual(organized('Pennington County'));
    // Todd County has never been organized: 7-7-1.1 and 7-8-1 elect officers in each organized
    // county, so no entry applies and the unit takes PIPE-expand step 3's placeholder, the county
    // kind's placeholder type.
    expect(countyOffices(TODD_COUNTY)).toEqual([['Todd County', 'county-commission', 1, true]]);
  });

  it('county officers are elected in their dated years', () => {
    // 7-7-1.1: the sheriff, auditor and register of deeds from 1974, the treasurer, state's
    // attorney and coroner from 1976, each fourth year after.
    for (const office of ['Sheriff', 'Auditor', 'Register of Deeds']) {
      const title = `Minnehaha County ${office}`;
      expect(electionDates(MINNEHAHA_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    for (const office of ['Treasurer', "State's Attorney", 'Coroner']) {
      const title = `Pennington County ${office}`;
      expect(electionDates(PENNINGTON_COUNTY, title), title).toEqual(ELECTED_2028);
    }
  });

  it("the commission's placeholder is elected every even year", () => {
    // 7-8-1: even-numbered districts in presidential years, odd and unnumbered in gubernatorial
    // years, so some seats of every board are up at each general election.
    expect(electionDates(MINNEHAHA_COUNTY, 'Minnehaha County Board of Commissioners')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
  });

  it('a party filer petitions by the last Tuesday of March; an independent by that of April', () => {
    const sheriff = officeByTitle(MINNEHAHA_COUNTY, 'Minnehaha County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', null, '2026-03-31']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-04-28'],
    ]);
  });

  it('no write-in track', () => {
    // A name written on a ballot is not counted (12-20-21.2).
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          const kinds = tracksOf(run, election.source_key).map((t) => t.track);
          expect(kinds, office.title).not.toContain('write_in');
        }
      }
    }
  });

  it('county pay is left to the county board', () => {
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY, TODD_COUNTY]) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('elections follow the schedules', () => {
    for (const key of [MINNEHAHA_COUNTY, PENNINGTON_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(['2026-06-02', '2026-11-03', '2028-06-06', '2028-11-07'], office.title).toContain(
            election.election_date,
          );
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
    expect(officesOf(run, TODD_COUNTY).flatMap((o) => electionsOf(run, o.slug))).toEqual([]);
  });
});
