// Illinois's courts fragment (data/templates/il/courts.yaml) checked alone and expanded in process
// over the captured rows of DeKalb County (17037) and Kankakee County (17091) with the state's own
// rules module (D-950, D-951). Every expected value below is written by hand from the fragment, the
// capture's listing rows and the Illinois rules module.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateRules } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'il', 'courts.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'single-file',
  'zz-il.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il', 'courts');

const STATE_KEY = 'state:IL';
const DEKALB_COUNTY = 'census:124840';
const KANKAKEE_COUNTY = 'census:162142';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let dir: string;
let fragment: FragmentTemplate;
let run: PilotRun;

/**
 * ilRules with the ids of the sections fragmentTemplateForTest stubs from the fixture template
 * (`il_state_general` and the like), which give no contest and no track, so the stubbed sections
 * validate; every id of the fragment itself is answered by ilRules.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'il-courts-'));
  const templatePath = join(dir, 'il.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(ilRules, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The single file's entries of this family, by key: office entries of a court type and county sets. */
function courtEntriesOf(template: StateTemplate): Map<string, unknown> {
  const offices: OfficeEntry[] = [
    ...template.statewide,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
  ];
  const out = new Map<string, unknown>();
  for (const entry of offices) {
    if (COURT_TYPES.has(entry.office_type)) {
      out.set(`office:${entry.key}`, entry);
    }
  }
  for (const set of template.county_sets) {
    out.set(`county_set:${set.id}`, set);
  }
  return out;
}

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

describe('Illinois courts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'courts', reference, { state: 'IL' })).toEqual({ ok: true });
  });

  it('the moved entries are unchanged', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il.yaml'),
    );
    const moved = courtEntriesOf(single);
    const own = courtEntriesOf(fragment.template);
    for (const [key, entry] of moved) {
      expect(own.get(key), key).toEqual(entry);
    }
    // The single file writes no court office and no county set, so nothing was copied: every
    // entry of the fragment is new.
    expect([...moved.keys()]).toEqual([]);
  });

  it('every schedule and track set of the fragment is exported by the module', async () => {
    const parsed = parseYaml(await readFile(FRAGMENT, 'utf8'), 'courts.yaml') as {
      statewide: OfficeEntry[];
      government_types: { offices: OfficeEntry[] }[];
    };
    const entries = [...parsed.statewide, ...parsed.government_types.flatMap((t) => t.offices)];
    for (const entry of entries) {
      expect(ilRules.schedules, entry.key).toContain(entry.schedule);
      expect(ilRules.trackSets, entry.key).toContain(entry.track_set);
    }
    // Contested seats run at the general primary and election; retention has no filing.
    expect(new Set(entries.map((e) => `${e.schedule}/${e.track_set}`))).toEqual(
      new Set(['il_general/il_judicial', 'il_judicial_retention/il_no_filing']),
    );
  });

  it('the judicial districts divide every county once', () => {
    // 705 ILCS 23/10 to 23/30: Cook; 5 counties; 7 counties; 41 counties; 48 counties.
    const districts = fragment.template.county_sets.filter((s) =>
      s.id.startsWith('il-judicial-district-'),
    );
    expect(districts.map((s) => [s.id, s.counties.length])).toEqual([
      ['il-judicial-district-1', 1],
      ['il-judicial-district-2', 5],
      ['il-judicial-district-3', 7],
      ['il-judicial-district-4', 41],
      ['il-judicial-district-5', 48],
    ]);
    const all = districts.flatMap((s) => s.counties);
    expect(new Set(all).size).toBe(102);
    expect(all.filter((g) => g === '17037' || g === '17091').sort()).toEqual(['17037', '17091']);
    expect(districts.find((s) => s.counties.includes('17037'))?.id).toBe('il-judicial-district-2');
    expect(districts.find((s) => s.counties.includes('17091'))?.id).toBe('il-judicial-district-3');
  });

  it('each saved unit expands to its offices', () => {
    // DeKalb lies in the Second Judicial District and the 23rd circuit, Kankakee in the Third
    // District; the capture holds no Cook, Fourth or Fifth District county, so their entries are
    // narrowed away with their county sets.
    const rows = courtOffices(STATE_KEY)
      .map((o) => [o.title, o.office_type_id, o.seats, o.district_key] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    expect(rows).toEqual([
      [
        'Illinois Appellate Court Justice, Second District',
        'state-appellate-judge',
        6,
        'county_union:IL:il-judicial-district-2',
      ],
      [
        'Illinois Appellate Court Justice, Second District (retention)',
        'state-appellate-judge',
        6,
        'county_union:IL:il-judicial-district-2',
      ],
      [
        'Illinois Appellate Court Justice, Third District',
        'state-appellate-judge',
        6,
        'county_union:IL:il-judicial-district-3',
      ],
      [
        'Illinois Appellate Court Justice, Third District (retention)',
        'state-appellate-judge',
        6,
        'county_union:IL:il-judicial-district-3',
      ],
      [
        'Illinois Supreme Court Justice, Second District',
        'state-appellate-judge',
        1,
        'county_union:IL:il-judicial-district-2',
      ],
      [
        'Illinois Supreme Court Justice, Second District (retention)',
        'state-appellate-judge',
        1,
        'county_union:IL:il-judicial-district-2',
      ],
      [
        'Illinois Supreme Court Justice, Third District',
        'state-appellate-judge',
        1,
        'county_union:IL:il-judicial-district-3',
      ],
      [
        'Illinois Supreme Court Justice, Third District (retention)',
        'state-appellate-judge',
        1,
        'county_union:IL:il-judicial-district-3',
      ],
      [
        'Judge of the Circuit Court, Twenty-third Circuit (retention)',
        'trial-judge',
        7,
        'county_union:IL:il-circuit-23',
      ],
    ]);
  });

  it('circuit judges sit on their county union', () => {
    const union = run.expand.districts.find(
      (d) => d.source_key === 'county_union:IL:il-circuit-23',
    );
    expect(union).toBeDefined();
    const judges = courtOffices(STATE_KEY).filter((o) => o.office_type_id === 'trial-judge');
    expect(judges.map((o) => o.district_key)).toEqual(['county_union:IL:il-circuit-23']);
  });

  it('the 24th circuit resident judges stay in their counties', () => {
    // Monroe, Randolph, Perry and Washington only (705 ILCS 35/2f-12(d)): neither captured county.
    expect(courtOffices(DEKALB_COUNTY)).toEqual([]);
    expect(courtOffices(KANKAKEE_COUNTY)).toEqual([]);
  });

  it('judgeships have no election year the sources give', () => {
    // A 10- or 6-year term on an every-even-year schedule, with no stagger and no key table: the
    // seat's year follows its last vacancy or retention, so no contest is written (D-923).
    for (const office of courtOffices(STATE_KEY)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('retention entries are nonpartisan and contested entries partisan', () => {
    for (const office of courtOffices(STATE_KEY)) {
      expect(office.partisan, office.title).toBe(!office.title.endsWith('(retention)'));
    }
  });
});
