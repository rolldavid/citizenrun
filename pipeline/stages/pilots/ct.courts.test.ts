// Connecticut's courts fragment, alone (D-950): checked as a fragment and expanded with the courts
// part on Connecticut's holidays over the captured rows of the Capitol Planning Region (09110), which
// hold two one-town probate districts (Hartford, held as a city unit, and West Hartford, a town) and
// every town of several multi-town districts. Every expected value is written by hand from
// data/templates/ct/courts.yaml, Conn. Gen. Stat. §§ 45a-2 and 45a-18 and the capture's rows; only
// this family's offices are asserted. The full-state case reads every town and city unit of stage 1,
// stage 1's town districts and the TIGER county subdivisions, saved compact. The statute pass block
// runs the merged folder with the registered module over the same rows.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import {
  CT_COURT_PROBATE,
  CT_COURT_PROBATE_DISTRICT,
  CT_COURT_PROBATE_TOWN,
  ctCourtsPart,
} from '@citizenrun/rules/states/ct/courts';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unjoinedConnecticutTowns } from '../base/joins.ts';
import { appliesTo } from '../expand/offices.ts';
import { countySetMemberKey } from '../expand/statewide.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'courts');
/** The towns' and the cities' full entries are the municipal fragment's `town` and `city`. */
const STUB_KINDS = { town: 'township', city: 'city' } as const;

const STATE_KEY = 'state:CT';
const HARTFORD = 'census:161441';
const WEST_HARTFORD = 'census:161473';
const EAST_HARTFORD = 'census:161466';
const BLOOMFIELD = 'census:124048';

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
      ctCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      ctCourtsPart.trackSets,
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
  // The family runs on the statewide family's Connecticut holidays: the part serves 2018 on, before
  // the federal list's first year.
  rules = composeStateRules({
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ct-courts-'));
  const templatePath = join(scratch, 'ct.yaml');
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
  return only(fragment.template.government_types.filter((t) => t.key === key)).offices.filter(
    (e) => e.office_type === 'trial-judge',
  );
}

const statewideEntries = (): readonly OfficeEntry[] =>
  fragment.template.statewide.filter((e) => e.office_type === 'trial-judge');

type Row = [string, number, boolean, string | null, number | null];

/** A unit's probate offices as [title, seats, placeholder, district, term], by title. */
function view(key: string): Row[] {
  return officesOf(run, key)
    .filter((o) => o.office_type_id === 'trial-judge')
    .map((o): Row => [o.title, o.seats, o.placeholder, o.district_key, o.term_years])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  return only(officesOf(run, key).filter((o) => o.title === title));
}

function electionView(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function tracksView(key: string, title: string, date: string, kind: string, party: string | null) {
  const election = only(
    electionsOf(run, officeByTitle(key, title).slug).filter(
      (e) => e.election_date === date && e.kind === kind && e.party === party,
    ),
  );
  return tracksOf(run, election.source_key).map((t) => [t.track, t.opens_on, t.closes_on]);
}

async function ndjson<T>(name: string): Promise<T[]> {
  const text = await readFile(join(FIXTURE, name), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as T);
}

const TOBACCO_VALLEY = 'Judge of probate, Tobacco Valley Probate District';

describe('Connecticut courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'CT' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'CT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // No county government type (Connecticut has none): only the towns' and cities' types are
    // stubbed for the extension entries.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:city',
        'government_types:town',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
    expect(text).not.toMatch(/kind: '?county'?/);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = [...statewideEntries(), ...typeEntries('town'), ...typeEntries('city')];
    expect([...new Set(entries.map((e) => e.schedule))]).toEqual([CT_COURT_PROBATE]);
    expect([...new Set(entries.map((e) => e.track_set))].sort()).toEqual(
      [...ctCourtsPart.trackSets].sort(),
    );
    // Fifty-four probate districts (§ 45a-2): forty of several towns on county unions, six towns
    // and eight consolidated cities alone.
    expect(statewideEntries()).toHaveLength(40);
    expect(statewideEntries().every((e) => e.track_set === CT_COURT_PROBATE_DISTRICT)).toBe(true);
    expect(typeEntries('town').map((e) => e.key)).toEqual([
      'probate-west-hartford',
      'probate-east-hartford',
      'probate-wallingford',
      'probate-stratford',
      'probate-fairfield',
      'probate-greenwich',
    ]);
    expect(typeEntries('city').map((e) => e.key)).toEqual([
      'probate-hartford',
      'probate-meriden',
      'probate-new-haven',
      'probate-west-haven',
      'probate-shelton',
      'probate-danbury',
      'probate-bridgeport',
      'probate-stamford',
    ]);
    for (const entry of [...typeEntries('town'), ...typeEntries('city')]) {
      expect([entry.track_set, entry.district], entry.key).toEqual([CT_COURT_PROBATE_TOWN, null]);
    }
    // No judge is retained: the judges of the other courts are appointed.
    expect(entries.every((e) => e.retention === null)).toBe(true);
    expect(fragment.template.statewide.filter((e) => e.office_type !== 'trial-judge')).toEqual([]);
  });

  it("a single-town probate district's judge sits on its town", () => {
    // § 45a-2(1), (2) and (5): Hartford, West Hartford and East Hartford are districts of their
    // own; one judge each (§ 45a-18(a)), four years (§ 45a-18(b)), on the unit's own district.
    expect(view(HARTFORD)).toEqual([
      ['Judge of probate, Hartford city', 1, false, 'tiger:place:0937000', 4],
    ]);
    expect(view(WEST_HARTFORD)).toEqual([
      ['Judge of probate, West Hartford town', 1, false, 'tiger:cousub:0911082590', 4],
    ]);
    expect(view(EAST_HARTFORD)).toEqual([
      ['Judge of probate, East Hartford town', 1, false, 'tiger:cousub:0911022630', 4],
    ]);
    // A town of a multi-town district gets no copy of the judge's seat.
    expect(view(BLOOMFIELD)).toEqual([]);
  });

  it('districts made of towns sit on their sets', () => {
    const judges = officesOf(run, STATE_KEY).filter((o) => o.office_type_id === 'trial-judge');
    const tobacco = only(judges.filter((o) => o.title === TOBACCO_VALLEY));
    expect([tobacco.seats, tobacco.term_years, tobacco.placeholder, tobacco.district_key]).toEqual([
      1,
      4,
      false,
      'county_union:CT:court-probate-tobacco-valley',
    ]);
    // § 45a-2(3): Bloomfield, East Granby, Suffield and Windsor Locks, as their ten-digit county
    // subdivision GEOIDs.
    const set = only(
      fragment.template.county_sets.filter((s) => s.id === 'court-probate-tobacco-valley'),
    );
    expect(set.counties).toEqual(['0911005910', '0911022070', '0911074540', '0911087070']);
    expect(set.name).toBe('Tobacco Valley Probate District');
    const entry = only(statewideEntries().filter((e) => e.key === 'probate-tobacco-valley'));
    expect([entry.wikidata_position, entry.roster_url]).toEqual([
      null,
      'https://www.ctprobate.gov/courts/tobacco-valley-probate-court',
    ]);
    const district = only(
      run.expand.districts.filter(
        (d) => d.source_key === 'county_union:CT:court-probate-tobacco-valley',
      ),
    );
    expect([district.name, district.jurisdiction_key, district.population]).toEqual([
      'Tobacco Valley Probate District',
      STATE_KEY,
      null,
    ]);
  });

  it('elections follow the schedules', () => {
    // The window from 400 days before 15 December 2026 to 1,095 days after it holds the judges'
    // 2026 election (the next is 2030): the August primary of both major parties and the November
    // state election (Conn. Const. art. V, § 4; § 9-423(a)).
    const expected: [string, string, string | null][] = [
      ['2026-08-11', 'primary', 'democratic'],
      ['2026-08-11', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ];
    const expected2030 = [
      ['2030-08-13', 'primary', 'democratic'],
      ['2030-08-13', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(electionView(STATE_KEY, TOBACCO_VALLEY)).toEqual([...expected, ...expected2030]);
    expect(electionView(WEST_HARTFORD, 'Judge of probate, West Hartford town')).toEqual([
      ...expected,
      ...expected2030,
    ]);
  });

  it('filers have their own deadlines', () => {
    // A district of several towns: forms from 26 May, petition by 9 June (§§ 9-404a, 9-400(b)).
    expect(tracksView(STATE_KEY, TOBACCO_VALLEY, '2026-08-11', 'primary', 'democratic')).toEqual([
      ['party_primary', null, '2026-06-09'],
    ]);
    // A district of one town: the town's registrars by the same 9 June (§ 9-405(a)(2)).
    const town = 'Judge of probate, West Hartford town';
    expect(tracksView(WEST_HARTFORD, town, '2026-08-11', 'primary', 'republican')).toEqual([
      ['party_primary', null, '2026-06-09'],
    ]);
    // The nominating petition by 5 August, the write-in from 5 August to 5 October.
    expect(tracksView(STATE_KEY, TOBACCO_VALLEY, '2026-11-03', 'general', null)).toEqual([
      ['independent', null, '2026-08-05'],
      ['write_in', '2026-08-05', '2026-10-05'],
    ]);
  });

  it("the family's share of the full-state check: every town has one judge of probate", async () => {
    type Unit = { key: string; kind: string; name: string; POPULATION: number | null };
    type District = { source_key: string; jurisdiction_key: string; name: string };
    type Cousub = { GEOID: string; NAMELSAD: string };
    const units = await ndjson<Unit>('units.ndjson');
    const captured = await ndjson<District>('town-districts.ndjson');
    const stage1 = new Set(captured.map((d) => d.source_key));
    const cousubs = await ndjson<Cousub>('tiger-cousubs.ndjson');
    expect(cousubs).toHaveLength(169);

    // Each one-town district's entry applies to exactly one unit, of its own kind.
    const singles: [string, string][] = [];
    for (const [key, kind] of [
      ['town', 'township'],
      ['city', 'city'],
    ] as const) {
      typeEntries(key).forEach((entry, i) => {
        const matched = units.filter(
          (u) => u.kind === kind && appliesTo(entry, `offices.${String(i)}`, u.name, u.POPULATION),
        );
        expect(
          matched.map((u) => u.name),
          entry.key,
        ).toHaveLength(1);
        singles.push([entry.key, only(matched).name]);
      });
    }
    expect(singles).toHaveLength(14);

    // Every set member is a Connecticut county subdivision of TIGER, listed once in all sets; the
    // members and the fourteen one-town districts cover the 169 towns once each.
    const members = statewideEntries().flatMap((e) => {
      const id = e.district?.county_union ?? '';
      return only(fragment.template.county_sets.filter((s) => s.id === id)).counties;
    });
    expect(members.every((g) => /^09\d{8}$/.test(g))).toBe(true);
    expect(new Set(members).size).toBe(members.length);
    const byGeoid = new Map(cousubs.map((c) => [c.GEOID, c.NAMELSAD]));
    expect(members.filter((g) => !byGeoid.has(g))).toEqual([]);
    const singleTowns = singles.map(([, name]) => name.replace(/ (town|city)$/, ' town'));
    const covered = [...members.map((g) => byGeoid.get(g) ?? ''), ...singleTowns].sort();
    expect(covered).toEqual(cousubs.map((c) => c.NAMELSAD).sort());

    // The capture predates state-owned town boundaries. Replay the base stage's selection
    // over the complete TIGER layer, without narrowing the sets to captured geometry.
    const owners = new Map(
      captured.map((d) => [d.source_key.slice('tiger:'.length), d.jurisdiction_key]),
    );
    const extra = unjoinedConnecticutTowns('CT', new Set(byGeoid.keys()), owners);
    expect(extra).toHaveLength(21);
    const absent = statewideEntries().flatMap((e) => {
      const id = e.district?.county_union ?? '';
      return only(fragment.template.county_sets.filter((s) => s.id === id))
        .counties.filter((g) => !stage1.has(countySetMemberKey(g)))
        .map((g) => `${id} ${g} ${byGeoid.get(g) ?? ''}`);
    });
    expect(absent).toEqual([
      'court-probate-berlin 0911050440 New Britain town',
      'court-probate-middletown 0913047360 Middletown town',
      'court-probate-bristol-plymouth 0914008490 Bristol town',
      'court-probate-waterbury 0914080070 Waterbury town',
      'court-probate-naugatuck 0914049950 Naugatuck town',
      'court-probate-torrington-area 0916076570 Torrington town',
      'court-probate-northeast 0915061030 Pomfret town',
      'court-probate-norwich 0918056270 Norwich town',
      'court-probate-new-london 0918052350 New London town',
      'court-probate-milford-orange 0917047535 Milford town',
      'court-probate-derby 0914001220 Ansonia town',
      'court-probate-derby 0914019550 Derby town',
      'court-probate-norwalk-wilton 0919056060 Norwalk town',
    ]);
    for (const ref of extra) {
      const key = `tiger:${ref.layer}:${ref.geoid}`;
      expect(stage1.has(key), key).toBe(false);
      stage1.add(key);
    }
    expect(cousubs.filter((c) => !stage1.has(countySetMemberKey(c.GEOID)))).toEqual([]);
    expect(members.filter((g) => !stage1.has(countySetMemberKey(g)))).toEqual([]);
  });
});

// The statute pass (D-941, D-942) on the merged folder (every family's fragment) with the
// registered module, over the same captured rows. The voters elect only the judges of probate (Conn.
// Const. art. V, § 4; § 45a-18(a)); no judge stands for retention (amend. arts. XX and XXV), so the
// rules module is unchanged and the retention cases have no subject. Every expected value is written
// by hand from data/templates/ct/courts.yaml and §§ 45a-2, 45a-18 and 45a-98.
describe('Connecticut statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ct');
  const TOBACCO_VALLEY_SET = 'court-probate-tobacco-valley';
  const TERM_QUOTE =
    'Each judge of probate shall hold office for four years beginning on the Wednesday after the first Monday in January next following his or her election.';
  let folder: StateTemplate;
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(FOLDER), {
      state: 'CT',
      officeTypeIds,
      powerIds,
      rules: ctRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    folder = result.template;
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ctRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's court entries: the statewide ones and the towns' and the cities'. */
  function mergedCourts(): readonly OfficeEntry[] {
    const { statewide, government_types } = folder;
    return [
      ...statewide.filter((e) => e.office_type === 'trial-judge'),
      ...government_types.flatMap((t) => t.offices.filter((e) => e.office_type === 'trial-judge')),
    ];
  }

  function mergedJudge(key: string, title: string) {
    return only(officesOf(merged, key).filter((o) => o.title === title));
  }

  function mergedView(key: string): Row[] {
    return officesOf(merged, key)
      .filter((o) => o.office_type_id === 'trial-judge')
      .map((o): Row => [o.title, o.seats, o.placeholder, o.district_key, o.term_years]);
  }

  it('trial courts sit on their county unions', () => {
    // § 45a-2(3): Bloomfield, a saved town, is one of the four towns of the Tobacco Valley district,
    // whose one judge (§ 45a-18(a)) serves four years (§ 45a-18(b)) on the union of its towns.
    const judge = mergedJudge(STATE_KEY, TOBACCO_VALLEY);
    expect([
      judge.title,
      judge.seats,
      judge.term_years,
      judge.partisan,
      judge.placeholder,
      judge.district_key,
    ]).toEqual([TOBACCO_VALLEY, 1, 4, true, false, `county_union:CT:${TOBACCO_VALLEY_SET}`]);
    const entry = only(folder.statewide.filter((e) => e.key === 'probate-tobacco-valley'));
    expect(entry.district).toEqual({ county_union: TOBACCO_VALLEY_SET });
    const set = only(folder.county_sets.filter((s) => s.id === TOBACCO_VALLEY_SET));
    expect(set.counties).toContain('0911005910');
    // Bloomfield gets no copy of the seat.
    expect(mergedView(BLOOMFIELD)).toEqual([]);
    // Forty districts of several towns, each on its own set; no other statewide court.
    const unions = folder.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(unions).toHaveLength(40);
    expect(new Set(unions.map((e) => e.district?.county_union)).size).toBe(40);
    for (const e of unions) {
      expect(e.district?.county_union, e.key).toBe(`court-${e.key}`);
    }
  });

  it('courts of one county are county offices', () => {
    // Connecticut has no county government, so no court is a county office. The court of a
    // district of one town (§ 45a-2(1), (2)) is an office of that town's own unit, on its district.
    expect(folder.government_types.filter((t) => t.kind === 'county')).toEqual([]);
    expect(mergedView(HARTFORD)).toEqual([
      ['Judge of probate, Hartford city', 1, false, 'tiger:place:0937000', 4],
    ]);
    expect(mergedView(WEST_HARTFORD)).toEqual([
      ['Judge of probate, West Hartford town', 1, false, 'tiger:cousub:0911082590', 4],
    ]);
    // Fifty-four courts in all (§ 45a-2): forty on sets, fourteen on their own town or city.
    expect(mergedCourts()).toHaveLength(54);
  });

  it('terms start as the law says', () => {
    // § 45a-18(b): a judge of probate holds office from "the Wednesday after the first Monday in
    // January" after the election (on or after January 3). All 54 probate courts carry this rule.
    const wedAfterFirstMon = {
      kind: 'on_or_after' as const,
      month: 1,
      from_day: 3,
      weekday: 'wed' as const,
      year_offset: 1,
    };
    expect([
      termStartDate(wedAfterFirstMon, 2026),
      termStartDate(wedAfterFirstMon, 2028),
      termStartDate(wedAfterFirstMon, 2030),
    ]).toEqual(['2027-01-06', '2029-01-03', '2031-01-08']);
    const dated = mergedCourts().filter((e) => e.term_start !== null);
    expect(dated).toHaveLength(54);
    for (const entry of dated) {
      expect(entry.term_start?.value, entry.key).toEqual(wedAfterFirstMon);
      expect(entry.term_start?.citation, entry.key).toMatch(
        /^Conn\. Gen\. Stat\. §? ?45a-18\(b\)$/,
      );
    }
    expect(mergedCourts().filter((e) => e.term_years?.quote !== TERM_QUOTE)).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // § 45a-98(a) gives the courts of probate estates, wills, trusts and the accounts of
    // fiduciaries; no power id names that jurisdiction, so every court entry keeps an empty list
    // and its office the national defaults of the type, at low with no quote.
    expect(mergedCourts().filter((e) => e.powers.length > 0)).toEqual([]);
    const typeDefaults = [...(defaults.get('trial-judge') ?? new Map<string, number>())].sort(
      (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
    );
    expect(typeDefaults).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    for (const office of [
      mergedJudge(STATE_KEY, TOBACCO_VALLEY),
      mergedJudge(WEST_HARTFORD, 'Judge of probate, West Hartford town'),
    ]) {
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
        office.title,
      ).toEqual(typeDefaults.map(([power, relevance]) => [power, relevance, null, null, 'low']));
    }
  });

  it('no judge stands for retention', () => {
    // The judges of probate are chosen in partisan elections every four years (§ 45a-18(a));
    // every other judge is nominated and appointed (amend. arts. XX and XXV).
    expect(mergedCourts().filter((e) => e.retention !== null)).toEqual([]);
    const contests = merged.expand.offices
      .filter((o) => o.office_type_id === 'trial-judge')
      .flatMap((o) => electionsOf(merged, o.slug).map((e) => [e.election_date, e.kind] as const));
    expect(contests.length).toBeGreaterThan(0);
    expect(contests.filter(([, kind]) => kind === 'retention')).toEqual([]);
    expect([...new Set(contests.map(([date]) => date))].sort()).toEqual([
      '2026-08-11',
      '2026-11-03',
      '2030-08-13',
      '2030-11-05',
    ]);
  });
});
