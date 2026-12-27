// Iowa's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import { iaHolidays } from '@citizenrun/rules/states/ia/holidays';
import { iaStatewidePart } from '@citizenrun/rules/states/ia/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:IA';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ia_county_general', 'ia_local_odd', 'ia_state_primary'],
  trackSets: ['ia_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'IA',
  holidays: iaHolidays,
  parts: [iaStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ia-statewide-'));
  const templatePath = join(dir, 'ia.yaml');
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
  ['Governor of Iowa', 'governor'],
  ['Lieutenant Governor of Iowa', 'statewide-executive-other'],
  ['Iowa Secretary of State', 'secretary-of-state'],
  ['Iowa Auditor of State', 'statewide-executive-other'],
  ['Iowa Treasurer of State', 'state-treasurer'],
  ['Iowa Secretary of Agriculture', 'statewide-executive-other'],
  ['Iowa Attorney General', 'attorney-general'],
] as const;

/** The member-elected trustees of Iowa Code 97A.5(1)(b)(3) and (4). */
const TRUSTEES = [
  'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Active Member Trustee',
  'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Retired Member Trustee',
] as const;

describe('IA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'IA' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'IA',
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
      [...iaStatewidePart.schedules, ...iaStatewidePart.trackSets].sort(),
    );
  });

  it("the Senate's groups are the odd and the even districts", () => {
    // Iowa Const. art. III, sec. 6 (one half every two years); the Secretary of State, February
    // 25, 2022: "All 25 odd-numbered senate districts will be on the ballot."
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'odd', 4, 2022],
      ['B', 'even', 4, 2024],
    ]);
    expect(senate?.schedule).toBe('ia_senate');
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'all', 2, 2022],
    ]);
    // Iowa Code 2.10(1): twenty-five thousand dollars a year.
    expect(senate?.pay).toMatchObject({ kind: 'salary', amount_cents: 2_500_000, period: 'year' });
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:19',
      ]);
      expect(found.partisan, title).toBe(true);
    }
    for (const title of TRUSTEES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        'pension-board',
        1,
        'tiger:state:19',
      ]);
      expect(found.partisan, title).toBeNull();
    }
    expect(officesOf(run, STATE).filter((o) => o.office_type_id === 'pension-board')).toHaveLength(
      TRUSTEES.length,
    );
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 50 senators and 100 representatives (the TIGER layers of the 2021 plan), four members of
    // Congress and two senators. The saved refs come from stage 2, which ran before this fragment
    // existed, so they carry no schedule: the chambers' years are the rules part's test's (senate
    // groups alternate) and stage 2's once the state is registered.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([50, 100, 4, 2]);
    expect(
      units.knownRefs.filter((r) => r.office_type_id === 'state-senate').map((r) => r.district_key),
    ).toContain('tiger:sldu:19001');
    expect(
      units.knownRefs.filter((r) => r.office_type_id === 'state-house').map((r) => r.district_key),
    ).toContain('tiger:sldl:19100');
  });

  it('elections follow the schedules', () => {
    // On December 1, 2026 the state officers' cycle is 2026's, whose winners take office in
    // January: the June 2 primary of each party and the November 3 general (Iowa Code 39.9, 43.7,
    // 39.1).
    const stateYear = [
      '2026-06-02 primary democratic',
      '2026-06-02 primary republican',
      '2026-11-03 general',
      '2030-06-04 primary democratic',
      '2030-06-04 primary republican',
      '2030-11-05 general',
    ];
    for (const [title] of EXECUTIVES) {
      if (title === 'Lieutenant Governor of Iowa') {
        continue;
      }
      expect([...dates(title)].sort(), title).toEqual([...stateYear].sort());
    }
    // The Lieutenant Governor: no primary (Iowa Code 43.123), the 2026 general and next 2030 general.
    expect(dates('Lieutenant Governor of Iowa')).toEqual([
      '2026-11-03 general',
      '2030-11-05 general',
    ]);
    // The system runs its members' ballot: no public contest.
    for (const title of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the filing windows open and close at the stated hours', () => {
    // Iowa Code 43.11(2): 99 and 81 days before Tuesday, June 2, 2026: Monday, February 23 and
    // Friday, March 13, 2026, 5:00 p.m., as the 2026 primary candidate's guide prints them.
    expect(deadlines('Governor of Iowa', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-02-23', '2026-03-13', '17:00'],
    ]);
    // Iowa Code 44.4(1) as amended in 2025: from February 23, 2026 to 5:00 p.m. on the primary day,
    // June 2, 2026, as the 2026 general candidate's guide prints it.
    expect(deadlines('Iowa Secretary of State', 'general', null)).toEqual([
      ['independent', '2026-02-23', '2026-06-02', '17:00'],
    ]);
  });
});

// The pages these cases cite: the General Assembly's codified Constitution and its Code sections.
const CONSTITUTION = 'https://www.legis.iowa.gov/docs/publications/ICP/1518288.pdf';
const code = (section: string) => `https://www.legis.iowa.gov/docs/code/${section}.pdf`;

describe('Iowa statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'ia'),
      rules: iaRules,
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

  /** The office's power rows, in the expansion's order (power id). */
  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  function rowsOf(title: string) {
    return powersOf(title).map((p) => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  function entry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    // The Governor: the veto (Const. art. III, sec. 16), and the appointment of the bodies that
    // decide rates, campaign finance, school standards and pension investment (relevance 1).
    expect(rowsOf('Governor of Iowa')).toEqual([
      [
        'election-rules-enforcement',
        1,
        code('68B.32'),
        'The board shall administer and set standards for, investigate complaints relating to, and monitor the campaign finance practices of candidates for public office. The board shall administer and establish standards for, investigate complaints relating to, and monitor the reporting of gifts and bequests under section 68B.22A. The board shall consist of six members and shall be balanced as to political affiliation as provided in section 4A.12. The members shall be appointed by the governor, subject to confirmation by the senate.',
      ],
      [
        'insurance-rate-review',
        1,
        code('505.2'),
        'The governor shall appoint subject to confirmation by the senate, a commissioner of insurance',
      ],
      [
        'labor-law-enforcement',
        1,
        code('10A.203'),
        'The governor shall appoint, subject to confirmation by the senate, a labor commissioner who shall serve at the pleasure of the governor.',
      ],
      [
        'pension-investment',
        1,
        code('97B.8A'),
        '(a) Three public members, appointed by the governor, who are not members of the retirement system and who each have substantial institutional investment experience or substantial institutional financial experience.',
      ],
      [
        'state-education-policy',
        1,
        code('256.3'),
        'The state board of education is established for the department. The state board consists of nine members: seven voting members, one nonvoting student member, and the director of the department of workforce development, who shall serve as a nonvoting member. The voting members shall be appointed by the governor subject to senate confirmation.',
      ],
      [
        'state-legislation',
        2,
        CONSTITUTION,
        'Every bill which shall have passed the general assembly, shall, before it becomes a law, be presented to the governor. If he approve, he shall sign it; but if not, he shall return it with his objections, to the house in which it originated',
      ],
      [
        'utility-rates',
        1,
        code('474.1'),
        'A utilities commission is created. The commission shall consist of three members appointed by the governor and subject to confirmation by the senate',
      ],
    ]);
    // The Secretary of State supervises the county commissioners of elections and prescribes the
    // practices; the counties conduct the elections and the ethics board the campaign finance law,
    // so both rows are relevance 2 (Code 47.1(1)).
    expect(rowsOf('Iowa Secretary of State')).toEqual([
      [
        'election-administration',
        2,
        code('47.1'),
        'The secretary of state is designated as the state commissioner of elections and shall supervise the activities of the county commissioners of elections.',
      ],
      [
        'election-rules-enforcement',
        2,
        code('47.1'),
        'The state commissioner of elections shall prescribe uniform election practices and procedures, shall prescribe the necessary forms required for the conduct of elections, shall assign a number to each proposed constitutional amendment and statewide public measure for identification purposes, and shall adopt rules pursuant to chapter 17A to carry out this section.',
      ],
    ]);
    // The Treasurer invests the state's money (Code 12.8(1)) and lends the retirement system's
    // securities with its investment board's approval (12.8(3)).
    expect(rowsOf('Iowa Treasurer of State')).toEqual([
      [
        'pension-investment',
        2,
        code('12.8'),
        'The treasurer of state, with the approval of the investment board of the Iowa public employees’ retirement system, may conduct a program of lending securities in the Iowa public employees’ retirement system portfolio.',
      ],
      [
        'public-fund-investment',
        3,
        code('12.8'),
        'The treasurer of state shall invest or deposit, subject to chapters 12F, 12H, 12J, and 12K and as provided by law, any of the public funds not currently needed for operating expenses',
      ],
    ]);
    // The Attorney General prosecutes beside the county attorneys (Code 13.2(1)(b)) and recovers
    // wage penalties at the director's request (91A.12(5)).
    expect(rowsOf('Iowa Attorney General')).toEqual([
      [
        'charging-decisions',
        2,
        code('13.2'),
        'The attorney general may prosecute a criminal proceeding on behalf of the state even if a county attorney does not request the attorney general to act as a county attorney in a proceeding under section 331.754, subsection 7.',
      ],
      [
        'labor-law-enforcement',
        2,
        code('91A'),
        'the director shall request the attorney general to recover the assessed penalties in a civil action.',
      ],
    ]);
    // The Secretary of Agriculture's department funds the soil and water conservation districts
    // (Code 161A.4(2)(f)); the districts' commissioners direct the programs.
    expect(rowsOf('Iowa Secretary of Agriculture')).toEqual([
      [
        'soil-water-conservation',
        1,
        code('161A.4'),
        'To render financial aid and assistance to soil and water conservation districts for the purpose of carrying out the policy stated in this chapter.',
      ],
    ]);
    // The PORS board invests the fund (Code 97A.7(1)); both member trustees carry it.
    for (const title of TRUSTEES) {
      expect(rowsOf(title), title).toEqual([
        [
          'pension-investment',
          3,
          code('97A.7'),
          'The board of trustees shall be the trustees of the retirement fund created by this chapter as provided in section 97A.8 and shall have full power to invest and reinvest funds',
        ],
      ]);
    }
    expect(entry('governor').powers.map((p) => p.citation)).toContain(
      'Iowa Const. art. III, sec. 16',
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Secretary of State's defaults are both relevance 3; the statute gives each at 2.
    expect([...(defaults.get('secretary-of-state') ?? [])]).toEqual([
      ['election-administration', 3],
      ['election-rules-enforcement', 3],
    ]);
    expect(powersOf('Iowa Secretary of State').map((p) => [p.power_id, p.relevance])).toEqual([
      ['election-administration', 2],
      ['election-rules-enforcement', 2],
    ]);
    // The statewide-executive-other type has no national default; the Lieutenant Governor carries
    // gubernatorial succession under Iowa Const. art. IV, § 17 and the Auditor of State audits
    // Regents' investments under Iowa Code § 11.2(3).
    expect(defaults.get('statewide-executive-other') ?? []).toEqual([]);
    expect(
      powersOf('Lieutenant Governor of Iowa').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'state-legislation',
        1,
        'https://www.legis.iowa.gov/docs/publications/ICP/1518288.pdf',
        'In case of the death, resignation, or removal from office of the governor, the lieutenant governor shall become governor for the remainder of the term, which shall create a vacancy in the office of lieutenant governor.',
      ],
    ]);
    expect(powersOf('Iowa Auditor of State').map((p) => [p.power_id, p.relevance])).toEqual([
      ['public-fund-investment', 1],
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
  });

  it("legislators carry the constitution's qualifications", () => {
    // Const. art. III, secs. 4 and 5 (age, citizenship, residence), sec. 22 (no
    // lucrative office) and sec. 23 (a collector of public money must first account for it). The
    // chamber's own `other` rows replace the common eligible-elector row (Code 39.26).
    const items = (type: 'state-senate' | 'state-house') =>
      chamberEligibility(merged.template, type, `state:IA|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    const tail = [
      [
        'outside_employment_ban',
        'may not hold a lucrative office under the United States, Iowa or any other power',
        CONSTITUTION,
      ],
      ['other', 'United States citizen', CONSTITUTION],
      [
        'other',
        'a collector or holder of public money must first account for and pay into the treasury every sum for which the person is liable',
        CONSTITUTION,
      ],
    ];
    expect(items('state-senate')).toEqual([
      ['min_age', '25', CONSTITUTION],
      [
        'residency',
        'inhabitant of Iowa for one year before the election and resident of the district for sixty days at the election',
        CONSTITUTION,
      ],
      ...tail,
    ]);
    expect(items('state-house')).toEqual([
      ['min_age', '21', CONSTITUTION],
      [
        'residency',
        'inhabitant of Iowa for one year before the election and resident of the county or district for sixty days at the election',
        CONSTITUTION,
      ],
      ...tail,
    ]);
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.job_restrictions.map((j) => [j.kind, j.citation]),
        chamber.office_type,
      ).toEqual([['outside_employment_ban', 'Iowa Const. art. III, sec. 22']]);
    }
  });

  it('terms start as the law says', () => {
    const january1 = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    // Const. art. IV, sec. 22: the Secretary of State, the Auditor and the Treasurer serve "a
    // four-year term commencing on the first day of January next after their election".
    for (const key of ['secretary-of-state', 'auditor-of-state', 'treasurer-of-state']) {
      const rule = entry(key).term_start;
      if (rule === null) {
        throw new Error(`no term start for ${key}`);
      }
      expect([rule.value, rule.source_url, rule.citation], key).toEqual([
        january1,
        CONSTITUTION,
        'Iowa Const. art. IV, sec. 22',
      ]);
      expect(termStartDate(rule.value, 2026), key).toBe('2027-01-01');
    }
    // Const. art. III, sec. 3: a representative's term "shall commence on the first day of
    // January next after their election".
    const [senate, house] = merged.template.template.legislature;
    const rule = house?.term_start;
    if (rule === null || rule === undefined) {
      throw new Error('no term start for the House');
    }
    expect([rule.value, rule.source_url, rule.citation]).toEqual([
      january1,
      CONSTITUTION,
      'Iowa Const. art. III, sec. 3',
    ]);
    expect(termStartDate(rule.value, 2026)).toBe('2027-01-01');
    // Held, not written: the Governor's and Lieutenant Governor's "Tuesday after the second Monday
    // of January" (Const. art. IV, sec. 15), and Code 39.8's "first day of January following the
    // election which is not a Sunday or legal holiday" for the Senate, the Attorney General and
    // the Secretary of Agriculture, are neither a fixed day nor an nth weekday. The trustees'
    // statute states no start.
    expect(senate?.term_start).toBeNull();
    for (const key of ['governor', 'lieutenant-governor']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'on_or_after',
        month: 1,
        from_day: 9,
        weekday: 'tue',
        year_offset: 1,
      });
    }
    expect(entry('governor').roster_url).toBe('https://governor.iowa.gov/');
    // Iowa Code 39.8: January 1 rolled past Sunday or legal holiday (January 2, 2027).
    const jan1Roll = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'sunday_or_holiday',
      year_offset: 1,
    };
    for (const key of ['attorney-general', 'secretary-of-agriculture']) {
      expect(entry(key).term_start?.value, key).toEqual(jan1Roll);
    }
    for (const key of ['pors-active-member-trustee', 'pors-retired-member-trustee']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
