// Michigan's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over two saved districts of each chamber. Stage 2 ran before the state had a template, so
// its refs carry no schedule; the test gives five of them what stage 2 gives a ref from the
// fragment's legislature and federal entries, written by hand. Every expected value below is worked
// by hand from the fragment, the saved units and the cited sections, never computed by the code
// under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import { miHolidays } from '@citizenrun/rules/states/mi/holidays';
import { miStatewidePart } from '@citizenrun/rules/states/mi/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { GROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:MI';
const STATE_DISTRICT = 'tiger:state:26';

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
    schedules: [...schedules].filter((id) => !miStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !miStatewidePart.trackSets.includes(id)),
  };
}

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'mi_partisan', partisan: true };
const AUGUST_PRIMARY: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'mi_august_primary' };
/** A Senate district: every seat with the Governor, 2022 and every fourth year (art. IV, § 2). */
const SENATE: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'mi_gubernatorial',
  stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
  stagger_group: 'A',
  term_years: 4,
};
/** A House district: every even year (art. IV, § 3). */
const HOUSE: Partial<OfficeRefRow> = {
  ...AUGUST_PRIMARY,
  stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
  stagger_group: 'A',
  term_years: 2,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:26001': SENATE,
  'tiger:sldu:26038': SENATE,
  'tiger:sldl:26001': HOUSE,
  'tiger:cd:2601': AUGUST_PRIMARY,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MI',
    holidays: miHolidays,
    parts: [miStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'mi-statewide-'));
  const templatePath = join(dir, 'mi.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, ...AUGUST_PRIMARY };
    }
    return ref;
  });
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: { ...units, knownRefs: refs },
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function refOf(predicate: (ref: OfficeRefRow) => boolean): OfficeRefRow {
  const found = refs.filter(predicate);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error('no such ref');
  }
  return only;
}

function dates(slug: string): readonly string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function stateOffice(title: string): string {
  const office = officesOf(run, STATE).find((o) => o.title === title);
  return office?.slug ?? '';
}

/** An even year's contests as the window lists them: each party's primary, then the general. */
const cycle = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general`,
];
// The window runs from 2025-11-09 (400 days back) to 2029-12-13.
// 2026: August's first Monday is the 3rd, so the primary is Tuesday 4 August (MCL 168.534); the
// general is 3 November (the Wayne County calendar lists both).
const Y2026 = cycle('2026-08-04', '2026-11-03');
// 2028: August's first Monday is the 7th, so the primary is Tuesday 8 August; November's first
// Monday is the 6th, so the general is 7 November.
const Y2028 = cycle('2028-08-08', '2028-11-07');

const GOVERNOR = 'Governor of Michigan';
const CONVENTION_OFFICES = [
  ['attorney-general', 'Attorney General of Michigan'],
  ['statewide-executive-other', 'Lieutenant Governor of Michigan'],
  ['secretary-of-state', 'Secretary of State of Michigan'],
] as const;
const MERS_OFFICER =
  "Municipal Employees' Retirement System of Michigan Retirement Board, officer members elected by the delegates of the participating municipalities and courts";
const MERS_EMPLOYEE =
  "Municipal Employees' Retirement System of Michigan Retirement Board, employee members elected by the delegates of the participating municipalities and courts";

describe('MI statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MI' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MI',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.statewide.map((entry) => entry.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'mers-retirement-board-officer-members',
      'mers-retirement-board-employee-members',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of miStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of miStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const executives = officesOf(run, STATE)
      .filter((o) => o.title === GOVERNOR || CONVENTION_OFFICES.some(([, t]) => t === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual([
      ['attorney-general', 'Attorney General of Michigan', 1, STATE_DISTRICT],
      ['governor', GOVERNOR, 1, STATE_DISTRICT],
      ['statewide-executive-other', 'Lieutenant Governor of Michigan', 1, STATE_DISTRICT],
      ['secretary-of-state', 'Secretary of State of Michigan', 1, STATE_DISTRICT],
    ]);
    // Stage 2's refs: 38 Senate districts (art. IV, § 2), 110 House districts (art. IV, § 3), 13
    // congressional districts and the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([38, 110, 13, 2]);
  });

  it('retirement-system trustees have their seats and no election', () => {
    // MCL 38.1536(4)(c) and (d): three officer and three employee members of a board of nine,
    // elected by referendum of the delegates at the annual meeting the board calls (MCL 38.1545).
    const trustees = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'pension-board')
      .map((o) => [o.title, o.seats, o.body_size, o.term_years, o.district_key])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(trustees).toEqual([
      [MERS_EMPLOYEE, 3, 9, 3, STATE_DISTRICT],
      [MERS_OFFICER, 3, 9, 3, STATE_DISTRICT],
    ]);
    for (const [title] of trustees) {
      expect(dates(stateOffice(String(title))), String(title)).toEqual([]);
    }
  });

  it('convention offices have only general elections', () => {
    // Const. 1963, art. V, § 21: nominated by party conventions, elected at the 2026 general; 2030
    // is past the window.
    for (const [, title] of CONVENTION_OFFICES) {
      expect(dates(stateOffice(title)), title).toEqual([
        '2026-11-03 general',
        '2030-11-05 general',
      ]);
    }
  });

  it('elections follow the schedules', () => {
    const y2030 = cycle('2030-08-06', '2030-11-05');
    // The Governor: four-year terms from 2022 (art. V, § 21), so 2026 only in the window.
    expect(dates(stateOffice(GOVERNOR))).toEqual([...Y2026, ...y2030]);
    // The Senate: every seat with the Governor (art. IV, § 2).
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:26038').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    // The House and the seats in Congress: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:26001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:2601').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940):
    // November 2032's first Monday is the 1st.
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, ...cycle('2032-08-03', '2032-11-02')]);
  });

  it('the 2026 papers of a state senator', () => {
    // The Wayne County calendar: petitions (or $100) by 4 p.m. on 21 April; qualifying petitions by
    // 4 p.m. on 16 July; write-in declarations by 4 p.m. on 24 July and 23 October. The petition is
    // the filing, so no petition is due apart from it.
    const senator = refOf((r) => r.district_key === 'tiger:sldu:26038');
    const elections = electionsOf(run, senator.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', null, '2026-04-21', '16:00', null],
      ['write_in', null, '2026-07-24', '16:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-07-16', '16:00', null],
      ['write_in', null, '2026-10-23', '16:00', null],
    ]);
  });

  it('the Attorney General files nothing for the nomination', () => {
    // MCL 168.72: the fall state convention nominates; the general has an independent's petition
    // and a write-in declaration only.
    const elections = electionsOf(run, stateOffice('Attorney General of Michigan'));
    const general = elections.find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-07-16'],
      ['write_in', '2026-10-23'],
    ]);
    const lieutenant = electionsOf(run, stateOffice('Lieutenant Governor of Michigan'));
    expect(tracksOf(run, lieutenant[0]?.source_key ?? '')).toEqual([]);
  });

  it('applies the member rate in both chambers without allowances or leadership supplements', async () => {
    const districts = refs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('MI', r.district_key, r.slug));
    const input = await knownInput({
      state: 'MI',
      stateFips: '26',
      stateName: 'Michigan',
      districts,
      rules,
    });
    const grounded = {
      ...run.template.grounded,
      'legislature.0.pay': GROUNDED,
      'legislature.1.pay': GROUNDED,
      'legislature.0.next_pay': GROUNDED,
      'legislature.1.next_pay': GROUNDED,
    };
    const manual =
      'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-P0129-p0137.pdf';
    const socc =
      'https://www.michigan.gov/mdcs/-/media/Project/Websites/mdcs/SOCC/SOCC-2025-Determination.pdf';
    for (const [today, amount, source] of [
      ['2024-12-31', null, undefined],
      ['2025-01-01', 7_168_500, manual],
      ['2026-12-31', 7_168_500, manual],
      ['2027-01-01', 7_168_500, socc],
      ['2028-12-31', 7_168_500, socc],
      ['2029-01-01', null, undefined],
    ] as const) {
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      expect(known.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(110);
      expect(known.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(38);
      for (const member of known.offices) {
        expect(member.pay_annual_cents, today).toBe(amount);
        expect(member.field_meta['pay_annual_cents']?.source_url, today).toBe(source);
      }
      expect(known.officeRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
    }
  });

  it('House and Senate districts elect one member each', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:26001',
      'tiger:sldl:26110',
      'tiger:sldu:26001',
      'tiger:sldu:26038',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'MI',
        stateFips: '26',
        stateName: 'Michigan',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const offices = known.offices
      .filter((o) => o.office_type_id === 'state-house' || o.office_type_id === 'state-senate')
      .map((o) => [o.district_key, o.title, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(offices).toEqual([
      ['tiger:sldl:26001', 'State Representative, District 1', 1],
      ['tiger:sldl:26110', 'State Representative, District 110', 1],
      ['tiger:sldu:26001', 'State Senator, District 1', 1],
      ['tiger:sldu:26038', 'State Senator, District 38', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .sort((a, b) => (a.district_key < b.district_key ? -1 : 1))
      .map((r) => [r.district_key, r.seats, r.schedule, r.stagger, r.stagger_group, r.term_years]);
    const house = [{ group: 'A', seats: 1, every: 2, first: 2022 }];
    const senate = [{ group: 'A', seats: 1, every: 4, first: 2022 }];
    expect(chamberRefs).toEqual([
      ['tiger:sldl:26001', 1, 'mi_august_primary', house, 'A', 2],
      ['tiger:sldl:26110', 1, 'mi_august_primary', house, 'A', 2],
      ['tiger:sldu:26001', 1, 'mi_gubernatorial', senate, 'A', 4],
      ['tiger:sldu:26038', 1, 'mi_gubernatorial', senate, 'A', 4],
    ]);
  });
});

describe('Michigan statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'mi');
  const MCL = (name: string) => `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${name}`;
  const EXECUTIVE_KEYS = [
    'governor',
    'lieutenant-governor',
    'secretary-of-state',
    'attorney-general',
  ] as const;
  const MERS_KEYS = [
    'mers-retirement-board-officer-members',
    'mers-retirement-board-employee-members',
  ] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder over the family's saved units, with the refs the family's own run uses.
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: miRules,
      units: { ...units, knownRefs: refs },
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
    // The Governor signs or returns every bill (Const. 1963, art. IV, § 33) and appoints the bodies
    // that decide: the board of state canvassers (MCL 168.22(3)), the commissioner of insurance
    // (MCL 500.202(1)) and the public service commission (MCL 460.1).
    expect(summary('governor')).toEqual([
      ['election-administration', 1, MCL('168-22')],
      ['insurance-rate-review', 1, MCL('500-202')],
      ['state-legislation', 2, MCL('Article-IV-33')],
      ['utility-rates', 1, MCL('460-1')],
    ]);
    // The Lieutenant Governor presides over the Senate and votes only on a tie (art. V, § 25).
    expect(powerRows('lieutenant-governor')).toEqual([
      [
        'state-legislation',
        1,
        MCL('Article-V-25'),
        'The lieutenant governor shall be president of the senate, but shall have no vote, unless they be equally divided.',
      ],
    ]);
    // The Secretary of State is the chief election officer (MCL 168.21) and makes the election rules
    // (MCL 168.31(1)(a)).
    expect(summary('secretary-of-state')).toEqual([
      ['election-administration', 3, MCL('168-21')],
      ['election-rules-enforcement', 3, MCL('168-31')],
    ]);
    // The Attorney General may appear in any criminal cause (MCL 14.28) and alone enforces the
    // campaign finance act's criminal penalties, on the Secretary of State's referral (MCL 169.215).
    expect(summary('attorney-general')).toEqual([
      ['charging-decisions', 2, MCL('14-28')],
      ['election-rules-enforcement', 2, MCL('169-215')],
    ]);
    // The retirement board directs how the system's assets are invested (MCL 38.1536(10)(b)).
    for (const key of MERS_KEYS) {
      expect(summary(key), key).toEqual([['pension-investment', 3, MCL('38-1536')]]);
    }
    // Every row of every entry with powers carries its entry's quote and page.
    const withPowers = fragment.template.statewide.filter((e) => e.powers.length > 0);
    for (const entry of withPowers) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
    expect(withPowers.map((e) => e.key)).toEqual([...EXECUTIVE_KEYS, ...MERS_KEYS]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Attorney General's wage-law default is not carried: the department enforces the wage
    // laws (MCL 408.481, 408.488; the commissioner, 408.419) and MCL 14.28 and 14.30 grant none.
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('attorney-general').map((r) => r[0])).not.toContain('labor-law-enforcement');
    // The Governor's and the Secretary of State's defaults are carried, now with their quotes.
    expect([...(defaults.get('governor') ?? [])]).toEqual([['state-legislation', 3]]);
    expect([...(defaults.get('secretary-of-state') ?? [])]).toEqual([
      ['election-administration', 3],
      ['election-rules-enforcement', 3],
    ]);
    // Both chambers carry their national defaults grounded in the constitutional vesting clause.
    expect([...(defaults.get('state-senate') ?? [])]).toEqual([
      ['state-legislation', 3],
      ['state-health-law', 2],
    ]);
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
    // Art. IV, § 7 (citizen, 21, elector of the district, the subversion and felony bar), MCL
    // 168.161 (registered and qualified elector by the filing deadline, under § 7), art. IV, § 8 (no
    // other public office or employment) and § 9 (no civil appointment during the term).
    const expected = [
      ['min_age', '21', MCL('Article-IV-7')],
      [
        'residency',
        'a citizen of the United States and an elector of the district; moving out of the district vacates the seat',
        MCL('Article-IV-7'),
      ],
      [
        'registered_voter',
        'a registered and qualified elector of the district by the filing deadline',
        MCL('168-161'),
      ],
      [
        'outside_employment_ban',
        'may hold no office, employment or position under the United States, the state or a political subdivision, except notary public or armed forces reserve',
        MCL('Article-IV-8'),
      ],
      [
        'outside_employment_ban',
        'may receive no civil appointment within the state from the governor (except notary public), the legislature or any other state authority during the term',
        MCL('Article-IV-9'),
      ],
      [
        'other',
        'not convicted of subversion, nor within the preceding 20 years of a felony involving a breach of public trust',
        MCL('Article-IV-7'),
      ],
      ['other', 'a citizen of the United States', MCL('Article-IV-7')],
      [
        'other',
        'not convicted, within the 20 years before, of a felony involving dishonesty, deceit, fraud or a breach of the public trust related to an elective office or government position the person held',
        MCL('Article-XI-8'),
      ],
    ];
    for (const type of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
          e.source_url,
        ]),
        type,
      ).toEqual(expected);
    }
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.job_restrictions.map((e) => e.citation),
        chamber.office_type,
      ).toEqual(['Mich. Const. 1963, art. IV, § 8', 'Mich. Const. 1963, art. IV, § 9']);
    }
  });

  it('terms start as the law says', () => {
    // Const. 1963, art. XI, § 2: the terms of elective state officers and members of the
    // legislature begin at noon on the first day of January next succeeding their election.
    const january1 = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of EXECUTIVE_KEYS) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation, rule?.source_url], key).toEqual([
        january1,
        'Mich. Const. 1963, art. XI, § 2',
        MCL('Article-XI-2'),
      ]);
    }
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      expect([rule?.value, rule?.citation], chamber.office_type).toEqual([
        january1,
        'Mich. Const. 1963, art. XI, § 2',
      ]);
    }
    // A Governor elected on 3 November 2026 takes office on 1 January 2027; a Representative
    // elected on 7 November 2028 on 1 January 2029.
    const governor = mergedEntry('governor').term_start?.value;
    expect(governor === undefined ? null : termStartDate(governor, 2026)).toBe('2027-01-01');
    const house = merged.template.template.legislature.find((c) => c.office_type === 'state-house')
      ?.term_start?.value;
    expect(house === undefined ? null : termStartDate(house, 2028)).toBe('2029-01-01');
    // A member elected to the retirement board at the delegates' referendum joins it on the
    // January 1 that follows (MCL 38.1545(5)).
    for (const key of MERS_KEYS) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation], key).toEqual([january1, 'MCL 38.1545(5)']);
    }
  });
});
