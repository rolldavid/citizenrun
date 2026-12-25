// New Jersey's statewide family (D-950, D-951): its fragment checked alone, validated as a whole
// template and expanded over the saved state unit and stage 2's office refs with the family's rules
// part on New Jersey's legal holidays. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The test
// asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njHolidays } from '@citizenrun/rules/states/nj/holidays';
import { njStatewidePart } from '@citizenrun/rules/states/nj/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj', 'statewide');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const STATE = 'state:NJ';
const STATE_DISTRICT = 'tiger:state:34';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['nj_local_odd', 'nj_state_general', 'nj_state_primary'],
  trackSets: ['nj_nonpartisan', 'nj_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'NJ',
  holidays: njHolidays,
  parts: [njStatewidePart, stubSections],
});

let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nj-statewide-'));
  const templatePath = join(dir, 'nj.yaml');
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
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

const GOVERNOR = 'Governor of New Jersey';
const LIEUTENANT_GOVERNOR = 'Lieutenant Governor of New Jersey';
const PERS =
  "Public Employees' Retirement System Board of Trustees, members elected by the members of the system";
const TPAF =
  "Teachers' Pension and Annuity Fund Board of Trustees, teacher members elected by the members of the fund";
const PFRS =
  "Police and Firemen's Retirement System Board of Trustees, members elected by the members and retirees of the system";

describe('NJ statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NJ' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const fragment = await fragmentTemplateForTest(FRAGMENT);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NJ',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of [
      'statewide',
      'legislature',
      'federal',
      'calendar_pages',
      'parties_with_primaries',
      'eligibility_common',
    ]) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('the statewide offices of the constitution and the retirement systems', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // Art. V, § I, ¶¶ 1, 4 and 5; art. XI, § III, ¶ 1: the Governor and Lieutenant Governor,
    // elected conjointly every fourth year from 1949. Every other department head is appointed
    // (art. V, § IV, ¶¶ 2 and 3). The three retirement boards' member-elected seats.
    expect(
      statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value,
        entry.term_years?.value,
        entry.stagger.map((group) => `${String(group.first)}+${String(group.every)}`).join(),
        entry.schedule,
        entry.track_set,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 4, '2025+4', 'nj_governor', 'nj_partisan', null],
      [
        'lieutenant-governor',
        'statewide-executive-other',
        1,
        4,
        '2025+4',
        'nj_lieutenant_governor',
        'nj_lieutenant_governor',
        null,
      ],
      [
        'pers-member-trustees',
        'pension-board',
        6,
        3,
        '',
        'nj_pension_board',
        'nj_pension_board',
        null,
      ],
      [
        'tpaf-teacher-trustees',
        'pension-board',
        3,
        3,
        '',
        'nj_pension_board',
        'nj_pension_board',
        null,
      ],
      [
        'pfrs-member-trustees',
        'pension-board',
        3,
        4,
        '',
        'nj_pension_board',
        'nj_pension_board',
        null,
      ],
    ]);
    // P.L.2023, c.349: $210,000 from the term that began in January 2026.
    const governor = statewide.find((entry) => entry.key === 'governor');
    expect(
      governor?.pay !== null && governor?.pay !== undefined && 'amount_cents' in governor.pay
        ? governor.pay.amount_cents
        : null,
    ).toBe(21_000_000);
    expect(governor?.term_limit_terms?.value).toBe(2);
  });

  it('the Assembly entry elects two together', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Art. IV, § II, ¶ 4: two members per district for two years; ¶ 2: the Senate's terms vary,
    // so its term is null and its years come from the rules part (D-688). Both begin at noon of
    // the second Tuesday in January; Legislative pay $82,000 from 2026 (N.J.S.A. 52:10A-1).
    expect(
      legislature.map((chamber) => [
        chamber.office_type,
        chamber.term_years?.value ?? null,
        chamber.seats_per_district === null
          ? null
          : [chamber.seats_per_district.count.value, chamber.seats_per_district.arrangement],
        chamber.district_groups.map(
          (group) =>
            `${group.group}:${String(group.districts)}:${String(group.first)}+${String(group.every)}`,
        ),
        chamber.term_start && !('kind' in chamber.term_start.value)
          ? chamber.term_start.value.nth_weekday
          : undefined,
        chamber.schedule,
        chamber.pay !== null && 'amount_cents' in chamber.pay ? chamber.pay.amount_cents : null,
      ]),
    ).toEqual([
      [
        'state-senate',
        null,
        null,
        ['A:all:2023+2'],
        { n: 2, weekday: 'tue' },
        'nj_senate',
        8_200_000,
      ],
      [
        'state-house',
        2,
        [2, 'together'],
        ['A:all:2023+2'],
        { n: 2, weekday: 'tue' },
        'nj_assembly',
        8_200_000,
      ],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(njStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(njStatewidePart.trackSets));
    for (const id of [...njStatewidePart.schedules, ...njStatewidePart.trackSets]) {
      expect(id).toMatch(/^nj_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The two executive offices of art. V and the three retirement boards' entries, each on the
    // state's own district, in slug order; the boards' seats are 3 (PFRS), 6 (PERS) and 3 (TPAF).
    expect(
      officesOf(run, STATE).map((o) => [o.title, o.office_type_id, o.district_key, o.seats]),
    ).toEqual([
      [GOVERNOR, 'governor', STATE_DISTRICT, 1],
      [LIEUTENANT_GOVERNOR, 'statewide-executive-other', STATE_DISTRICT, 1],
      [PFRS, 'pension-board', STATE_DISTRICT, 3],
      [PERS, 'pension-board', STATE_DISTRICT, 6],
      [TPAF, 'pension-board', STATE_DISTRICT, 3],
    ]);
    // Art. V, § I, ¶ 2: thirty years of age, twenty years a citizen and seven years a resident;
    // ¶ 3: no other office of profit.
    expect(office(GOVERNOR).eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['residency', 'a resident of New Jersey for the seven years before the election'],
      [
        'outside_employment_ban',
        'no member of Congress or holder of an office or position of profit under New Jersey or the United States may be Governor; accepting one vacates the office',
      ],
      ['other', 'a citizen of the United States for at least twenty years'],
    ]);
    expect(office(GOVERNOR).pay_annual_cents).toBe(21_000_000);
    expect(office(LIEUTENANT_GOVERNOR).pay_annual_cents).toBe(21_000_000);
    // Stage 2's offices: one per SLDU and SLDL district, and the congressional seats; each
    // Assembly district's office has two seats (art. IV, § II, ¶ 4).
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([40, 40, 12, 2]);
    expect(
      units.knownRefs
        .filter((ref) => ref.office_type_id === 'state-house')
        .every((ref) => ref.seats === 2),
    ).toBe(true);
  });

  it('legislative offices take their chamber eligibility', () => {
    // Art. IV, § I, ¶ 2 and art. IV, § V, ¶¶ 3 and 4; no common item (eligibility_common is empty).
    // The suffrage rule and each incompatibility paragraph are their own items, each quoting one
    // passage of the page.
    const bans = [
      [
        'outside_employment_ban',
        'a member who becomes a member of Congress or accepts a federal or state office or position of profit vacates the seat',
      ],
      [
        'outside_employment_ban',
        'no member of Congress, holder of a federal or state office or position of profit, or judge of any court may sit in the Legislature',
      ],
    ];
    expect(
      chamberEligibility(run.template, 'state-senate', 'state:NJ|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '30'],
      [
        'residency',
        'a resident of New Jersey for four years and of the district for one year before the election',
      ],
      ['registered_voter', 'entitled to vote in New Jersey'],
      ...bans,
      ['other', 'a citizen for four years before the election'],
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:NJ|state-house')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '21'],
      [
        'residency',
        'a resident of New Jersey for two years and of the district for one year before the election',
      ],
      ['registered_voter', 'entitled to vote in New Jersey'],
      ...bans,
      ['other', 'a citizen for two years before the election'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 8 December 2026 (3 November 2025) to 1,095 days after
    // it (7 December 2029). The Governor is elected in 2025 and 2029 (art. XI, § III, ¶ 1): the
    // 2025 general on 4 November (its June primary is before the window); in 2029 the primary on
    // the Tuesday after the first Monday in June (5 June; N.J.S.A. 19:2-1), one per party, and the
    // general on 6 November. The Lieutenant Governor has the general elections only.
    expect(dates(office(GOVERNOR).slug)).toEqual([
      '2025-11-04 general',
      '2029-06-05 primary democratic',
      '2029-06-05 primary republican',
      '2029-11-06 general',
    ]);
    expect(dates(office(LIEUTENANT_GOVERNOR).slug)).toEqual([
      '2025-11-04 general',
      '2029-11-06 general',
    ]);
    // The retirement board seats are elected by the systems' members, with no public contest.
    for (const o of officesOf(run, STATE).filter((x) => x.office_type_id === 'pension-board')) {
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    // The saved stage 2 refs were built before New Jersey had a template, so they name no schedule
    // and get no election here; the merged template's stage 2 run gives them this fragment's.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(80);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it("the Governor's 2029 tracks follow the petition windows", () => {
    // 2029: the 71st day before 5 June is Monday 26 March (§ 19:23-14), before 4 p.m.; the
    // independent petition is due before 4 p.m. on the primary's day (§ 19:13-9).
    const elections = electionsOf(run, office(GOVERNOR).slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', null, '2029-03-26', '16:00']]);
    const general = elections.find((e) => e.election_date === '2029-11-06');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2029-06-05', '16:00']]);
    // The Lieutenant Governor files nothing: the Governor's candidate selects the running mate.
    for (const e of electionsOf(run, office(LIEUTENANT_GOVERNOR).slug)) {
      expect(tracksOf(run, e.source_key)).toEqual([]);
    }
  });
});

// D-942: the statute pass, on the merged template (every family's fragment) with the composed
// module, over this family's saved state unit. Each expected value is copied by hand from the
// fragment and the cited sections.
const MERGED = join(repoRoot(), 'data', 'templates', 'nj');
const CONSTITUTION = 'https://www.njleg.state.nj.us/constitution';
const PFRS_ACT = 'https://pub.njleg.gov/Bills/2018/PL18/55_.HTM';
const PROSECUTORS =
  'County prosecutors shall be nominated and appointed by the Governor with the advice and consent of the Senate.';
const JUDGES =
  'The Governor shall nominate and appoint, with the advice and consent of the Senate, the Chief Justice and associate justices of the Supreme Court, the Judges of the Superior Court, and the judges of the inferior courts with jurisdiction extending to more than one municipality;';
const LEGISLATIVE_POWER = 'The legislative power shall be vested in a Senate and General Assembly.';

describe('New Jersey statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: njRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The office's power rows, by power id, as [id, relevance, source_url, quote]. */
  function powersOf(title: string): unknown[][] {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug ?? '';
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0))
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  it('statute powers carry their quotes', () => {
    // The Governor objects to items of appropriation (art. V, § I, ¶ 15; the houses may pass them
    // again by two-thirds), and nominates the county prosecutors and the judges who decide charges,
    // bail and sentences (art. VII, § II, ¶ 1; art. VI, § VI, ¶ 1; relevance 1).
    expect(powersOf(GOVERNOR)).toEqual([
      ['bail-and-sentencing', 1, CONSTITUTION, JUDGES],
      ['charging-decisions', 1, CONSTITUTION, PROSECUTORS],
      [
        'state-legislation',
        2,
        CONSTITUTION,
        'If any bill presented to the Governor shall contain one or more items of appropriation of money, he may object in whole or in part to any such item or items while approving the other portions of the bill.',
      ],
    ]);
    // The PFRS board sets the investment policies the Division of Investment follows
    // (N.J.S.A. 43:16A-13 a.(19), as P.L.2018, c.55, s.15 amended it).
    expect(powersOf(PFRS)).toEqual([
      [
        'pension-investment',
        3,
        PFRS_ACT,
        'The board of trustees shall have authority to formulate and establish, amend, modify or repeal such policies as it may deem necessary or proper, which shall govern the methods, practices or procedures for investment, reinvestment, purchase, sale or exchange transactions to be followed by the Division of Investment.',
      ],
    ]);
    // The Lieutenant Governor succeeds to the governorship on a vacancy (N.J. Const. art. V, § I,
    // ¶ 6), carrying state-legislation at relevance 1.
    expect(powersOf(LIEUTENANT_GOVERNOR)).toEqual([
      [
        'state-legislation',
        1,
        CONSTITUTION,
        'the Lieutenant Governor shall become Governor, until a new Governor is elected and qualifies.',
      ],
    ]);
    // Chambers (stage 2): the Senate's advice and consent is a power beyond lawmaking, so its list
    // replaces the defaults; the General Assembly keeps the national defaults.
    const [senate, house] = merged.template.template.legislature;
    expect(senate?.office_type).toBe('state-senate');
    expect(senate?.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote])).toEqual([
      ['state-legislation', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-health-law', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['charging-decisions', 1, CONSTITUTION, PROSECUTORS],
      ['bail-and-sentencing', 1, CONSTITUTION, JUDGES],
    ]);
    expect(house?.office_type).toBe('state-house');
    expect(house?.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote])).toEqual([
      ['state-legislation', 2, CONSTITUTION, LEGISLATIVE_POWER],
      ['state-health-law', 2, CONSTITUTION, LEGISLATIVE_POWER],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Under N.J.S.A. 52:18A-83(a)(1) (P.L. 2011, c. 78, § 28), PERS and TPAF each designate an
    // elected board member to serve on the State Investment Council.
    for (const title of [PERS, TPAF]) {
      expect(powersOf(title), title).toEqual([
        [
          'pension-investment',
          2,
          'https://pub.njleg.gov/Bills/2010/PL11/78_.HTM',
          "Each of the following agencies, namely, the Board of Trustees of the Public Employees' Retirement System, the Board of Trustees of the Teachers' Pension and Annuity Fund, and the Board of Trustees of the Police and Firemen's Retirement System of New Jersey, shall designate one board member elected to serve on the board, to serve as a member of the State Investment Council herein established.",
        ],
      ]);
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. IV, § I, ¶ 2: age, citizenship and residence, and the right of suffrage; art. IV, § V,
    // ¶¶ 3 and 4: no federal or state office of profit and no judgeship. Every item quotes the
    // Constitution.
    const items = (type: 'state-senate' | 'state-house') =>
      chamberEligibility(merged.template, type, `state:NJ|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    const shared = [
      ['registered_voter', 'entitled to vote in New Jersey', CONSTITUTION],
      [
        'outside_employment_ban',
        'a member who becomes a member of Congress or accepts a federal or state office or position of profit vacates the seat',
        CONSTITUTION,
      ],
      [
        'outside_employment_ban',
        'no member of Congress, holder of a federal or state office or position of profit, or judge of any court may sit in the Legislature',
        CONSTITUTION,
      ],
    ];
    expect(items('state-senate')).toEqual([
      ['min_age', '30', CONSTITUTION],
      [
        'residency',
        'a resident of New Jersey for four years and of the district for one year before the election',
        CONSTITUTION,
      ],
      ...shared,
      ['other', 'a citizen for four years before the election', CONSTITUTION],
    ]);
    expect(items('state-house')).toEqual([
      ['min_age', '21', CONSTITUTION],
      [
        'residency',
        'a resident of New Jersey for two years and of the district for one year before the election',
        CONSTITUTION,
      ],
      ...shared,
      ['other', 'a citizen for two years before the election', CONSTITUTION],
    ]);
  });

  it('terms start as the law says', () => {
    // Art. IV, § II, ¶¶ 2 and 4: each chamber's term begins at noon of the second Tuesday in
    // January after the election (13 January 2026 after 2025; 11 January 2028 after 2027).
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      if (rule === null) {
        throw new Error(`no term start for ${chamber.office_type}`);
      }
      expect(rule.source_url, chamber.office_type).toBe(CONSTITUTION);
      expect(termStartDate(rule.value, 2025), chamber.office_type).toBe('2026-01-13');
      expect(termStartDate(rule.value, 2027), chamber.office_type).toBe('2028-01-11');
    }
    // Art. V, § I, ¶ 5: the Governor's and the Lieutenant Governor's at noon of the third Tuesday
    // in January after the election (20 January 2026; 15 January 2030).
    const byKey = new Map(merged.template.template.statewide.map((e) => [e.key, e]));
    for (const key of ['governor', 'lieutenant-governor']) {
      const rule = byKey.get(key)?.term_start;
      if (rule === null || rule === undefined) {
        throw new Error(`no term start for ${key}`);
      }
      expect(
        [rule.source_url, termStartDate(rule.value, 2025), termStartDate(rule.value, 2029)],
        key,
      ).toEqual([CONSTITUTION, '2026-01-20', '2030-01-15']);
    }
    // No statute read states a rule for the retirement boards' term starts: none.
    for (const key of ['pers-member-trustees', 'tpaf-teacher-trustees', 'pfrs-member-trustees']) {
      expect(byKey.get(key)?.term_start ?? null, key).toBeNull();
    }
  });

  it('the PFRS board has the twelve trustees of its statute', () => {
    // N.J.S.A. 43:16A-13 a.(2): three police, three fire, one retiree, five Governor's appointees.
    const entry = merged.template.template.statewide.find((e) => e.key === 'pfrs-member-trustees');
    expect([entry?.body_size?.value, entry?.body_size?.source_url]).toEqual([12, PFRS_ACT]);
  });
});
