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
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
    // Contested seats run at the general primary and election; a judge seeking retention files
    // the declaration of Ill. Const. art. VI, sec. 12(d).
    expect(new Set(entries.map((e) => `${e.schedule}/${e.track_set}`))).toEqual(
      new Set(['il_general/il_judicial', 'il_judicial_retention/il_court_retention']),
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

// The statute pass over the merged template (data/templates/il), expanded over the wave's capture
// (DeKalb and Kankakee) and over Monroe County (17133), one of the four counties of the 24th
// circuit's resident judgeships, saved for this pass.
describe('Illinois statute pass, court', () => {
  const STATUTE_FIXTURE = join(
    repoRoot(),
    'pipeline',
    'stages',
    'pilots',
    '__fixtures__',
    'il',
    'statute',
    'courts',
  );
  const CON6 = 'https://ilga.gov/commission/lrb/con6.htm';
  const PRETRIAL = 'https://ilga.gov/Documents/legislation/ilcs/documents/072500050K110-2.htm';
  const EVICTION = 'https://ilga.gov/Documents/legislation/ilcs/documents/073500050K9-106.htm';

  let merged: StateTemplate;
  let wave: PilotRun;
  let monroe: PilotRun;
  let mergedDir: string;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'il'));
    merged = StateTemplateSchema.parse(parseYaml(text, 'il.yaml'));
    mergedDir = await mkdtemp(join(tmpdir(), 'il-courts-statute-'));
    const templatePath = join(mergedDir, 'il.yaml');
    await writeFile(templatePath, text);
    wave = await runPilotExpansion({
      templatePath,
      rules: ilRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    monroe = await runPilotExpansion({
      templatePath,
      rules: ilRules,
      units: await loadPilotUnits(STATUTE_FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  afterAll(async () => {
    await rm(mergedDir, { recursive: true, force: true });
  });

  function entry(key: string): OfficeEntry {
    const all = [...merged.statewide, ...merged.government_types.flatMap((t) => t.offices)];
    const found = all.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function courtsOf(r: PilotRun) {
    return r.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id));
  }

  it('statute powers carry their quotes', () => {
    // Every trial-judge entry carries the pretrial-release and eviction sections in place of the
    // national defaults; the appellate entries keep none (no power id names appellate review).
    for (const key of [
      'cook-circuit-judge',
      'circuit-23-judge-retention',
      'circuit-24-resident-judge',
    ]) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.citation, p.source_url]),
        key,
      ).toEqual([
        ['bail-and-sentencing', 3, '725 ILCS 5/110-2(e)', PRETRIAL],
        ['housing-court', 2, '735 ILCS 5/9-106(a)', EVICTION],
      ]);
    }
    for (const e of merged.statewide.filter((s) => s.office_type === 'state-appellate-judge')) {
      expect(
        e.powers.map((p) => [p.power, p.relevance]),
        e.key,
      ).toEqual([['bail-and-sentencing', 2]]);
    }
    // The expansion writes the entry's rows with its quote and source on the 23rd circuit judges.
    const judge = courtsOf(wave).find((o) => o.office_type_id === 'trial-judge');
    expect(judge?.district_key).toBe('county_union:IL:il-circuit-23');
    const rows = wave.expand.officePowers.filter((p) => p.office_key === judge?.slug);
    expect(rows.map((p) => [p.power_id, p.relevance, p.quote, p.source_url])).toEqual(
      entry('circuit-23-judge-retention').powers.map((p) => [
        p.power,
        p.relevance,
        p.quote,
        p.source_url,
      ]),
    );
  });

  it('trial courts sit on their county unions', () => {
    // DeKalb (17037) lies in the 23rd circuit of 705 ILCS 35/1, whose judges stand for retention
    // in the circuit (Ill. Const. art. VI, sec. 12(d)).
    expect(merged.county_sets.find((s) => s.id === 'il-circuit-23')?.counties).toEqual([
      '17037',
      '17093',
    ]);
    const judges = courtsOf(wave).filter((o) => o.office_type_id === 'trial-judge');
    expect(judges.map((o) => [o.title, o.seats, o.term_years, o.partisan, o.district_key])).toEqual(
      [
        [
          'Judge of the Circuit Court, Twenty-third Circuit (retention)',
          7,
          6,
          false,
          'county_union:IL:il-circuit-23',
        ],
      ],
    );
    expect(
      wave.expand.districts.find((d) => d.source_key === 'county_union:IL:il-circuit-23'),
    ).toBeDefined();
  });

  it('courts of one county are county offices', () => {
    // 705 ILCS 35/2f-12(d): one resident judgeship elected from Monroe County in the 24th circuit.
    const judges = courtsOf(monroe).filter((o) => o.office_type_id === 'trial-judge');
    expect(
      judges.map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan]),
    ).toEqual([
      ['Monroe County Resident Circuit Judge, Twenty-fourth Circuit', 'trial-judge', 1, 6, true],
    ]);
    const county = monroe.expand.offices.find(
      (o) => o.office_type_id === 'sheriff' && o.jurisdiction_key === judges[0]?.jurisdiction_key,
    );
    // The judge sits on the county's own district, as the county's sheriff does.
    expect(county).toBeDefined();
    expect(judges[0]?.district_key).toBe(county?.district_key);
    // No resident judgeship of the 24th circuit lies in the wave's two counties.
    expect(courtOffices(DEKALB_COUNTY)).toEqual([]);
    expect(courtOffices(KANKAKEE_COUNTY)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // A retained judge's new term begins the first Monday in December after the election
    // (Ill. Const. art. VI, sec. 12(d); 10 ILCS 5/7A-1).
    const retention = merged.statewide.filter((e) => e.key.endsWith('-retention'));
    expect(retention.map((e) => e.key)).toEqual([
      'supreme-court-district-1-retention',
      'supreme-court-district-2-retention',
      'supreme-court-district-3-retention',
      'supreme-court-district-4-retention',
      'supreme-court-district-5-retention',
      'appellate-court-district-1-retention',
      'appellate-court-district-2-retention',
      'appellate-court-district-3-retention',
      'appellate-court-district-4-retention',
      'appellate-court-district-5-retention',
      'circuit-23-judge-retention',
    ]);
    for (const e of retention) {
      expect(e.term_start?.value, e.key).toEqual({
        month: 12,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 0,
      });
      expect(e.term_start?.source_url, e.key).toBe(CON6);
      expect(e.term_start?.citation, e.key).toBe('Ill. Const. art. VI, sec. 12(d)');
      // The yes share that retains a judge: three fifths of those voting on the question.
      expect(e.retention?.threshold_pct.value, e.key).toBe(60);
      expect(e.retention?.comparison, e.key).toBe('at_least');
      expect(e.track_set, e.key).toBe('il_court_retention');
    }
    const rule = entry('circuit-23-judge-retention').term_start?.value;
    expect(rule).toBeDefined();
    if (rule !== undefined) {
      // Retained at the general of 3 November 2026: the term begins Monday, 7 December 2026.
      expect(termStartDate(rule, 2026)).toBe('2026-12-07');
      expect(termStartDate(rule, 2028)).toBe('2028-12-04');
    }
    // The template output carries the same rule.
    const out = wave.template.template.statewide.find(
      (e) => e.key === 'circuit-23-judge-retention',
    );
    expect(out?.term_start?.value).toEqual(rule);
    // Circuit 24 resident judges start on the first Monday in December following the election;
    // Cook Circuit and Supreme Court District 1 remain null here.
    expect(entry('circuit-24-resident-judge').term_start?.value).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    });
    for (const key of ['cook-circuit-judge', 'supreme-court-district-1']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });

  it('a retention question has no contest without an anchored year', () => {
    // No source anchors a judge's retention year, so no contest is written (D-923); the rules
    // part of the question is the rules module's test.
    expect(courtsOf(wave).length).toBeGreaterThan(0);
    for (const office of courtsOf(wave)) {
      expect(electionsOf(wave, office.slug), office.title).toEqual([]);
    }
  });
});
