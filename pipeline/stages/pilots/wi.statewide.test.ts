// Wisconsin's statewide family (D-950): its fragment checked alone, and the fragment expanded over
// the saved state unit and stage 2's office refs with the family's part. Stage 2 ran before the
// state had a template, so its refs carry no schedule; the test gives five of them what stage 2
// gives a ref from the fragment's legislature and federal entries, written by hand. Every expected
// value below is worked by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { wiHolidays } from '@citizenrun/rules/states/wi/holidays';
import { wiStatewidePart } from '@citizenrun/rules/states/wi/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { GROUNDED, UNGROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import { buildKnownBodies } from '../s02-known.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'statewide');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:WI';

/**
 * The schedule and track set of the section `fragmentTemplateForTest` takes from the fixture
 * template (its party committee), answered with no contest and no track. No assertion reads them:
 * the saved units hold no county, so no party office is made.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['wi_state_primary'],
  trackSets: ['wi_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'WI',
  holidays: wiHolidays,
  parts: [wiStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 1 is odd-numbered: group A, on the 2022 and 2026 ballots.
  'tiger:sldu:55001': {
    schedule: 'wi_senate',
    track_set: 'wi_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 2 is even-numbered: group B, on the 2024 and 2028 ballots.
  'tiger:sldu:55002': {
    schedule: 'wi_senate',
    track_set: 'wi_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:55010': {
    schedule: 'wi_general',
    track_set: 'wi_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:5502': { schedule: 'wi_general', track_set: 'wi_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'wi-statewide-'));
  const templatePath = join(dir, 'wi.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of class 3, elected in 2028.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2028) {
      return { ...ref, schedule: 'wi_general', track_set: 'wi_partisan', partisan: true };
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

function stateOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

// The partisan primary on the 2nd Tuesday in August and the general on the Tuesday after the first
// Monday in November (Wis. Stat. 5.02 (12s), (5)), one primary for each party of the 2026 notice:
// 2026 as the county clerks' notices give it; 2028 worked by hand (the Tuesdays of August 2028 are
// the 1st and 8th; the first Monday in November is the 6th, so the general is the 7th).
const PARTIES = ['constitution', 'democratic', 'libertarian', 'republican', 'wisconsin_green'];
const cycle = (primary: string, general: string) => [
  ...PARTIES.map((party) => `${primary} primary ${party}`),
  `${general} general`,
];
const Y2026 = cycle('2026-08-11', '2026-11-03');
const Y2028 = cycle('2028-08-08', '2028-11-07');

const CONSTITUTIONAL = [
  'Governor of Wisconsin',
  'Lieutenant Governor of Wisconsin',
  'Wisconsin Secretary of State',
  'Wisconsin State Treasurer',
  'Attorney General of Wisconsin',
];
const TRUSTEES = [
  'Employee Trust Funds Board, member elected by the annuitants',
  'Employee Trust Funds Board, member elected by the educational support personnel employees',
  'Teachers Retirement Board, public school teachers elected by the participating teachers',
  'Teachers Retirement Board, technical college teacher elected by the technical college teachers',
  'Teachers Retirement Board, annuitant elected by the teacher annuitants',
  'Teachers Retirement Board, Milwaukee teacher elected by the teachers of the Milwaukee public schools',
];

describe('WI statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'WI' })).toEqual({ ok: true });
  });

  it('changes both chambers together on the first day of the Assembly term', async () => {
    const districts = refs
      .filter((ref) => ref.district_key.startsWith('tiger:sld'))
      .map((ref) => district('WI', ref.district_key, ref.slug));
    const input = await knownInput({
      state: 'WI',
      stateFips: '55',
      stateName: 'Wisconsin',
      districts,
    });
    const current = 'https://dpm.wi.gov/Documents/BCER/Compensation/Section_B_23-25.pdf';
    const next = 'https://dpm.wi.gov/Documents/BCER/Compensation/Section%20B.pdf';
    for (const [today, mark, amount, source] of [
      ['2026-12-20', 'pay', 6_092_400, current],
      ['2027-01-03', 'pay', 6_092_400, current],
      ['2027-01-04', 'next_pay', 6_402_300, next],
      ['2028-12-31', 'next_pay', 6_402_300, next],
      ['2029-01-01', 'next_pay', null, undefined],
      ['2027-01-03', 'next_pay', null, undefined],
      ['2027-01-04', 'pay', null, undefined],
    ] as const) {
      const grounded = { ...run.template.grounded };
      for (const chamber of [0, 1]) {
        for (const field of ['pay', 'next_pay']) {
          grounded[`legislature.${String(chamber)}.${field}`] =
            field === mark ? GROUNDED : UNGROUNDED;
        }
      }
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      expect(known.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(99);
      expect(known.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(33);
      for (const office of known.offices) {
        expect(office.pay_annual_cents, today).toBe(amount);
        expect(office.field_meta['pay_annual_cents']?.source_url, today).toBe(source);
      }
      expect(known.officeRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
    }
  });

  it('holds executive salaries to the term of office, independently from the legislature', async () => {
    const { relevanceDefaults } = await knownInput({});
    const current = [16_556_800, 8_742_300, 7_858_300, 7_858_300, 16_068_000];
    const next = [18_468_400, 9_749_000, 8_763_100, 8_763_100, 17_921_300];
    const unknown = [null, null, null, null, null];
    for (const [today, mark, amounts] of [
      ['2026-12-20', 'pay', current],
      ['2027-01-03', 'pay', current],
      ['2027-01-04', 'next_pay', next],
      ['2031-01-05', 'next_pay', next],
      ['2031-01-06', 'next_pay', unknown],
      ['2027-01-03', 'next_pay', unknown],
      ['2027-01-04', 'pay', unknown],
    ] as const) {
      const grounded = { ...run.template.grounded };
      for (let i = 0; i < 5; i++) grounded['statewide.' + String(i) + '.' + mark] = GROUNDED;
      const { drafts } = statewideOffices({
        template: run.template.template,
        stateFips: '55',
        stateName: 'Wisconsin',
        statePopulation: null,
        ctx: {
          state: 'WI',
          out: { ...run.template, grounded },
          rules,
          today,
          now: new Date(today),
          relevanceDefaults,
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      });
      const executives = drafts.filter(({ office }) => office.office_type_id !== 'pension-board');
      expect(
        executives.map(({ office }) => office.pay_annual_cents),
        today,
      ).toEqual(amounts);
      expect(drafts.every(({ ref }) => ref.pay_annual_cents === null)).toBe(true);
    }
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'WI',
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
      'state-treasurer',
      'attorney-general',
      'etf-board-annuitant-member',
      'etf-board-educational-support-member',
      'trb-public-school-teacher-members',
      'trb-technical-college-teacher-member',
      'trb-annuitant-member',
      'trb-milwaukee-teacher-member',
    ]);
    // The Senate's two groups: the odd-numbered and the even-numbered districts (art. IV, sec. 5).
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'odd', 4, 2022],
      ['B', 'even', 4, 2024],
    ]);
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every])).toEqual([
      ['A', 'all', 2],
    ]);
    expect(fragment.template.parties_with_primaries).toEqual(PARTIES);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of wiStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of wiStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const title of CONSTITUTIONAL) {
      const office = stateOffice(title);
      expect([office.seats, office.district_key], title).toEqual([1, 'tiger:state:55']);
    }
    expect(stateOffice('Governor of Wisconsin').office_type_id).toBe('governor');
    expect(stateOffice('Lieutenant Governor of Wisconsin').office_type_id).toBe(
      'statewide-executive-other',
    );
    expect(stateOffice('Wisconsin State Treasurer').office_type_id).toBe('state-treasurer');
    // The participant-elected seats: one annuitant and one educational support member of the
    // Employee Trust Funds Board; six teachers, one technical college teacher, one annuitant and one
    // Milwaukee teacher of the Teachers Retirement Board.
    expect(TRUSTEES.map((title) => stateOffice(title).seats)).toEqual([1, 1, 6, 1, 1, 1]);
    for (const title of TRUSTEES) {
      expect(stateOffice(title).office_type_id, title).toBe('pension-board');
    }
    // Stage 2's refs: 33 Senate districts and 99 Assembly districts, 8 congressional districts and
    // the two U.S. Senate seats; the family's share of the full-state check: the state unit has its
    // offices, so no active unit of this family's kinds is uncovered.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([33, 99, 8, 2]);
  });

  it('elections follow the schedules', () => {
    // The constitutional officers are elected in 1970 and every four years (art. VI, sec. 1):
    // 2026 in the window. The Lieutenant Governor has a primary of his or her own.
    const y2030 = [
      '2030-08-13 primary constitution',
      '2030-08-13 primary democratic',
      '2030-08-13 primary libertarian',
      '2030-08-13 primary republican',
      '2030-08-13 primary wisconsin_green',
      '2030-11-05 general',
    ];
    for (const title of CONSTITUTIONAL) {
      expect(dates(stateOffice(title).slug), title).toEqual([...Y2026, ...y2030]);
    }
    // Senate district 1 (odd) is elected in 2026, district 2 (even) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:55001').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:55002').slug)).toEqual(Y2028);
    // Every Assembly and congressional district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:55010').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:5502').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The U.S. Senate seat of class 3 is elected in 2028.
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
    // Pension trustees: the department holds the boards' elections, so no public election.
    for (const title of TRUSTEES) {
      expect(dates(stateOffice(title).slug), title).toEqual([]);
    }
  });

  it('nomination papers for the party primary and the independent', () => {
    // The 2026 notices: papers circulated from April 15, 2026 and filed by 5:00 p.m. on Monday,
    // June 1, 2026; no filing fee in any section read; 2,000 to 4,000 signers for a statewide office.
    const governor = stateOffice('Governor of Wisconsin');
    const elections = electionsOf(run, governor.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', null, '2026-06-01', '17:00', '2026-04-15', '2026-06-01', 0],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-06-01', '17:00', '2026-04-15', '2026-06-01', 0],
    ]);
    // A 2028 Senate filer: June 1, 2028 is a Thursday, so it stands.
    const senate = electionsOf(run, refOf((r) => r.district_key === 'tiger:sldu:55002').slug);
    const senatePrimary = senate.find((e) => e.kind === 'primary' && e.party === 'democratic');
    expect(shape(senatePrimary?.source_key)).toEqual([
      ['party_primary', null, '2028-06-01', '17:00', '2028-04-15', '2028-06-01', 0],
    ]);
  });
});

describe('Wisconsin statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'wi');
  const CONST = 'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/top.pdf';
  const ART_IV_6 = 'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/IV,6';
  const STAT = 'https://docs.legis.wisconsin.gov/document/statutes/';
  const CONSTITUTIONAL_KEYS = [
    'governor',
    'lieutenant-governor',
    'secretary-of-state',
    'state-treasurer',
    'attorney-general',
  ] as const;
  const TRB_KEYS = [
    'trb-public-school-teacher-members',
    'trb-technical-college-teacher-member',
    'trb-annuitant-member',
    'trb-milwaukee-teacher-member',
  ] as const;
  const ETF_KEYS = ['etf-board-annuitant-member', 'etf-board-educational-support-member'] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder over the family's saved units, with the refs the family's own run uses.
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: wiRules,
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
    // The Governor signs or returns every bill (Wis. Const. art. V, sec. 10), and nominates the
    // bodies that decide: two of the Elections Commission's members (Wis. Stat. 15.61 (1) (a) 5.),
    // the commissioner of insurance, who disapproves rates (15.06 (1) (b); 625.22), and the Public
    // Service Commission, which orders reasonable rates (15.06 (1) (c) 1.; 196.37).
    expect(summary('governor')).toEqual([
      ['election-administration', 1, `${STAT}15.61`],
      ['insurance-rate-review', 1, `${STAT}15.06`],
      ['state-legislation', 2, CONST],
      ['utility-rates', 1, `${STAT}15.06`],
    ]);
    // The Attorney General decides whether an obscenity case a district attorney submits may be
    // prosecuted (Wis. Stat. 165.25 (3m)).
    expect(powerRows('attorney-general')[0]).toEqual([
      'charging-decisions',
      2,
      `${STAT}165.25`,
      'Review obscenity cases submitted to the department by district attorneys under s. 944.21 (7). The attorney general shall determine whether a prosecution may be commenced.',
    ]);
    // The Secretary of State, the Treasurer and the Attorney General are the three commissioners of
    // public lands, who invest the trust funds (Wis. Const. art. X, sec. 7).
    for (const key of ['secretary-of-state', 'state-treasurer', 'attorney-general']) {
      expect(
        summary(key).filter((r) => r[0] === 'public-fund-investment'),
        key,
      ).toEqual([['public-fund-investment', 2, CONST]]);
    }
    expect(summary('attorney-general').map((r) => r[0])).toEqual([
      'charging-decisions',
      'public-fund-investment',
    ]);
    // The Teachers Retirement Board appoints one of the investment board's trustees (15.76 (3)).
    for (const key of TRB_KEYS) {
      expect(summary(key), key).toEqual([['pension-investment', 1, `${STAT}15.76`]]);
    }
    // The Lieutenant Governor succeeds to the governorship on vacancy (Wis. Const. art. V, § 7(1));
    // the Employee Trust Funds Board authorizes and terminates annuity and death-benefit payments
    // (Wis. Stat. § 40.03(1)(a)).
    expect(summary('lieutenant-governor')).toEqual([['state-legislation', 1, CONST]]);
    for (const key of ETF_KEYS) {
      expect(summary(key), key).toEqual([['pension-investment', 3, `${STAT}40.03`]]);
    }
    // Every row of every entry with powers carries its entry's quote and page.
    const withPowers = fragment.template.statewide.filter((e) => e.powers.length > 0);
    for (const entry of withPowers) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
    expect(withPowers).toHaveLength(11);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Secretary of State's election defaults are not carried: the Elections Commission
    // administers the election laws (Wis. Stat. 5.05 (1)), and 14.38 gives the Secretary none.
    expect([...(defaults.get('secretary-of-state') ?? [])]).toEqual([
      ['election-administration', 3],
      ['election-rules-enforcement', 3],
    ]);
    expect(summary('secretary-of-state')).toEqual([['public-fund-investment', 2, CONST]]);
    // The Treasurer's investment default of 3 is 2 (one of three commissioners), and its pension
    // default is dropped: the Treasurer sits on neither the investment board (15.76) nor the
    // retirement boards (15.16, 15.165).
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    expect(summary('state-treasurer')).toEqual([['public-fund-investment', 2, CONST]]);
    // The Attorney General's wage-law default is not carried: 165.25 grants no such power.
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('attorney-general').map((r) => r[0])).not.toContain('labor-law-enforcement');
    // `statewide-executive-other` has no national default; the Lieutenant Governor carries the
    // constitutional succession clause (Wis. Const. art. V, § 7(1)) at relevance 1.
    expect(defaults.has('statewide-executive-other')).toBe(false);
    expect(mergedEntry('lieutenant-governor').powers).toEqual([
      {
        power: 'state-legislation',
        relevance: 1,
        source_url: CONST,
        quote:
          'Upon the governor’s death, resignation or removal from office, the lieutenant governor shall become governor for the balance of the unexpired term.',
        citation: 'Wis. Const. art. V, § 7(1)',
      },
    ]);
    expect(powerRows('lieutenant-governor')).toEqual(
      asRows(mergedEntry('lieutenant-governor').powers),
    );
    // The Employee Trust Funds Board grounds `pension-investment` at relevance 3 in Wis. Stat.
    // § 40.03(1)(a) (authorizing and terminating annuities and death benefits), replacing the
    // unquoted default with the statutory quote.
    for (const key of ETF_KEYS) {
      expect(mergedEntry(key).powers, key).toEqual([
        {
          power: 'pension-investment',
          relevance: 3,
          source_url: `${STAT}40.03`,
          quote:
            'Shall authorize and terminate the payment of all annuities and death benefits, except disability annuities, in accordance with this chapter',
          citation: 'Wis. Stat. § 40.03(1)(a)',
        },
      ]);
      expect(powerRows(key), key).toEqual([
        [
          'pension-investment',
          3,
          `${STAT}40.03`,
          'Shall authorize and terminate the payment of all annuities and death benefits, except disability annuities, in accordance with this chapter',
        ],
      ]);
    }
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
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. IV, sec. 6 (a year's residence in the state; a qualified elector of the district),
    // art. IV, sec. 13 (no member of Congress or federal officer), and art. XIII, sec. 3 (no federal
    // or foreign office of profit or trust; no unpardoned felony or public-trust misdemeanor).
    const expected = [
      ['residency', 'resided one year in Wisconsin', ART_IV_6],
      [
        'outside_employment_ban',
        'may not be a member of Congress or hold a military or civil office under the United States',
        CONST,
      ],
      [
        'outside_employment_ban',
        'may not be a member of Congress or hold an office of profit or trust under the United States, other than postmaster, or under a foreign power',
        CONST,
      ],
      ['other', 'a qualified elector of the district', ART_IV_6],
      [
        'other',
        'not convicted of a felony, or of a misdemeanor involving a violation of public trust, unless pardoned',
        CONST,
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
      ).toEqual(['Wis. Const. art. IV, sec. 13', 'Wis. Const. art. XIII, sec. 3 (1)']);
    }
  });

  it('terms start as the law says', () => {
    // Wis. Stat. 8.25 (4) (b) 2.: the term of each officer 8.25 (4) (a) names (the Governor, the
    // Lieutenant Governor, the Secretary of State, the Treasurer and the Attorney General) commences
    // "on the first Monday of January, next succeeding the officer's election".
    for (const key of CONSTITUTIONAL_KEYS) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation, rule?.source_url], key).toEqual([
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        'Wis. Stat. 8.25 (4) (b) 2.',
        `${STAT}8.25`,
      ]);
    }
    // A Governor elected on 3 November 2026 takes office on Monday 4 January 2027; one elected on
    // 5 November 2030 on Monday 6 January 2031.
    const governor = mergedEntry('governor').term_start?.value;
    expect(governor === undefined ? null : termStartDate(governor, 2026)).toBe('2027-01-04');
    expect(governor === undefined ? null : termStartDate(governor, 2030)).toBe('2031-01-06');
    // Wis. Stat. § 13.02(1): first Monday of January, or January 3 when that Monday falls on Jan 1 or 2.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.term_start && 'kind' in chamber.term_start.value
          ? chamber.term_start.value.kind
          : null,
        chamber.office_type,
      ).toBe('dates');
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2026) : null,
        chamber.office_type,
      ).toBe('2027-01-04');
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2028) : null,
        chamber.office_type,
      ).toBe('2029-01-03');
    }
    for (const key of [...ETF_KEYS, ...TRB_KEYS]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
