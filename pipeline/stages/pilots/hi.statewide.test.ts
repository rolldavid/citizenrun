// Hawaii's statewide family (D-950, D-951): its fragment checked alone, and merged with the
// fixture template's smallest sections, validated with the family's rules part on Hawaii's state
// holidays, and expanded over the saved state unit and stage 2's office refs. Every expected value
// below is written by hand from the fragment and the cited sections. The test asserts only on this
// family's entries.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { hiRules } from '@citizenrun/rules/states/hi';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiHolidays } from '@citizenrun/rules/states/hi/holidays';
import { hiStatewidePart } from '@citizenrun/rules/states/hi/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  HI_EXECUTIVES,
  HI_LEGISLATURE,
  HI_LEGISLATURE_2027,
  cachedPayInForce,
} from '../../pay/appropriations.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { district, knownInput, GROUNDED } from '../s02-known.fixtures.ts';
import { buildKnownBodies } from '../s02-known.ts';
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

  it('uses only the verified regular member column in force for the 76 districts', async () => {
    const districts = (await loadPilotUnits(SAVED)).knownRefs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('HI', r.district_key, r.slug));
    const input = await knownInput({
      state: 'HI',
      stateFips: '15',
      stateName: 'Hawaii',
      districts,
      rules,
    });
    for (const [today, mark, cents, url] of [
      ['2026-12-31', 'pay', 7_416_000, HI_LEGISLATURE],
      ['2027-01-01', 'next_pay', 9_789_600, HI_LEGISLATURE_2027],
      ['2027-12-31', 'next_pay', 9_789_600, HI_LEGISLATURE_2027],
      ['2028-01-01', 'next_pay', null, undefined],
      ['2026-12-31', 'next_pay', null, undefined],
      ['2027-01-01', 'pay', null, undefined],
    ] as const) {
      const grounded = {
        ...run.template.grounded,
        ['legislature.0.' + mark]: GROUNDED,
        ['legislature.1.' + mark]: GROUNDED,
      };
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const offices = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(offices).toHaveLength(76);
      expect(
        offices.every(
          (o) =>
            o.pay_annual_cents === cents && o.field_meta['pay_annual_cents']?.source_url === url,
        ),
        today,
      ).toBe(true);
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
    expect(
      cachedPayInForce({ source_url: HI_LEGISLATURE, quote: null }, '2027-01-01', 7_416_000),
    ).toBe(false);
  });

  it('keeps the verified executive column in force past its review date and never bases fees on it', async () => {
    const { relevanceDefaults } = await knownInput({});
    for (const [today, verified, amounts] of [
      ['2026-12-20', false, [null, null]],
      ['2026-12-20', true, [22_662_000, 22_532_400]],
      ['2027-06-30', true, [22_662_000, 22_532_400]],
      ['2027-07-01', true, [22_662_000, 22_532_400]],
    ] as const) {
      const grounded = verified
        ? { ...run.template.grounded, 'statewide.0.pay': GROUNDED, 'statewide.1.pay': GROUNDED }
        : run.template.grounded;
      const { drafts } = statewideOffices({
        template: run.template.template,
        stateFips: '15',
        stateName: 'Hawaii',
        statePopulation: null,
        ctx: {
          state: 'HI',
          out: { ...run.template, grounded },
          rules,
          today,
          now: new Date(today),
          relevanceDefaults,
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      });
      const executives = drafts.filter(({ office }) => office.title.endsWith('Governor of Hawaii'));
      expect(
        executives.map(({ office }) => office.pay_annual_cents),
        today,
      ).toEqual(amounts);
      expect(executives.every(({ ref }) => ref.pay_annual_cents === null)).toBe(true);
      if (amounts[0] !== null)
        expect(
          executives.every(
            ({ office }) => office.field_meta['pay_annual_cents']?.source_url === HI_EXECUTIVES,
          ),
        ).toBe(true);
    }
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
    const partisan2030: [string, string, string | null][] = [
      ['2030-08-10', 'primary', 'democratic'],
      ['2030-08-10', 'primary', 'libertarian'],
      ['2030-08-10', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(dates('Governor of Hawaii')).toEqual([...partisan2026, ...partisan2030]);
    expect(dates('Lieutenant Governor of Hawaii')).toEqual([...partisan2026, ...partisan2030]);
    // Trustees: the nonpartisan primary and the general of their group's year.
    const trustees2026: [string, string, string | null][] = [
      ['2026-08-08', 'primary', null],
      ['2026-11-03', 'general', null],
    ];
    const trustees2028: [string, string, string | null][] = [
      ['2028-08-12', 'primary', null],
      ['2028-11-07', 'general', null],
    ];
    const trustees2030: [string, string, string | null][] = [
      ['2030-08-10', 'primary', null],
      ['2030-11-05', 'general', null],
    ];
    expect(dates(`${TRUSTEE}, Maui Resident`)).toEqual([...trustees2026, ...trustees2030]);
    expect(dates(`${TRUSTEE}, Oahu Resident`)).toEqual([...trustees2026, ...trustees2030]);
    expect(dates(`${TRUSTEE}, At-Large`, 3)).toEqual([...trustees2026, ...trustees2030]);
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

// D-942: the statute pass, on the merged template (every family's fragment) with the composed
// module, over this family's saved state unit. Each expected value is copied by hand from the
// fragment and the cited sections.
const MERGED = join(repoRoot(), 'data', 'templates', 'hi');
const CONSTITUTION = 'https://lrb.hawaii.gov/constitution/';
const HRS = 'https://data.capitol.hawaii.gov/hrscurrent/';
const HRS_269_2 = `${HRS}Vol05_Ch0261-0319/HRS0269/HRS_0269-0002.htm`;
const HRS_88_24 = `${HRS}Vol02_Ch0046-0115/HRS0088/HRS_0088-0024.htm`;
const HRS_88_110 = `${HRS}Vol02_Ch0046-0115/HRS0088/HRS_0088-0110.htm`;
const HRS_10_5 = `${HRS}Vol01_Ch0001-0042F/HRS0010/HRS_0010-0005.htm`;
const HRS_13D_5 = `${HRS}Vol01_Ch0001-0042F/HRS0013D/HRS_0013D-0005.htm`;
const BOARD_OF_EDUCATION =
  'The governor shall nominate and, by and with the advice and consent of the senate, appoint the members of the board of education, as provided by law.';
const RETIREMENT_APPOINTEES =
  'Three citizens of the State who are not employees, two of whom shall have at least three years of experience providing financial services, including investments, to public, corporate, or private institutional clients, to be appointed by the governor, with the advice and consent of the senate, to serve for a term of six years each, one of the terms to expire January 1 of each odd-numbered year.';
const LEGISLATIVE_POWER =
  'The legislative power of the State shall be vested in a legislature, which shall consist of two houses, a senate and a house of representatives. Such power shall extend to all rightful subjects of legislation not inconsistent with this constitution or the Constitution of the United States.';
const RESIGN_TO_RUN =
  'an elected public officer resigns before running for another public office whose term begins before the end of the term held';

describe('Hawaii statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: hiRules,
      units: await loadPilotUnits(SAVED),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function mergedOffice(title: string, seats?: number) {
    const found = officesOf(merged, STATE).filter(
      (o) => o.title === title && (seats === undefined || o.seats === seats),
    );
    expect(found, title).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return office;
  }

  /** The office's power rows, by power id, as [id, relevance, source_url, quote]. */
  function powersOf(title: string, seats?: number): unknown[][] {
    const slug = mergedOffice(title, seats).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0))
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  it('statute powers carry their quotes', () => {
    // The Governor: signs or returns bills (art. III, § 16, shared with the Legislature), and
    // appoints the utilities commissioners, the Board of Education and three retirement trustees,
    // the last two with the Senate's consent (relevance 1: appoints whoever decides).
    expect(powersOf('Governor of Hawaii')).toEqual([
      ['pension-investment', 1, HRS_88_24, RETIREMENT_APPOINTEES],
      ['state-education-policy', 1, CONSTITUTION, BOARD_OF_EDUCATION],
      [
        'state-legislation',
        2,
        CONSTITUTION,
        'If the governor approves it, the governor shall sign it and it shall become law. If the governor does not approve such bill, the governor may return it, with the governor’s objections to the legislature.',
      ],
      [
        'utility-rates',
        1,
        HRS_269_2,
        'In appointing commissioners, the governor shall select persons who have had experience in accounting, business, engineering, government, finance, law, or other similar fields.',
      ],
    ]);
    // An OHA trustee: the board manages and invests the trust's proceeds (HRS § 10-5(1)); every
    // trustee seat carries the same board power.
    const trust: unknown[] = [
      'public-fund-investment',
      3,
      HRS_10_5,
      'The board shall have the power in accordance with law to: (1) Manage, invest, and administer the proceeds from the sale or other disposition of lands, natural resources, minerals, and income derived from whatever sources for native Hawaiians and Hawaiians',
    ];
    for (const island of ['Hawaii', 'Kauai', 'Maui', 'Molokai', 'Oahu']) {
      expect(powersOf(`${TRUSTEE}, ${island} Resident`), island).toEqual([trust]);
    }
    expect(powersOf(`${TRUSTEE}, At-Large`, 3)).toEqual([trust]);
    expect(powersOf(`${TRUSTEE}, At-Large`, 1)).toEqual([trust]);
    // The retirement system's board invests its funds (HRS § 88-110), as the type's default says.
    expect(powersOf('Member Trustee, Employees Retirement System of the State of Hawaii')).toEqual([
      [
        'pension-investment',
        3,
        HRS_88_110,
        'The board of trustees shall be trustees of the several funds of the system and may invest and reinvest such funds as authorized by this part and by law from time to time provided.',
      ],
    ]);
    // The Lieutenant Governor carries its cited constitutional succession and acting-governor row.
    expect(powersOf('Lieutenant Governor of Hawaii')).toEqual([
      [
        'state-legislation',
        1,
        `${CONSTITUTION}#articlev`,
        'When the office of governor is vacant, the lieutenant governor shall become governor. In the event of the absence of the governor from the State, or the governor’s inability to exercise and discharge the powers and duties of the governor’s office, such powers and duties shall devolve upon the lieutenant governor during such absence or disability.',
      ],
    ]);
    // Chambers (stage 2): the Senate's consent to the Board of Education and the retirement
    // trustees is a power beyond lawmaking, so its list replaces the defaults; the House keeps the
    // national defaults (an empty list).
    const [senate, house] = merged.template.template.legislature;
    expect(senate?.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote])).toEqual([
      ['state-legislation', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-health-law', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-education-policy', 1, CONSTITUTION, BOARD_OF_EDUCATION],
      ['pension-investment', 1, HRS_88_24, RETIREMENT_APPOINTEES],
    ]);
    expect(house?.office_type).toBe('state-house');
    expect(house?.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote])).toEqual([
      ['state-legislation', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-health-law', 2, CONSTITUTION, LEGISLATIVE_POWER],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Haw. Const. art. III, § 6: three years' residence in the State, the age of majority and
    // being a qualified voter of the district; § 8: no other public office under the State;
    // art. II, § 7: resign to run.
    const items = (type: 'state-senate' | 'state-house') =>
      chamberEligibility(merged.template, type, `state:HI|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    const tail = [
      ['outside_employment_ban', 'no other public office under the State', CONSTITUTION],
      ['resign_to_run', RESIGN_TO_RUN, CONSTITUTION],
      ['other', 'has reached the age of majority', CONSTITUTION],
    ];
    expect(items('state-senate')).toEqual([
      ['residency', 'a resident of Hawaii for at least three years', CONSTITUTION],
      [
        'registered_voter',
        'a qualified voter of the senatorial district before filing nomination papers and during the term',
        CONSTITUTION,
      ],
      ...tail,
    ]);
    expect(items('state-house')).toEqual([
      ['residency', 'a resident of Hawaii for at least three years', CONSTITUTION],
      [
        'registered_voter',
        'a qualified voter of the representative district before filing nomination papers and during the term',
        CONSTITUTION,
      ],
      ...tail,
    ]);
  });

  it('terms start as the law says', () => {
    // Haw. Const. art. V, §§ 1 and 2: the Governor's term, and the Lieutenant Governor's (the same
    // term), begin at noon on the first Monday in December after the election.
    const byKey = new Map(merged.template.template.statewide.map((e) => [e.key, e]));
    const december = {
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    };
    for (const key of ['governor', 'lieutenant-governor']) {
      const rule = byKey.get(key)?.term_start;
      if (rule === null || rule === undefined) {
        throw new Error(`no term start for ${key}`);
      }
      expect(rule.value, key).toEqual(december);
      expect(rule.source_url, key).toBe(CONSTITUTION);
      expect(termStartDate(rule.value, 2022), key).toBe('2022-12-05');
      expect(termStartDate(rule.value, 2026), key).toBe('2026-12-07');
    }
    // Haw. Const. art. III, sec. 4 and HRS 13D-5(a): legislators and OHA trustees begin on the
    // day of the general election.
    const electionDay = { kind: 'days_after_election', days: 0, nth_weekday: null };
    expect(merged.template.template.legislature.map((c) => c.term_start?.value)).toEqual([
      electionDay,
      electionDay,
    ]);
    const trustees = merged.template.template.statewide.filter((e) =>
      e.key.startsWith('oha-trustee-'),
    );
    expect(trustees).toHaveLength(7);
    for (const entry of trustees) {
      expect(entry.term_start?.value, entry.key).toEqual(electionDay);
      expect([entry.term_years?.value, entry.term_years?.source_url], entry.key).toEqual([
        4,
        HRS_13D_5,
      ]);
    }
    // The retirement trustees' six-year terms (HRS § 88-24(2)); the statute names when a term
    // ends, not the election it follows, so no start is written.
    const ers = byKey.get('ers-member-trustee');
    expect([ers?.term_years?.value, ers?.term_years?.source_url, ers?.term_start]).toEqual([
      6,
      HRS_88_24,
      null,
    ]);
  });
});
