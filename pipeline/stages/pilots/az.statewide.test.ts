// Arizona's statewide family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over the saved state unit and stage 2's office refs. Every
// expected value is written by hand from the fragment, the saved units and the cited sections,
// never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azRules } from '@citizenrun/rules/states/az';
import { azHolidays } from '@citizenrun/rules/states/az/holidays';
import { azStatewidePart } from '@citizenrun/rules/states/az/statewide';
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
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'az', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:AZ';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['az_county_general', 'az_local_odd', 'az_state_primary'],
  trackSets: ['az_nonpartisan', 'az_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'AZ',
  holidays: azHolidays,
  parts: [azStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'az-statewide-'));
  const templatePath = join(dir, 'az.yaml');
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
    (e) => e.kind === kind && e.party === party && e.election_date.startsWith('2026'),
  );
  return run.deadlines.tracks
    .filter((t) => t.election_key === election?.source_key)
    .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

/** The 2026 primary's five party ballots and the general election. */
const PARTISAN_2026 = [
  '2026-07-21 primary democratic',
  '2026-07-21 primary green',
  '2026-07-21 primary libertarian',
  '2026-07-21 primary no_labels',
  '2026-07-21 primary republican',
  '2026-11-03 general',
];

const EXECUTIVES = [
  ['Governor of Arizona', 'governor'],
  ['Lieutenant Governor of Arizona', 'statewide-executive-other'],
  ['Arizona Secretary of State', 'secretary-of-state'],
  ['Arizona Attorney General', 'attorney-general'],
  ['Arizona State Treasurer', 'state-treasurer'],
  ['Arizona State Mine Inspector', 'statewide-executive-other'],
] as const;

describe('AZ statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'AZ' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'AZ',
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
      [...new Set([...azStatewidePart.schedules, ...azStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide entries are the executive officers, the Mine Inspector and the Commission', () => {
    // Ariz. Const. art. 5, sec. 1(A) (the superintendent is the schools family's); art. 19;
    // art. 15, sec. 1(B).
    expect(
      fragment.template.statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value ?? null,
        entry.schedule,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 'az_state_executive', null],
      ['lieutenant-governor', 'statewide-executive-other', 1, 'az_state_executive', 'Q115549231'],
      ['secretary-of-state', 'secretary-of-state', 1, 'az_state_executive', null],
      ['attorney-general', 'attorney-general', 1, 'az_state_executive', null],
      ['state-treasurer', 'state-treasurer', 1, 'az_state_executive', 'Q7603593'],
      ['state-mine-inspector', 'statewide-executive-other', 1, 'az_state_executive', 'Q140132119'],
      ['corporation-commission', 'utility-commission', 5, 'az_corp_comm', 'Q140132182'],
    ]);
  });

  it('the Corporation Commission is one statewide office with its seats', () => {
    const entry = fragment.template.statewide.find((e) => e.key === 'corporation-commission');
    expect([entry?.seats.arrangement, entry?.body_size?.value, entry?.term_years?.value]).toEqual([
      'at_large',
      5,
      4,
    ]);
    // Two seats elected in 2022 and 2026 (group A), three in 2024 (group B).
    expect(entry?.stagger.map((g) => [g.group, g.seats, g.every, g.first])).toEqual([
      ['A', 2, 4, 2026],
      ['B', 3, 4, 2024],
    ]);
    // On 1 December 2026 the next election is 3 November 2028, group B's: three seats up.
    const found = office('Arizona Corporation Commissioner');
    expect([found.office_type_id, found.seats, found.body_size, found.seats_up_next]).toEqual([
      'utility-commission',
      5,
      5,
      3,
    ]);
  });

  it('the House entry elects two together', () => {
    // Ariz. Const. art. 4, pt. 2, sec. 1(1): two members from each of the thirty districts.
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect([
      house?.seats_per_district?.count.value,
      house?.seats_per_district?.arrangement,
      house?.seats_per_district?.count.citation,
    ]).toEqual([2, 'together', 'Ariz. Const. art. 4, pt. 2, sec. 1(1)']);
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    expect(senate?.seats_per_district).toBeNull();
    for (const chamber of fragment.template.legislature) {
      expect(
        chamber.district_groups.map((g) => [g.group, g.districts, g.every, g.first]),
        chamber.office_type,
      ).toEqual([['A', 'all', 2, 2026]]);
      expect([chamber.term_years?.value, chamber.term_limit_terms?.value]).toEqual([2, 4]);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The six executive offices and the Commission, each on the state's own district; nothing
    // else of this family's lands on the state unit.
    expect(officesOf(run, STATE)).toHaveLength(7);
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.partisan, found.placeholder],
        title,
      ).toEqual([type, 1, 'tiger:state:04', true, false]);
    }
    expect(office('Arizona Corporation Commissioner').district_key).toBe('tiger:state:04');
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 30 senators and 30 two-member House districts on the SLDU and SLDL layers, nine members of
    // Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const of = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type);
    expect([
      of('state-senate').length,
      of('state-house').length,
      of('us-house').length,
      of('us-senate').length,
    ]).toEqual([30, 30, 9, 2]);
    expect(of('state-house').every((r) => r.seats === 2)).toBe(true);
    expect(
      of('state-senate')
        .map((r) => r.district_key)
        .sort(),
    ).toEqual(
      Array.from({ length: 30 }, (_, i) => `tiger:sldu:040${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('elections follow the schedules', () => {
    // 2026 elects the executive officers and the Mine Inspector (every fourth year from 1970): the
    // primary on the second to last Tuesday in July (21 July 2026, A.R.S. 16-201) for each party
    // ballot, and the general on 3 November (16-211).
    for (const title of [
      'Governor of Arizona',
      'Arizona Secretary of State',
      'Arizona Attorney General',
      'Arizona State Treasurer',
      'Arizona State Mine Inspector',
    ]) {
      expect(dates(title), title).toEqual([
        ...PARTISAN_2026,
        '2030-07-23 primary democratic',
        '2030-07-23 primary green',
        '2030-07-23 primary libertarian',
        '2030-07-23 primary no_labels',
        '2030-07-23 primary republican',
        '2030-11-05 general',
      ]);
    }
    // The Lieutenant Governor runs on the governor nominee's ticket (art. 5, sec. 1(C)).
    expect(dates('Lieutenant Governor of Arizona')).toEqual([
      '2026-11-03 general',
      '2030-11-05 general',
    ]);
    // The Commission is elected every even year: 2026 (group A) and 2028 (group B, 18 July and
    // 7 November 2028).
    expect(dates('Arizona Corporation Commissioner')).toEqual([
      ...PARTISAN_2026,
      '2028-07-18 primary democratic',
      '2028-07-18 primary green',
      '2028-07-18 primary libertarian',
      '2028-07-18 primary no_labels',
      '2028-07-18 primary republican',
      '2028-11-07 general',
    ]);
  });

  it('the filing deadlines are the 2026 calendar dates', () => {
    // The 2026 calendar: nomination papers and petitions 23 February to 23 March (by 5:00 p.m. with
    // the Secretary of State, 16-311(E)); write-ins open online on Saturdays, 21 February for
    // the primary and 6 June for the general. They close 22 May for the primary and 4 September
    // for the general (16-312(B), 5:00 p.m.); the nomination other than by primary in the
    // primary's window (16-341(C), no hour stated).
    expect(deadlines('Governor of Arizona', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-02-23', '2026-03-23', '17:00'],
      ['write_in', '2026-02-21', '2026-05-22', '17:00'],
    ]);
    expect(deadlines('Governor of Arizona', 'general', null)).toEqual([
      ['independent', '2026-02-23', '2026-03-23', null],
      ['write_in', '2026-06-06', '2026-09-04', '17:00'],
    ]);
    // The running mate files nothing of its own.
    expect(deadlines('Lieutenant Governor of Arizona', 'general', null)).toEqual([]);
  });
});

describe('Arizona statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'az');
  const ARS = (path: string) => `https://www.azleg.gov/ars/${path}.htm`;
  const CONST = (path: string) => `https://www.azleg.gov/const/${path}.htm`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: azRules,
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
    expect(text).toContain('A.R.S. 40-360.07(A)');
  });

  it('statute powers carry their quotes', () => {
    // The veto (art. 5, sec. 7), the approval of the election procedures manual (16-452(B)) and
    // the appointment of the insurance director (20-141(A)), the Industrial Commission
    // (23-101(B)), five of the Oil and Gas Conservation Commission (27-514(B)), the ASRS board
    // (38-713(A)) and the State Land Commissioner (37-131(B)).
    expect(powerRows('Governor of Arizona').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-rules-enforcement', 2, ARS('16/00452')],
      ['insurance-rate-review', 1, ARS('20/00141')],
      ['labor-law-enforcement', 1, ARS('23/00101')],
      ['oil-gas-permits', 1, ARS('27/00514')],
      ['pension-investment', 1, ARS('38/00713')],
      ['state-land-leasing', 1, ARS('37/00131')],
      ['state-legislation', 2, CONST('5/7')],
    ]);
    // The chief state election officer, beside the counties that conduct elections (16-142(A)),
    // who prescribes the election rules in a manual the Governor and the Attorney General approve
    // (16-452(A), (B)).
    expect(powerRows('Arizona Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 2, ARS('16/00142')],
      ['election-rules-enforcement', 2, ARS('16/00452')],
    ]);
    // Enforces the election title in state elections, beside the filing officers (16-1021).
    expect(powerRows('Arizona Attorney General').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-rules-enforcement', 2, ARS('16/01021')],
    ]);
    // Invests the trust and treasury monies (35-313(A)).
    expect(powerRows('Arizona State Treasurer').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['public-fund-investment', 3, ARS('35/00313')],
    ]);
    // Rates and classifications (art. 15, sec. 3), rates, rules and contracts by order (40-203) and
    // the approval of every plant or line's certificate (40-360.07(A)).
    expect(powerRows('Arizona Corporation Commissioner').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['large-load-contracts', 3, ARS('40/00203')],
      ['utility-rates', 3, CONST('15/3')],
      ['utility-resource-plans', 3, ARS('40/00360-07')],
    ]);
    // Each row carries its entry's quote and source.
    for (const [title, key] of [
      ['Governor of Arizona', 'governor'],
      ['Arizona Secretary of State', 'secretary-of-state'],
      ['Arizona Attorney General', 'attorney-general'],
      ['Arizona State Treasurer', 'state-treasurer'],
      ['Arizona Corporation Commissioner', 'corporation-commission'],
    ] as const) {
      expect(powerRows(title), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRows('Arizona Corporation Commissioner').find((r) => r[0] === 'utility-rates')?.[3],
    ).toBe(
      'The corporation commission shall have full power to, and shall, prescribe just and reasonable classifications to be used and just and reasonable rates and charges to be made and collected, by public service corporations within the state for service rendered therein',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Lieutenant Governor and State Mine Inspector have no national defaults; each carries its
    // cited constitutional or statutory powers.
    expect(entry('lieutenant-governor').powers).toEqual([
      {
        power: 'state-legislation',
        relevance: 1,
        citation: 'Ariz. Const. art. V, § 6(A)',
        source_url: 'https://www.azleg.gov/const/5/6.htm',
        quote:
          "In the event of the death of the governor, or the governor's resignation, removal from office or permanent disability to discharge the duties of the office, the lieutenant governor shall succeed to the office of governor until a successor shall be elected and shall qualify.",
      },
    ]);
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === slugOf('Lieutenant Governor of Arizona'))
        .map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([['state-legislation', 1, 'https://www.azleg.gov/const/5/6.htm']]);
    expect(
      entry('state-mine-inspector').powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([
      ['labor-law-enforcement', 3, 'A.R.S. § 27-124(A)'],
      ['labor-law-enforcement', 3, 'A.R.S. § 27-307(A)'],
      ['soil-water-conservation', 2, 'A.R.S. § 27-902(A)'],
    ]);
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === slugOf('Arizona State Mine Inspector'))
        .map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([
      ['labor-law-enforcement', 3, 'https://www.azleg.gov/ars/27/00124.htm'],
      ['soil-water-conservation', 2, 'https://www.azleg.gov/ars/27/00902.htm'],
    ]);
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
    // Art. 4, pt. 2, sec. 2 (citizenship, age, three years in the state and one in the county);
    // art. 7, sec. 15 (a qualified elector, the state's common row); art. 4, pt. 2, secs. 4 and 5
    // (no other public office of profit or trust; no other office or public employment during the
    // term).
    const expected = [
      ['min_age', '25'],
      [
        'residency',
        'resident of Arizona for three years and of the county for one year before the election',
      ],
      ['registered_voter', 'qualified elector of the political division in which elected'],
      [
        'outside_employment_ban',
        'may not hold a public office of profit or trust under the United States or Arizona, except in the state militia, as notary public, justice of the peace, United States commissioner or fourth-class postmaster',
      ],
      [
        'outside_employment_ban',
        'during the term, may not hold another office or other employment of Arizona or of a county, city or town, except school trustee or public school teacher',
      ],
      ['other', 'United States citizen at the time of the election'],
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
    // Art. 5, sec. 1(A): the executive officers hold office for four years beginning on the first
    // Monday of January after the general election, so the 2026 winners take office on
    // 4 January 2027.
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
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(rule?.citation, key).toBe('Ariz. Const. art. 5, sec. 1(A)');
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-04');
    }
    // A.R.S. § 41-1101(A): legislature convenes on the second Monday of January (2027-01-11).
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2026) : null,
        chamber.office_type,
      ).toBe('2027-01-11');
    }
    expect(entry('state-mine-inspector').term_start).toBeNull();
    expect(entry('corporation-commission').term_start).toBeNull();
  });
});
