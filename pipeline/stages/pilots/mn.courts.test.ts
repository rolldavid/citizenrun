// Minnesota's courts fragment (data/templates/mn/courts.yaml) checked alone and expanded in process
// over the captured rows of Cook County (27031), Goodhue County (27049) and Hennepin County (27053)
// with the state's own row, with the family's rules part (D-950, D-951). Every expected value below
// is written by hand from the fragment, the Minnesota Constitution's article VI, Minn. Stat. 2.722,
// 480.01 and 204B.06, and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { MN_COURT_STATE, mnCourtsPart } from '@citizenrun/rules/states/mn/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'courts');

const STATE_KEY = 'state:MN';
const COOK_COUNTY = 'census:128637';
const GOODHUE_COUNTY = 'census:184128';
const HENNEPIN_COUNTY = 'census:167358';
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'MN',
  holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
  parts: [mnCourtsPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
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

let dir: string;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'mn-courts-'));
  const templatePath = join(dir, 'mn.yaml');
  await writeFile(templatePath, fragment.text);
  rules = withStubIds(PART_RULES, fragment.template);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function courtOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => COURT_TYPES.has(o.office_type_id));
}

function rows(jurisdictionKey: string) {
  return courtOffices(jurisdictionKey)
    .map(
      (o) =>
        [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key] as const,
    )
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Minnesota courts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'courts', reference, { state: 'MN' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'MN',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every entry of the fragment is a court on the part's schedule and one of its track sets.
    expect(fragment.template.government_types.flatMap((t) => t.offices)).not.toContainEqual(
      expect.objectContaining({ office_type: 'trial-judge' }),
    );
    const courts = fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type));
    expect(courts).toHaveLength(13);
    for (const entry of courts) {
      expect(entry.schedule, entry.key).toBe(MN_COURT_STATE);
      expect(mnCourtsPart.trackSets, entry.key).toContain(entry.track_set);
    }
    // And each id of the part is named by an entry of the fragment.
    for (const id of mnCourtsPart.schedules) {
      expect(
        courts.some((e) => e.schedule === id),
        id,
      ).toBe(true);
    }
    for (const id of mnCourtsPart.trackSets) {
      expect(
        courts.some((e) => e.track_set === id),
        id,
      ).toBe(true);
    }
  });

  it('the judicial districts divide every county once and hold the active district judges', () => {
    // Minn. Stat. 2.722, subd. 1 divides the 87 counties across ten districts of 7, 1, 11, 1, 15,
    // 4, 10, 13, 17 and 8 counties; with referee conversions under subd. 4a, the Minnesota Judicial
    // Branch holds 296 district court judges (36, 29, 24, 63, 18, 16, 30, 11, 24 and 45).
    const sets = fragment.template.county_sets.filter((s) => s.id.startsWith('court-'));
    expect(sets.map((s) => [s.id, s.counties.length])).toEqual([
      ['court-judicial-district-1', 7],
      ['court-judicial-district-2', 1],
      ['court-judicial-district-3', 11],
      ['court-judicial-district-4', 1],
      ['court-judicial-district-5', 15],
      ['court-judicial-district-6', 4],
      ['court-judicial-district-7', 10],
      ['court-judicial-district-8', 13],
      ['court-judicial-district-9', 17],
      ['court-judicial-district-10', 8],
    ]);
    const all = sets.flatMap((s) => s.counties);
    expect(all).toHaveLength(87);
    expect(new Set(all).size).toBe(87);
    expect(all.every((g) => /^27\d{3}$/.test(g))).toBe(true);
    const districtOf = (geoid: string) => sets.find((s) => s.counties.includes(geoid))?.id;
    expect(districtOf('27049')).toBe('court-judicial-district-1'); // Goodhue
    expect(districtOf('27123')).toBe('court-judicial-district-2'); // Ramsey
    expect(districtOf('27053')).toBe('court-judicial-district-4'); // Hennepin
    expect(districtOf('27031')).toBe('court-judicial-district-6'); // Cook
    expect(districtOf('27077')).toBe('court-judicial-district-9'); // Lake of the Woods
    const judges = fragment.template.statewide
      .filter((e) => e.key.startsWith('district-court-judge-'))
      .map((e) => [e.key, e.seats.count?.value, e.district?.county_union]);
    expect(judges).toEqual([
      ['district-court-judge-1', 36, 'court-judicial-district-1'],
      ['district-court-judge-2', 29, 'court-judicial-district-2'],
      ['district-court-judge-3', 24, 'court-judicial-district-3'],
      ['district-court-judge-4', 63, 'court-judicial-district-4'],
      ['district-court-judge-5', 18, 'court-judicial-district-5'],
      ['district-court-judge-6', 16, 'court-judicial-district-6'],
      ['district-court-judge-7', 30, 'court-judicial-district-7'],
      ['district-court-judge-8', 11, 'court-judicial-district-8'],
      ['district-court-judge-9', 24, 'court-judicial-district-9'],
      ['district-court-judge-10', 45, 'court-judicial-district-10'],
    ]);
    expect(judges.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(296);
  });

  it('the appellate courts hold their justices and judges', () => {
    // Minn. Stat. 480.01, subd. 1: one chief justice and six associate justices; the court of
    // appeals' 19 judges (its budget narrative), each court voted on statewide.
    const appellate = fragment.template.statewide
      .filter((e) => e.office_type === 'state-appellate-judge')
      .map((e) => [e.key, e.seats.count?.value, e.track_set, e.district, e.wikidata_position]);
    expect(appellate).toEqual([
      ['chief-justice-of-the-supreme-court', 1, 'mn_court_appellate', null, 'Q2113741'],
      ['associate-justice-of-the-supreme-court', 6, 'mn_court_appellate', null, 'Q2113741'],
      ['court-of-appeals-judge', 19, 'mn_court_appellate', null, 'Q3694687'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds Cook, Goodhue and Hennepin, so the First, Fourth and Sixth districts' unions
    // are kept, each narrowed to its captured county, and the others are removed with their entries.
    expect(rows(STATE_KEY)).toEqual([
      [
        'Associate Justice of the Minnesota Supreme Court',
        'state-appellate-judge',
        6,
        6,
        false,
        'tiger:state:27',
      ],
      [
        'Chief Justice of the Minnesota Supreme Court',
        'state-appellate-judge',
        1,
        6,
        false,
        'tiger:state:27',
      ],
      [
        'Judge of the District Court, First Judicial District',
        'trial-judge',
        36,
        6,
        false,
        'county_union:MN:court-judicial-district-1',
      ],
      [
        'Judge of the District Court, Fourth Judicial District',
        'trial-judge',
        63,
        6,
        false,
        'county_union:MN:court-judicial-district-4',
      ],
      [
        'Judge of the District Court, Sixth Judicial District',
        'trial-judge',
        16,
        6,
        false,
        'county_union:MN:court-judicial-district-6',
      ],
      [
        'Judge of the Minnesota Court of Appeals',
        'state-appellate-judge',
        19,
        6,
        false,
        'tiger:state:27',
      ],
    ]);
    // The family writes no county entry: the counties carry no court office.
    for (const county of [COOK_COUNTY, GOODHUE_COUNTY, HENNEPIN_COUNTY]) {
      expect(rows(county), county).toEqual([]);
    }
  });

  it('district judges sit on their county unions', () => {
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:MN:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:MN:court-judicial-district-1',
      'county_union:MN:court-judicial-district-4',
      'county_union:MN:court-judicial-district-6',
    ]);
    const geometryKeys = new Set(run.expand.geometry.map((g) => g.source_key));
    for (const key of unions) {
      expect(geometryKeys.has(key), key).toBe(true);
    }
  });

  it('judgeships have no election year the sources give', () => {
    // Six-year terms on a schedule of every even year with no stagger: each seat's year follows
    // its last election or the appointment to a vacancy (Minn. Const. art. VI, sec. 8), so no
    // contest is written (D-923).
    const offices = courtOffices(STATE_KEY);
    expect(offices).toHaveLength(6);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('every court office is nonpartisan', () => {
    for (const office of courtOffices(STATE_KEY)) {
      expect(office.partisan, office.title).toBe(false);
    }
  });
});

// The statute pass on the merged template (data/templates/mn) with the state's composed rules,
// over the same captured counties. Every expected value is written by hand from the fragment and
// Minn. Stat. 609.10, 504B.345, 278.01, 244.11, 480A.02 and 204B.06. Minnesota has no court
// elected by the voters of one county alone (every district court sits on a judicial district of
// Minn. Stat. 2.722) and no retention election (Minn. Const. art. VI, secs. 7 and 8).
describe('Minnesota statute pass, court', () => {
  const TEMPLATE_DIR = join(repoRoot(), 'data', 'templates', 'mn');
  const REVISOR = 'https://www.revisor.mn.gov/statutes/cite/';
  const AGE_LIMIT =
    'will not turn 70 years of age before the first Monday in January after the election';
  let statute: PilotRun;

  beforeAll(async () => {
    statute = await runPilotExpansion({
      templatePath: TEMPLATE_DIR,
      rules: mnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = statute.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function officeOf(key: string) {
    const title = entry(key).title;
    const found = officesOf(statute, STATE_KEY).find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office for ${key}`);
    }
    return found;
  }

  function powersOf(key: string) {
    return statute.expand.officePowers.filter((p) => p.office_key === officeOf(key).slug);
  }

  it('statute powers carry their quotes', () => {
    for (const key of [
      'district-court-judge-1',
      'district-court-judge-4',
      'district-court-judge-6',
    ]) {
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance, p.source_url]),
        key,
      ).toEqual([
        ['assessment-appeals', 2, `${REVISOR}278.01`],
        ['bail-and-sentencing', 3, `${REVISOR}609.10`],
        ['housing-court', 3, `${REVISOR}504B.345`],
      ]);
    }
    expect(
      powersOf('court-of-appeals-judge').map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([['bail-and-sentencing', 2, `${REVISOR}244.11`]]);
    // Each row's quote is the entry's own, word for word (rows come sorted by power id).
    for (const key of ['district-court-judge-1', 'court-of-appeals-judge']) {
      const own = entry(key)
        .powers.map((p) => [p.power, p.quote, p.source_url])
        .sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
      expect(
        powersOf(key).map((p) => [p.power_id, p.quote, p.source_url]),
        key,
      ).toEqual(own);
    }
    expect(
      powersOf('district-court-judge-1').find((p) => p.power_id === 'housing-court')?.quote,
    ).toBe(
      'If the court or jury finds for the plaintiff, the court shall immediately enter judgment that the plaintiff shall have recovery of the premises, and shall tax the costs against the defendant.',
    );
    expect(powersOf('court-of-appeals-judge')[0]?.quote).toBe(
      'The court may dismiss or affirm the appeal, vacate or set aside the sentence imposed or stayed and direct entry of an appropriate sentence or order further proceedings to be had as the court may direct.',
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Supreme Court carries appellate writ authority under Minn. Stat. § 480.04.
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    for (const key of [
      'chief-justice-of-the-supreme-court',
      'associate-justice-of-the-supreme-court',
    ]) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual([['bail-and-sentencing', 2]]);
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance]),
        key,
      ).toEqual([['bail-and-sentencing', 2]]);
    }
    // A district court's list replaces the trial-judge defaults: housing-court at the statute's 3,
    // not the default's 2, and every row quoted.
    expect([...(defaults.get('trial-judge') ?? new Map<string, number>())]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    for (const row of powersOf('district-court-judge-4')) {
      expect(row.quote, row.power_id).not.toBeNull();
    }
  });

  it('trial courts sit on their county unions', () => {
    // Goodhue (27049) is in the First Judicial District, Hennepin (27053) is the Fourth and Cook
    // (27031) is in the Sixth (Minn. Stat. 2.722, subd. 1).
    const cases = [
      ['27049', 'Judge of the District Court, First Judicial District', 36],
      ['27053', 'Judge of the District Court, Fourth Judicial District', 63],
      ['27031', 'Judge of the District Court, Sixth Judicial District', 16],
    ] as const;
    for (const [geoid, title, seats] of cases) {
      const set = statute.template.template.county_sets.find((s) => s.counties.includes(geoid));
      expect(set, geoid).toBeDefined();
      const union = `county_union:MN:${set?.id ?? ''}`;
      const offices = officesOf(statute, STATE_KEY).filter((o) => o.district_key === union);
      expect(
        offices.map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key]),
        geoid,
      ).toEqual([[title, 'trial-judge', seats, 6, union]]);
    }
  });

  it('terms start as the law says', () => {
    // Minn. Stat. 480A.02, subd. 2: the first Monday of the January after the election.
    const rule = entry('court-of-appeals-judge').term_start;
    expect(rule?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
    expect(rule?.citation).toBe('Minn. Stat. 480A.02, subd. 2');
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-04');
    expect(rule === null ? null : termStartDate(rule.value, 2028)).toBe('2029-01-01');
    // Minn. Const. art. VII, § 7: Supreme Court and district court terms start on the first Monday in January.
    for (const key of [
      'chief-justice-of-the-supreme-court',
      'associate-justice-of-the-supreme-court',
      'district-court-judge-1',
    ]) {
      expect(entry(key).term_start?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(entry(key).term_start?.citation, key).toBe('Minn. Const. art. VII, sec. 7');
    }
  });

  it('judges carry the affidavit age limit', () => {
    // Minn. Stat. 204B.06, subd. 4a, clause (2): every judicial candidate states it.
    const offices = officesOf(statute, STATE_KEY).filter((o) => COURT_TYPES.has(o.office_type_id));
    expect(offices).toHaveLength(6);
    for (const office of offices) {
      expect(office.eligibility ?? [], office.title).toContainEqual(
        expect.objectContaining({
          kind: 'other',
          value: AGE_LIMIT,
          source_url: `${REVISOR}204B.06`,
        }),
      );
    }
  });

  it('no court has a retention election', () => {
    for (const e of statute.template.template.statewide.filter((x) =>
      COURT_TYPES.has(x.office_type),
    )) {
      expect(e.retention, e.key).toBeNull();
    }
    expect(statute.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
  });
});
