// Hawaii's statewide family (D-950, D-951): its fragment checked alone, and merged with the
// fixture template's smallest sections, validated with the family's rules part on Hawaii's state
// holidays, and expanded over the saved state unit and stage 2's office refs. Every expected value
// below is written by hand from the fragment and the cited sections. The test asserts only on this
// family's entries.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiHolidays } from '@citizenrun/rules/states/hi/holidays';
import { hiStatewidePart } from '@citizenrun/rules/states/hi/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'statewide.yaml');
const SAVED = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'hi', 'statewide');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:HI';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a county and a
 * city type, special districts and the party committee) that the part does not export, answered
 * with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: [
    'hi_county_general',
    'hi_local_odd',
    'hi_retention',
    'hi_state_general',
    'hi_state_primary',
  ],
  trackSets: ['hi_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'HI',
  holidays: hiHolidays,
  parts: [hiStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'hi-statewide-'));
  const templatePath = join(scratch, 'hi.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(SAVED),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The state unit's offices with a title, as [title, type, seats]. */
function stateOffices(title: string) {
  return officesOf(run, STATE).filter((o) => o.title === title);
}

function only(title: string, seats?: number) {
  const found = stateOffices(title).filter((o) => seats === undefined || o.seats === seats);
  expect(found, title).toHaveLength(1);
  const [office] = found;
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return office;
}

function dates(title: string, seats?: number): [string, string, string | null][] {
  return electionsOf(run, only(title, seats).slug).map((e) => [e.election_date, e.kind, e.party]);
}

const TRUSTEE = 'Office of Hawaiian Affairs Trustee';

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('HI statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'HI' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'HI',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('statewide offices: the Governor, the Lieutenant Governor, the trustees', async () => {
    // Haw. Const. art. V, §§ 1 and 2; art. XII, § 5 (an island seat each for Oahu, Kauai, Maui,
    // Molokai and Hawaii); the at-large seats in the two groups the Office of Elections publishes;
    // the retirement system's member trustees. Every department head is appointed (art. V, § 6).
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.map((e) => [e.key, e.office_type, e.schedule, e.track_set])).toEqual([
      ['governor', 'governor', 'hi_primary_general', 'hi_partisan'],
      ['lieutenant-governor', 'statewide-executive-other', 'hi_primary_general', 'hi_partisan'],
      ['oha-trustee-hawaii-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-kauai-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-maui-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-molokai-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-oahu-resident', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-at-large', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['oha-trustee-at-large-2024', 'statewide-executive-other', 'hi_oha', 'hi_nonpartisan'],
      ['ers-member-trustee', 'pension-board', 'hi_pension_board', 'hi_pension_board'],
    ]);
    // Trustees by residency seat: each island seat has one seat and its island in eligibility,
    // not a district; the groups elect in 2022 and 2024, every four years.
    const trustees = statewide.filter((e) => e.key.startsWith('oha-trustee-'));
    expect(
      trustees.map((e) => [
        e.key,
        e.seats.count?.value,
        e.stagger.map((g) => `${String(g.seats)}/${String(g.first)}/${String(g.every)}`),
        e.eligibility.map((x) => x.value),
        e.district,
        e.partisan?.value,
      ]),
    ).toEqual([
      [
        'oha-trustee-hawaii-resident',
        1,
        ['1/2024/4'],
        ['a resident of the island of Hawaii'],
        null,
        false,
      ],
      [
        'oha-trustee-kauai-resident',
        1,
        ['1/2024/4'],
        ['a resident of the island of Kauai'],
        null,
        false,
      ],
      [
        'oha-trustee-maui-resident',
        1,
        ['1/2022/4'],
        ['a resident of the island of Maui'],
        null,
        false,
      ],
      [
        'oha-trustee-molokai-resident',
        1,
        ['1/2024/4'],
        ['a resident of the island of Molokai'],
        null,
        false,
      ],
      [
        'oha-trustee-oahu-resident',
        1,
        ['1/2022/4'],
        ['a resident of the island of Oahu'],
        null,
        false,
      ],
      ['oha-trustee-at-large', 3, ['3/2022/4'], [], null, false],
      ['oha-trustee-at-large-2024', 1, ['1/2024/4'], [], null, false],
    ]);
    // Holders: the Lieutenant Governor from Wikidata, the trustees from the board's roster.
    expect(statewide.map((e) => [e.key, e.wikidata_position, e.roster_url !== null])).toEqual([
      ['governor', null, false],
      ['lieutenant-governor', 'Q912560', false],
      ...trustees.map((e) => [e.key, null, true]),
      ['ers-member-trustee', null, true],
    ]);
  });

  it('the chambers and the Senate groups', async () => {
    // Haw. Const. art. III, §§ 2 to 4; art. IV, §§ 7 and 8: 25 senators in two groups (13 and 12
    // districts), 51 representatives every two years.
    const own = await ownFragment();
    const chambers = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const [senate, house] = chambers;
    expect(senate?.office_type).toBe('state-senate');
    expect(senate?.term_years).toBeNull();
    expect(senate?.schedule).toBe('hi_senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      ['A', ['2', '5', '8', '9', '10', '11', '13', '14', '15', '17', '20', '21', '25'], 2, 2022],
      ['B', ['1', '3', '4', '6', '7', '12', '16', '18', '19', '22', '23', '24'], 2, 2022],
    ]);
    const all = senate?.district_groups.flatMap((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(new Set(all).size).toBe(25);
    expect([house?.office_type, house?.term_years?.value, house?.schedule]).toEqual([
      'state-house',
      2,
      'hi_primary_general',
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(hiStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(hiStatewidePart.trackSets));
    for (const id of [...hiStatewidePart.schedules, ...hiStatewidePart.trackSets]) {
      expect(id).toMatch(/^hi_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the Governor and Lieutenant Governor, the five island seats and the two
    // at-large groups of trustees (3 seats elected in 2022 and 2026, 1 in 2024 and 2028), and the
    // retirement system's member trustees (4 of the board's 8), all on the state's own district.
    const rows = officesOf(run, STATE)
      .map((o) => [o.title, o.office_type_id, o.seats, o.partisan, o.district_key] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] - b[2]));
    const island = (name: string) =>
      [
        `${TRUSTEE}, ${name} Resident`,
        'statewide-executive-other',
        1,
        false,
        'tiger:state:15',
      ] as const;
    expect(rows).toEqual([
      ['Governor of Hawaii', 'governor', 1, true, 'tiger:state:15'],
      ['Lieutenant Governor of Hawaii', 'statewide-executive-other', 1, true, 'tiger:state:15'],
      [
        'Member Trustee, Employees Retirement System of the State of Hawaii',
        'pension-board',
        4,
        // The fragment states no partisanship for the board's own election.
        null,
        'tiger:state:15',
      ],
      [`${TRUSTEE}, At-Large`, 'statewide-executive-other', 1, false, 'tiger:state:15'],
      [`${TRUSTEE}, At-Large`, 'statewide-executive-other', 3, false, 'tiger:state:15'],
      island('Hawaii'),
      island('Kauai'),
      island('Maui'),
      island('Molokai'),
      island('Oahu'),
    ]);
    expect(officesOf(run, STATE).filter((o) => o.placeholder)).toEqual([]);
  });

  it('stage 2 holds the 25 senate and 51 house districts and the federal offices', async () => {
    // Haw. Const. art. III, §§ 2 and 3: 25 senators and 51 representatives, one per district.
    const units = await loadPilotUnits(SAVED);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([25, 51, 2, 2]);
    // The labels the Senate groups name: the SLDU code without its leading zeros, 1 to 25.
    const labels = units.knownRefs
      .filter((r) => r.office_type_id === 'state-senate')
      .map((r) => String(Number(r.district_key.slice(-3))))
      .sort((a, b) => Number(a) - Number(b));
    expect(labels).toEqual(Array.from({ length: 25 }, (_, i) => String(i + 1)));
    const groups = fragment.template.legislature
      .find((c) => c.office_type === 'state-senate')
      ?.district_groups.flatMap((g) => (Array.isArray(g.districts) ? g.districts : []))
      .sort((a, b) => Number(a) - Number(b));
    expect(groups).toEqual(labels);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The Governor and Lieutenant Governor: 2026
    // (elected in 2022 and every four years, Haw. Const. art. V, §§ 1 and 2), a primary for each
    // party of the 2026 manual on the second Saturday of August and the general.
    const partisan2026: [string, string, string | null][] = [
      ['2026-08-08', 'primary', 'democratic'],
      ['2026-08-08', 'primary', 'libertarian'],
      ['2026-08-08', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ];
    expect(dates('Governor of Hawaii')).toEqual(partisan2026);
    expect(dates('Lieutenant Governor of Hawaii')).toEqual(partisan2026);
    // Trustees: the nonpartisan primary and the general of their group's year.
    const trustees2026: [string, string, string | null][] = [
      ['2026-08-08', 'primary', null],
      ['2026-11-03', 'general', null],
    ];
    const trustees2028: [string, string, string | null][] = [
      ['2028-08-12', 'primary', null],
      ['2028-11-07', 'general', null],
    ];
    expect(dates(`${TRUSTEE}, Maui Resident`)).toEqual(trustees2026);
    expect(dates(`${TRUSTEE}, Oahu Resident`)).toEqual(trustees2026);
    expect(dates(`${TRUSTEE}, At-Large`, 3)).toEqual(trustees2026);
    expect(dates(`${TRUSTEE}, Hawaii Resident`)).toEqual(trustees2028);
    expect(dates(`${TRUSTEE}, Kauai Resident`)).toEqual(trustees2028);
    expect(dates(`${TRUSTEE}, Molokai Resident`)).toEqual(trustees2028);
    expect(dates(`${TRUSTEE}, At-Large`, 1)).toEqual(trustees2028);
    // The board holds the member trustees' elections: no contest.
    expect(dates('Member Trustee, Employees Retirement System of the State of Hawaii')).toEqual([]);
  });

  it('the nomination paper: the party filer, the nonpartisan filer and the trustees', () => {
    // Due by 4:30 p.m. on the first Tuesday in June (2026-06-02), filed with the Office of
    // Elections; a candidate of no party files the same paper by the same day for the general.
    const tracks = (title: string, kind: string, party: string | null, seats?: number) => {
      const election = electionsOf(run, only(title, seats).slug).find(
        (e) => e.kind === kind && e.party === party,
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]);
    };
    expect(tracks('Governor of Hawaii', 'primary', 'democratic')).toEqual([
      ['party_primary', null, '2026-06-02', '16:30', 'Office of Elections'],
    ]);
    expect(tracks('Governor of Hawaii', 'general', null)).toEqual([
      ['independent', null, '2026-06-02', '16:30', 'Office of Elections'],
    ]);
    expect(tracks(`${TRUSTEE}, At-Large`, 'primary', null, 3)).toEqual([
      ['nonpartisan', null, '2026-06-02', '16:30', 'Office of Elections'],
    ]);
    expect(tracks(`${TRUSTEE}, At-Large`, 'general', null, 3)).toEqual([]);
    // 2028: the first Tuesday in June is June 6.
    expect(tracks(`${TRUSTEE}, Hawaii Resident`, 'primary', null)).toEqual([
      ['nonpartisan', null, '2028-06-06', '16:30', 'Office of Elections'],
    ]);
  });
});
