// Texas's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and two no block classifies) with the family's rules part composed
// with the base, whose `tx_local` track set the fragment's offices name (D-950, D-951). Every
// expected value below is worked by hand from the fragment, the saved listing rows, the part and
// the base; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import { txSpecialDistrictsPart } from '@citizenrun/rules/states/tx/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'tx',
  'special-districts',
);

// One saved unit per block of the fragment.
const DENTON_MUD_4 = 'census:218469';
const FRISCO_WEST_WCID = 'census:218468';
const DENTON_FWSD_6 = 'census:200917';
const CALHOUN_DRAINAGE_6 = 'census:157219';
const CAMERON_DRAINAGE_1 = 'census:135342';
const CAMERON_IRRIGATION_2 = 'census:157229';
const DENTON_SOIL_AND_WATER = 'census:157336';
const DENTON_HOUSING = 'census:157349';
const DENCO_9_1_1 = 'census:135386';
const DENTON_HOUSING_FINANCE = 'census:113820';
const CANYON_LAKE_LIBRARY = 'census:216707';
// And two that no block classifies.
const DENTON_ESD_1 = 'census:247027';
const CAMERON_WID_10 = 'census:135344';

const tmpDirs: string[] = [];
let run: PilotRun;
let units: PilotUnits;

/**
 * The family's part composed with the base, as the registered module composes it, with the ids of
 * the stubbed sections (the fixture template's government types, chambers, federal block and party
 * committee) that neither exports declared to answer nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set([...txBaseRules.schedules, ...txSpecialDistrictsPart.schedules]);
  const trackSets = new Set([...txBaseRules.trackSets, ...txSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'TX',
    holidays: (year) => txBaseRules.holidays(year),
    parts: [txSpecialDistrictsPart, stub],
    base: txBaseRules,
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'tx-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'tx.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

/** The May elections of even years from 400 days before TODAY to 1,095 days after it (§ 49.103(b)). */
const EVEN_MAYS: [string, string, string | null][] = [
  ['2026-05-02', 'general', null],
  ['2028-05-06', 'general', null],
];
/** The May elections of odd years in the same window (§ 56.064(b)). */
const ODD_MAYS: [string, string, string | null][] = [
  ['2027-05-01', 'general', null],
  ['2029-05-05', 'general', null],
];

describe('Texas special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'TX' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names the part schedules and the base application track set', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...txSpecialDistrictsPart.schedules].sort());
    expect([...trackSets]).toEqual(['tx_local']);
    expect(txBaseRules.trackSets).toContain('tx_local');
  });

  it('blocks keep the order of D-321, then the other kinds by unit count', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['municipal-utility-district', true],
      ['water-control-and-improvement-district', true],
      ['fresh-water-supply-district', true],
      ['drainage-district-calhoun-matagorda-victoria', true],
      ['drainage-district', true],
      ['irrigation-district', false],
      ['soil-and-water-conservation-district', false],
      ['housing-authority', false],
      ['emergency-communication-district', false],
      ['housing-finance-corporation', false],
      ['library-district', true],
    ]);
  });

  it('every saved district is in the run', () => {
    const keys = new Set(units.jurisdictions.map((j) => j.source_key));
    for (const key of [
      DENTON_MUD_4,
      FRISCO_WEST_WCID,
      DENTON_FWSD_6,
      CALHOUN_DRAINAGE_6,
      CAMERON_DRAINAGE_1,
      CAMERON_IRRIGATION_2,
      DENTON_SOIL_AND_WATER,
      DENTON_HOUSING,
      DENCO_9_1_1,
      DENTON_HOUSING_FINANCE,
      CANYON_LAKE_LIBRARY,
      DENTON_ESD_1,
      CAMERON_WID_10,
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
    // Six boards and two placeholders; the five landowner and appointed districts have none.
    expect(run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'))).toHaveLength(
      8,
    );
  });

  it('a special district of each block gets its board', () => {
    const board = (key: string, title: string, seats: number): Row[] => [
      [title, 'water-district-board', seats, false, `county_approx:${key}`],
    ];
    // §§ 54.101, 51.071, 53.062: five directors or supervisors; § 56.061(a): three directors.
    expect(offices(DENTON_MUD_4)).toEqual(board(DENTON_MUD_4, 'Denton County Mud 4 Director', 5));
    expect(offices(FRISCO_WEST_WCID)).toEqual(
      board(
        FRISCO_WEST_WCID,
        'Frisco West Water Control and Improvement District of Denton County Director',
        5,
      ),
    );
    expect(offices(DENTON_FWSD_6)).toEqual(
      board(DENTON_FWSD_6, 'Denton County Fresh Water Supply District 6 Supervisor', 5),
    );
    expect(offices(CALHOUN_DRAINAGE_6)).toEqual(
      board(CALHOUN_DRAINAGE_6, 'Calhoun County Drainage District 6 Director', 3),
    );
    expect(offices(CAMERON_DRAINAGE_1)).toEqual(
      board(CAMERON_DRAINAGE_1, 'Cameron County Drainage District 1 Director', 3),
    );
    // Local Gov't Code § 326.041: five trustees.
    expect(offices(CANYON_LAKE_LIBRARY)).toEqual([
      [
        'Canyon Lake Community Library District Trustee',
        'special-district-other',
        5,
        false,
        `county_approx:${CANYON_LAKE_LIBRARY}`,
      ],
    ]);
  });

  it('a landowner-voter district gets no office', () => {
    // §§ 58.222, 58.224(e) (irrigation) and §§ 201.003, 201.073 (soil and water): only landowners vote.
    expect(offices(CAMERON_IRRIGATION_2)).toEqual([]);
    expect(offices(DENTON_SOIL_AND_WATER)).toEqual([]);
  });

  it('an appointed district gets no office', () => {
    // §§ 392.031 (housing authority), 772.306 (9-1-1 district), 394.021 (housing finance).
    expect(offices(DENTON_HOUSING)).toEqual([]);
    expect(offices(DENCO_9_1_1)).toEqual([]);
    expect(offices(DENTON_HOUSING_FINANCE)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    // An emergency services district's board is appointed or elected by county population and
    // span (§§ 775.034, 775.0345, 775.035); a water improvement district's may be appointed on
    // its creation petition (§ 55.108).
    const placeholder = (key: string, title: string): Row[] => [
      [title, 'special-district-other', 1, true, `county_approx:${key}`],
    ];
    expect(offices(DENTON_ESD_1)).toEqual(
      placeholder(DENTON_ESD_1, 'Denton County Emergency Services District 1'),
    );
    expect(offices(CAMERON_WID_10)).toEqual(
      placeholder(CAMERON_WID_10, 'Cameron County Water Improvement District 10'),
    );
  });

  it('elections follow the schedules', () => {
    // Part of each water board at every even-year May election (D-993 item 1): seats up unknown.
    for (const key of [DENTON_MUD_4, FRISCO_WEST_WCID, DENTON_FWSD_6, CAMERON_DRAINAGE_1]) {
      expect(elections(key), key).toEqual(EVEN_MAYS);
      for (const office of officesOf(run, key)) {
        expect(office.seats_up_next, key).toBeNull();
      }
    }
    // The whole board of an odd-year drainage district every odd-year May (§ 56.064(b)).
    expect(elections(CALHOUN_DRAINAGE_6)).toEqual(ODD_MAYS);
    // A library board's uniform date is its own choice (§ 326.043(b)), and the placeholders have no
    // schedule: no election.
    for (const key of [CANYON_LAKE_LIBRARY, DENTON_ESD_1, CAMERON_WID_10]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('a district candidate files from the 108th to the 78th day before the election', () => {
    const [office] = officesOf(run, DENTON_MUD_4);
    const election = electionsOf(run, office?.slug ?? '').find(
      (e) => e.election_date === '2028-05-06',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    // § 144.005: 78 days before 6 May 2028 is Friday 18 February; the first day 30 days before.
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])).toEqual([
      ['nonpartisan', '2028-01-19', '2028-02-18', '17:00'],
    ]);
  });
});
