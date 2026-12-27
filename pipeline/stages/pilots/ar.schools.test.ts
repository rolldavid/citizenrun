// Arkansas's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Logan County with the family's rules part. Every expected value below is written
// by hand from the fragment, the saved units and the cited sections, never computed by the code
// under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { arRules } from '@citizenrun/rules/states/ar';
import { arSchoolsPart } from '@citizenrun/rules/states/ar/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'schools');
const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set(['board-of-directors']);

const SCRANTON = 'census:100596'; // Scranton School District (Logan), unit type 5, level 03
const PARIS = 'census:201357'; // Paris School District (Logan), unit type 5, level 03

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let rules: StateRules;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'ar-schools-'));
  const templatePath = join(scratch, 'ar.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'AR',
    holidays: (year) => ({ state: 'AR', year, holidays: federalHolidays(year) }),
    parts: [arSchoolsPart, stubbedSectionsPart(fragment.template, arSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

describe('AR school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'AR' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key)).toEqual([...OWN_KEYS]);
    expect([...new Set(entries.map((entry) => entry.schedule))]).toEqual(arSchoolsPart.schedules);
    expect([...new Set(entries.map((entry) => entry.track_set))]).toEqual(arSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([['school-district', true, null, ['03 - ELEMENTARY AND SECONDARY']]]);
  });

  it('each saved unit expands to its offices', () => {
    // No source read gives any district's board size or zones (five or seven members, zoned or at
    // large, chosen by each district), so the `placeholder: true` entry gives each district one
    // placeholder office titled after the board, with the entry's schedule.
    expect(own(SCRANTON)).toEqual([
      ['school-board', 'Scranton School District Board of Directors', 1, false],
    ]);
    expect(own(PARIS)).toEqual([
      ['school-board', 'Paris School District Board of Directors', 1, false],
    ]);
    const office = officeTitled('Paris School District Board of Directors');
    // The nonpartisan ballot is the entry's cited fact (Ark. Code § 7-10-102(a)); the rest is unknown.
    expect(office.partisan).toBe(false);
    expect(office.term_years).toBeNull();
    expect(office.body_size).toBeNull();
    expect(office.pay_annual_cents).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 2026-12-10 to 1,095 days after. Board members are elected
    // at the preferential primary of each even year (the first Tuesday after the first Monday in
    // March: 2026-03-03, 2028-03-07), with the runoff at the November general (2026-11-03,
    // 2028-11-07).
    for (const title of [
      'Scranton School District Board of Directors',
      'Paris School District Board of Directors',
    ]) {
      expect(
        electionsOf(run, officeTitled(title).slug).map((e) => [e.election_date, e.kind, e.party]),
        title,
      ).toEqual([
        ['2026-03-03', 'general', null],
        ['2026-11-03', 'general_runoff', null],
        ['2028-03-07', 'general', null],
        ['2028-11-07', 'general_runoff', null],
      ]);
    }
  });

  it('the 2028 window comes from the part', () => {
    // The first Monday in November 2027 is November 1; the eighth day after is November 9, both
    // at noon, with the county clerk (Ark. Code § 6-14-111 as Acts 405 and 503 of 2025 left it).
    const office = officeTitled('Scranton School District Board of Directors');
    const election = electionsOf(run, office.slug).find((e) => e.election_date === '2028-03-07');
    expect(election).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file]),
    ).toEqual([
      [
        'nonpartisan',
        '2027-11-01',
        '2027-11-09',
        '12:00',
        'the county clerk of the county in which the school district is domiciled for administrative purposes',
      ],
    ]);
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row is written by hand from the Secretary of State's 2025 compilation of
// the election laws and the Constitution, which reprints art. 14, § 3 and §§ 6-14-111, 7-10-102.
const MERGED = join(repoRoot(), 'data', 'templates', 'ar');
const COMPILATION =
  'https://www.sos.arkansas.gov/uploads/elections/Arkansas_Election_Laws_and_Constitution_2025_Edition.pdf';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string, quote: string];

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The board approves the proposed budget and proposes the tax rate the voters approve. */
const BOARD_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    2,
    COMPILATION,
    'If a majority of the qualified voters in the school district voting in the school election approve the rate of tax proposed by the Board of Directors, then the tax at the rate approved shall be collected as provided by law.',
  ],
  [
    'school-governance',
    3,
    COMPILATION,
    'The Board of Directors of each school district shall prepare, approve and make public not less than sixty (60) days in advance of the annual school election a proposed budget of expenditures deemed necessary to provide for the foregoing purposes',
  ],
];

/** The school and education office types no Arkansas voter elects. */
const NOT_ELECTED: readonly string[] = [
  'community-college-board',
  'school-superintendent',
  'state-education-board',
  'university-regent',
];

describe('Arkansas statute pass, school', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: arRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function boardEntry() {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'school_district')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === 'board-of-directors');
    expect(found).toHaveLength(1);
    const [entry] = found;
    if (entry === undefined) {
      throw new Error('no board-of-directors entry');
    }
    return entry;
  }

  function mergedPowers(title: string): PowerRow[] {
    const found = merged.expand.offices.filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '', p.quote ?? '']),
    );
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('Ark. Const. art. 14, § 3(c)(1)');
  });

  it('statute powers carry their quotes', () => {
    expect(
      byPower(
        boardEntry().powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote]),
      ),
    ).toEqual(BOARD_POWERS);
    // Every district's board office is the `placeholder: true` entry's office (D-772: no source
    // gives a board's size), which PIPE-expand step 2 makes with no powers, so the quoted rows stay
    // on the entry until a district's board has a sourced entry of its own; no type default is
    // carried in their place.
    for (const title of [
      'Scranton School District Board of Directors',
      'Paris School District Board of Directors',
    ]) {
      expect(mergedPowers(title), title).toEqual(BOARD_POWERS);
    }
  });

  it('the election and ballot facts are quoted where their page holds them', () => {
    const type = merged.template.template.government_types.find(
      (t) => t.kind === 'school_district',
    );
    expect([type?.elected.value, type?.elected.source_url, type?.elected.citation]).toEqual([
      true,
      COMPILATION,
      'Ark. Code § 6-14-111(a)(2)',
    ]);
    const partisan = boardEntry().partisan;
    expect([partisan?.value, partisan?.source_url, partisan?.citation]).toEqual([
      false,
      COMPILATION,
      'Ark. Code § 7-10-102(a)',
    ]);
  });

  it('board seat uses the post-election qualification window', () => {
    // Ark. Code 6-13-617(a)(1): oath within 10 days after receiving notice from the county clerk,
    // expressed as a 1-to-45-day post-election window.
    expect(boardEntry().term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 1 },
      not_after: { kind: 'days_after_election', days: 45 },
    });
  });

  it('no superintendent, regent or other school office of this family is elected', () => {
    const types = new Set(
      templateOfficeEntries(merged.template.template).map(({ entry }) => entry.office_type),
    );
    expect(NOT_ELECTED.filter((type) => types.has(type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => NOT_ELECTED.includes(o.office_type_id)).length).toBe(
      0,
    );
  });
});
