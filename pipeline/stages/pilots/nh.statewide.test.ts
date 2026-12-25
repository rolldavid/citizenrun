// New Hampshire's statewide family (D-950): its fragment checked alone, the fragment expanded over
// the saved state unit and stage 2's office refs with the family's rules part on New Hampshire's
// legal holidays, and stage 2's Senate and House offices over every saved legislative district.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections (RSA 653:1, 653:7, 653:8, 655:14, 655:14-a, 655:41, 662:3 and 662:5, RSA 94:1-a),
// never computed by the code under test. The test asserts only on this family's offices. The
// Executive Council's five district entries and the House's 39 floterial districts are held
// (the family record), so neither appears.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nhRules } from '@citizenrun/rules/states/nh';
import { nhHolidays } from '@citizenrun/rules/states/nh/holidays';
import { nhStatewidePart } from '@citizenrun/rules/states/nh/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'nh',
  'statewide',
);
const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const STATE = 'state:NH';
const STATE_DISTRICT = 'tiger:state:33';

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
    schedules: [...schedules].filter((id) => !nhStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !nhStatewidePart.trackSets.includes(id)),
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
    state: 'NH',
    holidays: nhHolidays,
    parts: [nhStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'nh-statewide-'));
  const templatePath = join(dir, 'nh.yaml');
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

/** The keys the family record holds for contract gaps: the Executive Council's district entries. */
const HELD_KEYS = [
  'executive-council-district-1',
  'executive-council-district-2',
  'executive-council-district-3',
  'executive-council-district-4',
  'executive-council-district-5',
];

describe('NH statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NH' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NH',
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
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(nhStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(nhStatewidePart.trackSets));
    for (const id of [...nhStatewidePart.schedules, ...nhStatewidePart.trackSets]) {
      expect(id).toMatch(/^nh_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the Governor (RSA 653:1, I), on the state's district.
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats]);
    expect(own).toEqual([['Governor of New Hampshire', 'governor', STATE_DISTRICT, 1]]);
    // RSA 94:1-a, I(a): grade MM, $165,027.
    expect(stateOffice('Governor of New Hampshire').pay_annual_cents).toBe(16_502_700);
    // Stage 2's offices: one per SLDU and SLDL district, the two U.S. House districts and the two
    // Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([24, 164, 2, 2]);
  });

  it('held entries are absent', () => {
    expect(
      officesOf(run, STATE).filter((o) => o.office_type_id === 'statewide-executive-other'),
    ).toEqual([]);
    for (const key of HELD_KEYS) {
      expect(fragment.text, key).not.toContain(`key: '${key}'`);
    }
    expect(fragment.text).not.toMatch(/floterial_districts|county_union/);
  });

  it('legislative offices take their chamber eligibility', () => {
    // RSA 655:29, III and IV; RSA 655:7 and 655:8.
    expect(
      chamberEligibility(run.template, 'state-senate', `${STATE}|state-senate`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '30'],
      [
        'residency',
        'domiciled in New Hampshire for at least 7 years immediately before the election, and domiciled in the senatorial district',
      ],
      ['residency', 'remains an inhabitant of the senatorial district while in office'],
      ['outside_employment_ban', 'not a federal employee'],
      ['other', 'not a convicted felon who has not yet received a final discharge from sentencing'],
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', `${STATE}|state-house`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '18'],
      [
        'residency',
        'domiciled in New Hampshire for at least 2 years immediately before the election, and domiciled in the district',
      ],
      ['residency', 'remains an inhabitant of the town, ward, place or district while in office'],
      ['outside_employment_ban', 'not a federal employee'],
      ['other', 'not a convicted felon who has not yet received a final discharge from sentencing'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 16 December 2026 to 1,095 days after it. The Governor is
    // elected every two years from 2024 (RSA 653:1): the primaries on the second Tuesday in
    // September (8 September 2026, RSA 653:8) and, from 2028, in June (13 June 2028, 2026, 44:1),
    // one per party, and the generals on the Tuesday after the first Monday in November (RSA 653:7).
    expect(dates(stateOffice('Governor of New Hampshire').slug)).toEqual([
      '2026-09-08 primary democratic',
      '2026-09-08 primary republican',
      '2026-11-03 general',
      '2028-06-13 primary democratic',
      '2028-06-13 primary republican',
      '2028-11-07 general',
    ]);
    // The saved stage 2 refs of the chambers were built before New Hampshire had a template, so
    // they name no schedule and get no election here; the merged template's stage 2 run gives them
    // this fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(188);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the declaration of intent and nomination papers', () => {
    // 2026: declarations of intent from Wednesday 3 June to 5 p.m. on Friday 12 June (RSA 655:14,
    // 655:14-a); nomination papers to the supervisors by Wednesday 5 August (RSA 655:41, I).
    const election = electionsOf(run, stateOffice('Governor of New Hampshire').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2026-06-03', '2026-08-05', '2026-06-12', '17:00']]);
  });

  it('a primary carries the declaration of candidacy', () => {
    const election = electionsOf(run, stateOffice('Governor of New Hampshire').slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-09-08',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on])).toEqual([
      ['party_primary', '2026-06-03', null, '2026-06-12'],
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
    ]).toEqual([24, 164]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'NH',
        stateFips: '33',
        stateName: 'New Hampshire',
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
    // RSA 662:3: one senator per district.
    expect(seatsOf('tiger:sldu:33001')).toBe(1);
    // RSA 662:5: Belknap District No. 1 elects 1, No. 2 (Meredith) 2, Hillsborough No. 2
    // (Bedford) 7, No. 12 (Merrimack) 8, Rockingham No. 25 (Salem) 9, No. 13 (Derry) 10, the
    // largest count. Belknap No. 3 (Sanbornton, Tilton) elects 1 and is a component of the
    // floterial Belknap No. 8, whose 2 seats are held and never added to it.
    expect(seatsOf('tiger:sldl:33001')).toBe(1);
    expect(seatsOf('tiger:sldl:33002')).toBe(2);
    expect(seatsOf('tiger:sldl:33502')).toBe(7);
    expect(seatsOf('tiger:sldl:33512')).toBe(8);
    expect(seatsOf('tiger:sldl:33725')).toBe(9);
    expect(seatsOf('tiger:sldl:33713')).toBe(10);
    expect(seatsOf('tiger:sldl:33003')).toBe(1);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:33713')?.title).toBe(
      'State Representative, District 713',
    );
    expect(known.offices.filter((o) => o.district_key.startsWith('sldl_union:'))).toEqual([]);
    // Twenty-four Senators (RSA 662:3). The House: RSA 662:5 apportions 400 seats, 342 in the 164
    // base districts and 58 in the 39 floterial districts, which are held.
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([24, 400 - 58]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(188);
    expect(refs.every((r) => r.schedule === 'nh_state')).toBe(true);
  });

  it('records the ordinary member annual equivalent and retains the actual term and exceptions', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'NH',
      stateFips: '33',
      stateName: 'New Hampshire',
      districts,
      rules,
    });
    const mark = {
      grounded: true,
      checked_at: '2026-12-02T00:00:00.000Z',
      text_sha256: '0'.repeat(64),
      reason: 'grounded',
    } as const;
    for (const [today, proved, expected] of [
      ['2026-12-01', true, false],
      ['2026-12-02', true, true],
      ['2026-12-20', false, false],
      ['2028-11-06', true, true],
      ['2028-11-07', true, false],
    ] as const) {
      const grounded = proved ? { 'legislature.0.pay': mark, 'legislature.1.pay': mark } : {};
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const members = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(members).toHaveLength(188);
      for (const office of members) {
        expect(office.pay_annual_cents).toBe(expected ? 10_000 : null);
        const proof = office.field_meta['pay_annual_cents'];
        if (expected) {
          expect(proof?.quote).toContain('sum of $250, and all other members');
          expect(proof?.quote).toContain('sum of $200');
          expect(proof?.rule_citation).toContain('$100 annual equivalent');
          expect(proof?.rule_citation).toContain('Excludes presiding officers');
          expect(proof?.rule_citation).toContain('Commission on Aging');
        } else {
          expect(proof).toBeUndefined();
        }
      }
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from RSA 669:19.
    for (const name of [
      '2022-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-general.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-01-26');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

describe('New Hampshire statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'nh');
  const RSA = (path: string) => `https://gc.nh.gov/rsa/html/${path}.htm`;
  const RSA_655 = RSA('LXIII/655/655-mrg');
  const RSA_14 = RSA('I/14/14-mrg');

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder with the registered module, over this family's saved units.
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: nhRules,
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

  function chamber(type: 'state-senate' | 'state-house') {
    const found = merged.template.template.legislature.find((c) => c.office_type === type);
    if (found === undefined) {
      throw new Error(`no chamber ${type}`);
    }
    return found;
  }

  /** The expansion's rows of the one office the entry gives, sorted by power id. */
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
    // The Governor receives every enrolled bill "for his approval" (RSA 14:9); nominates the
    // circuit judges under pt. 2, art. 46 (RSA 490-F:7, III); appoints the public utilities
    // commissioners (RSA 363:3), the insurance commissioner (RSA 400-A:3) and the labor
    // commissioner (RSA 273:1) with the council's consent; appoints with the council the State
    // Board of Education (RSA 21-N:10, III) and the retirement system's nonmember trustees (RSA
    // 100-A:14, I); and approves, with the council, the treasurer's investments (RSA 6:8, I).
    expect(powerRows('governor').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['bail-and-sentencing', 1, RSA('LI/490-F/490-F-mrg')],
      ['insurance-rate-review', 1, RSA('XXXVII/400-A/400-A-3')],
      ['labor-law-enforcement', 1, RSA('XXIII/273/273-1')],
      ['pension-investment', 1, RSA('VI/100-A/100-A-14')],
      ['public-fund-investment', 2, RSA('I/6/6-mrg')],
      ['state-education-policy', 1, RSA('I/21-N/21-N-10')],
      ['state-legislation', 2, RSA_14],
      ['utility-rates', 1, RSA('XXXIV/363/363-mrg')],
    ]);
    expect(powerRows('governor').find((r) => r[0] === 'utility-rates')?.[3]).toBe(
      'In each odd numbered year, the governor, with the advice and consent of the council following a public hearing before the council, shall appoint one commissioner to take office on July 1 of that year.',
    );
    // Every row of the office carries its entry's quote and page.
    expect(powerRows('governor')).toEqual(asRows(mergedEntry('governor').powers));
    for (const power of mergedEntry('governor').powers) {
      expect(power.quote.length, power.power).toBeGreaterThan(0);
    }
    // The General Court passes every bill (RSA 14:8) and, at its organizational convening, elects
    // the secretary of state, the chief election officer (RSA 652:23, I), and the state treasurer,
    // who invests the state's funds (RSA 6:8, I) (RSA 14:2-b).
    for (const type of ['state-senate', 'state-house'] as const) {
      expect(
        chamber(type).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        type,
      ).toEqual([
        ['state-legislation', 2, RSA_14, 'RSA 14:8'],
        ['state-health-law', 2, RSA_14, 'RSA 14:8'],
        ['election-administration', 1, RSA_14, 'RSA 14:2-b'],
        ['public-fund-investment', 1, RSA_14, 'RSA 14:2-b'],
      ]);
    }
    // The Governor's quotes are never the General Court's.
    const governorQuotes = new Set(mergedEntry('governor').powers.map((p) => p.quote));
    for (const type of ['state-senate', 'state-house'] as const) {
      for (const power of chamber(type).powers) {
        expect(governorQuotes.has(power.quote), `${type} ${power.power}`).toBe(false);
      }
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Governor's one default is carried, now with its quote.
    expect([...(defaults.get('governor') ?? [])]).toEqual([['state-legislation', 2]]);
    const legislation = powerRows('governor').find((r) => r[0] === 'state-legislation');
    expect(legislation?.[1]).toBe(2);
    expect(legislation?.[3]).toContain(
      'it shall be presented by the secretary of state to the governor for his approval',
    );
    // The chambers' two defaults are carried at their relevance, each quoted.
    for (const type of ['state-senate', 'state-house'] as const) {
      const carried = new Map(chamber(type).powers.map((p) => [p.power, p.relevance]));
      const own = [...(defaults.get(type) ?? [])];
      expect(own.length, type).toBeGreaterThan(0);
      for (const [power, relevance] of own) {
        expect(carried.get(power), `${type} ${power}`).toBe(relevance);
      }
    }
    // No other statewide entry of this family exists: the Executive Council's entries are held.
    expect(fragment.template.statewide.map((e) => e.key)).toEqual(['governor']);
  });

  it("legislators carry the constitution's qualifications", () => {
    // RSA 655:7 and 655:8 restate pt. 2, arts. 29 and 14; RSA 655:29, III and IV give the
    // candidate's affidavit. A House floterial district would take the House entry's list; the
    // floterial districts are held.
    const shape = (type: 'state-senate' | 'state-house') =>
      chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    expect(shape('state-senate')).toEqual([
      ['min_age', '30', RSA_655],
      [
        'residency',
        'domiciled in New Hampshire for at least 7 years immediately before the election, and domiciled in the senatorial district',
        RSA_655,
      ],
      ['residency', 'remains an inhabitant of the senatorial district while in office', RSA_655],
      ['outside_employment_ban', 'not a federal employee', RSA_655],
      [
        'other',
        'not a convicted felon who has not yet received a final discharge from sentencing',
        RSA_655,
      ],
    ]);
    expect(shape('state-house')).toEqual([
      ['min_age', '18', RSA_655],
      [
        'residency',
        'domiciled in New Hampshire for at least 2 years immediately before the election, and domiciled in the district',
        RSA_655,
      ],
      [
        'residency',
        'remains an inhabitant of the town, ward, place or district while in office',
        RSA_655,
      ],
      ['outside_employment_ban', 'not a federal employee', RSA_655],
      [
        'other',
        'not a convicted felon who has not yet received a final discharge from sentencing',
        RSA_655,
      ],
    ]);
    expect(chamber('state-senate').eligibility.map((e) => e.citation)).toEqual([
      'RSA 655:29, III',
      'RSA 655:29, III',
      'RSA 655:7 (N.H. Const. pt. 2, art. 29)',
      'RSA 655:29, III',
    ]);
    expect(chamber('state-house').eligibility.map((e) => e.citation)).toEqual([
      'RSA 655:29, IV',
      'RSA 655:29, IV',
      'RSA 655:8 (N.H. Const. pt. 2, art. 14)',
      'RSA 655:29, IV',
    ]);
    expect(chamber('state-house').eligibility[2]?.quote).toContain(
      'shall cease to represent such town, ward, place, or district immediately on his or her ceasing to be qualified as aforesaid.',
    );
  });

  it('terms start as the law says', () => {
    // N.H. Const. pt. II, art. 3 (General Court Orientation Manual): legislators' terms begin on
    // Organization Day, the first Wednesday of December in the election year. The Governor's
    // inauguration date is not constitutionally fixed to a single calendar day.
    const rule = {
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'wed' as const },
      year_offset: 0,
    };
    for (const type of ['state-senate', 'state-house'] as const) {
      const start = chamber(type).term_start;
      expect(start?.value, type).toEqual(rule);
      expect(start?.source_url, type).toBe(
        'https://gc.nh.gov/orientation/documents/handbooks/New%20Legislator%20Orientation%20Manual.pdf',
      );
      expect(start === null ? null : termStartDate(start.value, 2026), type).toBe('2026-12-02');
      expect(start === null ? null : termStartDate(start.value, 2028), type).toBe('2028-12-06');
    }
    const govStart = mergedEntry('governor').term_start;
    expect(govStart?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'wed',
      year_offset: 1,
    });
    expect(govStart === null ? null : termStartDate(govStart.value, 2026)).toBe('2027-01-06');
    expect(mergedEntry('governor').roster_url).toBe('https://www.governor.nh.gov/');
  });
});
