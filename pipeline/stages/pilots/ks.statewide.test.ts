// Kansas's statewide family (D-950): its fragment checked alone, the fragment expanded over the saved
// state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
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
import { ksRules } from '@citizenrun/rules/states/ks';
import { ksHolidays } from '@citizenrun/rules/states/ks/holidays';
import { ksStatewidePart } from '@citizenrun/rules/states/ks/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cachedPayInForce } from '../../pay/appropriations.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:KS';
const STATE_DISTRICT = 'tiger:state:20';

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
    schedules: [...schedules].filter((id) => !ksStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !ksStatewidePart.trackSets.includes(id)),
  };
}

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'ks_partisan', partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'ks_biennial' };
/** A Senate district: every senator together, 2024 and every fourth year (K.S.A. 25-101(a)(8)). */
const SENATE: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'ks_legislature',
  stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
  stagger_group: 'A',
  term_years: 4,
};
/** A House district: every even year (Kan. Const. art. 2, § 2). */
const HOUSE: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'ks_legislature',
  stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
  stagger_group: 'A',
  term_years: 2,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:20001': SENATE,
  'tiger:sldl:20001': HOUSE,
  'tiger:cd:2001': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'KS',
    holidays: ksHolidays,
    parts: [ksStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ks-statewide-'));
  const templatePath = join(dir, 'ks.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // Both U.S. Senate seats: the class elected in 2026 and the class elected in 2028.
    if (ref.office_type_id === 'us-senate') {
      return { ...ref, ...BIENNIAL };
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

/** An even year's contests as the window lists them: the Democratic and Republican primaries, the general. */
const cycle = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general`,
];
// The window runs from 2025-11-09 (400 days back) to 2029-12-13.
// 2026: the first Tuesday of August, 4 August (K.S.A. 25-203), and 3 November (the Secretary of
// State's release of 1 September 2026 gives both).
const Y2026 = cycle('2026-08-04', '2026-11-03');
// 2028: August 2028 begins on a Tuesday, so the primary is 1 August; the general on 7 November.
const Y2028 = cycle('2028-08-01', '2028-11-07');

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Kansas'],
  ['insurance-commissioner', 'Commissioner of Insurance of Kansas'],
  ['governor', 'Governor of Kansas'],
  ['statewide-executive-other', 'Lieutenant Governor of Kansas'],
  ['secretary-of-state', 'Secretary of State of Kansas'],
  ['state-treasurer', 'State Treasurer of Kansas'],
] as const;

const TRUSTEES =
  'Board of Trustees of the Kansas Public Employees Retirement System, members elected by the members and retirants of the system';

describe('KS statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'KS' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'KS',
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
      'state-treasurer',
      'commissioner-of-insurance',
      'kpers-board-member-elected-trustees',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of ksStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of ksStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE);
    const executives = state
      .filter((o) => EXECUTIVES.some(([, title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual(EXECUTIVES.map(([type, title]) => [type, title, 1, STATE_DISTRICT]));
    // Stage 2's refs: 40 Senate districts and 125 House districts (Kan. Const. art. 2, § 2 caps
    // them there), 4 congressional districts and the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([40, 125, 4, 2]);
  });

  it('retirement-system trustees have their seats and no election', () => {
    // K.S.A. 74-4905(a): nine members, two elected by the members and retirants of the system,
    // whose ballot the board's rules hold, so no election.
    const trustees = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'pension-board')
      .map((o) => [o.title, o.seats, o.body_size, o.district_key]);
    expect(trustees).toEqual([[TRUSTEES, 2, 9, STATE_DISTRICT]]);
    expect(dates(stateOffice(TRUSTEES))).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The executive officers: every fourth year from 1978 (K.S.A. 25-101a(a)), so 2026 only in the
    // window.
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual([
        ...Y2026,
        ...cycle('2030-08-06', '2030-11-05'),
      ]);
    }
    // The Senate: every senator in 2028 (2024 is before the window).
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:20001').slug)).toEqual(Y2028);
    // The House and the seats in Congress: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:20001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:2001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940); the
    // seat of the class elected in 2028 has its 2028 cycle.
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, ...cycle('2032-08-03', '2032-11-02')]);
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
  });

  it('the 2026 papers of a state representative', () => {
    // The Candidate Information page: "Primary Election: 12:00 p.m. Monday, June 1, 2026" and
    // "Independent Nominations: 12:00 p.m. Monday, August 3, 2026". A write-in's affidavit is due by
    // noon on the fourth Monday before each election (K.S.A. 25-305(g)): 13 July before 4 August,
    // 12 October before 3 November.
    const representative = refOf((r) => r.district_key === 'tiger:sldl:20001');
    const elections = electionsOf(run, representative.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-08-04',
    );
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '')
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.petition_due])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', null, '2026-06-01', '12:00', null],
      ['write_in', null, '2026-07-13', '12:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-08-03', '12:00', null],
      ['write_in', null, '2026-10-12', '12:00', null],
    ]);
  });

  it('binds the current annual member rate to each verified chamber through the 2027 Q1 continuity hold', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'KS',
      stateFips: '20',
      stateName: 'Kansas',
      districts,
      rules,
      openStates: [],
      legislators: [],
    });
    const source =
      'https://www.ksrevisor.gov/docs/LCC_Packet20260817/Item%201%20PROPOSED%20MINUTES%20July%2030,%202026.pdf';
    const proof = {
      grounded: true,
      checked_at: NOW.toISOString(),
      text_sha256: '0'.repeat(64),
      reason: 'grounded',
    } as const;
    for (const [today, senate, active] of [
      ['2026-07-29', true, false],
      ['2026-07-30', true, true],
      ['2026-12-20', false, true],
      ['2026-12-31', true, true],
      ['2027-01-01', true, true],
      ['2027-03-31', true, true],
      ['2027-04-01', true, false],
    ] as const) {
      const grounded = {
        'legislature.1.pay': proof,
        ...(senate ? { 'legislature.0.pay': proof } : {}),
      };
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const members = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(members).toHaveLength(4);
      for (const office of members) {
        const paid = active && (office.office_type_id === 'state-house' || senate);
        expect([
          office.pay_kind,
          office.pay_period,
          office.pay_amount_cents,
          office.pay_annual_cents,
        ]).toEqual(paid ? ['salary', 'year', 4_489_200, 4_489_200] : [null, null, null, null]);
        const meta = office.field_meta['pay_annual_cents'];
        expect(meta?.source_url).toBe(paid ? source : undefined);
        if (paid) expect(meta?.quote).toContain('current compensation rate of $44,892 annually');
      }
      expect(cachedPayInForce({ source_url: source, quote: null }, today, 4_489_200)).toBe(active);
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('House and Senate districts elect one member each', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:20001',
      'tiger:sldl:20125',
      'tiger:sldu:20001',
      'tiger:sldu:20040',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'KS',
        stateFips: '20',
        stateName: 'Kansas',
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
      ['tiger:sldl:20001', 'State Representative, District 1', 1],
      ['tiger:sldl:20125', 'State Representative, District 125', 1],
      ['tiger:sldu:20001', 'State Senator, District 1', 1],
      ['tiger:sldu:20040', 'State Senator, District 40', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .sort((a, b) => (a.district_key < b.district_key ? -1 : 1))
      .map((r) => [r.district_key, r.seats, r.schedule, r.stagger, r.stagger_group, r.term_years]);
    const house = [{ group: 'A', seats: 1, every: 2, first: 2024 }];
    const senate = [{ group: 'A', seats: 1, every: 4, first: 2024 }];
    expect(chamberRefs).toEqual([
      ['tiger:sldl:20001', 1, 'ks_legislature', house, 'A', 2],
      ['tiger:sldl:20125', 1, 'ks_legislature', house, 'A', 2],
      ['tiger:sldu:20001', 1, 'ks_legislature', senate, 'A', 4],
      ['tiger:sldu:20040', 1, 'ks_legislature', senate, 'A', 4],
    ]);
  });
});

describe('Kansas statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ks');
  const CONST = (article: number, section: number) =>
    `https://www.ksrevisor.gov/kanconst/093_${String(article).padStart(3, '0')}_${String(section).padStart(4, '0')}.html`;
  const KSA = (page: string) => `https://www.ksrevisor.gov/statutes/chapters/${page}.html`;
  const CANVASSERS = KSA('ch25/025_032_0001');
  const DISCLOSURE = KSA('ch25/025_041_0019a');
  const KPERS_BOARD = KSA('ch74/074_049_0005');
  const POOLED_MONEY = KSA('ch75/075_042_0021a');
  const COMMISSION = KSA('ch74/074_006_0001');
  const TRUSTEES_KEY = 'kpers-board-member-elected-trustees';

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder over the family's saved units, with the refs the family's own run uses.
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ksRules,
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
    // The Governor signs or vetoes every bill (Kan. Const. art. 2, § 14(a)); sits with the
    // Secretary of State and the Attorney General on the state board of canvassers, any two of
    // whom may act (K.S.A. 25-3201); and appoints two of the nine members of the public disclosure
    // commission (25-4119a(c)), four of the nine KPERS trustees (74-4905(a)(1)), four of the five
    // members of the pooled money investment board (75-4221a(a)) and the three members of the
    // state corporation commission (74-601(a)), which sets electric rates (66-101b) and makes the
    // well rules (55-152).
    expect(summary('governor')).toEqual([
      ['election-administration', 2, CANVASSERS],
      ['election-rules-enforcement', 1, DISCLOSURE],
      ['oil-gas-permits', 1, COMMISSION],
      ['pension-investment', 1, KPERS_BOARD],
      ['public-fund-investment', 1, POOLED_MONEY],
      ['state-legislation', 2, CONST(2, 14)],
      ['utility-rates', 1, COMMISSION],
    ]);
    // The Secretary of State canvasses with the Governor and the Attorney General and writes the
    // rules on advance voting (25-1131); the county election officer conducts each county's
    // elections (25-126(b)), so neither is the Secretary's alone.
    expect(summary('secretary-of-state')).toEqual([
      ['election-administration', 2, CANVASSERS],
      ['election-rules-enforcement', 2, KSA('ch25/025_011_0031')],
    ]);
    // The Attorney General prosecutes multi-county crimes concurrently with the county and district
    // attorneys (75-702(c)(2)).
    expect(summary('attorney-general')).toEqual([
      ['charging-decisions', 2, KSA('ch75/075_007_0002')],
      ['election-administration', 2, CANVASSERS],
      ['election-rules-enforcement', 1, DISCLOSURE],
    ]);
    // The Treasurer is the fifth member of the pooled money investment board (75-4221a(a)) and one
    // of the nine KPERS trustees (74-4905(a)(3)).
    expect(summary('state-treasurer')).toEqual([
      ['pension-investment', 2, KPERS_BOARD],
      ['public-fund-investment', 2, POOLED_MONEY],
    ]);
    // The Commissioner approves the rates of the lines 40-955(c) names before they are used.
    expect(summary('commissioner-of-insurance')).toEqual([
      ['insurance-rate-review', 3, KSA('ch40/040_009_0055')],
    ]);
    // The KPERS board manages, invests and reinvests the fund (74-4921(2)).
    expect(summary(TRUSTEES_KEY)).toEqual([['pension-investment', 3, KSA('ch74/074_049_0021')]]);
    // The Lieutenant Governor assists the Governor and exercises powers prescribed by law
    // (art. 1, § 12), grounded under state-legislation at 1.
    expect(powerRows('lieutenant-governor')).toEqual([
      [
        'state-legislation',
        1,
        CONST(1, 12),
        'The lieutenant governor shall assist the governor and have such other powers and duties as are prescribed by law.',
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
      'attorney-general',
      'state-treasurer',
      'commissioner-of-insurance',
      TRUSTEES_KEY,
    ]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Attorney General's wage-law default is not carried: chapter 75, article 7 grants no such
    // power, and the secretary of labor decides wage claims (K.S.A. 44-322a).
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('attorney-general').map((r) => r[0])).not.toContain('labor-law-enforcement');
    // The Secretary of State's two defaults of 3 are 2: the county election officers and the board
    // of canvassers share them. The Treasurer's investment default of 3 is 2: a board of five
    // decides. The Commissioner's default of 2 is 3: the Commissioner decides.
    expect([...(defaults.get('secretary-of-state') ?? [])]).toEqual([
      ['election-administration', 3],
      ['election-rules-enforcement', 3],
    ]);
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    expect([...(defaults.get('insurance-commissioner') ?? [])]).toEqual([
      ['insurance-rate-review', 2],
    ]);
    // Both chambers carry their national defaults grounded in the constitutional vesting clause.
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
    expect([...(defaults.get('state-house') ?? [])]).toEqual([
      ['state-legislation', 3],
      ['state-health-law', 2],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. 2, § 4: a qualified elector residing in the district, as a candidate and through the
    // term; art. 2, § 5: no member of Congress and no federal officer or employee. The chamber's
    // own registered_voter rows set the kind, so the state's common independent-candidate row of
    // K.S.A. 25-303(b) is carried in the chamber itself; the common row of 25-202(c) is the
    // state's.
    const expected = [
      [
        'residency',
        'a qualified elector who resides in the district, as a candidate and through the term',
        CONST(2, 4),
      ],
      ['registered_voter', 'a qualified elector, as a candidate and through the term', CONST(2, 4)],
      [
        'registered_voter',
        'an independent candidate: not affiliated with a party',
        KSA('ch25/025_003_0003'),
      ],
      [
        'outside_employment_ban',
        'no member of Congress and no civil officer or employee of the United States may be a member of the Legislature',
        CONST(2, 5),
      ],
      [
        'other',
        'a candidate may not file both as a party candidate in the primary and as an independent in the general election that follows',
        KSA('ch25/025_002_0002'),
      ],
    ];
    for (const type of ['state-senate', 'state-house']) {
      const shape = chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
      expect(shape, type).toEqual(expected);
    }
  });

  it('terms start as the law says', () => {
    // K.S.A. 25-101b(a) and 40-106(a): four-year terms "beginning on the second Monday in January
    // next succeeding" the election, for the Treasurer and the Commissioner of Insurance.
    const rule = { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 };
    for (const [key, citation, page] of [
      ['state-treasurer', 'K.S.A. 25-101b(a)', KSA('ch25/025_001_0001b')],
      ['commissioner-of-insurance', 'K.S.A. 40-106(a)', KSA('ch40/040_001_0006')],
    ] as const) {
      const entry = mergedEntry(key);
      expect(
        [entry.term_start?.value, entry.term_start?.citation, entry.term_start?.source_url],
        key,
      ).toEqual([rule, citation, page]);
      expect([entry.term_years?.value, entry.term_years?.citation], key).toEqual([4, citation]);
    }
    // Elected on 3 November 2026, the Treasurer takes office on Monday 11 January 2027, as does the
    // Governor under art. 1, § 1 (the wave's rule, unchanged).
    const treasurer = mergedEntry('state-treasurer').term_start?.value;
    expect(treasurer === undefined ? null : termStartDate(treasurer, 2026)).toBe('2027-01-11');
    const governor = mergedEntry('governor').term_start?.value;
    expect(governor === undefined ? null : termStartDate(governor, 2026)).toBe('2027-01-11');
    // Art. 2, § 2: "the second Monday of January of the year following election": a senator
    // elected on 7 November 2028 takes office on Monday 8 January 2029.
    const senate = merged.template.template.legislature.find(
      (c) => c.office_type === 'state-senate',
    )?.term_start;
    expect([senate?.citation, senate?.source_url]).toEqual([
      'Kan. Const. art. 2, § 2',
      CONST(2, 2),
    ]);
    expect(senate === undefined || senate === null ? null : termStartDate(senate.value, 2028)).toBe(
      '2029-01-08',
    );
    // K.S.A. 74-4905(b)(1) gives the elected trustees four-year terms and no starting day.
    expect(mergedEntry(TRUSTEES_KEY).term_start ?? null).toBeNull();
  });
});
