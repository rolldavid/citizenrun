// California's counties family (D-950): its fragment checked alone, its moved entries against the
// single file, and its offices expanded over saved county units with the state's module composed
// with the family's part. Every expected value is written by hand from the fragment, the saved
// units and the cited sources, never computed by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { caCountiesPart } from '@citizenrun/rules/states/ca/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'counties.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'counties');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const COLUSA = 'census:100617';
const LOS_ANGELES = 'census:123085';

/** The keys of the offices this family added; every other office of the fragment was moved. */
const ADDED = ['los-angeles-county-executive', 'county-retirement-board-member-trustees'];

/**
 * Moved entries this family completed or corrected, with the fields changed: each officer's
 * eligibility from the Government Code (§§ 24001, 24002, 24004.3, 25041, 26945, 27000.7), appended
 * after the moved items, and the officers the Los Angeles County Charter makes appointive
 * (art. IV, § 14; Cal. Const. art. XI, § 4(c)), no longer given to that county.
 */
const CHANGED: Readonly<Record<string, readonly (keyof OfficeEntry)[]>> = {
  'board-of-supervisors': ['eligibility'],
  'county-sheriff': ['eligibility'],
  'county-district-attorney': ['eligibility'],
  'county-assessor': ['eligibility'],
  'county-clerk': ['applies_to', 'eligibility'],
  'county-auditor': ['applies_to', 'eligibility'],
  'county-treasurer': ['applies_to', 'eligibility'],
  'county-tax-collector': ['applies_to', 'eligibility'],
  'county-recorder': ['applies_to', 'eligibility'],
  'county-public-administrator': ['applies_to', 'eligibility'],
  'county-coroner': ['applies_to', 'eligibility'],
};

let units: PilotUnits;
let run: PilotRun;
let dir: string;

type RulesPart = Parameters<typeof composeStateRules>[0]['parts'][number];

/** The ids of the sections `fragmentTemplateForTest` stubbed that no California module exports. */
function stubPart(template: StateTemplate, own: ReadonlySet<string>): RulesPart {
  const ids = (pick: (entry: { schedule: string; track_set: string }) => string) =>
    [
      ...template.legislature,
      template.federal.us_house,
      template.federal.us_senate,
      ...template.party_committee.offices,
      ...template.government_types.flatMap((type) => type.offices),
    ]
      .map(pick)
      .filter((id, i, all) => !own.has(id) && all.indexOf(id) === i);
  return {
    family: 'stubbed sections',
    schedules: ids((e) => e.schedule),
    trackSets: ids((e) => e.track_set),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ca-counties-'));
  const path = join(dir, 'ca.yaml');
  await writeFile(path, text);
  const own = new Set([...caRules.schedules, ...caRules.trackSets, ...caCountiesPart.schedules]);
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: composeStateRules({
      state: 'CA',
      holidays: (year) => caRules.holidays(year),
      base: caBaseRules,
      parts: [caCountiesPart, stubPart(template, own)],
    }),
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function summary(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function office(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map((e) => `${e.election_date} ${e.kind}`);
}

async function countyEntries(path: string): Promise<readonly OfficeEntry[]> {
  const parsed = parseYaml(await readFile(path, 'utf8'), path) as StateTemplate;
  return parsed.government_types.find((type) => type.key === 'county')?.offices ?? [];
}

describe('CA counties family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'counties', { officeTypeIds }, { state: 'CA' })).toEqual({
      ok: true,
    });
  });

  it('the moved entries are unchanged', async () => {
    const single = await countyEntries(SINGLE_FILE);
    const fragment = await countyEntries(FRAGMENT);
    // The superior court judge on the county type is the courts family's extension entry.
    expect(single.filter((e) => e.office_type === 'trial-judge').map((e) => e.key)).toEqual([
      'superior-court-judge',
    ]);
    const moved = single.filter((e) => e.office_type !== 'trial-judge');
    expect(fragment.map((e) => e.key)).toEqual([...moved.map((e) => e.key), ...ADDED]);
    for (const entry of moved) {
      const copy = fragment.find((e) => e.key === entry.key);
      const changed = CHANGED[entry.key] ?? [];
      const keep = (e: OfficeEntry | undefined) =>
        Object.fromEntries(
          Object.entries(e ?? {}).filter(
            ([field]) => !changed.includes(field as keyof OfficeEntry),
          ),
        );
      expect(keep(copy), entry.key).toEqual(keep(entry));
      // No moved value is lost: the moved eligibility items come first, and only an entry that
      // applied to every county is narrowed.
      if (changed.includes('eligibility')) {
        expect(copy?.eligibility.slice(0, entry.eligibility.length), entry.key).toEqual(
          entry.eligibility,
        );
        expect(copy?.eligibility.length ?? 0, entry.key).toBeGreaterThan(entry.eligibility.length);
      }
      if (changed.includes('applies_to')) {
        expect(entry.applies_to, entry.key).toBeNull();
        expect(copy?.applies_to?.name_pattern, entry.key).toBe('^(?!Los Angeles County$)');
      }
    }
    const singleTemplate = parseYaml(
      await readFile(SINGLE_FILE, 'utf8'),
      'ca.yaml',
    ) as StateTemplate;
    const fragmentTemplate = parseYaml(await readFile(FRAGMENT, 'utf8'), 'counties.yaml') as Record<
      string,
      unknown
    >;
    expect(fragmentTemplate['county_pay']).toBe(singleTemplate.county_pay);
    const county = singleTemplate.government_types.find((type) => type.key === 'county');
    const fragmentCounty = (
      fragmentTemplate['government_types'] as StateTemplate['government_types']
    )[0];
    expect({ ...fragmentCounty, offices: [] }).toEqual({ ...county, offices: [] });
  });

  it('each saved unit expands to its offices', () => {
    // Colusa County: the general-law officers of Gov. Code § 24009(a) and Cal. Const. art. XI,
    // § 1(b), five supervisors by district (§§ 25000, 25040); no county retirement system.
    expect(summary(COLUSA)).toEqual([
      ['county-assessor', 'Colusa County Assessor', 1, false],
      ['county-row-other', 'Colusa County Auditor', 1, false],
      ['county-clerk', 'Colusa County Clerk', 1, false],
      ['county-row-other', 'Colusa County Coroner', 1, false],
      ['district-attorney', 'Colusa County District Attorney', 1, false],
      ['county-row-other', 'Colusa County Public Administrator', 1, false],
      ['county-row-other', 'Colusa County Recorder', 1, false],
      ['sheriff', 'Colusa County Sheriff', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 1', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 2', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 3', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 4', 1, false],
      ['county-commission', 'Colusa County Supervisor, District 5', 1, false],
      ['county-row-other', 'Colusa County Tax Collector', 1, false],
      ['county-treasurer', 'Colusa County Treasurer', 1, false],
    ]);
    // Los Angeles County: its charter's elective officers (art. IV, § 12) and County Executive
    // (art. III-B, § 11.2), five supervisors, and the member-elected trustees of its 1937 Act
    // retirement system, a placeholder (the seat count follows the section its board adopted).
    expect(summary(LOS_ANGELES)).toEqual([
      ['county-assessor', 'Los Angeles County Assessor', 1, false],
      ['pension-board', 'Los Angeles County Board of Retirement, member-elected trustees', 1, true],
      ['district-attorney', 'Los Angeles County District Attorney', 1, false],
      ['county-executive', 'Los Angeles County Executive', 1, false],
      ['sheriff', 'Los Angeles County Sheriff', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 1', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 2', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 3', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 4', 1, false],
      ['county-commission', 'Los Angeles County Supervisor, District 5', 1, false],
    ]);
  });

  it('a by-district county board gets one seat per district', () => {
    const supervisors = officesOf(run, COLUSA).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(supervisors.map((o) => [o.seats, o.district_key])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [1, `parent_fallback:${COLUSA}:district-${String(n)}`]),
    );
  });

  it('county officers carry the registered-voter rule', () => {
    const assessor = office('Colusa County Assessor');
    expect(assessor.eligibility?.map((e) => [e.kind, e.value, e.source_url])).toEqual([
      [
        'registered_voter',
        'registered voter of the county when nomination papers are issued',
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=24001',
      ],
    ]);
    const sheriff = office('Colusa County Sheriff');
    expect(sheriff.eligibility?.map((e) => e.kind)).toEqual(['registered_voter', 'other']);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. County officers at the gubernatorial
    // primary (Elections Code § 1300(b)); the sheriff and district attorney at the presidential
    // primary from 2028 (§ 1300(a), (d)); the County Executive at the 2028 presidential primary
    // (§ 8140) and general (Charter art. III-B, § 11.2).
    expect(dates('Colusa County Assessor')).toEqual(['2026-06-02 primary', '2026-11-03 general']);
    expect(dates('Los Angeles County Sheriff')).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    expect(dates('Los Angeles County Executive')).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    // The supervisors' years differ by county and the trustees' elections are the system's.
    expect(dates('Colusa County Supervisor, District 1')).toEqual([]);
    expect(dates('Los Angeles County Board of Retirement, member-elected trustees')).toEqual([]);
  });

  it('the County Executive files in the local nonpartisan window', () => {
    const primary = electionsOf(run, office('Los Angeles County Executive').slug).find(
      (e) => e.kind === 'primary',
    );
    expect(tracksOf(run, primary?.source_key ?? '').map((t) => t.track)).toEqual([
      'nonpartisan',
      'write_in',
    ]);
  });
});
