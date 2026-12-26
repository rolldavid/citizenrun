// Indiana's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited texts, never computed by the
// code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { inHolidays } from '@citizenrun/rules/states/in/holidays';
import { inStatewidePart } from '@citizenrun/rules/states/in/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:IN';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['in_county_general', 'in_local_odd', 'in_state_primary'],
  trackSets: ['in_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'IN',
  holidays: inHolidays,
  parts: [inStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'in-statewide-'));
  const templatePath = join(dir, 'in.yaml');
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
    .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
}

const EXECUTIVES = [
  ['Governor of Indiana', 'governor'],
  ['Lieutenant Governor of Indiana', 'statewide-executive-other'],
  ['Indiana Attorney General', 'attorney-general'],
  ['Indiana Secretary of State', 'secretary-of-state'],
  ['Indiana State Comptroller', 'statewide-executive-other'],
  ['Indiana Treasurer of State', 'state-treasurer'],
] as const;

describe('IN statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'IN' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'IN',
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
      [...inStatewidePart.schedules, ...inStatewidePart.trackSets].sort(),
    );
  });

  it("the Senate's two groups hold the fifty districts once each", () => {
    const [senate] = fragment.template.legislature;
    const groups = (senate?.district_groups ?? []).map((g) => [g.group, g.every, g.first]);
    expect(groups).toEqual([
      ['A', 4, 2022],
      ['B', 4, 2024],
    ]);
    const listed = (senate?.district_groups ?? []).flatMap((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(listed).toHaveLength(50);
    expect(new Set(listed).size).toBe(50);
    // The Election Division's results: District 2 was elected in 2024, District 31 in 2022.
    expect(senate?.district_groups[0]?.districts).toContain('31');
    expect(senate?.district_groups[1]?.districts).toContain('2');
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:18',
      ]);
      expect(found.partisan, title).toBe(true);
    }
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 50 senators and 100 representatives (the Election Division's office descriptions), nine
    // members of Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([50, 100, 9, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. The Governor in 2024 and each four years,
    // nominated at the primary (the first Tuesday after the first Monday in May: 2 May 2028).
    expect(dates('Governor of Indiana')).toEqual([
      '2028-05-02 primary democratic',
      '2028-05-02 primary republican',
      '2028-11-07 general',
    ]);
    // The convention officers: the general only (IC 3-8-4-2).
    expect(dates('Lieutenant Governor of Indiana')).toEqual(['2028-11-07 general']);
    expect(dates('Indiana Attorney General')).toEqual(['2028-11-07 general']);
    for (const title of [
      'Indiana Secretary of State',
      'Indiana State Comptroller',
      'Indiana Treasurer of State',
    ]) {
      expect(dates(title), title).toEqual(['2026-11-03 general', '2030-11-05 general']);
    }
  });

  it('the declaration window closes at noon', () => {
    // 2028: the 118th day before 2 May is 5 January, the 88th 4 February (a leap year).
    expect(deadlines('Governor of Indiana', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-01-05', '2028-02-04', '12:00'],
    ]);
  });

  it('a convention office files no primary paper', () => {
    // 2026: the petition to the Election Division by noon 15 July; the write-in's 3 July, the
    // observed Independence Day, moved to 6 July.
    expect(deadlines('Indiana Secretary of State', 'general', null)).toEqual([
      ['independent', null, '2026-07-15', '12:00'],
      ['write_in', '2026-01-07', '2026-07-06', '12:00'],
    ]);
  });
});

// The Indiana Code and the Constitution on the General Assembly's site serve no text to an
// automated reader, so every value of the pass is cited to the Election Division's publication that
// states it and names the section.
const MANUAL_2026 =
  'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf';
const GUIDE_2024 = 'https://www.in.gov/sos/elections/files/2024-Candidate-Guide.FINAL.pdf';
const GUIDE_2026 = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';

describe('Indiana statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'in'),
      rules: inRules,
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

  function entry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    // IC 3-12-13-7 as the 2026 Election Administrator's Manual states it: the Secretary rules on
    // post-election audits, which the county election boards conduct, so relevance 2.
    const rows = powersOf('Indiana Secretary of State');
    expect(rows.map((p) => [p.power_id, p.relevance, p.source_url, p.quote])).toEqual([
      [
        'election-administration',
        2,
        MANUAL_2026,
        'The Secretary of State shall adopt an order that determines the elections that are subject to a PEA and rules necessary to implement and administer PEA.',
      ],
    ]);
    expect(entry('secretary-of-state').powers.map((p) => p.citation)).toEqual(['IC 3-12-13-7']);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Secretary's entry replaces both defaults: the manual gives the Election Commission, not
    // the Secretary, the enforcement of election and campaign finance law.
    expect([...(defaults.get('secretary-of-state') ?? [])]).toEqual([
      ['election-administration', 3],
      ['election-rules-enforcement', 3],
    ]);
    expect(powersOf('Indiana Secretary of State').map((p) => p.power_id)).toEqual([
      'election-administration',
    ]);
    // The Governor carries Ind. Const. art. 5, sec. 14 (bill approval and veto); the Treasurer
    // carries quoted public-fund-investment duties from in.gov/tos/; the Lieutenant Governor's and
    // the Comptroller's type has no national defaults.
    expect(
      powersOf('Governor of Indiana').map((p) => [p.power_id, p.relevance, p.quote !== null]),
    ).toEqual([['state-legislation', 2, true]]);
    expect(
      powersOf('Indiana Treasurer of State').map((p) => [
        p.power_id,
        p.relevance,
        p.quote !== null,
      ]),
    ).toEqual([['public-fund-investment', 3, true]]);
    // The Comptroller sits on the State Board of Finance (IC 4-9.1-1-1 through 9) and the
    // Lieutenant Governor presides over the Senate with a casting vote (Ind. Const. art. 5,
    // sec. 21).
    expect(defaults.get('statewide-executive-other') ?? []).toEqual([]);
    expect(
      powersOf('Indiana State Comptroller').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote !== null,
      ]),
    ).toEqual([
      ['public-fund-investment', 2, 'https://www.in.gov/comptroller/state-board-of-finance/', true],
    ]);
    expect(
      powersOf('Lieutenant Governor of Indiana').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote !== null,
      ]),
    ).toEqual([
      [
        'state-legislation',
        1,
        'https://www.in.gov/history/about-indiana-history-and-trivia/explore-indiana-history-by-topic/indiana-documents-leading-to-statehood/constitution-of-1851-as-originally-written/article-5-executive',
        true,
      ],
    ]);
    // Each legislative chamber carries Ind. Const. art. 4, sec. 1.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance, p.citation]),
        chamber.office_type,
      ).toEqual([['state-legislation', 3, 'Ind. Const. art. 4, sec. 1']]);
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    const registered =
      'registered to vote in the election district by the deadline for filing the declaration, petition or certificate of nomination';
    const lucrative = 'may not hold more than one lucrative office at the same time';
    const bribe =
      'not disqualified for having given or offered a bribe, threat or reward to procure the election';
    const expected = {
      'state-senate': [
        ['min_age', '25', GUIDE_2024],
        ['residency', 'resided in Indiana for at least two years before the election', GUIDE_2024],
        [
          'residency',
          'resided in the senate district for at least one year before the election',
          GUIDE_2024,
        ],
        ['registered_voter', registered, GUIDE_2026],
        ['outside_employment_ban', lucrative, GUIDE_2026],
        ['other', 'United States citizen at the time of the election', GUIDE_2024],
        ['other', bribe, GUIDE_2026],
      ],
      'state-house': [
        ['min_age', '21', GUIDE_2026],
        ['residency', 'resided in Indiana for at least two years before the election', GUIDE_2026],
        [
          'residency',
          'resided in the house district for at least one year before the election',
          GUIDE_2026,
        ],
        ['registered_voter', registered, GUIDE_2026],
        ['outside_employment_ban', lucrative, GUIDE_2026],
        ['other', 'United States citizen at the time of the election', GUIDE_2026],
        ['other', bribe, GUIDE_2026],
      ],
    } as const;
    for (const [chamber, rows] of Object.entries(expected)) {
      expect(
        chamberEligibility(merged.template, chamber, `state:IN|${chamber}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        chamber,
      ).toEqual(rows);
    }
    // The constitution's sections, as the guide names them.
    const ban = merged.template.template.legislature[0]?.job_restrictions[0];
    expect([ban?.citation, ban?.quote]).toEqual([
      'Ind. Const. art. 2, sec. 9',
      'The Indiana State Constitution (Article 2, Section 9) provides that no person is eligible to hold more than one lucrative office at the same time.',
    ]);
    const house = merged.template.template.legislature[1]?.eligibility ?? [];
    expect(house.find((e) => e.kind === 'other' && e.value === bribe)?.citation).toBe(
      'IC 3-8-1-5(d)(1); Ind. Const. art. 2, sec. 6',
    );
  });

  it('statewide term starts follow the Indiana Election Calendar', () => {
    // Secretary of state, state comptroller, and treasurer of state start on January 1 following
    // the general election (IC 3-10-2-7; IC 4-5-1-1; IC 4-7-1-1; IC 4-8.1-2-4).
    const jan1 = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of ['secretary-of-state', 'state-comptroller', 'treasurer-of-state']) {
      expect(entry(key).term_start?.value, key).toEqual(jan1);
    }
    // Governor, lieutenant governor, attorney general and legislative chambers remain null.
    for (const key of ['governor', 'lieutenant-governor', 'attorney-general']) {
      expect(entry(key).term_start, key).toBeNull();
    }
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        kind: 'days_after_election',
        days: 1,
        nth_weekday: null,
      });
      expect(
        chamber.term_start
          ? termStartDate(chamber.term_start.value, 2026, { electionDate: '2026-11-03' })
          : null,
        chamber.office_type,
      ).toBe('2026-11-04');
    }
  });
});
