// Rhode Island's courts fragment, alone (D-950): checked as a fragment and expanded with the courts
// part on Rhode Island's holidays over the captured rows of Newport County (44005), which hold
// Tiverton, the one town whose voters elect a judge of probate (R.I. Gen. Laws § 8-9-4), and its
// neighbours, whose councils choose theirs. Every expected value is written by hand from
// data/templates/ri/courts.yaml, R.I. Gen. Laws §§ 17-14-1, 17-15-1 and 17-18-5 and the capture's
// rows; only this family's offices are asserted. The full-state case reads every city and town unit
// of stage 1, saved compact. The statute pass block runs the merged folder with the registered
// module over the same rows.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import {
  RI_COURT_PROBATE,
  RI_COURT_PROBATE_TRACKS,
  riCourtsPart,
} from '@citizenrun/rules/states/ri/courts';
import { riHolidays } from '@citizenrun/rules/states/ri/holidays';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri', 'courts');
/** The towns' full entries are the municipal fragment's `town`. */
const STUB_KINDS = { town: 'township' } as const;
const COURT_TYPES = FAMILY_OFFICE_TYPES.courts;

const TIVERTON = 'census:134388';
const LITTLE_COMPTON = 'census:183882';
const PORTSMOUTH = 'census:209435';
const NEWPORT = 'census:174832';
const STATE_KEY = 'state:RI';
const TITLE = 'Judge of probate, Tiverton town';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      riCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      riCourtsPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: STUB_KINDS });
  // The family runs on the statewide family's Rhode Island holidays (§ 25-1-1).
  rules = composeStateRules({
    state: 'RI',
    holidays: riHolidays,
    parts: [riCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ri-courts-'));
  const templatePath = join(scratch, 'ri.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

/** The fragment's court entries of the government type `key`. */
function typeEntries(key: string): readonly OfficeEntry[] {
  return only(fragment.template.government_types.filter((t) => t.key === key)).offices.filter((e) =>
    COURT_TYPES.includes(e.office_type),
  );
}

type Row = [string, number, boolean, string | null, number | null];

/** A unit's court offices as [title, seats, placeholder, district, term], by title. */
function view(key: string): Row[] {
  return officesOf(run, key)
    .filter((o) => COURT_TYPES.includes(o.office_type_id))
    .map((o): Row => [o.title, o.seats, o.placeholder, o.district_key, o.term_years])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function judge() {
  return only(officesOf(run, TIVERTON).filter((o) => o.title === TITLE));
}

describe('Rhode Island courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'RI' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'RI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // No county government type (Rhode Island has none) and no statewide court entry: only the
    // towns' type is stubbed for the extension entry.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'county_sets',
        'eligibility_common',
        'federal',
        'government_types:town',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
        'statewide',
      ].sort(),
    );
    expect(text).not.toMatch(/kind: '?county'?/);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = typeEntries('town');
    expect(entries.map((e) => e.key)).toEqual(['tiverton-probate-judge']);
    expect([...new Set(entries.map((e) => e.schedule))]).toEqual([RI_COURT_PROBATE]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([RI_COURT_PROBATE_TRACKS]);
    expect(riCourtsPart.schedules).toEqual([RI_COURT_PROBATE]);
    expect(riCourtsPart.trackSets).toEqual([RI_COURT_PROBATE_TRACKS]);
    // No appellate court, trial court district or justice of the peace is elected: no statewide
    // entry, no court county set, no retention.
    expect(fragment.template.statewide.filter((e) => COURT_TYPES.includes(e.office_type))).toEqual(
      [],
    );
    expect(fragment.template.county_sets.filter((s) => s.id.startsWith('court-'))).toEqual([]);
    expect(entries.every((e) => e.retention === null)).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // § 8-9-4 and Tiverton Home Rule Charter § 804(a): Tiverton elects one judge of probate for a
    // two-year term, on the town's own district.
    expect(view(TIVERTON)).toEqual([[TITLE, 1, false, 'tiger:cousub:4400570880', 2]]);
    expect(judge().office_type_id).toBe('trial-judge');
    // The other towns' and Newport's councils choose their judges: no court office.
    expect(view(LITTLE_COMPTON)).toEqual([]);
    expect(view(PORTSMOUTH)).toEqual([]);
    expect(view(NEWPORT)).toEqual([]);
    expect(view(STATE_KEY)).toEqual([]);
  });

  it('elections follow the schedule', () => {
    // The window from 400 days before 15 December 2026 to 1,095 days after it holds the 2026 and
    // 2028 elections: the primaries of both major parties on the eighth Tuesday before the general
    // election (Wednesday 9 September 2026, the eighth Tuesday being the day after Labor Day) and
    // the November election (§§ 17-15-1, 17-18-5).
    expect(electionsOf(run, judge().slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2026-09-09', 'primary', 'democratic'],
      ['2026-09-09', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-09-12', 'primary', 'democratic'],
      ['2028-09-12', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('filers have their own deadlines', () => {
    const tracks = (date: string, kind: string, party: string | null) => {
      const election = only(
        electionsOf(run, judge().slug).filter(
          (e) => e.election_date === date && e.kind === kind && e.party === party,
        ),
      );
      return tracksOf(run, election.source_key).map((t) => [t.track, t.opens_on, t.closes_on]);
    };
    // § 17-14-1: the last Monday, Tuesday and Wednesday in June, 22 to 24 June 2026.
    expect(tracks('2026-09-09', 'primary', 'democratic')).toEqual([
      ['party_primary', '2026-06-22', '2026-06-24'],
    ]);
    expect(tracks('2026-11-03', 'general', null)).toEqual([
      ['independent', '2026-06-22', '2026-06-24'],
    ]);
    // 2028: the last Wednesday in June is 28 June.
    expect(tracks('2028-11-07', 'general', null)).toEqual([
      ['independent', '2028-06-26', '2028-06-28'],
    ]);
  });

  it("the family's share of the full-state check: the entry names one town", async () => {
    type Unit = { key: string; kind: string; name: string; POPULATION: number | null };
    const text = await readFile(join(FIXTURE, 'units.ndjson'), 'utf8');
    const units = text
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Unit);
    // Stage 1's thirty-nine cities and towns.
    expect(units).toHaveLength(39);
    expect(units.filter((u) => u.kind === 'township')).toHaveLength(31);
    // The entry is an extension of the towns' type that applies to Tiverton alone; every other
    // unit's governing body is the municipal family's, so this fragment leaves no unit uncovered.
    const entries = typeEntries('town');
    const matched = entries.flatMap((entry, i) =>
      units.filter(
        (u) =>
          u.kind === 'township' && appliesTo(entry, `offices.${String(i)}`, u.name, u.POPULATION),
      ),
    );
    expect(matched.map((u) => [u.key, u.name])).toEqual([[TIVERTON, 'Tiverton town']]);
  });
});

// The statute pass (D-941, D-942) on the merged folder (every family's fragment) with the
// registered module, over the same captured rows. The voters elect no justice or judge of a state
// court and none stands for retention (R.I. Const. art. X, § 4; § 8-16.1-7), so the rules module is
// unchanged and the retention cases have no subject; Tiverton's judge of probate (§ 8-9-4) is the
// one court office. Every expected value is written by hand from data/templates/ri/courts.yaml and
// §§ 8-9-4 and 8-9-9.
describe('Rhode Island statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ri');
  let folder: StateTemplate;
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(FOLDER), {
      state: 'RI',
      officeTypeIds,
      powerIds,
      rules: riRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    folder = result.template;
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: riRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's court entries, in every section that can hold one. */
  function mergedCourts(): readonly OfficeEntry[] {
    return [
      ...folder.statewide,
      ...folder.government_types.flatMap((t) => t.offices),
      ...folder.special_districts.flatMap((b) => b.offices),
    ].filter((e) => COURT_TYPES.includes(e.office_type));
  }

  function mergedJudge() {
    return only(officesOf(merged, TIVERTON).filter((o) => o.title === TITLE));
  }

  function mergedView(key: string): Row[] {
    return officesOf(merged, key)
      .filter((o) => COURT_TYPES.includes(o.office_type_id))
      .map((o): Row => [o.title, o.seats, o.placeholder, o.district_key, o.term_years]);
  }

  it('no court sits on a county union', () => {
    // No court's judges are elected by a group of towns: no court county set, no statewide court
    // entry and no court office on a union district.
    expect(folder.county_sets.filter((s) => s.id.startsWith('court-'))).toEqual([]);
    expect(folder.statewide.filter((e) => COURT_TYPES.includes(e.office_type))).toEqual([]);
    expect(
      merged.expand.offices.filter(
        (o) => COURT_TYPES.includes(o.office_type_id) && o.district_key.startsWith('county_union:'),
      ),
    ).toEqual([]);
  });

  it('courts of one county are county offices', () => {
    // Rhode Island has no county government, so no court is a county office. The court of the one
    // town whose voters elect its judge (§ 8-9-4) is an office of that town's own unit, on its
    // district, with one seat; its neighbours' councils choose theirs.
    expect(folder.government_types.filter((t) => t.kind === 'county')).toEqual([]);
    expect(mergedCourts().map((e) => e.key)).toEqual(['tiverton-probate-judge']);
    expect(mergedView(TIVERTON)).toEqual([[TITLE, 1, false, 'tiger:cousub:4400570880', 2]]);
    expect(mergedJudge().office_type_id).toBe('trial-judge');
    expect(mergedView(LITTLE_COMPTON)).toEqual([]);
    expect(mergedView(PORTSMOUTH)).toEqual([]);
    expect(mergedView(NEWPORT)).toEqual([]);
    expect(mergedView(STATE_KEY)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Tiverton Home Rule Charter § 804(a) sets a two-year term at the general election; § 8-9-4
    // fixes no calendar day when the term starts, so term_start stays null.
    const entry = only(mergedCourts());
    expect([entry.term_years?.value ?? null, entry.term_start]).toEqual([2, null]);
    expect(mergedJudge().term_years).toBe(2);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // § 8-9-9 gives the probate courts wills, estates, guardians, conservators, adult adoptions and
    // changes of name; no power id names that jurisdiction, so the entry's list is empty and the
    // office keeps the national defaults of its type, at low with no quote.
    expect(mergedCourts().filter((e) => e.powers.length > 0)).toEqual([]);
    const typeDefaults = [...(defaults.get('trial-judge') ?? new Map<string, number>())].sort(
      (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
    );
    expect(typeDefaults).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === mergedJudge().slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
    ).toEqual(typeDefaults.map(([power, relevance]) => [power, relevance, null, null, 'low']));
  });

  it('no judge stands for retention', () => {
    // The judges of the state courts hold office during good behavior (§ 8-16.1-7); Tiverton's
    // judge of probate is chosen at the partisan town election in even years.
    expect(mergedCourts().filter((e) => e.retention !== null)).toEqual([]);
    const contests = merged.expand.offices
      .filter((o) => COURT_TYPES.includes(o.office_type_id))
      .flatMap((o) => electionsOf(merged, o.slug).map((e) => [e.election_date, e.kind] as const));
    expect(contests.length).toBeGreaterThan(0);
    expect(contests.filter(([, kind]) => kind === 'retention')).toEqual([]);
    expect([...new Set(contests.map(([date, kind]) => `${date} ${kind}`))].sort()).toEqual([
      '2026-09-09 primary',
      '2026-11-03 general',
      '2028-09-12 primary',
      '2028-11-07 general',
    ]);
  });
});
