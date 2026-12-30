// Kentucky's statewide family (D-950): its fragment checked alone, and the fragment expanded over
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
import { kyRules } from '@citizenrun/rules/states/ky';
import { kyHolidays } from '@citizenrun/rules/states/ky/holidays';
import { kyStatewidePart } from '@citizenrun/rules/states/ky/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'statewide');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:KY';

/**
 * The schedule and track set of the section `fragmentTemplateForTest` takes from the fixture
 * template (its party committee), answered with no contest and no track. No assertion reads them:
 * the saved units hold no county, so no party office is made.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ky_state_primary'],
  trackSets: ['ky_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'KY',
  holidays: kyHolidays,
  parts: [kyStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 2 is even-numbered: group A, on the 2026 ballot.
  'tiger:sldu:21002': {
    schedule: 'ky_legislature',
    track_set: 'ky_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 1 is odd-numbered: group B, on the 2028 ballot.
  'tiger:sldu:21001': {
    schedule: 'ky_legislature',
    track_set: 'ky_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:21010': {
    schedule: 'ky_legislature',
    track_set: 'ky_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:2102': { schedule: 'ky_federal', track_set: 'ky_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ky-statewide-'));
  const templatePath = join(dir, 'ky.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'ky_federal', track_set: 'ky_partisan', partisan: true };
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

// The primary on the first Tuesday after the third Monday in May and the general on the first
// Tuesday after the first Monday in November (KRS 118.025(3), (4)): 2026 as the 2026 calendar
// gives it; 2027 as the 2027 calendar gives it; 2028 worked by hand (the third Monday in May is
// the 15th, so the primary is the 16th; the first Monday in November is the 6th, so the general is
// the 7th).
const Y2026 = [
  '2026-05-19 primary democratic',
  '2026-05-19 primary republican',
  '2026-11-03 general',
];
const Y2027 = [
  '2027-05-18 primary democratic',
  '2027-05-18 primary republican',
  '2027-11-02 general',
];
const Y2028 = [
  '2028-05-16 primary democratic',
  '2028-05-16 primary republican',
  '2028-11-07 general',
];

const NOMINATED = [
  'Governor of Kentucky',
  'Attorney General of Kentucky',
  'Secretary of State of Kentucky',
  'State Treasurer of Kentucky',
  'Auditor of Public Accounts of Kentucky',
  'Commissioner of Agriculture of Kentucky',
];
const LIEUTENANT = 'Lieutenant Governor of Kentucky';
const TRUSTEES = [
  'Kentucky Retirement Systems Board of Trustees, elected members',
  'County Employees Retirement System Board of Trustees, elected members',
  "Teachers' Retirement System of the State of Kentucky Board of Trustees, elected members",
];

describe('KY statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'KY' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'KY',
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
      'secretary-of-state',
      'state-treasurer',
      'auditor-of-public-accounts',
      'commissioner-of-agriculture',
      'krs-elected-trustees',
      'cers-elected-trustees',
      'trs-elected-trustees',
    ]);
    // The Senate's two groups: the even-numbered and the odd-numbered districts.
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'even', 4, 2026],
      ['B', 'odd', 4, 2024],
    ]);
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every])).toEqual([
      ['A', 'all', 2],
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of kyStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of kyStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const title of [...NOMINATED, LIEUTENANT]) {
      const office = stateOffice(title);
      expect([office.seats, office.district_key], title).toEqual([1, 'tiger:state:21']);
    }
    expect(stateOffice('Governor of Kentucky').office_type_id).toBe('governor');
    expect(stateOffice(LIEUTENANT).office_type_id).toBe('statewide-executive-other');
    expect(stateOffice('State Treasurer of Kentucky').office_type_id).toBe('state-treasurer');
    // The member-elected seats: three of the Kentucky Retirement Systems' nine, three of the
    // County Employees Retirement System's nine, seven of the Teachers' Retirement System's eleven.
    expect(TRUSTEES.map((title) => stateOffice(title).seats)).toEqual([3, 3, 7]);
    expect(TRUSTEES.map((title) => stateOffice(title).office_type_id)).toEqual([
      'pension-board',
      'pension-board',
      'pension-board',
    ]);
    // Stage 2's refs: 38 Senate districts and 100 House districts (Ky. Const. § 35), 6
    // congressional districts and the two U.S. Senate seats; the family's share of the full-state
    // check: the state unit has its offices, so no active unit of this family's kinds is uncovered.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([38, 100, 6, 2]);
  });

  it('elections follow the schedules', () => {
    // The constitutional officers are elected in 1895 and every four years (Ky. Const. § 95):
    // 2027 in the window. The Lieutenant Governor has the general only (KRS 118.126).
    for (const title of NOMINATED) {
      expect(dates(stateOffice(title).slug), title).toEqual(Y2027);
    }
    expect(dates(stateOffice(LIEUTENANT).slug)).toEqual(['2027-11-02 general']);
    // Senate district 2 (even) is elected in 2026, district 1 (odd) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:21002').slug)).toEqual([
      ...Y2026,
      '2030-05-21 primary democratic',
      '2030-05-21 primary republican',
      '2030-11-05 general',
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:21001').slug)).toEqual(Y2028);
    // Every House and congressional district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:21010').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:2102').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([
      ...Y2026,
      '2032-05-18 primary democratic',
      '2032-05-18 primary republican',
      '2032-11-02 general',
    ]);
    // Pension trustees: each board runs its own election, so no public election.
    for (const title of TRUSTEES) {
      expect(dates(stateOffice(title).slug), title).toEqual([]);
    }
  });

  it('the party filing period and the independent statement', () => {
    // The 2027 calendar: filing from Wednesday 4 November 2026 to Friday 8 January 2027 at
    // 4:00 PM; an independent's statement of candidacy by Thursday 1 April 2027 at 4:00 PM and the
    // petition by Tuesday 8 June 2027; the $500 fee of KRS 118.255(1).
    const governor = stateOffice('Governor of Kentucky');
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
      ['party_primary', '2026-11-04', '2027-01-08', '16:00', null, null, 50_000],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-11-04', '2027-04-01', '16:00', '2026-11-04', '2027-06-08', 50_000],
    ]);
    // The Lieutenant Governor files nothing: the candidate for Governor designates the running
    // mate (KRS 118.126(1)).
    const lieutenant = electionsOf(run, stateOffice(LIEUTENANT).slug);
    expect(tracksOf(run, lieutenant[0]?.source_key ?? '')).toEqual([]);
  });
});

describe('Kentucky statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ky');
  const CONST =
    'https://apps.legislature.ky.gov/Law/Constitution/Constitution/ViewConstitution?rsn=';
  const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
  const SECTION_91 = [
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'auditor-of-public-accounts',
    'commissioner-of-agriculture',
  ] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder over the family's saved units, with the refs the family's own run uses.
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: kyRules,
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
    // The veto (Ky. Const. § 88), and the appointment of the bodies that decide: the State Board of
    // Elections' eight voting members (KRS 117.015(2)), six of the Kentucky Retirement Systems' nine
    // trustees (KRS 61.645(1)(c)), the Kentucky Board of Education (KRS 156.029(1)), the
    // commissioner of insurance (KRS 304.2-020(2)), who disapproves rates (KRS 304.13-071), and the
    // Public Service Commission (KRS 278.038(1)), which has "exclusive jurisdiction over the
    // regulation of rates and service of utilities" (KRS 278.040).
    expect(summary('governor')).toEqual([
      ['election-administration', 1, `${KRS}53154`],
      ['insurance-rate-review', 1, `${KRS}50927`],
      ['pension-investment', 1, `${KRS}54857`],
      ['state-education-policy', 1, `${KRS}58164`],
      ['state-legislation', 2, `${CONST}96`],
      ['utility-rates', 1, `${KRS}57092`],
    ]);
    // KRS 15.200(1): on a written request the Attorney General may direct a criminal action, beside
    // the Commonwealth's and county attorneys who prosecute it.
    expect(powerRows('attorney-general')).toEqual([
      [
        'charging-decisions',
        2,
        `${KRS}51426`,
        'the Attorney General may intervene, participate in, or direct any investigation or criminal action, or portions thereof, within the Commonwealth of Kentucky necessary to enforce the laws of the Commonwealth.',
      ],
    ]);
    // KRS 117.015: the State Board of Elections administers the election laws and writes their
    // regulations; the Secretary of State chairs it, is the chief election official and votes on a
    // tie.
    expect(summary('secretary-of-state')).toEqual([
      ['election-administration', 2, `${KRS}53154`],
      ['election-rules-enforcement', 2, `${KRS}53154`],
    ]);
    // The Treasurer chairs the State Investment Commission (KRS 42.500(1)(a)) and is one of the
    // eleven trustees of the Teachers' Retirement System (KRS 161.250(1)(b)).
    expect(summary('state-treasurer')).toEqual([
      ['pension-investment', 2, `${KRS}56060`],
      ['public-fund-investment', 2, `${KRS}51389`],
    ]);
    // Each board is the trustee of its system's funds and invests them (KRS 61.650(1)(a),
    // 78.790(1)(a), 161.430(1)(a)).
    expect(summary('krs-elected-trustees')).toEqual([['pension-investment', 3, `${KRS}56402`]]);
    expect(summary('cers-elected-trustees')).toEqual([['pension-investment', 3, `${KRS}56403`]]);
    expect(summary('trs-elected-trustees')).toEqual([['pension-investment', 3, `${KRS}56404`]]);
    // Every row of every entry of this fragment carries its entry's quote and page.
    for (const entry of fragment.template.statewide) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Attorney General's wage-law default is not carried: chapter 15 grants no such power, and
    // the commissioner enforces chapter 337 (KRS 337.425).
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(powerRows('attorney-general').map((r) => r[0])).not.toContain('labor-law-enforcement');
    // The Treasurer's investment default of 3 is 2: the commission decides, the Treasurer chairs it.
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    // The Lieutenant Governor, the Auditor and the Commissioner of Agriculture have no power an id
    // names (Ky. Const. §§ 72, 93; KRS 11.400, 43.050, 246.070), and their type has no default.
    expect(defaults.has('statewide-executive-other')).toBe(false);
    for (const key of [
      'lieutenant-governor',
      'auditor-of-public-accounts',
      'commissioner-of-agriculture',
    ]) {
      expect(mergedEntry(key).powers, key).toEqual([]);
      expect(powerRows(key), key).toEqual([]);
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
    // Ky. Const. § 32 (citizenship, age, residence), § 45 (a collector of public money needs a
    // quietus), § 150 (bribery in the election; a felony), § 239 (a challenge to a duel), and the
    // incompatible offices of § 165 (a local office or employment) and § 237 (a federal office).
    const rest = [
      [
        'outside_employment_ban',
        'may not at the same time be an officer or employee of a county, city, town or other municipality',
        `${CONST}191`,
      ],
      [
        'outside_employment_ban',
        'may not be a member of Congress or hold an office of trust or profit under the United States or a foreign power',
        `${CONST}273`,
      ],
      ['other', 'citizen of Kentucky', `${CONST}36`],
      [
        'other',
        'not a collector of taxes or public money, or the assistant or deputy of one, without a quietus obtained six months before the election',
        `${CONST}49`,
      ],
      [
        'other',
        'not convicted of giving or promising money or anything of value to procure the election or to influence a vote at it',
        `${CONST}171`,
      ],
      [
        'other',
        'not convicted of a felony, or of a high misdemeanor the law prescribes, unless pardoned by the Governor',
        `${CONST}171`,
      ],
      [
        'other',
        'has not given, accepted or knowingly carried a challenge to fight in single combat with a deadly weapon',
        `${CONST}275`,
      ],
    ];
    const rows = (type: string) =>
      chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    expect(rows('state-senate')).toEqual([
      ['min_age', '30', `${CONST}36`],
      [
        'residency',
        'resident of Kentucky for the six years before the election, the last year in the district',
        `${CONST}36`,
      ],
      ...rest,
    ]);
    expect(rows('state-house')).toEqual([
      ['min_age', '24', `${CONST}36`],
      [
        'residency',
        'resident of Kentucky for the two years before the election, the last year in the county, town or city',
        `${CONST}36`,
      ],
      ...rest,
    ]);
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.job_restrictions.map((e) => e.citation),
        chamber.office_type,
      ).toEqual(['Ky. Const. § 165', 'Ky. Const. § 237']);
    }
  });

  it('terms start as the law says', () => {
    // Ky. Const. § 30: "the first day of January of the year succeeding their election".
    for (const chamber of merged.template.template.legislature) {
      expect(
        [chamber.term_start?.value, chamber.term_start?.citation],
        chamber.office_type,
      ).toEqual([{ month: 1, day: 1, nth_weekday: null, year_offset: 1 }, 'Ky. Const. § 30']);
    }
    const senate = merged.template.template.legislature[0]?.term_start?.value;
    expect(senate === undefined ? null : termStartDate(senate, 2026)).toBe('2027-01-01');
    // Ky. Const. § 91: the five officers it names enter office "the first Monday in January after
    // their election".
    for (const key of SECTION_91) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation, rule?.source_url], key).toEqual([
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        'Ky. Const. § 91',
        `${CONST}99`,
      ]);
    }
    // An Attorney General elected on 2 November 2027 takes office on Monday 3 January 2028.
    const attorney = mergedEntry('attorney-general').term_start?.value;
    expect(attorney === undefined ? null : termStartDate(attorney, 2027)).toBe('2028-01-03');
    // KRS 161.260: the teachers' trustees are elected by 1 June and take office on 1 July after.
    const trs = mergedEntry('trs-elected-trustees').term_start;
    expect([trs?.value, trs?.citation]).toEqual([
      { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
      'KRS 161.260',
    ]);
    expect(trs == null ? null : termStartDate(trs.value, 2027)).toBe('2027-07-01');
    // Ky. Const. § 73 starts the Governor's and Lieutenant Governor's terms on the fifth Tuesday
    // succeeding their election: Tuesday on or after December 7 (7 Dec 2027 after 2 Nov 2027;
    // 9 Dec 2031 after 4 Nov 2031). KRS 61.645 and 78.782 state no start for their trustees.
    for (const key of ['governor', 'lieutenant-governor']) {
      const start = mergedEntry(key).term_start;
      expect(start?.value, key).toEqual({
        kind: 'on_or_after',
        month: 12,
        from_day: 7,
        weekday: 'tue',
        year_offset: 0,
      });
      expect(start ? termStartDate(start.value, 2027) : null, key).toBe('2027-12-07');
      expect(start ? termStartDate(start.value, 2031) : null, key).toBe('2031-12-09');
    }
    for (const key of ['krs-elected-trustees', 'cers-elected-trustees']) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
