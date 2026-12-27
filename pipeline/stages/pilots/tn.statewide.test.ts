// Tennessee's statewide family (D-950): its fragment checked alone, and the fragment expanded over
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
import { tnRules } from '@citizenrun/rules/states/tn';
import { tnHolidays } from '@citizenrun/rules/states/tn/holidays';
import { tnStatewidePart } from '@citizenrun/rules/states/tn/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'statewide');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const STATE = 'state:TN';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['tn_state_primary'],
  trackSets: ['tn_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'TN',
  holidays: tnHolidays,
  parts: [tnStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 29 is odd: group A, elected 2022 and every four years.
  'tiger:sldu:47029': {
    schedule: 'tn_senate',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 30 is even: group B, elected 2024 and every four years.
  'tiger:sldu:47030': {
    schedule: 'tn_senate',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:47083': {
    schedule: 'tn_state_federal',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:4709': { schedule: 'tn_state_federal', track_set: 'tn_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'tn-statewide-'));
  const templatePath = join(dir, 'tn.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'tn_state_federal', track_set: 'tn_partisan', partisan: true };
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

const Y2026 = [
  '2026-08-06 primary democratic',
  '2026-08-06 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-08-03 primary democratic',
  '2028-08-03 primary republican',
  '2028-11-07 general',
];

describe('TN statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'TN' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'TN',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    // One statewide executive entry: the Governor. The officers the General Assembly and the
    // Supreme Court choose have none.
    expect(fragment.template.statewide.map((entry) => entry.key)).toEqual(['governor']);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of tnStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of tnStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const governor = officesOf(run, STATE).filter((o) => o.title === 'Governor of Tennessee');
    expect(governor).toHaveLength(1);
    expect(governor.map((o) => [o.office_type_id, o.seats, o.district_key])).toEqual([
      ['governor', 1, 'tiger:state:47'],
    ]);
    // Stage 2's refs: 33 Senate districts, 99 House districts, 9 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([33, 99, 9, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-30 to 2029-12-03. The Governor is elected in 2022 and every
    // four years (Tenn. Const. art. III, § 4): the primaries of the first Thursday in August 2026
    // and the general of 3 November 2026.
    const y2030 = [
      '2030-08-01 primary democratic',
      '2030-08-01 primary republican',
      '2030-11-05 general',
    ];
    const governor = officesOf(run, STATE).find((o) => o.title === 'Governor of Tennessee');
    expect(dates(governor?.slug ?? '')).toEqual([...Y2026, ...y2030]);
    // Senate district 29 (odd) is elected in 2026, district 30 (even) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:47029').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:47030').slug)).toEqual(Y2028);
    // Every House district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:47083').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:4709').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([
      ...Y2026,
      '2032-08-05 primary democratic',
      '2032-08-05 primary republican',
      '2032-11-02 general',
    ]);
  });

  it('the August qualifying deadline', () => {
    // The 2026 key dates: petitions from 9 January, noon on Tuesday 10 March; 25 signers and no
    // fee; an independent for the November general files by the same deadline.
    const governor = officesOf(run, STATE).find((o) => o.title === 'Governor of Tennessee');
    const elections = electionsOf(run, governor?.slug ?? '');
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
        t.signatures,
        t.fee_cents,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-01-09', '2026-03-10', '12:00', 25, 0],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-01-09', '2026-03-10', '12:00', 25, 0],
    ]);
  });
});

const CONSTITUTION =
  'https://www.capitol.tn.gov/Archives/House/104GA/Publications/LegManual/appendix%20V.pdf';
const BLUE_BOOK = 'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf';
const CODE_BILL_2023 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2023/TNCodeBill_Volume1_2023.pdf';
const CANDIDATE_GUIDE =
  'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';

/** The Governor's statute powers, in power id order: [power, relevance, page]. */
const GOVERNOR_POWERS: readonly (readonly [string, number, string])[] = [
  // Three of the nine appointed members of the state board of education (49-1-301(a)(3)(A)(iii)).
  ['state-education-policy', 1, CODE_BILL_2023],
  // The veto (art. III, § 18): the Governor shares lawmaking with the General Assembly.
  ['state-legislation', 2, CONSTITUTION],
];

const INCOMPATIBLE =
  'may not be a judge of a court of law or equity, Secretary of State, Attorney General, register, clerk of a court of record or holder of an office under the United States, and may not hold more than one lucrative office (a militia appointment or the office of justice of the peace excepted)';
const DURING_TERM =
  'during the term, may not be appointed to an office or place of trust whose appointment is vested in the Governor or the General Assembly, except trustee of a literary institution';
const PUBLIC_MONEY =
  'not a collector or holder of public money who has not accounted for and paid into the Treasury every sum owed';
const PARTY_MEMBER = 'a candidate in a party primary must be a bona fide member of that party';

type Chamber = 'state-senate' | 'state-house';
const CHAMBERS: readonly Chamber[] = ['state-senate', 'state-house'];

describe('Tennessee statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'tn'),
      rules: tnRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function governorEntry() {
    const found = merged.template.template.statewide.find((e) => e.key === 'governor');
    if (found === undefined) {
      throw new Error('no governor entry');
    }
    return found;
  }

  function chamber(type: Chamber) {
    const found = merged.template.template.legislature.find((c) => c.office_type === type);
    if (found === undefined) {
      throw new Error(`no chamber ${type}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    const governor = officesOf(merged, STATE).filter((o) => o.title === 'Governor of Tennessee');
    expect(governor).toHaveLength(1);
    const slug = governor[0]?.slug ?? '';
    const rows = merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .toSorted((a, b) => a.power_id.localeCompare(b.power_id));
    expect(rows.map((p) => [p.power_id, p.relevance, p.source_url])).toEqual(
      GOVERNOR_POWERS.map(([power, relevance, page]) => [power, relevance, page]),
    );
    // Each row carries the template's own quote for that power, never a default's empty one.
    const quotes = new Map(governorEntry().powers.map((p) => [p.power, p.quote] as const));
    for (const row of rows) {
      expect(row.quote, row.power_id).toBe(quotes.get(row.power_id));
    }
    // Spot checks of the quoted words, copied from the cited pages.
    expect(quotes.get('state-legislation')).toContain(
      'be presented to the governor for his signature. If he approve, he shall sign it',
    );
    expect(quotes.get('state-education-policy')).toContain(
      'The governor shall appoint: (a) Successors to the members representing the first, fifth, and ninth congressional districts',
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Governor's one national default (state-legislation at 2) is carried with its quote, so
    // the pass drops nothing the default gave.
    expect([...(defaults.get('governor') ?? [])]).toEqual([['state-legislation', 3]]);
    expect(governorEntry().powers.find((p) => p.power === 'state-legislation')?.relevance).toBe(2);
    // Both chambers carry their constitutional lawmaking powers with quotes.
    for (const type of CHAMBERS) {
      expect(
        chamber(type).powers.map((p) => [p.power, p.relevance]),
        type,
      ).toEqual([
        ['state-legislation', 2],
        ['state-health-law', 2],
      ]);
      expect([...(defaults.get(type) ?? [])], type).toEqual([
        ['state-legislation', 3],
        ['state-health-law', 2],
      ]);
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    const tail = [
      ['registered_voter', 'qualified voter of the district', CONSTITUTION],
      ['party_member', PARTY_MEMBER, CANDIDATE_GUIDE],
      ['outside_employment_ban', INCOMPATIBLE, CONSTITUTION],
      ['outside_employment_ban', DURING_TERM, CONSTITUTION],
      ['other', 'United States citizen', CONSTITUTION],
      ['other', PUBLIC_MONEY, CONSTITUTION],
    ];
    const expected: Readonly<Record<Chamber, readonly (readonly string[])[]>> = {
      'state-senate': [
        ['min_age', '30', BLUE_BOOK],
        ['residency', 'resident of Tennessee for the three years before the election', BLUE_BOOK],
        [
          'residency',
          'resident of the county or district for the year before the election',
          BLUE_BOOK,
        ],
        ...tail,
      ],
      'state-house': [
        ['min_age', '21', BLUE_BOOK],
        ['residency', 'citizen of Tennessee for the three years before the election', BLUE_BOOK],
        [
          'residency',
          'resident of the county represented for the year before the election',
          BLUE_BOOK,
        ],
        ...tail,
      ],
    };
    const items = (type: Chamber) => chamberEligibility(merged.template, type, `state:TN|${type}`);
    for (const type of CHAMBERS) {
      expect(
        items(type)?.map((e) => [e.kind, e.value, e.source_url]),
        type,
      ).toEqual(expected[type]);
    }
    // Each chamber's own age and citizenship rows replace the state's common ones (18; United
    // States and Tennessee citizen), and each quotes its own section.
    const quote = (type: Chamber, kind: string) => items(type)?.find((e) => e.kind === kind)?.quote;
    expect(quote('state-senate', 'registered_voter')).toBe(
      'Section 6a. Each district shall be represented by a qualified voter of that district.',
    );
    expect(quote('state-house', 'registered_voter')).toBe(
      'Section 5a. Each district shall be represented by a qualified voter of that district.',
    );
    expect(quote('state-senate', 'other')).toMatch(/^No person shall be a senator unless/);
    expect(quote('state-house', 'other')).toMatch(/^No person shall be a representative unless/);
  });

  it('terms start as the law says', () => {
    // No term start is written for this family: none of the constitution's rules is a fixed day
    // the rule's shape can state. The chambers' terms run "from the day of the general election"
    // (art. II, § 3), the first Tuesday after the first Monday in November (art. II, § 7), which is
    // no nth weekday of the month (November 8 in 2022, November 3 in 2026). The Governor is
    // inaugurated during the organizational session, "at which session, if in order" (art. II,
    // § 8), which opens on the second Tuesday in January and lasts up to fifteen days, so no day
    // is fixed.
    expect(governorEntry().term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 15,
      weekday: 'sat',
      year_offset: 1,
    });
    expect(governorEntry().term_start?.citation).toBe('Tenn. Code Ann. § 8-1-101');
    expect(governorEntry().roster_url).toBe('https://www.tn.gov/governor.html');
    for (const type of CHAMBERS) {
      expect(chamber(type).term_start?.value, type).toEqual({
        kind: 'days_after_election',
        days: 0,
        nth_weekday: null,
      });
    }
    // The Senate's cited term clause is the one that names the day both chambers' terms run from.
    expect(chamber('state-senate').term_years?.quote).toBe(
      'Representatives shall hold office for two years and senators for four years from the day of the general election',
    );
  });
});
