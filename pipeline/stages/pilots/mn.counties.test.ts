// Minnesota's counties family (D-950): its fragment checked alone and its offices expanded over
// saved county units with the family's rules part. Every expected value is written by hand from
// the fragment, the saved units and the cited sources, never computed by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { mnCountiesPart } from '@citizenrun/rules/states/mn/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'counties');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

const HENNEPIN = 'census:167358';
const OLMSTED = 'census:167373';
const RAMSEY = 'census:106736';
const TRAVERSE = 'census:128644';

let units: PilotUnits;
let run: PilotRun;
let dir: string;

type RulesPart = Parameters<typeof composeStateRules>[0]['parts'][number];

/** The ids of the sections `fragmentTemplateForTest` stubbed, which the counties part does not export. */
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
  dir = await mkdtemp(join(tmpdir(), 'mn-counties-'));
  const path = join(dir, 'mn.yaml');
  await writeFile(path, text);
  const own = new Set([...mnCountiesPart.schedules, ...mnCountiesPart.trackSets]);
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: composeStateRules({
      state: 'MN',
      // The part moves no date, so it reads no holiday.
      holidays: (year) => ({ state: 'MN', year, holidays: [] }),
      parts: [mnCountiesPart, stubPart(template, own)],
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

function commissioners(name: string, count: number) {
  return Array.from(
    { length: count },
    (_, i) =>
      ['county-commission', `${name} Commissioner, District ${String(i + 1)}`, 1, false] as const,
  );
}

describe('MN counties family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'counties', { officeTypeIds }, { state: 'MN' })).toEqual({
      ok: true,
    });
  });

  it('the fragment names exactly the part ids', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const named = new Set(
      [...text.matchAll(/(?:schedule|track_set): '([a-z0-9_]+)'/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...mnCountiesPart.schedules, ...mnCountiesPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Traverse County: five commissioners (Minn. Stat. 375.01) and the officers of 382.01, but not
    // the coroner, whom each county elects or appoints (390.005, subd. 1).
    expect(summary(TRAVERSE)).toEqual(
      [
        ['district-attorney', 'Traverse County Attorney', 1, false],
        ['county-clerk', 'Traverse County Auditor', 1, false],
        ...commissioners('Traverse County', 5),
        ['county-row-other', 'Traverse County Recorder', 1, false],
        ['sheriff', 'Traverse County Sheriff', 1, false],
        ['county-treasurer', 'Traverse County Treasurer', 1, false],
      ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    );
    // Hennepin and Ramsey Counties: seven commissioners (375.01); the auditor, treasurer and
    // recorder are appointed (383B.025, subd. 1; 383A.20, subd. 2(a)).
    for (const [key, name] of [
      [HENNEPIN, 'Hennepin County'],
      [RAMSEY, 'Ramsey County'],
    ] as const) {
      expect(summary(key)).toEqual(
        [
          ['district-attorney', `${name} Attorney`, 1, false],
          ...commissioners(name, 7),
          ['sheriff', `${name} Sheriff`, 1, false],
        ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
      );
    }
    // Olmsted County: seven commissioners (the county's own page) and the officers of 382.01.
    expect(summary(OLMSTED)).toEqual(
      [
        ['district-attorney', 'Olmsted County Attorney', 1, false],
        ['county-clerk', 'Olmsted County Auditor', 1, false],
        ...commissioners('Olmsted County', 7),
        ['county-row-other', 'Olmsted County Recorder', 1, false],
        ['sheriff', 'Olmsted County Sheriff', 1, false],
        ['county-treasurer', 'Olmsted County Treasurer', 1, false],
      ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    );
    expect(placeholderCount(run, 'county')).toBe(0);
  });

  it('a county board gets one seat per district', () => {
    const board = officesOf(run, TRAVERSE).filter((o) => o.office_type_id === 'county-commission');
    expect(board.map((o) => [o.seats, o.district_key])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [1, `parent_fallback:${TRAVERSE}:district-${String(n)}`]),
    );
  });

  it('county offices are nonpartisan and carry their qualifications', () => {
    const sheriff = office('Traverse County Sheriff');
    expect(sheriff.partisan).toBe(false);
    expect(sheriff.eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '21'],
      ['residency', 'resident of the county for 30 days before the general election'],
      ['other', 'eligible voter'],
      ['other', 'licensed as a peace officer in Minnesota'],
    ]);
    const commissioner = office('Hennepin County Commissioner, District 3');
    expect(commissioner.eligibility?.map((e) => e.kind)).toEqual(['min_age', 'residency', 'other']);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-30 to 2029-12-03. The county officers are elected in 2026 and
    // 2030 (Minn. Stat. 382.01: 1918 and every fourth year); the state primary is the second
    // Tuesday in August and the general the first Tuesday after the first Monday in November.
    expect(dates('Traverse County Sheriff')).toEqual(['2026-08-11 primary', '2026-11-03 general']);
    expect(dates('Hennepin County Attorney')).toEqual(['2026-08-11 primary', '2026-11-03 general']);
    // Each commissioner district's years are its county board's (375.025, subd. 4).
    expect(dates('Traverse County Commissioner, District 1')).toEqual([]);
    expect(dates('Olmsted County Commissioner, District 7')).toEqual([]);
  });

  it('county officers file their affidavit in the state filing period', () => {
    const [primary, general] = electionsOf(run, office('Olmsted County Auditor').slug);
    const affidavit = tracksOf(run, primary?.source_key ?? '');
    expect(affidavit.map((t) => [t.track, t.opens_on, t.closes_on])).toEqual([
      ['nonpartisan', '2026-05-19', '2026-06-02'],
    ]);
    const writeIn = tracksOf(run, general?.source_key ?? '');
    expect(writeIn.map((t) => [t.track, t.closes_on])).toEqual([['write_in', '2026-10-15']]);
  });
});
