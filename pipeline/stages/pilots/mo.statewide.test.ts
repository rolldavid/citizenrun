// Missouri's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import { moHolidays } from '@citizenrun/rules/states/mo/holidays';
import { moStatewidePart } from '@citizenrun/rules/states/mo/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { GROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:MO';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['mo_county_general', 'mo_local_odd', 'mo_state_primary'],
  trackSets: ['mo_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'MO',
  holidays: moHolidays,
  parts: [moStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'mo-statewide-'));
  const templatePath = join(dir, 'mo.yaml');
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
    .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

const EXECUTIVES = [
  ['Governor of Missouri', 'governor'],
  ['Lieutenant Governor of Missouri', 'statewide-executive-other'],
  ['Missouri Secretary of State', 'secretary-of-state'],
  ['Missouri State Auditor', 'statewide-executive-other'],
  ['Missouri State Treasurer', 'state-treasurer'],
  ['Missouri Attorney General', 'attorney-general'],
] as const;

/** The member-elected trustees: RSMo 104.450, 104.160, 169.020, 50.1030, 56.809 and 57.958. */
const TRUSTEES = [
  ['Missouri State Employees’ Retirement System Board of Trustees, Employee Trustee', 2],
  ['Missouri State Employees’ Retirement System Board of Trustees, Retiree Trustee', 1],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Transportation Employee Trustee',
    1,
  ],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Highway Patrol Employee Trustee',
    1,
  ],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Transportation Retiree Trustee',
    1,
  ],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Highway Patrol Retiree Trustee',
    1,
  ],
  [
    'Public School and Education Employee Retirement Systems of Missouri Board of Trustees, Elected Trustee',
    4,
  ],
  ['Missouri County Employees’ Retirement Fund Board of Directors, Elected Director', 9],
  [
    'Missouri Prosecuting Attorneys and Circuit Attorneys’ Retirement System Board of Trustees, Trustee',
    5,
  ],
  ['Missouri Sheriffs’ Retirement System Board of Directors, Director', 5],
] as const;

describe('MO statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MO' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MO',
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
      [...moStatewidePart.schedules, ...moStatewidePart.trackSets].sort(),
    );
  });

  it("the Senate's groups are the even and the odd districts", () => {
    // Mo. Const. art. III, sec. 11: the even-numbered districts first in 1946, the odd in 1948;
    // the Secretary of State's 2024 and 2026 filing sheets: "17 State Senators – odd numbered
    // districts" (2024), "17 State Senators – even numbered districts" (2026).
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'even', 4, 2022],
      ['B', 'odd', 4, 2024],
    ]);
    expect(senate?.schedule).toBe('mo_senate');
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'all', 2, 2022],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:29',
      ]);
      expect(found.partisan, title).toBe(true);
    }
    for (const [title, seats] of TRUSTEES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        'pension-board',
        seats,
        'tiger:state:29',
      ]);
      expect(found.partisan, title).toBe(false);
    }
    expect(officesOf(run, STATE).filter((o) => o.office_type_id === 'pension-board')).toHaveLength(
      TRUSTEES.length,
    );
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 34 senators (Mo. Const. art. III, sec. 5), 163 representatives (art. III, sec. 3(a)), eight
    // members of Congress and two senators. The saved refs come from stage 2, which ran before
    // this fragment existed, so they carry no schedule: the chambers' years are the rules part's
    // test's (senate groups alternate) and stage 2's once the state is registered.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([34, 163, 8, 2]);
    expect(
      units.knownRefs.filter((r) => r.office_type_id === 'state-senate').map((r) => r.district_key),
    ).toContain('tiger:sldu:29034');
  });

  it('uses the FY27 rates for all six executives and the member rate for each chamber', async () => {
    const url = 'https://www.sos.mo.gov/CMSImages/AdRules/moreg/2026/v51n23Dec1/v51n23.pdf';
    const executives = EXECUTIVES.map(([title]) => office(title));
    expect(executives.map((o) => o.pay_annual_cents)).toEqual([
      14_509_500, 9_377_000, 11_682_300, 11_682_300, 11_682_300, 12_624_700,
    ]);
    for (const o of executives) expect(o.field_meta['pay_annual_cents']?.source_url).toBe(url);
    const { knownRefs } = await loadPilotUnits(UNITS);
    const districts = knownRefs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('MO', r.district_key, r.slug));
    const input = await knownInput({
      state: 'MO',
      stateFips: '29',
      stateName: 'Missouri',
      districts,
    });
    const grounded = {
      ...run.template.grounded,
      'legislature.0.pay': GROUNDED,
      'legislature.1.pay': GROUNDED,
    };
    for (const [today, inForce] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      for (const [type, count, amount] of [
        ['state-senate', 34, 4_177_000],
        ['state-house', 163, 4_218_700],
      ] as const) {
        const members = known.offices.filter((o) => o.office_type_id === type);
        expect(members).toHaveLength(count);
        for (const member of members) {
          expect(member.pay_annual_cents, today).toBe(inForce ? amount : null);
          expect(member.field_meta['pay_annual_cents']?.source_url, today).toBe(
            inForce ? url : undefined,
          );
        }
      }
      expect(known.officeRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
    }
  });

  it('elections follow the schedules', () => {
    // The officers elected at the presidential elections: the August 8, 2028 primary of each
    // established party and the November 7, 2028 general (Mo. Const. art. IV, sec. 17; RSMo 115.121).
    const presidential = [
      '2028-08-08 primary republican',
      '2028-08-08 primary democratic',
      '2028-08-08 primary libertarian',
      '2028-11-07 general',
    ];
    for (const [title] of EXECUTIVES) {
      if (title === 'Missouri State Auditor') {
        continue;
      }
      expect([...dates(title)].sort(), title).toEqual([...presidential].sort());
    }
    // The State Auditor: 2026, the August 4 primary and the November 3 general.
    expect([...dates('Missouri State Auditor')].sort()).toEqual(
      [
        '2026-08-04 primary republican',
        '2026-08-04 primary democratic',
        '2026-08-04 primary libertarian',
        '2026-11-03 general',
        '2030-08-06 primary democratic',
        '2030-08-06 primary libertarian',
        '2030-08-06 primary republican',
        '2030-11-05 general',
      ].sort(),
    );
    // Each board runs its trustees' election: no public contest.
    for (const [title] of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the filing window opens and closes at the stated hours', () => {
    // RSMo 115.349: 2028 is a leap year, so the last Tuesday in February is February 29; the last
    // Tuesday in March is March 28. The closing hour is 5:00 p.m.
    expect(deadlines('Governor of Missouri', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-02-29', '2028-03-28', '17:00'],
    ]);
    // 2026: the independent petition from November 6, 2024 to 5:00 p.m. on July 27, 2026; the
    // write-in declaration by 5:00 p.m. on October 23, 2026.
    expect(deadlines('Missouri State Auditor', 'general', null)).toEqual([
      ['independent', '2024-11-06', '2026-07-27', '17:00'],
      ['write_in', null, '2026-10-23', '17:00'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged template, the folder data/templates/mo/, with the
// registered module, over the same saved state unit. Every expected value is written by hand from
// the cited sections.
const MERGED = join(repoRoot(), 'data', 'templates', 'mo');
const RSMO = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
const constitution = (article: string, section: string, bid: number) =>
  `${RSMO}${article}%20%20%20%20${section}&bid=${String(bid)}&constit=y`;
const ART_III_4 = constitution('III', '4', 31742);
const ART_III_6 = constitution('III', '6', 31744);
const ART_III_12 = constitution('III', '12', 31750);
const ART_IV_15 = constitution('IV', '15', 31829);
const ART_VII_8 = constitution('VII', '8', 32001);

/** Each executive entry's key and the section that starts its term. */
const EXECUTIVE_TERMS = [
  ['governor', 'RSMo 26.015'],
  ['lieutenant-governor', 'RSMo 26.015'],
  ['secretary-of-state', 'RSMo 28.005'],
  ['state-auditor', 'RSMo 29.015'],
  ['state-treasurer', 'RSMo 30.005'],
  ['attorney-general', 'RSMo 27.010'],
] as const;

/** Each board's trustee entries and the section that vests the investment of its funds. */
const BOARD_POWERS = [
  [TRUSTEES[0][0], 'RSMo 104.440.1', `${RSMO}104.440`],
  [TRUSTEES[1][0], 'RSMo 104.440.1', `${RSMO}104.440`],
  [TRUSTEES[2][0], 'RSMo 104.150.1', `${RSMO}104.150`],
  [TRUSTEES[3][0], 'RSMo 104.150.1', `${RSMO}104.150`],
  [TRUSTEES[4][0], 'RSMo 104.150.1', `${RSMO}104.150`],
  [TRUSTEES[5][0], 'RSMo 104.150.1', `${RSMO}104.150`],
  [TRUSTEES[6][0], 'RSMo 169.020.1', `${RSMO}169.020`],
  [TRUSTEES[7][0], 'RSMo 50.1030.1', `${RSMO}50.1030`],
  [TRUSTEES[8][0], 'RSMo 56.809.13', `${RSMO}56.809`],
  [TRUSTEES[9][0], 'RSMo 57.958.1', `${RSMO}57.958`],
] as const;

describe('Missouri statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: moRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function mergedEntry(key: string) {
    const found = merged.template.template.statewide.filter((e) => e.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return only;
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => a.power_id.localeCompare(b.power_id));
  }

  function summary(title: string) {
    return powersOf(title).map((p) => [p.power_id, p.relevance, p.source_url]);
  }

  it('the merged folder carries this fragment', () => {
    // Other families add statewide entries of their own (the courts family's appellate judges).
    const own = fragment.template.statewide.map((e) => e.key);
    const keys = merged.template.template.statewide.map((e) => e.key);
    expect(keys.filter((key) => own.includes(key))).toEqual(own);
    for (const key of own) {
      expect(mergedEntry(key), key).toEqual(fragment.template.statewide.find((e) => e.key === key));
    }
    expect(merged.template.template.legislature).toEqual(fragment.template.legislature);
  });

  it('statute powers carry their quotes', () => {
    // Mo. Const. art. III, sec. 31 (every bill goes to the governor, whose veto two thirds of each
    // house may override, sec. 32) and art. IX, sec. 2(a) (the state board of education); the
    // governor appoints the Public Service Commission (RSMo 386.050) and three of the seven
    // trustees of the public school retirement system (169.020.2).
    expect(summary('Governor of Missouri')).toEqual([
      ['pension-investment', 1, `${RSMO}169.020`],
      ['state-education-policy', 1, constitution('IX', '2(a)', 31883)],
      ['state-legislation', 2, constitution('III', '31', 31771)],
      ['utility-rates', 1, `${RSMO}386.050`],
    ]);
    expect(
      powersOf('Governor of Missouri').find((p) => p.power_id === 'utility-rates')?.quote,
    ).toBe(
      'The commission shall consist of five members who shall be appointed by the governor, with the advice and consent of the senate,',
    );
    // Art. IV, sec. 10: president of the senate, with the deciding vote on a tie.
    expect(summary('Lieutenant Governor of Missouri')).toEqual([
      ['state-legislation', 1, constitution('IV', '10', 31822)],
    ]);
    // 115.225.1 and .3: the secretary approves the voting equipment the election authorities use
    // and writes the rules for computerized voting.
    expect(summary('Missouri Secretary of State')).toEqual([
      ['election-administration', 2, `${RSMO}115.225`],
      ['election-rules-enforcement', 2, `${RSMO}115.225`],
    ]);
    // Art. IV, sec. 15: the treasurer's depositaries are approved by the governor and the auditor.
    expect(summary('Missouri State Auditor')).toEqual([['public-fund-investment', 2, ART_IV_15]]);
    expect(summary('Missouri State Treasurer')).toEqual([
      ['pension-investment', 2, `${RSMO}104.450`],
      ['public-fund-investment', 2, ART_IV_15],
    ]);
    // 27.105: a concurrent duty, with the prosecuting attorneys, to enforce the gambling chapter.
    expect(
      powersOf('Missouri Attorney General').map((p) => [p.power_id, p.relevance, p.quote]),
    ).toEqual([
      [
        'charging-decisions',
        2,
        'The attorney general shall have a concurrent duty to enforce the provisions of chapter 572.',
      ],
    ]);
    // Each board invests its system's funds.
    expect(BOARD_POWERS).toHaveLength(TRUSTEES.length);
    for (const [title, citation, url] of BOARD_POWERS) {
      expect(summary(title), title).toEqual([['pension-investment', 3, url]]);
      const entry = merged.template.template.statewide.find((e) => e.title === title);
      expect(
        entry?.powers.map((p) => p.citation),
        title,
      ).toEqual([citation]);
    }
    // Every row carries its entry's quote and page.
    for (const entry of merged.template.template.statewide) {
      const want = entry.powers
        .map((p) => [p.power, p.relevance, p.quote, p.source_url])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(
        powersOf(entry.title).map((p) => [p.power_id, p.relevance, p.quote, p.source_url]),
        entry.key,
      ).toEqual(want);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The attorney general's labor-law-enforcement default is not carried: the director of the
    // department of labor investigates wages (290.510) and the employee sues (290.527).
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('Missouri Attorney General').map(([id]) => id)).not.toContain(
      'labor-law-enforcement',
    );
    // The treasurer's investment default of 3 is 2: the depositaries need the governor's and the
    // auditor's approval (art. IV, sec. 15).
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    // Both chambers carry their constitutional lawmaking powers with quotes.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2],
        ['state-health-law', 2],
      ]);
    }
    expect([...(defaults.get('state-senate') ?? [])]).toEqual([
      ['state-legislation', 3],
      ['state-health-law', 2],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. III, secs. 6 and 4 (age, years a voter, a year in the district), art. VII, sec. 8
    // (citizenship and a year in the state, for every civil office) and art. III, sec. 12 (no
    // lucrative office or employment under the United States, the state or a municipality).
    const shared = [
      ['residency', 'resident of Missouri for one year before the election', ART_VII_8],
      [
        'outside_employment_ban',
        'may not hold a lucrative office or employment under the United States, Missouri or a municipality of it',
        ART_III_12,
      ],
    ];
    const senate = chamberEligibility(merged.template, 'state-senate', `${STATE}|state-senate`);
    expect(senate?.map((e) => [e.kind, e.value, e.source_url])).toEqual([
      ['min_age', '30', ART_III_6],
      ['residency', 'resident of the district for one year before the election', ART_III_6],
      ...shared,
      ['other', 'a qualified voter of the state for three years before the election', ART_III_6],
      ['other', 'United States citizen', ART_VII_8],
      [
        'other',
        'not found guilty of and has not pled guilty to a felony',
        'https://revisor.mo.gov/main/OneSection.aspx?section=115.306',
      ],
    ]);
    const house = chamberEligibility(merged.template, 'state-house', `${STATE}|state-house`);
    expect(house?.map((e) => [e.kind, e.value, e.source_url])).toEqual([
      ['min_age', '24', ART_III_4],
      [
        'residency',
        'resident of the county or district for one year before the election',
        ART_III_4,
      ],
      ...shared,
      ['other', 'a qualified voter for two years before the election', ART_III_4],
      ['other', 'United States citizen', ART_VII_8],
      [
        'other',
        'not found guilty of and has not pled guilty to a felony',
        'https://revisor.mo.gov/main/OneSection.aspx?section=115.306',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // RSMo 26.015, 27.010, 28.005, 29.015 and 30.005: noon on the second Monday in January next
    // after the election.
    for (const [key, citation] of EXECUTIVE_TERMS) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation], key).toEqual([
        { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
        citation,
      ]);
    }
    // A governor elected on 7 November 2028 takes office on Monday 8 January 2029; the auditor
    // elected on 3 November 2026 on Monday 11 January 2027.
    const governor = mergedEntry('governor').term_start?.value;
    const auditor = mergedEntry('state-auditor').term_start?.value;
    expect([
      governor === undefined ? null : termStartDate(governor, 2028),
      auditor === undefined ? null : termStartDate(auditor, 2026),
    ]).toEqual(['2029-01-08', '2027-01-11']);
    // Three boards' terms run from the first day of January next following the election
    // (50.1030.1, 56.809.1, 57.958.1).
    for (const [key, citation] of [
      ['cerf-director', 'RSMo 50.1030.1'],
      ['pacars-trustee', 'RSMo 56.809.1'],
      ['sheriffs-retirement-director', 'RSMo 57.958.1'],
    ] as const) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation], key).toEqual([
        { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        citation,
      ]);
    }
    const cerf = mergedEntry('cerf-director').term_start?.value;
    expect(cerf === undefined ? null : termStartDate(cerf, 2026)).toBe('2027-01-01');
    // The other boards' statutes state no start a rule can hold (104.450 none; 104.160 and
    // 169.020.3 a first of July whose year depends on when the board holds its election).
    for (const key of [
      'mosers-employee-trustee',
      'mosers-retiree-trustee',
      'mpers-transportation-employee-trustee',
      'mpers-patrol-employee-trustee',
      'mpers-transportation-retiree-trustee',
      'mpers-patrol-retiree-trustee',
      'psrs-peers-elected-trustee',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
    // Mo. Const. art. III, sec. 20: General Assembly convenes Wednesday after first Monday of Jan.
    expect(
      merged.template.template.legislature.map((c) =>
        c.term_start === null ? null : termStartDate(c.term_start.value, 2026),
      ),
    ).toEqual(['2027-01-06', '2027-01-06']);
  });
});
