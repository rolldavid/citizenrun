// Oklahoma's statewide family (D-950): its fragment checked alone, the fragment expanded over the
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
import { okRules } from '@citizenrun/rules/states/ok';
import { okHolidays } from '@citizenrun/rules/states/ok/holidays';
import { okStatewidePart } from '@citizenrun/rules/states/ok/statewide';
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
import { GROUNDED, knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:OK';
const STATE_DISTRICT = 'tiger:state:40';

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
    schedules: [...schedules].filter((id) => !okStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !okStatewidePart.trackSets.includes(id)),
  };
}

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'ok_partisan', partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'ok_biennial' };
/** A Senate district of group A: the even-numbered districts, 2022 and every fourth year. */
const SENATE_EVEN: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'ok_legislature',
  stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
  stagger_group: 'A',
  term_years: 4,
};
/** A Senate district of group B: the odd-numbered districts, 2024 and every fourth year. */
const SENATE_ODD: Partial<OfficeRefRow> = {
  ...SENATE_EVEN,
  stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
  stagger_group: 'B',
};
/** A House district: every even year (Const. art. V, § 10A). */
const HOUSE: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'ok_legislature',
  stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
  stagger_group: 'A',
  term_years: 2,
};
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:40001': SENATE_ODD,
  'tiger:sldu:40048': SENATE_EVEN,
  'tiger:sldl:40001': HOUSE,
  'tiger:cd:4001': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'OK',
    holidays: okHolidays,
    parts: [okStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ok-statewide-'));
  const templatePath = join(dir, 'ok.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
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

/** An even year's contests as the window lists them: each party's primary and runoff, the general. */
const cycle = (primary: string, runoff: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary libertarian`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff libertarian`,
  `${runoff} primary_runoff republican`,
  `${general} general`,
];
// The window runs from 2025-11-09 (400 days back) to 2029-12-13.
// 2026: the third Tuesday in June, 16 June (§ 1-102); the fourth Tuesday of August, 25 August
// (§ 1-103); the general on 3 November (the 2026 Candidate Filing Archives page lists all three).
const Y2026 = cycle('2026-06-16', '2026-08-25', '2026-11-03');
// 2028: June's Tuesdays are 6, 13, 20 and 27, so the primary is 20 June; August's are 1, 8, 15,
// 22 and 29, so the runoff is 22 August; the general on 7 November.
const Y2028 = cycle('2028-06-20', '2028-08-22', '2028-11-07');

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Oklahoma'],
  ['labor-commissioner', 'Commissioner of Labor of Oklahoma'],
  ['governor', 'Governor of Oklahoma'],
  ['insurance-commissioner', 'Insurance Commissioner of Oklahoma'],
  ['statewide-executive-other', 'Lieutenant Governor of Oklahoma'],
  ['statewide-executive-other', 'State Auditor and Inspector of Oklahoma'],
  ['state-treasurer', 'State Treasurer of Oklahoma'],
] as const;

const COMMISSION = 'Corporation Commissioner';

describe('OK statewide family', () => {
  it('gates ordinary member pay on proof and the fifteenth day after the 2026 election', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'OK',
      stateFips: '40',
      stateName: 'Oklahoma',
      districts,
      rules,
      openStates: [],
      legislators: [],
    });
    const source = 'https://www.okhouse.gov/posts/news-20251210_1';
    for (const [today, senateProof, active] of [
      ['2026-11-17', true, false],
      ['2026-11-18', true, true],
      ['2026-12-20', false, true],
      ['2028-11-21', true, true],
      ['2028-11-22', true, false],
    ] as const) {
      const grounded = {
        'legislature.1.pay': GROUNDED,
        ...(senateProof ? { 'legislature.0.pay': GROUNDED } : {}),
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
        const paid = active && (office.office_type_id === 'state-house' || senateProof);
        expect([
          office.pay_kind,
          office.pay_period,
          office.pay_amount_cents,
          office.pay_annual_cents,
        ]).toEqual(paid ? ['salary', 'year', 5_490_000, 5_490_000] : [null, null, null, null]);
        const meta = office.field_meta['pay_annual_cents'];
        expect(meta?.source_url).toBe(paid ? source : undefined);
        if (paid)
          expect(meta?.quote).toContain('base legislative pay by $7,400 – from $47,500 to $54,900');
      }
      expect(cachedPayInForce({ source_url: source, quote: null }, today, 5_490_000)).toBe(active);
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'OK' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'OK',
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
      'attorney-general',
      'state-treasurer',
      'state-auditor-and-inspector',
      'commissioner-of-labor',
      'insurance-commissioner',
      'corporation-commission',
      'police-pension-board-elected-trustees',
      'law-enforcement-retirement-board-elected-trustees',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(fragment.template.parties_with_primaries).toEqual([
      'democratic',
      'libertarian',
      'republican',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of okStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of okStatewidePart.trackSets) {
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
    // Stage 2's refs: 48 Senate districts (Const. art. V, § 9A), 101 House districts, 5
    // congressional districts and the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([48, 101, 5, 2]);
  });

  it('the Corporation Commission is one office with three seats', () => {
    // Const. art. IX, § 15(A): three persons elected by the people for six-year terms. The seats
    // are next on the ballot in 2026, 2028 and 2030, one at each general; after the 2026 general,
    // the next contest (the 2028 primary) elects the one seat of group A (first 2022, every 6).
    const commission = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'utility-commission')
      .map((o) => [o.title, o.seats, o.body_size, o.seats_up_next, o.term_years, o.district_key]);
    expect(commission).toEqual([[COMMISSION, 3, 3, 1, 6, STATE_DISTRICT]]);
  });

  it('retirement-system trustees have their seats and no election', () => {
    // 11 O.S. § 50-103.1(A)(1): seven members elected; 47 O.S. § 2-303(A): six members elected by
    // and from the membership of the System. Each board holds its own ballot, so no election.
    const trustees = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'pension-board')
      .map((o) => [o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(trustees).toEqual([
      [
        'Oklahoma Law Enforcement Retirement Board, members elected by the members of the system',
        6,
        STATE_DISTRICT,
      ],
      [
        'Oklahoma Police Pension and Retirement Board, members elected by the members of the system',
        7,
        STATE_DISTRICT,
      ],
    ]);
    for (const [title] of trustees) {
      expect(dates(stateOffice(String(title))), String(title)).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The executive officers: four-year terms from 2022 (Const. art. VI, §§ 4 and 23; the State
    // Election Board's Terms of Office list each on the 2026 ballot), so 2026 only in the window.
    const y2030 = cycle('2030-06-18', '2030-08-27', '2030-11-05');
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual([...Y2026, ...y2030]);
    }
    // The Corporation Commission: one seat at each even year's general (seats next on the ballot
    // in 2026, 2028 and 2030), so both cycles of the window.
    expect(dates(stateOffice(COMMISSION))).toEqual([...Y2026, ...Y2028]);
    // The Senate: the even-numbered districts in 2026, the odd in 2028 (14 O.S. § 80.35.14).
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:40048').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:40001').slug)).toEqual(Y2028);
    // The House and the seats in Congress: every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:40001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:4001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([...Y2026, ...cycle('2032-06-15', '2032-08-24', '2032-11-02')]);
  });

  it('the 2026 papers of a state senator', () => {
    // The 2026 Candidate Filing Archives page: "Candidate filing was held April 1 - 3, 2026";
    // § 5-110: until 5:00 p.m. on the Friday. A party's candidate and an independent file in the
    // same period; no petition is due, since the 2 percent petition is in place of the fee and goes
    // in with the Declaration. A runoff takes no filing.
    const senator = refOf((r) => r.district_key === 'tiger:sldu:40048');
    const elections = electionsOf(run, senator.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const runoff = elections.find((e) => e.kind === 'primary_runoff');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-04-01', '2026-04-03', '17:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-04-01', '2026-04-03', '17:00', null],
    ]);
    expect(shape(runoff?.source_key)).toEqual([]);
  });

  it('House and Senate districts elect one member each', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:40001',
      'tiger:sldl:40101',
      'tiger:sldu:40001',
      'tiger:sldu:40048',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'OK',
        stateFips: '40',
        stateName: 'Oklahoma',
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
      ['tiger:sldl:40001', 'State Representative, District 1', 1],
      ['tiger:sldl:40101', 'State Representative, District 101', 1],
      ['tiger:sldu:40001', 'State Senator, District 1', 1],
      ['tiger:sldu:40048', 'State Senator, District 48', 1],
    ]);
    const chamberRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .sort((a, b) => (a.district_key < b.district_key ? -1 : 1))
      .map((r) => [r.district_key, r.seats, r.schedule, r.stagger, r.stagger_group, r.term_years]);
    const house = [{ group: 'A', seats: 1, every: 2, first: 2022 }];
    const even = [{ group: 'A', seats: 1, every: 4, first: 2022 }];
    const odd = [{ group: 'B', seats: 1, every: 4, first: 2024 }];
    expect(chamberRefs).toEqual([
      ['tiger:sldl:40001', 1, 'ok_legislature', house, 'A', 2],
      ['tiger:sldl:40101', 1, 'ok_legislature', house, 'A', 2],
      ['tiger:sldu:40001', 1, 'ok_legislature', odd, 'B', 4],
      ['tiger:sldu:40048', 1, 'ok_legislature', even, 'A', 4],
    ]);
  });
});

describe('Oklahoma statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ok');
  const TITLE = (n: number) =>
    `https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os${String(n)}.pdf`;
  const ARTICLE = (n: number) =>
    `https://www.oklegislature.gov/OK_Statutes/CompleteTitles/oc${String(n)}.pdf`;
  const PACKET =
    'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/state-representative-filing-packet.pdf';
  const TRUSTEE_KEYS = [
    'police-pension-board-elected-trustees',
    'law-enforcement-retirement-board-elected-trustees',
  ] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder over the family's saved units, with the refs the family's own run uses.
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: okRules,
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
    // The Governor signs or returns every bill (Okla. Const. art. VI, sec. 11); sits with the
    // Lieutenant Governor and the State Auditor and Inspector among the five Commissioners of the
    // Land Office, who lease the public lands and invest their funds (64 O.S. secs. 1001(A),
    // 1013(A)); and appoints the State Election Board (26 O.S. sec. 2-101), one of the five members
    // of the Ethics Commission (art. XXIX, sec. 1(A)) and three of the Law Enforcement Retirement
    // Board (47 O.S. sec. 2-303(A)).
    expect(summary('governor')).toEqual([
      ['election-administration', 1, TITLE(26)],
      ['election-rules-enforcement', 1, ARTICLE(29)],
      ['pension-investment', 1, TITLE(47)],
      ['public-fund-investment', 2, TITLE(64)],
      ['state-land-leasing', 2, TITLE(64)],
      ['state-legislation', 2, ARTICLE(6)],
    ]);
    for (const key of ['lieutenant-governor', 'state-auditor-and-inspector']) {
      expect(
        summary(key).filter((r) => r[0] !== 'state-legislation'),
        key,
      ).toEqual([
        ['public-fund-investment', 2, TITLE(64)],
        ['state-land-leasing', 2, TITLE(64)],
      ]);
    }
    // The Lieutenant Governor presides over the Senate with only a casting vote (art. VI, sec. 15).
    expect(powerRows('lieutenant-governor').find((r) => r[0] === 'state-legislation')).toEqual([
      'state-legislation',
      1,
      ARTICLE(6),
      'He shall be president of the Senate, but shall have only a casting vote therein, and also in joint vote of both houses.',
    ]);
    // The Corporation Commission fixes utility rates (17 O.S. sec. 152(A)), approves new
    // generation (sec. 286(C)(1)), enforces the large-load rules for the utilities it regulates
    // (sec. 905) and holds the oil and gas jurisdiction (sec. 52(A)(1)).
    expect(summary('corporation-commission')).toEqual([
      ['large-load-contracts', 3, TITLE(17)],
      ['oil-gas-permits', 3, TITLE(17)],
      ['utility-rates', 3, TITLE(17)],
      ['utility-resource-plans', 3, TITLE(17)],
    ]);
    expect(summary('state-treasurer')).toEqual([
      ['pension-investment', 2, TITLE(74)],
      ['public-fund-investment', 3, TITLE(62)],
    ]);
    expect(summary('attorney-general')).toEqual([
      ['charging-decisions', 2, TITLE(74)],
      ['election-rules-enforcement', 1, ARTICLE(29)],
    ]);
    expect(summary('commissioner-of-labor')).toEqual([['labor-law-enforcement', 3, TITLE(40)]]);
    expect(summary('insurance-commissioner')).toEqual([
      ['insurance-rate-review', 3, TITLE(36)],
      ['pension-investment', 2, TITLE(74)],
    ]);
    expect(summary(TRUSTEE_KEYS[0])).toEqual([['pension-investment', 3, TITLE(11)]]);
    expect(summary(TRUSTEE_KEYS[1])).toEqual([['pension-investment', 3, TITLE(47)]]);
    // Every row of every entry carries its entry's quote and page.
    const withPowers = fragment.template.statewide.filter((e) => e.powers.length > 0);
    for (const entry of withPowers) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
    expect(withPowers).toHaveLength(fragment.template.statewide.length);
    expect(withPowers).toHaveLength(10);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Attorney General's wage-law default is not carried: 74 O.S. sec. 18b grants no such
    // power, and Title 40 gives the Commissioner of Labor the enforcement (sec. 165.7(A)).
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('attorney-general').map((r) => r[0])).not.toContain('labor-law-enforcement');
    // The Commissioner of Labor's and the Insurance Commissioner's defaults of 2 are 3: each decides.
    expect([...(defaults.get('labor-commissioner') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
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
    expect([...(defaults.get('state-senate') ?? [])]).toEqual([
      ['state-legislation', 2],
      ['state-health-law', 2],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. V, sec. 17 (age; a qualified elector residing in the district); the code's six months'
    // residence and registration in the district before filing (14 O.S. secs. 80.8 and 108); art.
    // V, sec. 18 (no federal or state officer; no one adjudged guilty of a felony), sec. 19 (no
    // member expelled for corruption) and sec. 23 (no office created or raised in pay during the
    // term); and the state's common rows of 26 O.S. secs. 5-105 and 5-105a.
    const expected = (age: string, filing: string) => [
      ['min_age', age, PACKET],
      ['residency', 'a qualified elector of the district, residing in it during the term', PACKET],
      [
        'residency',
        'resided in the district for the six months before the filing period opens',
        TITLE(14),
        filing,
      ],
      [
        'registered_voter',
        'registered to vote in the district for the six months before the filing period opens',
        TITLE(14),
        filing,
      ],
      [
        'registered_voter',
        'an independent candidate: registered as an independent for the six months before the filing period opens',
        TITLE(26),
      ],
      [
        'party_member',
        'a party candidate: registered in that party for the six months before the filing period opens',
        TITLE(26),
      ],
      [
        'outside_employment_ban',
        'may not be an officer of the United States or state government, or receive compensation as one, while serving',
        PACKET,
      ],
      [
        'outside_employment_ban',
        'during the term may not be appointed or elected to a state office created, or whose pay was raised, during that term, nor take an appointment from the Governor or the Legislature',
        ARTICLE(5),
      ],
      ['other', 'never adjudged guilty of a felony', ARTICLE(5)],
      ['other', 'not a former member expelled from the Legislature for corruption', ARTICLE(5)],
      [
        'other',
        'not a candidate for fifteen years after completing a sentence for a felony or a misdemeanor involving embezzlement, unless pardoned',
        TITLE(26),
      ],
    ];
    const shape = (type: string) =>
      chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) =>
        e.source_url === TITLE(14)
          ? [e.kind, e.value, e.source_url, e.quote]
          : [e.kind, e.value, e.source_url],
      );
    expect(shape('state-senate')).toEqual(
      expected(
        '25',
        'To file as a candidate for the State Senate in any senatorial district, a person must have been a registered voter in the district and a resident residing within such district for the six-month period immediately preceding the first day of the filing period as provided by law.',
      ),
    );
    expect(shape('state-house')).toEqual(
      expected(
        '21',
        'To file as a candidate for the House of Representatives in any House district, a person must have been a registered voter in such district and a resident residing within such district for the six-month period immediately preceding the first day of the filing period prescribed by law.',
      ),
    );
  });

  it('terms start as the law says', () => {
    // 51 O.S. sec. 1: the term of an officer elected under the laws of the state commences "on the
    // second Monday of January next succeeding their election", unless specially provided; neither
    // art. VI, sec. 23 nor art. IX, sec. 15 provides otherwise for the Insurance Commissioner or
    // the Corporation Commission.
    for (const key of ['insurance-commissioner', 'corporation-commission']) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation, rule?.source_url], key).toEqual([
        { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
        '51 O.S. § 1',
        TITLE(51),
      ]);
    }
    // An Insurance Commissioner elected on 3 November 2026 takes office on Monday 11 January 2027;
    // the Corporation Commissioner elected on 7 November 2028 on Monday 8 January 2029 (the State
    // Election Board's Terms of Office gives the same two days).
    const insurance = mergedEntry('insurance-commissioner').term_start?.value;
    const commission = mergedEntry('corporation-commission').term_start?.value;
    expect(insurance === undefined ? null : termStartDate(insurance, 2026)).toBe('2027-01-11');
    expect(commission === undefined ? null : termStartDate(commission, 2028)).toBe('2029-01-08');
    // The Governor's term start of art. VI, sec. 4(A) is the wave's, unchanged.
    const governor = mergedEntry('governor').term_start?.value;
    expect(governor === undefined ? null : termStartDate(governor, 2026)).toBe('2027-01-11');
    // A legislator's term runs from the fifteenth day after the general election (14 O.S. secs.
    // 80.35.14 and 145), a day no month-and-weekday rule names in every year (18 November 2026,
    // 22 November 2028), so the chambers carry none. The retirement boards' members serve
    // three-year terms whose election dates each board sets, so no start is written.
    expect(merged.template.template.legislature.map((c) => c.term_start)).toEqual([null, null]);
    for (const key of TRUSTEE_KEYS) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
