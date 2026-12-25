// Montana's statewide family (D-950): its fragment checked alone, validated with the family's rules
// part and expanded over the saved state unit and stage 2's office refs. Every expected value is
// written by hand from the fragment and the cited sections, never computed by the code under test.
// The test asserts only on this family's entries.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtRules } from '@citizenrun/rules/states/mt';
import { mtHolidays } from '@citizenrun/rules/states/mt/holidays';
import { mtStatewidePart } from '@citizenrun/rules/states/mt/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt', 'statewide');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:MT';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['mt_county_general', 'mt_local_odd', 'mt_state_primary', 'mt_state_general'],
  trackSets: ['mt_nonpartisan', 'mt_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MT',
    holidays: mtHolidays,
    parts: [mtStatewidePart, stubSections],
  });
  dir = await mkdtemp(join(tmpdir(), 'mt-statewide-'));
  const templatePath = join(dir, 'mt.yaml');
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
  if (election === undefined) {
    throw new Error(`no ${kind} election of ${title}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.closes_time,
    t.petition_due,
  ]);
}

const COMMISSIONER = 'Montana Public Service Commissioner, District';

function entry(key: string) {
  const found = fragment.template.statewide.filter((e) => e.key === key);
  expect(found, key).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return only;
}

describe('MT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MT' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MT',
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
      [...new Set([...mtStatewidePart.schedules, ...mtStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide offices', () => {
    // Mont. Const. art. VI, § 1 (1); 69-1-104 (1); 3-2-401.
    expect(
      fragment.template.statewide.map((e) => [e.key, e.office_type, e.schedule, e.track_set]),
    ).toEqual([
      ['governor', 'governor', 'mt_executive', 'mt_partisan'],
      ['lieutenant-governor', 'statewide-executive-other', 'mt_executive', 'mt_partisan'],
      ['secretary-of-state', 'secretary-of-state', 'mt_executive', 'mt_partisan'],
      ['attorney-general', 'attorney-general', 'mt_executive', 'mt_partisan'],
      ['state-auditor', 'statewide-executive-other', 'mt_executive', 'mt_partisan'],
      ['public-service-commissioner-district-1', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-2', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-3', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-4', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['public-service-commissioner-district-5', 'utility-commission', 'mt_psc', 'mt_partisan'],
      ['clerk-of-the-supreme-court', 'statewide-executive-other', 'mt_clerk', 'mt_partisan'],
    ]);
    // Four-year executive terms elected with the presidential elections; the clerk's six years.
    expect(entry('governor').stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 2024 }]);
    expect(entry('clerk-of-the-supreme-court').stagger).toEqual([
      { group: 'A', seats: 1, every: 6, first: 2024 },
    ]);
    expect(entry('clerk-of-the-supreme-court').term_years?.value).toBe(6);
    // The four Open States offices carry no Wikidata position; the others carry theirs.
    expect(
      fragment.template.statewide.map((e) => [e.key, e.wikidata_position]).filter(([, q]) => q),
    ).toEqual([
      ['state-auditor', 'Q55623663'],
      ['public-service-commissioner-district-1', 'Q6904306'],
      ['public-service-commissioner-district-2', 'Q6904306'],
      ['public-service-commissioner-district-3', 'Q6904306'],
      ['public-service-commissioner-district-4', 'Q6904306'],
      ['public-service-commissioner-district-5', 'Q6904306'],
      ['clerk-of-the-supreme-court', 'Q115254796'],
    ]);
  });

  it('the commission is elected by district', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const commissioner = entry(`public-service-commissioner-district-${String(n)}`);
      expect(commissioner.seats.arrangement).toBe('by_district');
      expect(commissioner.seats.district_count?.value).toBe(1);
      expect(commissioner.seats.label_pattern).toBe(
        `Public Service Commission District ${String(n)}`,
      );
      expect(commissioner.stagger).toEqual([]);
      expect(commissioner.term_years?.value).toBe(4);
      expect(commissioner.term_years?.citation).toBe('MCA 69-1-105(1)');
    }
  });

  it('the senate groups follow the holdover assignment', () => {
    // Twenty-five holdover senators assigned for 2025-2026 (group B, elected 2026); the other 25
    // were elected in 2024 (art. V, § 3: "One-half of the senators shall be elected every two years").
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups ?? [];
    expect(groups.map((g) => [g.group, g.every, g.first])).toEqual([
      ['A', 4, 2024],
      ['B', 4, 2026],
    ]);
    const [a, b] = groups;
    const listA = Array.isArray(a?.districts) ? a.districts : [];
    const listB = Array.isArray(b?.districts) ? b.districts : [];
    expect(listB).toEqual([
      '1',
      '4',
      '6',
      '8',
      '9',
      '10',
      '11',
      '12',
      '14',
      '18',
      '19',
      '22',
      '23',
      '25',
      '28',
      '29',
      '31',
      '32',
      '34',
      '41',
      '42',
      '43',
      '48',
      '49',
      '50',
    ]);
    expect(listA).toHaveLength(25);
    expect([...listA, ...listB].map(Number).sort((x, y) => x - y)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(senate?.seats_per_district).toBeNull();
    expect(senate?.term_years?.value).toBe(4);
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect(house?.district_groups).toEqual([
      { group: 'A', districts: 'all', every: 2, first: 2024 },
    ]);
    expect(house?.term_years?.value).toBe(2);
    expect(house?.term_limit_terms?.value).toBe(4);
  });

  it('parties, federal offices and the common eligibility', () => {
    expect(fragment.template.parties_with_primaries).toEqual([
      'democratic',
      'libertarian',
      'republican',
    ]);
    expect(fragment.template.federal.us_house.schedule).toBe('mt_federal');
    expect(fragment.template.federal.us_senate.track_set).toBe('mt_partisan');
    expect(fragment.template.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', 'Mont. Const. art. IV, § 4'],
    ]);
  });
  it('each saved unit expands to its offices', () => {
    // The statewide entries on the state's own district; each commissioner on its district, which
    // no boundary layer draws yet (a parent fallback of the state).
    expect(
      officesOf(run, STATE)
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['Attorney General of Montana', 'attorney-general', 1, false, 'tiger:state:30'],
      [
        'Clerk of the Montana Supreme Court',
        'statewide-executive-other',
        1,
        false,
        'tiger:state:30',
      ],
      ['Governor of Montana', 'governor', 1, false, 'tiger:state:30'],
      ['Lieutenant Governor of Montana', 'statewide-executive-other', 1, false, 'tiger:state:30'],
      ...[1, 2, 3, 4, 5].map((n) => [
        `${COMMISSIONER} ${String(n)}`,
        'utility-commission',
        1,
        false,
        `parent_fallback:state:MT:public-service-commission-district-${String(n)}`,
      ]),
      ['Montana Secretary of State', 'secretary-of-state', 1, false, 'tiger:state:30'],
      ['Montana State Auditor', 'statewide-executive-other', 1, false, 'tiger:state:30'],
    ]);
    expect(officesOf(run, STATE).every((o) => o.partisan === true)).toBe(true);
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 50 senators and 100 representatives (Mont. Const. art. V; the districting plan), two members
    // of Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([50, 100, 2, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The executive officers in 2024 and every
    // four years: the three parties' primaries on 6 June 2028 (the first Tuesday after the first
    // Monday in June, 13-1-107 (1)) and the general on 7 November 2028 (13-1-104).
    const executive2028 = [
      '2028-06-06 primary democratic',
      '2028-06-06 primary libertarian',
      '2028-06-06 primary republican',
      '2028-11-07 general',
    ];
    for (const title of [
      'Governor of Montana',
      'Lieutenant Governor of Montana',
      'Montana Secretary of State',
      'Attorney General of Montana',
      'Montana State Auditor',
    ]) {
      expect(dates(title), title).toEqual(executive2028);
    }
    // Commissioners of districts 1 and 5 in 2022 and every four years (2 June and 3 November 2026);
    // districts 2, 3 and 4 in 2024 and every four years.
    const commission2026 = [
      '2026-06-02 primary democratic',
      '2026-06-02 primary libertarian',
      '2026-06-02 primary republican',
      '2026-11-03 general',
    ];
    const commission2030 = [
      '2030-06-04 primary democratic',
      '2030-06-04 primary libertarian',
      '2030-06-04 primary republican',
      '2030-11-05 general',
    ];
    expect(dates(`${COMMISSIONER} 1`)).toEqual([...commission2026, ...commission2030]);
    expect(dates(`${COMMISSIONER} 5`)).toEqual([...commission2026, ...commission2030]);
    for (const n of [2, 3, 4]) {
      expect(dates(`${COMMISSIONER} ${String(n)}`)).toEqual(executive2028);
    }
    // The clerk was elected in 2024 for six years (3-2-401): next in 2030, outside the window.
    expect(dates('Clerk of the Montana Supreme Court')).toEqual(commission2030);
  });

  it('the 2028 filing tracks', () => {
    // 105 and 90 days before 6 June 2028 are 22 February and 8 March (2028 is a leap year); the
    // write-in by 5 p.m. on the 90th day (13-10-211 (1)).
    expect(deadlines('Governor of Montana', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-02-22', '2028-03-08', '17:00', null],
      ['write_in', null, '2028-03-08', '17:00', null],
    ]);
    // The independent petition is filed by the day before the primary, Monday 5 June; its
    // signatures a week earlier, Monday 29 May, Memorial Day (1-1-216), so Tuesday 30 May
    // (1-1-307). The general's write-in: the 90th day before 7 November is 9 August.
    expect(deadlines('Governor of Montana', 'general', null)).toEqual([
      ['independent', null, '2028-06-05', null, '2028-05-30'],
      ['write_in', null, '2028-08-09', '17:00', null],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged template, the folder data/templates/mt/, with the
// registered module, over the same saved state unit. Every expected value is written by hand from
// the cited sections. The expansion writes an office's power rows in power id order.
const MERGED = join(repoRoot(), 'data', 'templates', 'mt');
const MCA = 'https://mca.legmt.gov/bills/mca/';
const ART_V_4 = `${MCA}title_0000/article_0050/part_0010/section_0040/0000-0050-0010-0040.html`;
const ART_V_9 = `${MCA}title_0000/article_0050/part_0010/section_0090/0000-0050-0010-0090.html`;
const ART_IV_4 = `${MCA}title_0000/article_0040/part_0010/section_0040/0000-0040-0010-0040.html`;
const ART_X_4 = `${MCA}title_0000/article_0100/part_0010/section_0040/0000-0100-0010-0040.html`;
const FIRST_MONDAY_OF_JANUARY_NEXT = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

describe('Montana statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mtRules,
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

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  function summary(title: string) {
    return powersOf(title).map((p) => [p.power_id, p.relevance, p.source_url]);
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

  it('statute powers carry their quotes', () => {
    // Mont. Const. art. VI, § 10 (the veto), art. X, § 4 (the land board) and § 9(3)(b) (the board
    // of public education); MCA 2-15-1808(3), 2-15-124(2) and 13-37-102(1) (the boards and the
    // commissioner the governor appoints).
    expect(summary('Governor of Montana')).toEqual([
      [
        'election-rules-enforcement',
        1,
        `${MCA}title_0130/chapter_0370/part_0010/section_0020/0130-0370-0010-0020.html`,
      ],
      [
        'oil-gas-permits',
        1,
        `${MCA}title_0020/chapter_0150/part_0010/section_0240/0020-0150-0010-0240.html`,
      ],
      [
        'pension-investment',
        1,
        `${MCA}title_0020/chapter_0150/part_0180/section_0080/0020-0150-0180-0080.html`,
      ],
      [
        'public-fund-investment',
        1,
        `${MCA}title_0020/chapter_0150/part_0180/section_0080/0020-0150-0180-0080.html`,
      ],
      [
        'state-education-policy',
        1,
        `${MCA}title_0000/article_0100/part_0010/section_0090/0000-0100-0010-0090.html`,
      ],
      ['state-land-leasing', 2, ART_X_4],
      [
        'state-legislation',
        2,
        `${MCA}title_0000/article_0060/part_0010/section_0100/0000-0060-0010-0100.html`,
      ],
    ]);
    expect(
      powersOf('Governor of Montana').find((p) => p.power_id === 'state-legislation')?.quote,
    ).toBe(
      'If he does not sign or veto the bill within 10 days after its delivery to him, it shall become law. The governor shall return a vetoed bill to the legislature with a statement of his reasons therefor.',
    );
    // 13-1-201 and 13-1-202(3): the chief election officer, whose directives the county election
    // administrators follow; campaign finance is the commissioner of political practices' (chapter 37).
    expect(summary('Montana Secretary of State')).toEqual([
      [
        'election-administration',
        2,
        `${MCA}title_0130/chapter_0010/part_0020/section_0010/0130-0010-0020-0010.html`,
      ],
      [
        'election-rules-enforcement',
        2,
        `${MCA}title_0130/chapter_0010/part_0020/section_0020/0130-0010-0020-0020.html`,
      ],
      ['state-land-leasing', 2, ART_X_4],
    ]);
    // 2-15-501(5): the attorney general may order a county attorney to prosecute.
    expect(summary('Attorney General of Montana')).toEqual([
      [
        'charging-decisions',
        2,
        `${MCA}title_0020/chapter_0150/part_0050/section_0010/0020-0150-0050-0010.html`,
      ],
      ['state-land-leasing', 2, ART_X_4],
    ]);
    // 33-16-211: the auditor, ex officio commissioner of insurance (2-15-1903), may prohibit a rate.
    expect(summary('Montana State Auditor')).toEqual([
      [
        'insurance-rate-review',
        2,
        `${MCA}title_0330/chapter_0160/part_0020/section_0110/0330-0160-0020-0110.html`,
      ],
      ['state-land-leasing', 2, ART_X_4],
    ]);
    expect(
      powersOf('Montana State Auditor').find((p) => p.power_id === 'state-land-leasing')?.quote,
    ).toBe(
      'The governor, superintendent of public instruction, auditor, secretary of state, and attorney general constitute the board of land commissioners. It has the authority to direct, control, lease, exchange, and sell school lands and lands which have been or may be granted for the support and benefit of the various state educational institutions, under such regulations and restrictions as may be provided by law.',
    );
    // 69-3-330(1) and 69-8-421(6)(a), for every district; the large-load default is not carried.
    for (const n of [1, 2, 3, 4, 5]) {
      const title = `${COMMISSIONER} ${String(n)}`;
      const rows = powersOf(title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual([
        [
          'utility-rates',
          3,
          `${MCA}title_0690/chapter_0030/part_0030/section_0300/0690-0030-0030-0300.html`,
        ],
        [
          'utility-resource-plans',
          3,
          `${MCA}title_0690/chapter_0080/part_0040/section_0210/0690-0080-0040-0210.html`,
        ],
      ]);
      expect(rows[1]?.quote, title).toBe(
        'The commission may approve or deny, in whole or in part, an application for approval of an electricity supply resource.',
      );
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The lieutenant governor and the clerk of the supreme court have no national defaults; each
    // carries its cited constitutional or statutory power.
    expect(
      powersOf('Lieutenant Governor of Montana').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      [
        'state-legislation',
        1,
        'https://mca.legmt.gov/bills/mca/title_0000/article_0060/part_0010/section_0040/0000-0060-0010-0040.html',
      ],
    ]);
    expect(
      powersOf('Clerk of the Montana Supreme Court').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      [
        'public-fund-investment',
        1,
        'https://mca.legmt.gov/bills/mca/title_0030/chapter_0020/part_0040/section_0040/0030-0020-0040-0040.html',
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. V, § 4 (a year in the state, six months in the county or district), art. IV, § 4 (a
    // qualified elector, the state's common row) and art. V, § 9 (no other office).
    const expected = [
      [
        'residency',
        'resident of Montana for at least one year before the general election',
        ART_V_4,
      ],
      [
        'residency',
        'resident of the county, or of the district when it spans more than one county, for six months before the general election',
        ART_V_4,
      ],
      ['registered_voter', 'qualified elector', ART_IV_4],
      [
        'outside_employment_ban',
        'may not hold an office under the United States or Montana (other than notary public or the militia) or be a member of Congress while a member',
        ART_V_9,
      ],
    ];
    for (const type of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(merged.template, type, `state:MT|${type}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        type,
      ).toEqual(expected);
    }
  });

  it('terms start as the law says', () => {
    // MCA 5-2-102 for both chambers; art. VI, § 1(2) for the executive officers; 69-1-105(1) for
    // the commissioners; 3-2-401 for the clerk: the first Monday of January after the election.
    const { template } = merged.template;
    expect(template.legislature.map((c) => [c.office_type, c.term_start?.value])).toEqual([
      ['state-senate', FIRST_MONDAY_OF_JANUARY_NEXT],
      ['state-house', FIRST_MONDAY_OF_JANUARY_NEXT],
    ]);
    expect(template.legislature[0]?.term_start?.citation).toBe('MCA 5-2-102');
    expect(template.legislature[0]?.term_start?.quote).toBe(
      'The term of service begins on the first Monday of January following the election.',
    );
    for (const key of [
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-auditor',
    ]) {
      const entry = mergedEntry(key);
      expect(entry.term_start?.value, key).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT);
      expect(entry.term_start?.citation, key).toBe('Mont. Const. art. VI, § 1(2)');
    }
    for (const n of [1, 2, 3, 4, 5]) {
      const entry = mergedEntry(`public-service-commissioner-district-${String(n)}`);
      expect(entry.term_start?.value).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT);
      expect(entry.term_start?.citation).toBe('MCA 69-1-105(1)');
    }
    const clerk = mergedEntry('clerk-of-the-supreme-court');
    expect(clerk.term_start?.value).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT);
    expect(clerk.term_start?.citation).toBe('MCA 3-2-401');
  });
});
