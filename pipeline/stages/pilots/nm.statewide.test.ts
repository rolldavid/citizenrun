// New Mexico's statewide family (D-950): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected
// value is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nmRules } from '@citizenrun/rules/states/nm';
import { nmHolidays } from '@citizenrun/rules/states/nm/holidays';
import { nmStatewidePart } from '@citizenrun/rules/states/nm/statewide';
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
import { GROUNDED, UNGROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:NM';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types and party committee) that this family's part does not export, answered with no
 * contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['nm_county_general', 'nm_local_odd', 'nm_state_primary'],
  trackSets: ['nm_nonpartisan', 'nm_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'NM',
  holidays: nmHolidays,
  parts: [nmStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nm-statewide-'));
  const templatePath = join(dir, 'nm.yaml');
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
  ['Governor of New Mexico', 'governor', 16_971_400],
  ['Lieutenant Governor of New Mexico', 'statewide-executive-other', 14_471_400],
  ['New Mexico Secretary of State', 'secretary-of-state', 14_471_400],
  ['New Mexico Attorney General', 'attorney-general', 15_471_400],
  ['New Mexico State Auditor', 'statewide-executive-other', 14_471_400],
  ['New Mexico State Treasurer', 'state-treasurer', 14_471_400],
  ['New Mexico Commissioner of Public Lands', 'oil-gas-land-commission', 14_971_400],
] as const;

const TRUSTEES = [
  ['New Mexico PERA Retirement Board, State Coverage Plan Member', 4],
  ['New Mexico PERA Retirement Board, Municipal Coverage Plan Member', 4],
  ['New Mexico PERA Retirement Board, Retired Member', 2],
] as const;

describe('NM statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NM' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NM',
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
      [...new Set([...nmStatewidePart.schedules, ...nmStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide entries are the seven executive officers and the PERA elected members', () => {
    // N.M. Const. art. V, sec. 1; NMSA 1978, § 10-11-130(B)(3) to (5). The Public Regulation
    // Commission is appointed from 2023 (art. XI, sec. 1(B)) and has no entry.
    expect(
      fragment.template.statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value ?? null,
        entry.schedule,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 'nm_state_executive', null],
      ['lieutenant-governor', 'statewide-executive-other', 1, 'nm_state_executive', null],
      ['secretary-of-state', 'secretary-of-state', 1, 'nm_state_executive', null],
      ['attorney-general', 'attorney-general', 1, 'nm_state_executive', null],
      ['state-auditor', 'statewide-executive-other', 1, 'nm_state_executive', 'Q17090708'],
      ['state-treasurer', 'state-treasurer', 1, 'nm_state_executive', 'Q17090715'],
      [
        'commissioner-of-public-lands',
        'oil-gas-land-commission',
        1,
        'nm_state_executive',
        'Q17090701',
      ],
      ['pera-board-state-coverage-plan-members', 'pension-board', 4, 'nm_pension_board', null],
      ['pera-board-municipal-coverage-plan-members', 'pension-board', 4, 'nm_pension_board', null],
      ['pera-board-retired-members', 'pension-board', 2, 'nm_pension_board', null],
    ]);
    expect(fragment.template.statewide.some((e) => e.office_type === 'utility-commission')).toBe(
      false,
    );
  });

  it('records no salary only with explicit proof before the 2029 transition', async () => {
    const { knownRefs } = await loadPilotUnits(UNITS);
    const districts = knownRefs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('NM', r.district_key, r.slug));
    const input = await knownInput({
      state: 'NM',
      stateFips: '35',
      stateName: 'New Mexico',
      districts,
    });
    for (const [today, mark, amount] of [
      ['2026-12-20', GROUNDED, 0],
      ['2028-12-31', GROUNDED, 0],
      ['2029-01-01', GROUNDED, null],
      ['2026-12-20', UNGROUNDED, null],
    ] as const) {
      const grounded = {
        ...run.template.grounded,
        'legislature.0.pay': mark,
        'legislature.1.pay': mark,
      };
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      expect(known.offices).toHaveLength(112);
      for (const office of known.offices) {
        expect(office.pay_kind, today).toBe(amount === null ? null : 'none');
        expect(office.pay_annual_cents, today).toBe(amount);
        if (amount === 0)
          expect(office.field_meta['pay_kind']?.quote).toContain('per diem and mileage');
      }
      expect(known.officeRefs.every((ref) => ref.pay_annual_cents === null)).toBe(true);
    }
  });

  it('the legislature elects the senate every four years and the house every two', () => {
    expect(
      fragment.template.legislature.map((chamber) => [
        chamber.office_type,
        chamber.district_groups,
        chamber.term_years?.value ?? null,
        chamber.seats_per_district,
      ]),
    ).toEqual([
      ['state-senate', [{ group: 'A', districts: 'all', every: 4, first: 2024 }], 4, null],
      ['state-house', [{ group: 'A', districts: 'all', every: 2, first: 2026 }], 2, null],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The seven executive offices and the three PERA entries, each on the state's own district.
    expect(officesOf(run, STATE)).toHaveLength(10);
    for (const [title, type, pay] of EXECUTIVES) {
      const found = office(title);
      expect(
        [
          found.office_type_id,
          found.seats,
          found.district_key,
          found.partisan,
          found.pay_annual_cents,
        ],
        title,
      ).toEqual([type, 1, 'tiger:state:35', true, pay]);
    }
    for (const [title, seats] of TRUSTEES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.placeholder],
        title,
      ).toEqual(['pension-board', seats, 'tiger:state:35', false]);
    }
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 42 senators and 70 representatives from single-member districts (N.M. Const. art. IV,
    // sec. 3(B), (C)), three members of Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const of = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type);
    expect([
      of('state-senate').length,
      of('state-house').length,
      of('us-house').length,
      of('us-senate').length,
    ]).toEqual([42, 70, 3, 2]);
    expect(
      of('state-senate')
        .map((r) => r.district_key)
        .sort(),
    ).toEqual(
      Array.from({ length: 42 }, (_, i) => `tiger:sldu:350${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('elections follow the schedules', () => {
    // The window holds 2026 and not 2030. The executive offices are elected in 2026 (the 2026
    // proclamation): the primary on the first Tuesday after the first Monday in June (2 June 2026,
    // NMSA 1978, § 1-8-11) for the Democratic and Republican parties, and the general on 3
    // November (N.M. Const. art. XX, sec. 6).
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual([
        '2026-06-02 primary democratic',
        '2026-06-02 primary republican',
        '2026-11-03 general',
        '2030-06-04 primary democratic',
        '2030-06-04 primary republican',
        '2030-11-05 general',
      ]);
    }
    // The retirement board's rules conduct its elections (10-11-130(C)): no contest.
    for (const [title] of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the filing days are the 2026 calendar dates', () => {
    // The 2026 proclamation: statewide declarations on Tuesday 3 February, write-ins on Tuesday 17
    // March; the candidate guide: independents and general write-ins on Thursday 25 June; each
    // between 9:00 a.m. and 5:00 p.m.
    expect(deadlines('Governor of New Mexico', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-02-03', '17:00'],
      ['write_in', '2026-03-17', '17:00'],
    ]);
    expect(deadlines('New Mexico State Auditor', 'general', null)).toEqual([
      ['independent', '2026-06-25', '17:00'],
      ['write_in', '2026-06-25', '17:00'],
    ]);
  });
});

describe('New Mexico statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'nm');
  const CONST = 'https://nmonesource.com/nmos/c/en/5916/1/document.do';
  const NMSA = (id: number) =>
    `https://nmonesource.com/nmos/nmsa-unanno/en/${String(id)}/1/document.do`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: nmRules,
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
    expect(text).toContain('NMSA 1978, § 10-11-132');
  });

  it('statute powers carry their quotes', () => {
    // The veto (Const. art. IV, sec. 22(A)); the appointment of the public regulation commission
    // (art. XI, sec. 1(B)), of two of the educational retirement board's members (22-11-3(B)(6))
    // and of the secretary of workforce solutions (9-26-5(A)); the chair of the state investment
    // council, which acts by majority vote (6-8-2(B)).
    expect(powerRows('Governor of New Mexico').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['labor-law-enforcement', 1, NMSA(18509)],
      ['pension-investment', 1, NMSA(18522)],
      ['public-fund-investment', 2, NMSA(18506)],
      ['state-legislation', 2, CONST],
      ['utility-rates', 1, CONST],
    ]);
    // The president of the senate votes only when the senate is equally divided (art. V, sec. 8).
    expect(powerRows('Lieutenant Governor of New Mexico').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['state-legislation', 1, CONST],
    ]);
    // The Secretary supervises the elections the county clerks conduct (1-2-2(A)), makes the
    // Election Code's rules (1-2-1(B)(2)) and sits on the PERA board (10-11-130(B)(1)).
    expect(powerRows('New Mexico Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 2, NMSA(18502)],
      ['election-rules-enforcement', 3, NMSA(18502)],
      ['pension-investment', 2, NMSA(18510)],
    ]);
    // One of three who may sue under the Healthy Workplaces Act (50-17-10(B)).
    expect(powerRows('New Mexico Attorney General').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['labor-law-enforcement', 2, NMSA(18553)],
    ]);
    // Invests idle state money with the state board of finance's consent (6-10-10(I)) and sits on
    // the PERA board (10-11-130(B)(2)).
    expect(powerRows('New Mexico State Treasurer').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, NMSA(18510)],
      ['public-fund-investment', 2, NMSA(18506)],
    ]);
    // Issues the state's oil and gas leases (19-10-1), names one of the oil conservation
    // commission's three members (70-2-4) and sits on the state investment council (6-8-2(A)).
    expect(
      powerRows('New Mexico Commissioner of Public Lands').map((r) => [r[0], r[1], r[2]]),
    ).toEqual([
      ['oil-gas-permits', 1, NMSA(18573)],
      ['public-fund-investment', 2, NMSA(18506)],
      ['state-land-leasing', 3, NMSA(18519)],
    ]);
    // The retirement board invests the funds (10-11-132).
    for (const [title] of TRUSTEES) {
      expect(
        powerRows(title).map((r) => [r[0], r[1], r[2]]),
        title,
      ).toEqual([['pension-investment', 3, NMSA(18510)]]);
    }
    // Each row carries its entry's quote and source.
    for (const [title, key] of [
      ['Governor of New Mexico', 'governor'],
      ['Lieutenant Governor of New Mexico', 'lieutenant-governor'],
      ['New Mexico Secretary of State', 'secretary-of-state'],
      ['New Mexico Attorney General', 'attorney-general'],
      ['New Mexico State Treasurer', 'state-treasurer'],
      ['New Mexico Commissioner of Public Lands', 'commissioner-of-public-lands'],
      ['New Mexico PERA Retirement Board, Retired Member', 'pera-board-retired-members'],
    ] as const) {
      expect(powerRows(title), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRows('New Mexico Commissioner of Public Lands').find(
        (r) => r[0] === 'state-land-leasing',
      )?.[3],
    ).toBe(
      'The commissioner of public lands hereinafter referred to as the "commissioner" is hereby authorized to execute and issue in the name of the state of New Mexico, as lessor, leases for the exploration, development and production of oil and natural gas, from any lands belonging to the state of New Mexico, or held in trust by the state under grants from the United States of America,',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The State Auditor carries quoted public-fund-investment oversight from the Office of the
    // State Auditor.
    expect(entry('state-auditor').powers.map((p) => [p.power, p.relevance, p.source_url])).toEqual([
      ['public-fund-investment', 2, 'https://www.osa.nm.gov/'],
    ]);
    expect(powerRows('New Mexico State Auditor')).toEqual(asRows(entry('state-auditor').powers));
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
    // Const. art. IV, sec. 3(A) (age, residence in the district, no other office of trust or
    // profit) and art. VII, sec. 2(A) (a citizen, a legal resident of the state, a qualified
    // elector).
    const rest = [
      [
        'residency',
        'resident of the district; a member who removes his residence from it is deemed to have resigned',
      ],
      ['residency', 'legal resident of New Mexico'],
      ['registered_voter', 'qualified elector of New Mexico'],
      [
        'outside_employment_ban',
        'may not hold an office of trust or profit with the state, a county or the national government, except notary public and unsalaried militia officer',
      ],
      ['other', 'United States citizen'],
    ];
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual([['min_age', age], ...rest]);
    }
  });

  it('terms start as the law says', () => {
    // Const. art. V, sec. 1: the seven executive officers' terms begin "on the first day of
    // January next after their election", so the 2026 winners take office on 1 January 2027.
    for (const key of [
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-auditor',
      'state-treasurer',
      'commissioner-of-public-lands',
    ]) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
      expect(rule?.citation, key).toBe('N.M. Const. art. V, sec. 1');
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-01');
    }
    // Art. IV, sec. 4 states the legislators' terms and election day and no start, and
    // § 10-11-130(D) states when some PERA terms expire, not when any begins: no rule is written
    // for either.
    expect(merged.template.template.legislature.map((c) => c.term_start)).toEqual([null, null]);
    expect(
      merged.template.template.statewide
        .filter((e) => e.office_type === 'pension-board')
        .map((e) => e.term_start),
    ).toEqual([null, null, null]);
  });
});
