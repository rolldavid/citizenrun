// Colorado's statewide family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over the saved state unit and stage 2's office refs. Every
// expected value is written by hand from the fragment, the saved units and the cited sections,
// never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coRules } from '@citizenrun/rules/states/co';
import { coHolidays } from '@citizenrun/rules/states/co/holidays';
import { coStatewidePart } from '@citizenrun/rules/states/co/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { GROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:CO';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['co_county_general', 'co_local_odd', 'co_state_primary'],
  trackSets: ['co_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'CO',
  holidays: coHolidays,
  parts: [coStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'co-statewide-'));
  const templatePath = join(dir, 'co.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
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

function deadlines(title: string, kind: string, party: string | null) {
  const election = electionsOf(run, office(title).slug).find(
    (e) => e.kind === kind && e.party === party,
  );
  return run.deadlines.tracks
    .filter((t) => t.election_key === election?.source_key)
    .map((t) => [t.track, t.closes_on, t.closes_time])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

const EXECUTIVES = [
  ['Governor of Colorado', 'governor'],
  ['Lieutenant Governor of Colorado', 'statewide-executive-other'],
  ['Colorado Secretary of State', 'secretary-of-state'],
  ['Colorado Attorney General', 'attorney-general'],
  ['Colorado State Treasurer', 'state-treasurer'],
] as const;

const TRUSTEES = [
  ['Colorado PERA Board of Trustees, State Division Trustee', 3],
  ['Colorado PERA Board of Trustees, School Division Trustee', 4],
  ['Colorado PERA Board of Trustees, Local Government Division Trustee', 1],
  ['Colorado PERA Board of Trustees, Judicial Division Trustee', 1],
  ['Colorado PERA Board of Trustees, Retiree Trustee', 2],
  ['Colorado PERA Board of Trustees, Denver Public Schools Division Trustee', 1],
] as const;

describe('CO statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'CO' })).toEqual({ ok: true });
  });

  it('applies only the verified column for the year, withholding the split Senate rate in 2026', async () => {
    const current =
      'https://content.leg.colorado.gov/agencies/legislative-council-staff/salaries-legislators-statewide-elected-officials-and-county';
    const next =
      'https://content.leg.colorado.gov/sites/default/files/2026-05/r26-190-update-legislator-and-statewide-elected-official-salary-information-on-ga-website-accessible_0.pdf';
    const { knownRefs } = await loadPilotUnits(UNITS);
    const districts = knownRefs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('CO', r.district_key, r.slug));
    const input = await knownInput({
      state: 'CO',
      stateFips: '08',
      stateName: 'Colorado',
      districts,
      rules,
    });
    const currentRates = [13_463_200, 10_202_700, 10_202_700, 11_767_700, 10_202_700];
    const nextRates = [14_923_000, 10_608_600, 12_862_100, 17_000_000, 13_038_500];
    for (const [today, proof, source] of [
      ['2026-12-31', 'pay', current],
      ['2027-01-01', 'next_pay', next],
      ['2027-12-31', 'next_pay', next],
      ['2028-01-01', 'next_pay', undefined],
      ['2026-12-31', 'next_pay', undefined],
      ['2027-01-01', 'pay', undefined],
    ] as const) {
      const grounded = { ...run.template.grounded };
      for (const index of EXECUTIVES.keys())
        grounded['statewide.' + String(index) + '.' + proof] = GROUNDED;
      grounded['legislature.1.' + proof] = GROUNDED;
      if (proof === 'next_pay') grounded['legislature.0.pay'] = GROUNDED;
      const template = { ...run.template, grounded };
      const now = new Date(today);
      const { drafts } = statewideOffices({
        stateFips: '08',
        stateName: 'Colorado',
        statePopulation: null,
        template: run.template.template,
        ctx: {
          out: template,
          rules,
          state: 'CO',
          today,
          now,
          newestRetrievedOn: null,
          relevanceDefaults: new Map(),
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      });
      for (const [index, [title]] of EXECUTIVES.entries()) {
        const draft = drafts.find((d) => d.office.title === title);
        const expected =
          source === undefined ? null : (source === current ? currentRates : nextRates)[index];
        expect(draft?.office.pay_annual_cents, title).toBe(expected);
        expect(draft?.office.field_meta['pay_annual_cents']?.source_url, title).toBe(source);
        expect(draft?.ref.pay_annual_cents).toBeNull();
      }
      const known = buildKnownBodies({ ...input, today, now, template });
      expect(known.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(65);
      expect(known.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(35);
      for (const member of known.offices) {
        const applies =
          source === next || (source === current && member.office_type_id === 'state-house');
        expect(member.pay_annual_cents, today).toBe(
          applies ? (source === next ? 5_080_200 : 4_756_100) : null,
        );
        expect(member.field_meta['pay_annual_cents']?.source_url, today).toBe(
          applies ? source : undefined,
        );
      }
      expect(known.officeRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
    }
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CO',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...coStatewidePart.schedules, ...coStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide entries are the five executive officers and the PERA trustees', () => {
    // Colo. Const. art. IV, sec. 1(1); C.R.S. 24-51-203(1)(b) to (f) and (h).
    expect(
      fragment.template.statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value ?? null,
        entry.schedule,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 'co_state_executive'],
      ['lieutenant-governor', 'statewide-executive-other', 1, 'co_state_executive'],
      ['secretary-of-state', 'secretary-of-state', 1, 'co_state_executive'],
      ['attorney-general', 'attorney-general', 1, 'co_state_executive'],
      ['state-treasurer', 'state-treasurer', 1, 'co_state_executive'],
      ['pera-trustee-state-division', 'pension-board', 3, 'co_pension_board'],
      ['pera-trustee-school-division', 'pension-board', 4, 'co_pension_board'],
      ['pera-trustee-local-government-division', 'pension-board', 1, 'co_pension_board'],
      ['pera-trustee-judicial-division', 'pension-board', 1, 'co_pension_board'],
      ['pera-trustee-retiree', 'pension-board', 2, 'co_pension_board'],
      ['pera-trustee-denver-public-schools', 'pension-board', 1, 'co_pension_board'],
    ]);
    // The twelve member-elected seats of the sixteen trustees.
    const trustees = fragment.template.statewide.filter((e) => e.office_type === 'pension-board');
    expect(trustees.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(12);
  });

  it('the senate groups name every district once', () => {
    // Colo. Const. art. V, sec. 45: 35 senators; the Secretary of State's 2026 offices up for
    // election list the four-year seats of group A.
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      [
        'A',
        [
          '1',
          '3',
          '4',
          '7',
          '8',
          '9',
          '11',
          '15',
          '20',
          '22',
          '24',
          '25',
          '27',
          '30',
          '32',
          '34',
          '35',
        ],
        4,
        2026,
      ],
      [
        'B',
        [
          '2',
          '5',
          '6',
          '10',
          '12',
          '13',
          '14',
          '16',
          '17',
          '18',
          '19',
          '21',
          '23',
          '26',
          '28',
          '29',
          '31',
          '33',
        ],
        4,
        2024,
      ],
    ]);
    const all = (senate?.district_groups ?? []).flatMap((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(all.map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 35 }, (_, i) => i + 1),
    );
  });

  it('each saved unit expands to its offices', () => {
    // The five executive officers and the six member-elected PERA trustee entries, each on the
    // state's own district; nothing else of this family's lands on the state unit.
    expect(officesOf(run, STATE)).toHaveLength(11);
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.partisan],
        title,
      ).toEqual([type, 1, 'tiger:state:08', true]);
    }
    for (const [title, seats] of TRUSTEES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.placeholder],
        title,
      ).toEqual(['pension-board', seats, 'tiger:state:08', false]);
    }
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 35 senators (Colo. Const. art. V, sec. 45) and 65 representatives on the SLDU and SLDL
    // districts, eight members of Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const of = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type);
    expect([
      of('state-senate').length,
      of('state-house').length,
      of('us-house').length,
      of('us-senate').length,
    ]).toEqual([35, 65, 8, 2]);
    expect(
      of('state-senate')
        .map((r) => r.district_key)
        .sort(),
    ).toEqual(
      Array.from({ length: 35 }, (_, i) => `tiger:sldu:080${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('elections follow the schedules', () => {
    // The window holds 2026 and not 2030. The four-year executive terms began in January 2023
    // (Colo. Const. art. IV, sec. 1(1)), so 2026 elects them: the primary on the last Tuesday in
    // June (30 June 2026, C.R.S. 1-4-101(1)) for each party of the 2026 primary list, and the
    // general on 3 November.
    for (const title of [
      'Governor of Colorado',
      'Colorado Secretary of State',
      'Colorado Attorney General',
      'Colorado State Treasurer',
    ]) {
      expect(dates(title), title).toEqual([
        '2026-06-30 primary democratic',
        '2026-06-30 primary libertarian',
        '2026-06-30 primary republican',
        '2026-06-30 primary unity',
        '2026-11-03 general',
        '2030-06-25 primary democratic',
        '2030-06-25 primary libertarian',
        '2030-06-25 primary republican',
        '2030-06-25 primary unity',
        '2030-11-05 general',
      ]);
    }
    // The Lieutenant Governor is chosen by the governor candidate (1-4-502(3)(a)): the general only.
    expect(dates('Lieutenant Governor of Colorado')).toEqual([
      '2026-11-03 general',
      '2030-11-05 general',
    ]);
    // The PERA board sets its own elections (24-51-203(2)(a)): no contest.
    for (const [title] of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the petition, write-in and unaffiliated deadlines are the 2026 calendar dates', () => {
    // The 2026 calendar: party petitions due 18 March; the write-in affidavit 67 days before the
    // primary (24 April) and 110 days before the general (16 July); unaffiliated petitions by
    // 5 p.m. on the 117th day before the general (9 July).
    expect(deadlines('Governor of Colorado', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-03-18', null],
      ['write_in', '2026-04-24', null],
    ]);
    expect(deadlines('Governor of Colorado', 'general', null)).toEqual([
      ['independent', '2026-07-09', '17:00'],
      ['write_in', '2026-07-16', null],
    ]);
    expect(deadlines('Lieutenant Governor of Colorado', 'general', null)).toEqual([
      ['independent', '2026-07-09', '17:00'],
      ['write_in', '2026-07-16', null],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/co, expanded with the
// registered module over this family's saved state unit. Every expected value is written by hand
// from the fragment's entries and the sections they quote.
describe('Colorado statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'co');
  const CRS = (title: string) => `https://olls.info/crs/crs2026-title-${title}.pdf`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: coRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function slugOf(title: string): string {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return only.slug;
  }

  function powerRows(title: string): (readonly [string, number, string | null, string | null])[] {
    const slug = slugOf(title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const);
  }

  /** An entry's powers as rows, in the expansion's order (by power id). */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('C.R.S. 24-51-206(1)');
  });

  it('statute powers carry their quotes', () => {
    // The veto (Const. art. IV, sec. 11), and the appointment of three PERA trustees
    // (24-51-203(1)(g)), the public utilities commission (40-2-101(1)(b)), the commissioner of
    // insurance (10-1-104(1)), the energy and carbon management commission (34-60-104.3(2)(a)),
    // the state land board (Const. art. IX, sec. 9(1)) and the labor department's head
    // (24-1-121(1)).
    expect(powerRows('Governor of Colorado').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['insurance-rate-review', 1, CRS('10')],
      ['labor-law-enforcement', 1, CRS('24')],
      ['oil-gas-permits', 1, CRS('34')],
      ['pension-investment', 1, CRS('24')],
      ['state-land-leasing', 1, CRS('00')],
      ['state-legislation', 2, CRS('00')],
      ['utility-rates', 1, CRS('40')],
    ]);
    // The Secretary supervises the elections the county clerks conduct and alone makes the
    // election rules (1-1-107(1)(a), (2)(a)).
    expect(powerRows('Colorado Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 2, CRS('01')],
      ['election-rules-enforcement', 3, CRS('01')],
    ]);
    // The wage act among the laws the Attorney General may enforce (24-31-101(1)(i)(X)).
    expect(powerRows('Colorado Attorney General').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['labor-law-enforcement', 2, CRS('24')],
    ]);
    // The Treasurer invests the state's idle money (24-36-113(1)(a)) and sits on the PERA board
    // (24-51-203(1)(a)).
    expect(powerRows('Colorado State Treasurer').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, CRS('24')],
      ['public-fund-investment', 3, CRS('24')],
    ]);
    // The PERA board has complete control of the fund's investment (24-51-206(1)).
    for (const [title] of TRUSTEES) {
      expect(
        powerRows(title).map((r) => [r[0], r[1], r[2]]),
        title,
      ).toEqual([['pension-investment', 3, CRS('24')]]);
    }
    // Each row carries its entry's quote and source.
    for (const [title, key] of [
      ['Governor of Colorado', 'governor'],
      ['Colorado Secretary of State', 'secretary-of-state'],
      ['Colorado Attorney General', 'attorney-general'],
      ['Colorado State Treasurer', 'state-treasurer'],
      ['Colorado PERA Board of Trustees, School Division Trustee', 'pera-trustee-school-division'],
    ] as const) {
      expect(powerRows(title), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRows('Colorado State Treasurer').find((r) => r[0] === 'public-fund-investment')?.[3],
    ).toBe(
      'Whenever there are moneys in the state treasury that are not immediately required to be disbursed, the state treasurer is authorized to invest the same in fixed income securities denominated in United States dollars.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Lieutenant Governor has no national default and carries its cited constitutional
    // gubernatorial succession power (Colo. Const. art. IV, § 13(1)).
    expect(entry('lieutenant-governor').powers).toEqual([
      {
        power: 'state-legislation',
        relevance: 1,
        citation: 'Colo. Const. art. IV, § 13(1)',
        source_url: 'https://olls.info/crs/crs2026-title-00.pdf',
        quote:
          'In the case of the death, impeachment, conviction of a felony, or resignation of the governor, the office of governor shall be vacant and the lieutenant governor shall take the oath of office and shall become governor.',
      },
    ]);
    const lieutenant = slugOf('Lieutenant Governor of Colorado');
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === lieutenant)
        .map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([['state-legislation', 1, 'https://olls.info/crs/crs2026-title-00.pdf']]);
    // Both chambers carry their constitutional lawmaking powers with quotes.
    expect(
      merged.template.template.legislature.map((c) => c.powers.map((p) => [p.power, p.relevance])),
    ).toEqual([
      [
        ['state-legislation', 2],
        ['state-health-law', 2],
      ],
      [
        ['state-legislation', 2],
        ['state-health-law', 2],
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Const. art. V, sec. 4 (age, citizenship, a year in the district), art. VII, sec. 6 (a
    // qualified elector), art. XII, sec. 4 (the conviction bar) and art. V, sec. 8 (no other
    // office). The chambers set every kind of the state's common rows, so none merges in.
    const expected = [
      ['min_age', '25'],
      ['residency', 'resident of the district for the twelve months before the election'],
      ['registered_voter', 'qualified elector'],
      [
        'outside_employment_ban',
        'may not hold another office under the United States or Colorado, except attorney-at-law, notary public or in the militia',
      ],
      ['other', 'United States citizen'],
      [
        'other',
        'not convicted of embezzlement of public moneys, bribery, perjury, solicitation of bribery or subornation of perjury',
      ],
    ];
    for (const type of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual(expected);
    }
  });

  it('terms start as the law says', () => {
    // Const. art. IV, sec. 1(1): the executive officers' terms commence on the second Tuesday of
    // January after the election, so the 2026 winners take office on 12 January 2027.
    for (const key of [
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-treasurer',
    ]) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'tue' },
        year_offset: 1,
      });
      expect(rule?.citation, key).toBe('Colo. Const. art. IV, sec. 1(1)');
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-12');
    }
    // Const. art. V, sec. 7 starts a legislator's term on the convening of the first regular
    // session (scheduled by joint resolution; 2027-01-11 per HJR26-1031).
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        kind: 'dates',
        dates: {
          '2020': '2021-01-13',
          '2022': '2023-01-09',
          '2024': '2025-01-08',
          '2026': '2027-01-11',
        },
        fallback: null,
      });
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2026) : null,
        chamber.office_type,
      ).toBe('2027-01-11');
    }
    expect(
      merged.template.template.statewide
        .filter((e) => e.office_type === 'pension-board')
        .map((e) => e.term_start),
    ).toEqual([null, null, null, null, null, null]);
  });
});
