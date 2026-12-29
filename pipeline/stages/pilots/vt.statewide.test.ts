// Vermont's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's rules part on Vermont's legal
// holidays, and stage 2's Senate and House offices over every saved legislative district. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections (17 V.S.A. §§ 1881 and 1893b, Vt. Const. ch. II, §§ 13 and 18), never computed by the
// code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtRules } from '@citizenrun/rules/states/vt';
import { vtHolidays } from '@citizenrun/rules/states/vt/holidays';
import { vtStatewidePart } from '@citizenrun/rules/states/vt/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'vt',
  'statewide',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const STATE = 'state:VT';
const STATE_DISTRICT = 'tiger:state:50';

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !vtStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !vtStatewidePart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'VT',
    holidays: vtHolidays,
    parts: [vtStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'vt-statewide-'));
  const templatePath = join(dir, 'vt.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

function stateOffice(title: string) {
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

describe('VT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'VT' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'VT',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.map((entry) => [entry.key, entry.office_type])).toEqual([
      ['governor', 'governor'],
      ['lieutenant-governor', 'statewide-executive-other'],
      ['secretary-of-state', 'secretary-of-state'],
      ['treasurer', 'state-treasurer'],
      ['auditor-of-accounts', 'statewide-executive-other'],
      ['attorney-general', 'attorney-general'],
      ['teachers-retirement-trustees', 'pension-board'],
      ['municipal-retirement-employee-representatives', 'pension-board'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(vtStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(vtStatewidePart.trackSets));
    for (const id of [...vtStatewidePart.schedules, ...vtStatewidePart.trackSets]) {
      expect(id).toMatch(/^vt_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the six officers of Vt. Const. ch. II, §§ 43 and 48 and 3 V.S.A. § 151, and
    // the member-elected pension trustees (16 V.S.A. § 1942(b)(4); 24 V.S.A. § 5062(a)(1)(B)).
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Attorney General of Vermont', 'attorney-general', STATE_DISTRICT, 1],
      ['Auditor of Accounts of Vermont', 'statewide-executive-other', STATE_DISTRICT, 1],
      [
        'Board of Trustees of the State Teachers’ Retirement System, trustees elected by the members of the System',
        'pension-board',
        STATE_DISTRICT,
        2,
      ],
      ['Governor of Vermont', 'governor', STATE_DISTRICT, 1],
      ['Lieutenant Governor of Vermont', 'statewide-executive-other', STATE_DISTRICT, 1],
      [
        'Retirement Board of the Municipal Employees’ Retirement System, employee representatives elected by the membership of the System',
        'pension-board',
        STATE_DISTRICT,
        2,
      ],
      ['Secretary of State of Vermont', 'secretary-of-state', STATE_DISTRICT, 1],
      ['State Treasurer of Vermont', 'state-treasurer', STATE_DISTRICT, 1],
    ]);
    // 32 V.S.A. § 1003(a): the salaries as of 12 July 2026.
    expect(stateOffice('Governor of Vermont').pay_annual_cents).toBe(24_352_000);
    expect(stateOffice('Attorney General of Vermont').pay_annual_cents).toBe(18_489_400);
    // Stage 2's offices: one per SLDU and SLDL district, the at-large House seat and the two
    // Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([16, 109, 1, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    for (const type of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(run.template, type, `${STATE}|${type}`)?.map((e) => [e.kind, e.value]),
      ).toEqual([
        [
          'residency',
          'resided in Vermont for two years, the last year in the legislative district',
        ],
        [
          'outside_employment_ban',
          type === 'state-senate'
            ? 'may not at the same time hold the office of Governor, Lieutenant Governor, Justice of the Supreme Court, Treasurer, member of the House, Surveyor-General or Sheriff'
            : 'may not at the same time hold the office of Governor, Lieutenant Governor, Justice of the Supreme Court, Treasurer, member of the Senate, Surveyor-General or Sheriff',
        ],
        // Vt. Const. ch. II, §§ 54 (second sentence) and 55.
        [
          'outside_employment_ban',
          'may not hold an office of profit or trust under the authority of Congress, members of the reserve components not on extended active duty excepted',
        ],
        [
          'other',
          'incapable of serving for the year after an election at which the person gave or promised a reward to be elected',
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 December 2026 to 1,095 days after it. The officers
    // are elected every two years from 2024 (Vt. Const. ch. II, § 43): the primaries on the second
    // Tuesday in August (11 August 2026, 8 August 2028), one per major party, and the generals on
    // the Tuesday after the first Monday in November (3 November 2026, 7 November 2028).
    const expected = [
      '2026-08-11 primary democratic',
      '2026-08-11 primary progressive',
      '2026-08-11 primary republican',
      '2026-11-03 general',
      '2028-08-08 primary democratic',
      '2028-08-08 primary progressive',
      '2028-08-08 primary republican',
      '2028-11-07 general',
    ];
    for (const title of [
      'Governor of Vermont',
      'Lieutenant Governor of Vermont',
      'Secretary of State of Vermont',
      'State Treasurer of Vermont',
      'Auditor of Accounts of Vermont',
      'Attorney General of Vermont',
    ]) {
      expect(dates(stateOffice(title).slug), title).toEqual(expected);
    }
    // The pension boards set their own elections (16 V.S.A. § 1942(b)(4); 24 V.S.A. § 5062(n)).
    for (const office of officesOf(run, STATE).filter(
      (o) => o.office_type_id === 'pension-board',
    )) {
      expect(dates(office.slug), office.title).toEqual([]);
    }
    // The saved stage 2 refs of the chambers were built before Vermont had a template, so they
    // name no schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(125);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the independent and write-in tracks', () => {
    // 2026: the statement of nomination by 5 p.m. on Thursday 6 August, the Thursday before the
    // primary (17 V.S.A. § 2402(d)(1)(C)); withdrawal by the tenth day after the primary, Friday
    // 21 August (§ 2412); the write-in registration by Thursday 29 October (§ 2472(b)(5)(A)).
    const election = electionsOf(run, stateOffice('Governor of Vermont').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-04-27', '2026-08-06', '2026-08-06', '17:00'],
      ['write_in', null, null, '2026-10-29', '17:00'],
    ]);
  });

  it('a primary carries the primary petition and write-in tracks', () => {
    // 2026: petitions from Monday 27 April to 5 p.m. on Thursday 28 May (§ 2356(a)); the write-in
    // registration by Thursday 6 August (§ 2370(a)(1)).
    const election = electionsOf(run, stateOffice('Attorney General of Vermont').slug).find(
      (e) => e.kind === 'primary' && e.party === 'progressive' && e.election_date === '2026-08-11',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on])).toEqual([
      ['party_primary', '2026-04-27', '2026-05-28', '2026-05-28'],
      ['write_in', null, null, '2026-08-06'],
    ]);
  });

  it('chamber seats follow the apportionment', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect([
      districts.filter((d) => d.source_key.startsWith('tiger:sldu:')).length,
      districts.filter((d) => d.source_key.startsWith('tiger:sldl:')).length,
    ]).toEqual([16, 109]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'VT',
        stateFips: '50',
        stateName: 'Vermont',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const seatsOf = (key: string) =>
      known.offices.filter((o) => o.district_key === key).reduce((sum, o) => sum + o.seats, 0);
    // 17 V.S.A. § 1881: Caledonia one Senator, Addison two, Chittenden-Southeast three.
    expect(seatsOf('tiger:sldu:50CAL')).toBe(1);
    expect(seatsOf('tiger:sldu:50ADD')).toBe(2);
    expect(seatsOf('tiger:sldu:50CHS')).toBe(3);
    // 17 V.S.A. § 1893b: Addison-2 one Representative, Addison-4 two.
    expect(seatsOf('tiger:sldl:50A-2')).toBe(1);
    expect(seatsOf('tiger:sldl:50A-4')).toBe(2);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:50A-4')?.title).toBe(
      'State Representative, District A-4',
    );
    // Each chamber's total is its constitutional size: thirty Senators (Vt. Const. ch. II, § 18)
    // and one hundred fifty Representatives (ch. II, § 13).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([30, 150]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(125);
    expect(refs.every((r) => r.schedule === 'vt_primary_general')).toBe(true);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from 17 V.S.A. § 2356.
    for (const name of [
      '2020-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-04-24');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

describe('Vermont statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'vt');
  const CONST = 'https://legislature.vermont.gov/statutes/constitution-of-the-state-of-vermont/';
  const VSA = (title: string, chapter: string) =>
    `https://legislature.vermont.gov/statutes/fullchapter/${title}/${chapter}`;

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder with the registered module, over this family's saved units.
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: vtRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function powerRows(key: string): (readonly [string, number, string | null, string | null])[] {
    const title = mergedEntry(key).title;
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === only.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const summary = (key: string) => powerRows(key).map((r) => [r[0], r[1], r[2]]);

  /** An entry's powers as rows, sorted by power id. */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.statewide) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
    expect(merged.template.template.legislature).toEqual(fragment.template.legislature);
  });

  it('statute powers carry their quotes', () => {
    // The Governor returns bills with objections (Vt. Const. ch. II, § 11); fills judicial
    // vacancies from the nominating body's list (§ 32); selects the Treasury's banks with the
    // Treasurer (32 V.S.A. § 431(a)); appoints two members of the Vermont Pension Investment
    // Commission (3 V.S.A. § 522(a)(4)), the Public Utility Commission's members (30 V.S.A. § 3(c)),
    // eight members of the State Board of Education (16 V.S.A. § 161) and the Commissioner of Labor
    // (21 V.S.A. § 1(b)).
    expect(summary('governor')).toEqual([
      ['bail-and-sentencing', 1, CONST],
      ['labor-law-enforcement', 1, VSA('21', '001')],
      ['pension-investment', 1, VSA('03', '017')],
      ['public-fund-investment', 2, VSA('32', '007')],
      ['state-education-policy', 1, VSA('16', '003')],
      ['state-legislation', 2, CONST],
      ['utility-rates', 1, VSA('30', '001')],
    ]);
    // The Secretary of State keeps the statewide checklist that town clerks edit (17 V.S.A.
    // § 2154(a)) and administers the campaign finance chapter (§ 2907), which the Attorney General
    // and the State's Attorneys enforce (§ 2903(c)).
    expect(summary('secretary-of-state')).toEqual([
      ['election-administration', 2, VSA('17', '043')],
      ['election-rules-enforcement', 2, VSA('17', '061')],
    ]);
    // The Treasurer adopts the investment guidelines (32 V.S.A. § 433(c)) and sits on the
    // Commission, which invests the retirement funds (3 V.S.A. §§ 522(a)(5), 523(a)).
    expect(summary('treasurer')).toEqual([
      ['pension-investment', 2, VSA('03', '017')],
      ['public-fund-investment', 3, VSA('32', '007')],
    ]);
    // The Attorney General has a State's Attorney's authority statewide (3 V.S.A. § 152) and shares
    // the enforcement of the fair employment and campaign finance laws with them (21 V.S.A.
    // § 495b(a)(1); 17 V.S.A. § 2903(c)).
    expect(summary('attorney-general')).toEqual([
      ['charging-decisions', 2, VSA('03', '007')],
      ['election-rules-enforcement', 2, VSA('17', '061')],
      ['labor-law-enforcement', 2, VSA('21', '005')],
    ]);
    // The member-elected trustees elect a member of the Commission (3 V.S.A. § 522(a)(2), (3)).
    expect(summary('teachers-retirement-trustees')).toEqual([
      ['pension-investment', 1, VSA('03', '017')],
    ]);
    expect(summary('municipal-retirement-employee-representatives')).toEqual([
      ['pension-investment', 1, VSA('03', '017')],
    ]);
    // The Lieutenant Governor presides over the Senate with a casting vote (Vt. Const. ch. II,
    // § 19); the Auditor of Accounts annually audits the State's basic financial statements
    // (32 V.S.A. § 163(1)).
    expect(summary('lieutenant-governor')).toEqual([['state-legislation', 2, CONST]]);
    expect(summary('auditor-of-accounts')).toEqual([
      [
        'public-fund-investment',
        2,
        'https://legislature.vermont.gov/statutes/section/32/003/00163',
      ],
    ]);
    // Every row of every entry carries its entry's quote and page.
    const withPowers = fragment.template.statewide.filter((e) => e.powers.length > 0);
    for (const entry of withPowers) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
    expect(withPowers.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'treasurer',
      'auditor-of-accounts',
      'attorney-general',
      'teachers-retirement-trustees',
      'municipal-retirement-employee-representatives',
    ]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // `statewide-executive-other` has no national default; the Lieutenant Governor and Auditor of
    // Accounts carry only their grounded constitutional and statutory grants.
    expect([...(defaults.get('statewide-executive-other') ?? [])]).toEqual([]);
    expect(mergedEntry('lieutenant-governor').powers).toEqual([
      {
        power: 'state-legislation',
        relevance: 2,
        source_url: CONST,
        quote:
          'The Lieutenant-Governor shall be President of the Senate, except when exercising the office of Governor, or when the office of the Lieutenant-Governor shall be vacant, or in the absence of the Lieutenant-Governor, in which cases the Senate shall appoint one of its own members to be President of the Senate, pro tempore. And the President of the Senate shall have a casting vote, but no other.',
        citation: 'Vt. Const. ch. II, § 19',
      },
    ]);
    expect(powerRows('lieutenant-governor')).toEqual(
      asRows(mergedEntry('lieutenant-governor').powers),
    );
    expect(mergedEntry('auditor-of-accounts').powers).toEqual([
      {
        power: 'public-fund-investment',
        relevance: 2,
        source_url: 'https://legislature.vermont.gov/statutes/section/32/003/00163',
        quote:
          'In addition to any other duties prescribed by law, the Auditor of Accounts shall: (1) Annually perform or contract for: (A) an audit of the basic financial statements of the State of Vermont',
        citation: '32 V.S.A. § 163(1)',
      },
    ]);
    expect(powerRows('auditor-of-accounts')).toEqual(
      asRows(mergedEntry('auditor-of-accounts').powers),
    );
    // The pension board's default (3) is not carried: the Commission, not the board, invests the
    // System's assets (3 V.S.A. § 523(a)); the board elects one of its members (relevance 1).
    expect([...(defaults.get('pension-board') ?? [])]).toEqual([['pension-investment', 3]]);
    // The chambers carry both national defaults, each now quoted from the General Assembly's powers.
    for (const chamber of merged.template.template.legislature) {
      expect([...(defaults.get(chamber.office_type) ?? [])], chamber.office_type).toEqual([
        ['state-legislation', 3],
        ['state-health-law', 2],
      ]);
      expect(
        chamber.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2, CONST, 'Vt. Const. ch. II, § 2'],
        ['state-health-law', 2, CONST, 'Vt. Const. ch. II, § 6'],
      ]);
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    // Ch. II, § 15: two years in the State, the last in the district; § 54: the incompatible
    // offices, and no office of profit or trust under Congress; § 55: no one who bought the
    // election serves the year after it. The constitution states no age and no voter requirement
    // for a member, and the template has no common row.
    expect(merged.template.template.eligibility_common).toEqual([]);
    for (const [type, other] of [
      ['state-senate', 'member of the House'],
      ['state-house', 'member of the Senate'],
    ] as const) {
      const shape = chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
      expect(shape, type).toEqual([
        [
          'residency',
          'resided in Vermont for two years, the last year in the legislative district',
          CONST,
        ],
        [
          'outside_employment_ban',
          `may not at the same time hold the office of Governor, Lieutenant Governor, Justice of the Supreme Court, Treasurer, ${other}, Surveyor-General or Sheriff`,
          CONST,
        ],
        [
          'outside_employment_ban',
          'may not hold an office of profit or trust under the authority of Congress, members of the reserve components not on extended active duty excepted',
          CONST,
        ],
        [
          'other',
          'incapable of serving for the year after an election at which the person gave or promised a reward to be elected',
          CONST,
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Ch. II, § 46: the members' terms commence "on the first Wednesday next after the first Monday
    // of January following their election": 8 January 2025 (the first Monday is the 6th) and
    // 6 January 2027 (the first Monday is the 4th). That is the second Wednesday of January in one
    // year and the first in the other, so no rule of the template's form states it, and the
    // chambers carry none.
    const nth = (n: number) => ({
      month: 1,
      day: null,
      nth_weekday: { n, weekday: 'wed' as const },
      year_offset: 1,
    });
    expect([termStartDate(nth(1), 2024), termStartDate(nth(1), 2026)]).toEqual([
      '2025-01-01',
      '2027-01-06',
    ]);
    expect([termStartDate(nth(2), 2024), termStartDate(nth(2), 2026)]).toEqual([
      '2025-01-08',
      '2027-01-13',
    ]);
    expect(
      merged.template.template.legislature.map((c) =>
        c.term_start === null ? null : termStartDate(c.term_start.value, 2026),
      ),
    ).toEqual(['2027-01-06', '2027-01-06']);
    // The Governor, Lieutenant Governor and Treasurer begin "when they shall be chosen and
    // qualified" (§ 49), the Attorney General when the canvass declares the election (3 V.S.A.
    // § 151); no section read fixes a day for the Secretary of State, the Auditor or the pension
    // trustees, and the municipal board's 1 July (24 V.S.A. § 5062(n)) follows elections whose date
    // the board sets.
    const govStart = fragment.template.statewide.find((e) => e.key === 'governor')?.term_start;
    expect(govStart?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 4,
      weekday: 'thu',
      year_offset: 1,
    });
    expect(fragment.template.statewide.find((e) => e.key === 'governor')?.roster_url).toBe(
      'https://governor.vermont.gov/',
    );
    expect(fragment.template.statewide.map((e) => [e.key, e.term_start === null])).toEqual([
      ['governor', false],
      ['lieutenant-governor', false],
      ['secretary-of-state', true],
      ['treasurer', false],
      ['auditor-of-accounts', true],
      ['attorney-general', false],
      ['teachers-retirement-trustees', true],
      ['municipal-retirement-employee-representatives', true],
    ]);
  });
});
