// Texas's statewide family (D-950, D-951): its fragment checked alone, the milestone 2 entries kept
// beside the offices it adds, and the fragment expanded over the saved state unit and stage 2's
// office refs with the base module composed with the family's part. The chambers are built by
// stage 2 from four saved legislative districts. Every expected value below is written by hand
// from the fragment, the saved units, the cited sections and the published calendars, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import { txHolidays } from '@citizenrun/rules/states/tx/holidays';
import { txStatewidePart } from '@citizenrun/rules/states/tx/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import { officeContests } from '../shared/contests.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:TX';
const STATE_DISTRICT = 'tiger:state:48';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['tx_state_primary'],
  trackSets: ['tx_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'TX',
  holidays: txHolidays,
  parts: [txStatewidePart, stubSections],
  base: txBaseRules,
});

/** The statewide keys milestone 2 wrote, then the ones this family adds, in the fragment's order. */
const MILESTONE_2_KEYS = [
  'governor',
  'lieutenant-governor',
  'attorney-general',
  'comptroller',
  'land-commissioner',
];
const ADDED = ['agriculture-commissioner', 'railroad-commissioner', 'ers-elected-trustee'];

/** Each party's primary and runoff primary and the general (§§ 41.007(a), (b), 41.002). */
const CYCLE_2026 = [
  '2026-03-03 primary democratic',
  '2026-03-03 primary republican',
  '2026-05-26 primary_runoff democratic',
  '2026-05-26 primary_runoff republican',
  '2026-11-03 general',
];
const CYCLE_2028 = [
  '2028-03-07 primary democratic',
  '2028-03-07 primary republican',
  '2028-05-23 primary_runoff democratic',
  '2028-05-23 primary_runoff republican',
  '2028-11-07 general',
];

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'tx-statewide-'));
  const templatePath = join(dir, 'tx.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

type FragmentEntry = {
  readonly key?: string;
  readonly schedule?: string;
  readonly track_set?: string;
};

describe('TX statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'TX' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the composed module', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'TX',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.stubbed).not.toContain('federal');
  });

  it('the milestone 2 entries are kept and every id named is the base module’s', async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<
      string,
      unknown
    >;
    const statewide = own['statewide'] as readonly FragmentEntry[];
    const legislature = own['legislature'] as readonly FragmentEntry[];
    const federal = own['federal'] as Readonly<Record<string, FragmentEntry>>;
    expect(statewide.map((entry) => entry.key)).toEqual([...MILESTONE_2_KEYS, ...ADDED]);
    expect(own['parties_with_primaries']).toEqual(['democratic', 'republican']);
    expect(own['eligibility_common']).toEqual([]);
    const entries = [...statewide, ...legislature, ...Object.values(federal)];
    const schedules = new Set(entries.map((entry) => entry.schedule));
    const trackSets = new Set(entries.map((entry) => entry.track_set));
    expect([...schedules]).toEqual(['tx_state_general', 'tx_no_public_election']);
    expect([...trackSets]).toEqual(['tx_partisan', 'tx_local']);
    for (const id of schedules) {
      expect(txBaseRules.schedules).toContain(id);
    }
    for (const id of trackSets) {
      expect(txBaseRules.trackSets).toContain(id);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the five milestone 2 offices and the three added, each on the state's own
    // district; the elected trustees are the three seats of § 815.003(a), the Railroad
    // Commission the three of Const. art. 16, § 30(b).
    const own = officesOf(run, STATE)
      .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Attorney General', 'attorney-general', 1, STATE_DISTRICT, false],
      ['Commissioner of Agriculture', 'statewide-executive-other', 1, STATE_DISTRICT, false],
      [
        'Commissioner of the General Land Office',
        'oil-gas-land-commission',
        1,
        STATE_DISTRICT,
        false,
      ],
      ['Comptroller of Public Accounts', 'state-treasurer', 1, STATE_DISTRICT, false],
      [
        'Employees Retirement System of Texas Board of Trustees, Elected Trustee',
        'pension-board',
        3,
        STATE_DISTRICT,
        false,
      ],
      ['Governor', 'governor', 1, STATE_DISTRICT, false],
      ['Lieutenant Governor', 'statewide-executive-other', 1, STATE_DISTRICT, false],
      ['Railroad Commissioner', 'oil-gas-land-commission', 3, STATE_DISTRICT, false],
    ]);
    // The family's share of the full-state check: its one unit, the state, has its offices, and
    // no placeholder is made. Stage 2's refs: 31 Senate districts, 150 House districts, 38
    // congressional districts and the two U.S. Senate seats.
    expect(run.expand.counts['placeholder']).toBe(0);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([31, 150, 38, 2]);
    // No statewide office has a pay figure: the appropriations act's amounts are ceilings (D-317).
    for (const title of ['Commissioner of Agriculture', 'Railroad Commissioner']) {
      expect([office(title).pay_kind, office(title).pay_amount_cents], title).toEqual([null, null]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. The Commissioner of Agriculture is elected
    // with the Governor every four years from 2026 (Agric. Code § 11.004; the Secretary of State's
    // 2026 list of offices); one Railroad Commissioner every two years for six (Const. art. 16,
    // § 30(b)): group A in 2026, group B in 2028, group C in 2030, beyond the window.
    expect(dates('Commissioner of Agriculture')).toEqual(CYCLE_2026);
    expect(dates('Governor')).toEqual(CYCLE_2026);
    expect(dates('Railroad Commissioner')).toEqual([...CYCLE_2026, ...CYCLE_2028]);
    // The retirement system's board holds the trustees' elections (§ 815.003(d)): no state date,
    // so the office's next election reads "not known yet" (D-923).
    expect(
      dates('Employees Retirement System of Texas Board of Trustees, Elected Trustee'),
    ).toEqual([]);
    expect(run.expand.counts['election_years_unknown']).toBe(1);
  });

  it('the new offices file with the state chair at the statewide fee', () => {
    const shape = (title: string, date: string) => {
      const election = electionsOf(run, office(title).slug).find(
        (e) => e.kind === 'primary' && e.election_date === date && e.party === 'republican',
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]);
    };
    // The 2026 guide: 8 November to 8 December 2025 (6 p.m.); the 2028 page: 13 November to
    // 13 December 2027 at 6:00 PM; § 172.024(a)(2): $3,750; § 172.022(a)(1): the state chair.
    expect(shape('Commissioner of Agriculture', '2026-03-03')).toEqual([
      ['party_primary', '2025-11-08', '2025-12-08', '18:00', 375_000, 'the state chair'],
    ]);
    expect(shape('Railroad Commissioner', '2028-03-07')).toEqual([
      ['party_primary', '2027-11-13', '2027-12-13', '18:00', 375_000, 'the state chair'],
    ]);
  });

  it('House and Senate districts elect one member each on their cycles', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:48001',
      'tiger:sldl:48150',
      'tiger:sldu:48001',
      'tiger:sldu:48006',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'TX',
        stateFips: '48',
        stateName: 'Texas',
        today: TODAY,
        now: NOW,
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .sort((a, b) => (a.district_key < b.district_key ? -1 : 1));
    expect(
      chamberRefs.map((r) => [r.district_key, r.seats, r.schedule, r.track_set, r.term_years]),
    ).toEqual([
      ['tiger:sldl:48001', 1, 'tx_state_general', 'tx_partisan', 2],
      ['tiger:sldl:48150', 1, 'tx_state_general', 'tx_partisan', 2],
      ['tiger:sldu:48001', 1, 'tx_state_general', 'tx_partisan', 4],
      ['tiger:sldu:48006', 1, 'tx_state_general', 'tx_partisan', 4],
    ]);
    // Const. art. 3, §§ 3, 4: Representatives every two years; the Senate in two halves, District
    // 1 in group B (2026) and District 6 in group A (2024, then 2028).
    const contestsOf = (key: string) => {
      const ref = chamberRefs.find((r) => r.district_key === key);
      if (ref === undefined) {
        throw new Error(`no ref ${key}`);
      }
      return officeContests(ref, 'TX', rules, TODAY).contests.map(
        (c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`,
      );
    };
    expect(contestsOf('tiger:sldl:48001')).toEqual([...CYCLE_2026, ...CYCLE_2028]);
    expect(contestsOf('tiger:sldu:48001')).toEqual(CYCLE_2026);
    expect(contestsOf('tiger:sldu:48006')).toEqual(CYCLE_2028);
  });
});
