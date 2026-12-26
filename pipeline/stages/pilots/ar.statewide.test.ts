// Arkansas's statewide family (D-950): its fragment checked alone, and the fragment expanded over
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
import { arRules } from '@citizenrun/rules/states/ar';
import { arHolidays } from '@citizenrun/rules/states/ar/holidays';
import { arStatewidePart } from '@citizenrun/rules/states/ar/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'statewide');
const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T12:00:00.000Z');
const STATE = 'state:AR';

/**
 * The schedule of the section `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), answered with no contest; its track set is the family's own `ar_party`. No
 * assertion reads it: the saved units hold no county, so no party office is made.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ar_state_primary'],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'AR',
  holidays: arHolidays,
  parts: [arStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 2 is in group A (the seventeen districts on the 2026 ballot).
  'tiger:sldu:05002': {
    schedule: 'ar_senate',
    track_set: 'ar_party',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 1 is in group B (the eighteen districts on the 2024 ballot).
  'tiger:sldu:05001': {
    schedule: 'ar_senate',
    track_set: 'ar_party',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:05010': {
    schedule: 'ar_preferential_primary',
    track_set: 'ar_party',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:0502': { schedule: 'ar_preferential_primary', track_set: 'ar_party', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ar-statewide-'));
  const templatePath = join(dir, 'ar.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return {
        ...ref,
        schedule: 'ar_preferential_primary',
        track_set: 'ar_party',
        partisan: true,
      };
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

// The preferential primary, the general primary (its runoff) and the general: 2026 under the
// 2026 handbook; 2028 worked from Ark. Code § 7-7-203(a) and (b) as Act 405 of 2025 amended them
// (the first Tuesday after the first Monday in March, 7 March, and four weeks later, 4 April).
const Y2026 = [
  '2026-03-03 primary democratic',
  '2026-03-03 primary republican',
  '2026-03-31 primary_runoff democratic',
  '2026-03-31 primary_runoff republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-03-07 primary democratic',
  '2028-03-07 primary republican',
  '2028-04-04 primary_runoff democratic',
  '2028-04-04 primary_runoff republican',
  '2028-11-07 general',
];

const OFFICERS = [
  'Governor of Arkansas',
  'Lieutenant Governor of Arkansas',
  'Attorney General of Arkansas',
  'Secretary of State of Arkansas',
  'Treasurer of State of Arkansas',
  'Auditor of State of Arkansas',
  'Commissioner of State Lands of Arkansas',
];
const TRUSTEES = [
  'Arkansas Teacher Retirement System Board of Trustees, elected members',
  "Arkansas State Highway Employees' Retirement System Board of Trustees, elected members",
  'Arkansas State Police Retirement System Board of Trustees, member trustees',
];

describe('AR statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'AR' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'AR',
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
      'treasurer-of-state',
      'auditor-of-state',
      'commissioner-of-state-lands',
      'atrs-elected-trustees',
      'ashers-elected-trustees',
      'asprs-member-trustees',
    ]);
    // The Senate's two groups: 17 and 18 districts, 35 in all, none in both.
    const [senate] = fragment.template.legislature;
    const groups = (senate?.district_groups ?? []).map((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(groups.map((g) => g.length)).toEqual([17, 18]);
    expect(new Set(groups.flat()).size).toBe(35);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of arStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of arStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    for (const title of [...OFFICERS, ...TRUSTEES]) {
      const office = stateOffice(title);
      expect([office.seats, office.district_key], title).toEqual([
        TRUSTEES.includes(title) ? office.seats : 1,
        'tiger:state:05',
      ]);
    }
    expect(stateOffice(OFFICERS[0] ?? '').office_type_id).toBe('governor');
    expect(stateOffice(OFFICERS[6] ?? '').office_type_id).toBe('oil-gas-land-commission');
    // The member-elected seats: eleven ATRS trustees, three ASHERS, two ASPRS.
    expect(TRUSTEES.map((title) => stateOffice(title).seats)).toEqual([11, 3, 2]);
    expect(TRUSTEES.map((title) => stateOffice(title).office_type_id)).toEqual([
      'pension-board',
      'pension-board',
      'pension-board',
    ]);
    // Stage 2's refs: 35 Senate districts, 100 House districts, 4 congressional districts and the
    // two U.S. Senate seats; the family's share of the full-state check: the state unit has its
    // offices, so no active unit of this family's kinds is uncovered.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 100, 4, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from late 2025 to late 2029. The constitutional officers are elected in 2022
    // and every four years (Amendment 63, § 1): 2026 only in the window.
    const y2030 = [
      '2030-03-05 primary democratic',
      '2030-03-05 primary republican',
      '2030-04-02 primary_runoff democratic',
      '2030-04-02 primary_runoff republican',
      '2030-11-05 general',
    ];
    for (const title of OFFICERS) {
      expect(dates(stateOffice(title).slug), title).toEqual([...Y2026, ...y2030]);
    }
    // Senate district 2 (group A) is elected in 2026, district 1 (group B) in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:05002').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:05001').slug)).toEqual(Y2028);
    // Every House and congressional district every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:05010').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:0502').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([
      ...Y2026,
      '2032-03-02 primary democratic',
      '2032-03-02 primary republican',
      '2032-03-30 primary_runoff democratic',
      '2032-03-30 primary_runoff republican',
      '2032-11-02 general',
    ]);
    // Pension trustees: each board runs its own election, so no public election.
    for (const title of TRUSTEES) {
      expect(dates(stateOffice(title).slug), title).toEqual([]);
    }
  });

  it('the party filing period and the independent petition', () => {
    // The 2026 handbook: the party filing period from noon on 3 November 2025 to noon on
    // 12 November 2025 (Veterans Day moves the eighth day); an independent files the notice in the
    // same period and the petition by noon on 1 May 2026, circulated from 31 January 2026.
    const governor = stateOffice('Governor of Arkansas');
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
      ['party_primary', '2025-11-03', '2025-11-12', '12:00', null, null, null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2025-11-03', '2025-11-12', '12:00', '2026-01-31', '2026-05-01', 0],
    ]);
    const runoff = elections.find((e) => e.kind === 'primary_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
  });
});

describe('Arkansas statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ar');
  const HANDBOOK =
    'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';
  const ACT_419 =
    'https://arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2F&file=419.pdf&ddBienniumSession=2025%2F2025R';
  const ACT_151 =
    'https://www.arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2001%2FPublic%2FACT151.pdf';
  const ELC =
    'https://www.sos.arkansas.gov/uploads/elections/Arkansas_Election_Laws_and_Constitution_2025_Edition.pdf';
  const LAND_STATUTES =
    'https://coslstorage.blob.core.windows.net/web-resources/mineral-leasing/Natural%20Recources%20statutes%20(for%20web)%202-2026.pdf';
  const OWN_OFFICERS = [
    'governor',
    'lieutenant-governor',
    'attorney-general',
    'secretary-of-state',
    'treasurer-of-state',
    'auditor-of-state',
    'commissioner-of-state-lands',
  ] as const;

  let merged: PilotRun;
  let ownKeys: readonly string[];

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: arRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const own = await readFile(FRAGMENT, 'utf8');
    ownKeys = [...own.matchAll(/^ {2}- key: '([a-z0-9-]+)'$/gm)].map((m) => m[1] ?? '');
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function powerRows(title: string): (readonly [string, number, string | null, string | null])[] {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === only.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const);
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('Ark. Code § 22-5-801(a)');
  });

  it('statute powers carry their quotes', () => {
    // The Commissioner of State Lands considers and grants every lease and permit to take minerals
    // or timber from state lands (Ark. Code § 22-5-801(a)), read in the statutes the
    // Commissioner's office publishes.
    expect(
      powerRows('Commissioner of State Lands of Arkansas').map((r) => [r[0], r[1], r[2]]),
    ).toEqual([['state-land-leasing', 3, LAND_STATUTES]]);
    // The Treasurer invests State Treasury funds and the Auditor unclaimed property funds, under
    // the State Board of Finance's investment policy (Title 19 as Act 419 of 2025 recodified it).
    expect(powerRows('Treasurer of State of Arkansas')).toEqual([
      [
        'public-fund-investment',
        2,
        ACT_419,
        '(b) The Treasurer of State may invest or deposit funds in the State',
      ],
    ]);
    expect(powerRows('Auditor of State of Arkansas')).toEqual([
      [
        'public-fund-investment',
        2,
        ACT_419,
        '(4) The Auditor of State may invest funds subject to the',
      ],
    ]);
    // The Secretary of State determines petition sufficiency and chairs the State Board of Election Commissioners.
    expect(powerRows('Secretary of State of Arkansas')).toEqual([
      [
        'election-administration',
        2,
        HANDBOOK,
        'The Secretary of State shall determine the sufficiency of the signatures submitted within 30 days of filing.',
      ],
      [
        'election-rules-enforcement',
        2,
        ELC,
        '(b) The Secretary of State shall serve as the Chair of the State Board of Election Commissioners and the Secretary of the State Board of Election Commissioners.',
      ],
    ]);
    // The Governor exercises veto power, the Lieutenant Governor breaks Senate ties, and the
    // Attorney General enforces election offenses under Ark. Code § 7-4-306(a).
    expect(powerRows('Governor of Arkansas')).toEqual([
      [
        'state-legislation',
        2,
        ELC,
        'Every bill which shall have passed both houses of the General Assembly, shall be presented to the Governor; if he approve it, he shall sign it; but if he shall not approve it, he shall return it, with his objections, to the house in which it originated',
      ],
    ]);
    expect(powerRows('Lieutenant Governor of Arkansas')).toEqual([
      [
        'state-legislation',
        1,
        ELC,
        'He shall be President of the Senate, but shall have only a casting vote therein in case of a tie vote.',
      ],
    ]);
    expect(powerRows('Attorney General of Arkansas')).toEqual([
      [
        'election-rules-enforcement',
        2,
        ELC,
        'Whenever the Attorney General has reason to believe that a person or entity is engaging, has engaged, or is about to engage in any act or practice declared unlawful by § 7-1-103 or § 7-1-104, the Attorney General may bring an action in the name of the state against that person or entity.',
      ],
    ]);
    // All three elected retirement trustee boards develop investment policies under Ark. Code § 24-2-613(b).
    for (const title of TRUSTEES) {
      expect(powerRows(title), title).toEqual([
        ['pension-investment', 3, ACT_151, '(b) Trustees shall develop an investment policy.'],
      ]);
    }
    // Each row carries its entry's quote and source.
    for (const key of [
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'commissioner-of-state-lands',
      'treasurer-of-state',
      'auditor-of-state',
      'secretary-of-state',
      'atrs-elected-trustees',
      'ashers-elected-trustees',
      'asprs-member-trustees',
    ]) {
      const entry = mergedEntry(key);
      expect(powerRows(entry.title), key).toEqual(
        entry.powers.map((p) => [p.power, p.relevance, p.source_url, p.quote]),
      );
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A written list replaces the type's defaults: the land commissioner's `oil-gas-permits`, the
    // Treasurer's `pension-investment` and the Attorney General's `labor-law-enforcement` are not
    // carried.
    expect(powerRows('Commissioner of State Lands of Arkansas').map((r) => r[0])).toEqual([
      'state-land-leasing',
    ]);
    expect(powerRows('Treasurer of State of Arkansas').map((r) => r[0])).toEqual([
      'public-fund-investment',
    ]);
    expect(powerRows('Secretary of State of Arkansas').map((r) => r[0])).toEqual([
      'election-administration',
      'election-rules-enforcement',
    ]);
    expect(powerRows('Attorney General of Arkansas').map((r) => r[0])).toEqual([
      'election-rules-enforcement',
    ]);
    // Both legislative chambers carry state-legislation and state-health-law quoted from Ark. Const. art. 5, § 1.
    expect(
      merged.template.template.legislature.map((c) =>
        c.powers.map((p) => [p.power, p.relevance, p.source_url]),
      ),
    ).toEqual([
      [
        ['state-legislation', 3, ELC],
        ['state-health-law', 2, ELC],
      ],
      [
        ['state-legislation', 3, ELC],
        ['state-health-law', 2, ELC],
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. 5, § 4 (age, citizenship, two years in the state and one in the district), art. 3, § 1
    // (registered to vote, from the common rows), art. 5, §§ 7 and 10 (no other civil office),
    // art. 19, § 3 (an elector's qualifications) and art. 3, § 6 and art. 5, § 9 (no infamous
    // crime), as the State Board's 2026 handbook quotes them. The chambers set the `other` kind,
    // so the common rows of that kind do not merge in; the pass writes them on each chamber.
    const rows = (age: string) => [
      ['min_age', age],
      ['residency', 'resident of Arkansas for the two years before the election'],
      ['residency', 'resident of the district for the year before the general election'],
      ['registered_voter', 'registered to vote'],
      ['outside_employment_ban', 'may not hold any other state, federal or civil office'],
      ['other', 'United States citizen'],
      ['other', 'has the qualifications of an elector'],
      [
        'other',
        'never convicted of fraud, embezzlement of public money, bribery, forgery or other infamous crime',
      ],
    ];
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual(rows(age));
    }
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.eligibility.map((e) => e.citation),
        chamber.office_type,
      ).toEqual([
        'Ark. Const. art. 5, § 4',
        'Ark. Const. art. 5, § 4',
        'Ark. Const. art. 5, § 4',
        'Ark. Const. art. 5, § 4',
        'Ark. Const. art. 19, § 3',
        'Ark. Const. art. 3, § 6; art. 5, § 9',
      ]);
      expect(chamber.eligibility.every((e) => e.source_url === HANDBOOK)).toBe(true);
    }
  });

  it('the constitutional officers carry the same disqualifications', () => {
    // The handbook lists an elector's qualifications and the infamous-crime bar for each of the
    // seven officers; the entries set the `other` kind, so each carries both rows itself.
    for (const key of OWN_OFFICERS) {
      const citizenship =
        key === 'governor' || key === 'lieutenant-governor'
          ? 'Ark. Const. art. 6, § 5'
          : 'Ark. Const. art. 3, § 1';
      expect(
        mergedEntry(key)
          .eligibility.filter((e) => e.kind === 'other')
          .map((e) => e.citation),
        key,
      ).toEqual([citizenship, 'Ark. Const. art. 19, § 3', 'Ark. Const. art. 3, § 6; art. 5, § 9']);
    }
  });

  it('term starts follow the constitution for constitutional officers and stay unset otherwise', () => {
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2026) : null,
        chamber.office_type,
      ).toBe('2027-01-11');
    }
    expect(ownKeys).toHaveLength(10);
    const constitutionalExecutives = new Set([
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'secretary-of-state',
      'treasurer-of-state',
      'auditor-of-state',
      'commissioner-of-state-lands',
    ]);
    for (const key of ownKeys) {
      const start = mergedEntry(key).term_start;
      if (constitutionalExecutives.has(key)) {
        expect(start?.value, key).toEqual({
          kind: 'on_or_after',
          month: 1,
          from_day: 9,
          weekday: 'tue',
          year_offset: 1,
        });
      } else {
        expect(start, key).toBeNull();
      }
    }
    expect(mergedEntry('governor').roster_url).toBe('https://governor.arkansas.gov/');
  });
});
