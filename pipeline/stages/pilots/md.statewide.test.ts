// Maryland's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House of
// Delegates and Senate offices over three saved House districts and one Senate district. Stage 2
// ran before the state had a template, so its refs carry no schedule; the test gives four of them
// what stage 2 gives a ref from the fragment's legislature and federal entries, written by hand.
// Every expected value below is worked by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { mdHolidays } from '@citizenrun/rules/states/md/holidays';
import { mdStatewidePart } from '@citizenrun/rules/states/md/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cachedPayInForce } from '../../pay/appropriations.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { district, GROUNDED, knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:MD';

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
    schedules: [...schedules].filter((id) => !mdStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !mdStatewidePart.trackSets.includes(id)),
  };
}

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:24003': {
    schedule: 'md_gubernatorial',
    track_set: 'md_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:sldl:24003': {
    schedule: 'md_gubernatorial',
    track_set: 'md_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 3, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:cd:2401': { schedule: 'md_federal', track_set: 'md_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'MD',
    holidays: mdHolidays,
    parts: [mdStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'md-statewide-'));
  const templatePath = join(dir, 'md.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2028.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2028) {
      return { ...ref, schedule: 'md_federal', track_set: 'md_partisan', partisan: true };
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

// The 2026 primary on the fourth Tuesday in June and the general of 3 November (Election Law
// § 8-201(a)(2)(i); Const. art. XV, § 7); 2028's primary on the fourth Tuesday in April (25 April,
// § 8-201(a)(2)(ii)) and the general of 7 November.
const Y2026 = [
  '2026-06-23 primary democratic',
  '2026-06-23 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-04-25 primary democratic',
  '2028-04-25 primary republican',
  '2028-11-07 general',
];

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Maryland', 1],
  ['state-treasurer', 'Comptroller of Maryland', 1],
  ['governor', 'Governor of Maryland', 1],
  ['statewide-executive-other', 'Lieutenant Governor of Maryland', 1],
] as const;

const TRUSTEES = [
  [
    'pension-board',
    'State Retirement and Pension System Board of Trustees, Employee Systems Trustee',
    2,
  ],
  [
    'pension-board',
    'State Retirement and Pension System Board of Trustees, State Police Trustee',
    1,
  ],
  [
    'pension-board',
    'State Retirement and Pension System Board of Trustees, Teacher Systems Trustee',
    2,
  ],
] as const;

describe('MD statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MD' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MD',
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
      'comptroller',
      'attorney-general',
      'srps-trustee-employees',
      'srps-trustee-teachers',
      'srps-trustee-state-police',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of mdStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of mdStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('the House names each sub-district once, with 141 delegates in all', () => {
    const [, house] = fragment.template.legislature;
    const items = house?.seats_by_district ?? [];
    const named = items.flatMap((item) => item.districts);
    expect(new Set(named).size).toBe(named.length);
    expect(items.map((item) => [item.count.value, item.districts.length])).toEqual([
      [2, 12],
      [1, 30],
    ]);
    // 71 SLDL districts: 29 whole districts of 3 delegates, 12 of 2, 30 of 1 (Const. art. III, § 2).
    const house71 = refs.filter((r) => r.office_type_id === 'state-house');
    expect(house71).toHaveLength(71);
    expect(29 * 3 + 12 * 2 + 30 * 1).toBe(141);
    const labels = new Set(
      house71.map((r) => r.district_key.slice('tiger:sldl:24'.length).replace(/^0+/, '')),
    );
    for (const label of named) {
      expect(labels.has(label), label).toBe(true);
    }
    expect([...labels].filter((label) => !named.includes(label))).toHaveLength(29);
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE);
    const byTitle = (titles: readonly string[]) =>
      state
        .filter((o) => titles.includes(o.title))
        .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
        .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(byTitle(EXECUTIVES.map(([, title]) => title))).toEqual(
      EXECUTIVES.map(([type, title, seats]) => [type, title, seats, 'tiger:state:24']),
    );
    expect(byTitle(TRUSTEES.map(([, title]) => title))).toEqual(
      TRUSTEES.map(([type, title, seats]) => [type, title, seats, 'tiger:state:24']),
    );
    // Stage 2's refs: 47 Senate districts, 71 House districts, 8 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([47, 71, 8, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs to 2029-12-06: state officers are elected in 1926 and every fourth year
    // (Const. art. XVII, § 2), so 2026 only; the trustees' elections are the board's.
    const y2030 = [
      '2030-06-25 primary democratic',
      '2030-06-25 primary republican',
      '2030-11-05 general',
    ];
    for (const [, title] of EXECUTIVES) {
      const office = officesOf(run, STATE).find((o) => o.title === title);
      expect(dates(office?.slug ?? ''), title).toEqual([...Y2026, ...y2030]);
    }
    for (const [, title] of TRUSTEES) {
      const office = officesOf(run, STATE).find((o) => o.title === title);
      expect(dates(office?.slug ?? ''), title).toEqual([]);
    }
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:24003').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:24003').slug)).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:2401').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
  });

  it('the 2026 papers of a delegate', () => {
    // The 2026 calendar: the certificate of candidacy by 9 p.m. on 24 February (withdrawal by
    // 6 March); the petition and certificate of a candidate of no party by 5 p.m. on 3 August;
    // the write-in certificate by 5 p.m. on 15 October.
    const delegate = refOf((r) => r.district_key === 'tiger:sldl:24003');
    const elections = electionsOf(run, delegate.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [t.track, t.closes_on, t.closes_time, t.petition_due]);
    expect(shape(primary?.source_key)).toEqual([['party_primary', '2026-02-24', '21:00', null]]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', '2026-08-03', '17:00', '2026-08-03'],
      ['write_in', '2026-10-15', '17:00', null],
    ]);
  });

  it('renews each regular member rate only on the first day of the new term', async () => {
    const prior =
      'https://dls.maryland.gov/pubs/prod/NoPblTabMtg/GenAsmComp/GACC-2022-Report-Chapter-3-Summary-of-Resolution.pdf';
    const next =
      'https://dls.maryland.gov/pubs/prod/NoPblTabMtg/GenAsmComp/2026-Report-of-the-General-Assembly-Compensation-Commission.pdf';
    const districts = (await loadPilotUnits(UNITS)).knownRefs
      .filter((r) => r.district_key.startsWith('tiger:sld'))
      .map((r) => district('MD', r.district_key, r.slug));
    const input = await knownInput({
      state: 'MD',
      stateFips: '24',
      stateName: 'Maryland',
      districts,
      rules,
    });
    for (const [today, mark, cents, source] of [
      ['2026-12-31', 'pay', 5_663_600, prior],
      ['2027-01-12', 'pay', 5_663_600, prior],
      ['2027-01-13', 'next_pay', 5_762_700, next],
      ['2027-12-31', 'next_pay', 5_762_700, next],
      ['2028-01-01', 'next_pay', null, undefined],
      ['2027-01-12', 'next_pay', null, undefined],
      ['2027-01-13', 'pay', null, undefined],
    ] as const) {
      const grounded = {
        ['legislature.0.' + mark]: GROUNDED,
        ['legislature.1.' + mark]: GROUNDED,
      };
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const members = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(members).toHaveLength(118);
      expect(
        members.every(
          (o) =>
            o.pay_annual_cents === cents && o.field_meta['pay_annual_cents']?.source_url === source,
        ),
        today,
      ).toBe(true);
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
    expect(cachedPayInForce({ source_url: prior, quote: null }, '2027-01-13', 5_663_600)).toBe(
      false,
    );
  });

  it('renews the Governor and Lieutenant Governor on January 20 even when amounts are unchanged', async () => {
    const prior = 'https://mgaleg.maryland.gov/2022RS/chapters_noln/jr_4_hj0004F.pdf';
    const next = 'https://mgaleg.maryland.gov/2026RS/Chapters_noln/JR_1_sj0001f.pdf';
    const { relevanceDefaults } = await knownInput({});
    for (const [today, mark, source] of [
      ['2027-01-19', 'pay', prior],
      ['2027-01-20', 'next_pay', next],
      ['2027-01-19', 'next_pay', undefined],
      ['2027-01-20', 'pay', undefined],
      ['2028-01-19', 'next_pay', next],
      ['2028-01-20', 'next_pay', undefined],
    ] as const) {
      const grounded = { ['statewide.0.' + mark]: GROUNDED, ['statewide.1.' + mark]: GROUNDED };
      const { drafts } = statewideOffices({
        template: run.template.template,
        stateFips: '24',
        stateName: 'Maryland',
        statePopulation: null,
        ctx: {
          state: 'MD',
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
      const executives = drafts.filter(({ office }) =>
        office.title.endsWith('Governor of Maryland'),
      );
      expect(
        executives.map(({ office }) => office.pay_annual_cents),
        today,
      ).toEqual(source ? [19_500_000, 17_500_000] : [null, null]);
      expect(executives.every(({ ref }) => ref.pay_annual_cents === null)).toBe(true);
      expect(
        executives.every(
          ({ office }) => office.field_meta['pay_annual_cents']?.source_url === source,
        ),
      ).toBe(true);
    }
    expect(cachedPayInForce({ source_url: prior, quote: null }, '2027-01-20', 19_500_000)).toBe(
      false,
    );
  });

  it('House districts take their delegate counts', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual([
      'tiger:sldl:24003',
      'tiger:sldl:2401A',
      'tiger:sldl:2402A',
      'tiger:sldu:24003',
    ]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'MD',
        stateFips: '24',
        stateName: 'Maryland',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    // District 3 elects three delegates at large (Const. art. III, § 3); sub-district 1A one and
    // 2A two (State Government § 2-202(1)(a), (2)(a)); a Senate district one senator.
    const offices = known.offices
      .filter((o) => o.office_type_id === 'state-house' || o.office_type_id === 'state-senate')
      .map((o) => [o.district_key, o.title, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(offices).toEqual([
      ['tiger:sldl:24003', 'Delegate, District 3', 3],
      ['tiger:sldl:2401A', 'Delegate, District 1A', 1],
      ['tiger:sldl:2402A', 'Delegate, District 2A', 2],
      ['tiger:sldu:24003', 'State Senator, District 3', 1],
    ]);
    const houseRefs = known.officeRefs
      .filter((r) => r.office_type_id === 'state-house')
      .map((r) => [r.district_key, r.seats, r.schedule])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(houseRefs).toEqual([
      ['tiger:sldl:24003', 3, 'md_gubernatorial'],
      ['tiger:sldl:2401A', 1, 'md_gubernatorial'],
      ['tiger:sldl:2402A', 2, 'md_gubernatorial'],
    ]);
  });
});

describe('Maryland statute pass, statewide', () => {
  // The merged template (data/templates/md/) with the registered module, over this family's saved
  // state unit and stage 2's refs as the wave's test completes them.
  const FOLDER = join(repoRoot(), 'data', 'templates', 'md');
  const SECTION = (article: string, section: string) =>
    `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=${article}&section=${section}&enactments=false`;
  const TRUSTEE_KEYS = [
    'srps-trustee-employees',
    'srps-trustee-teachers',
    'srps-trustee-state-police',
  ] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: mdRules,
      units: { ...units, knownRefs: refs },
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function slugOf(title: string): string {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return only.slug;
  }

  function powerRowsOf(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const);
  }

  /** An entry's powers as rows, in the expansion's order (by power id). */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('citation: Md. Code, State Personnel and Pensions § 21-108(c)');
    expect(text).toContain('citation: Md. Const. art. III, § 10\n');
  });

  it('statute powers carry their quotes', () => {
    const shape = (title: string) => powerRowsOf(slugOf(title)).map((r) => [r[0], r[1], r[2]]);
    // The veto (Const. art. II, § 17(a)); the appointment of the Insurance Commissioner (Insurance
    // § 2-103(a)(1)), of the State Board of Education (Education § 2-202(a)), of the pension
    // system's public trustees (State Personnel and Pensions § 21-104(b)(3)) and of the Public
    // Service Commission (Public Utilities § 2-102(a)).
    expect(shape('Governor of Maryland')).toEqual([
      ['insurance-rate-review', 1, SECTION('gin', '2-103')],
      ['pension-investment', 1, SECTION('gsp', '21-104')],
      ['state-education-policy', 1, SECTION('ged', '2-202')],
      ['state-legislation', 2, SECTION('c2', '17')],
      ['utility-rates', 1, SECTION('gpu', '2-102')],
    ]);
    // An ex officio trustee, one of fifteen on the board that invests (§ 21-104(a)(2)).
    expect(shape('Comptroller of Maryland')).toEqual([
      ['pension-investment', 2, SECTION('gsp', '21-104')],
    ]);
    // A State's Attorney's powers in the investigations of police-involved deaths (State
    // Government § 6-602(d)); the wage actions the Commissioner asks for (Labor and Employment
    // § 3-507(a)(2)).
    expect(shape('Attorney General of Maryland')).toEqual([
      ['charging-decisions', 2, SECTION('gsg', '6-602')],
      ['labor-law-enforcement', 2, SECTION('gle', '3-507')],
    ]);
    // The board has full power to invest the systems' assets (§ 21-108(c)).
    for (const [, title] of TRUSTEES) {
      expect(shape(title), title).toEqual([['pension-investment', 3, SECTION('gsp', '21-108')]]);
    }
    // Each row carries its entry's quote and source.
    const byKey: readonly (readonly [string, string])[] = [
      ['Governor of Maryland', 'governor'],
      ['Comptroller of Maryland', 'comptroller'],
      ['Attorney General of Maryland', 'attorney-general'],
      [TRUSTEES[0][1], 'srps-trustee-employees'],
      [TRUSTEES[1][1], 'srps-trustee-state-police'],
      [TRUSTEES[2][1], 'srps-trustee-teachers'],
    ];
    for (const [title, key] of byKey) {
      expect(powerRowsOf(slugOf(title)), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRowsOf(slugOf('Governor of Maryland')).find((r) => r[0] === 'utility-rates')?.[3],
    ).toBe(
      '(a) The Commission consists of five commissioners, appointed by the Governor with the advice and consent of the Senate.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Lieutenant Governor carries art. II, § 6(b)'s acting-Governor authority with quote.
    expect(entry('lieutenant-governor').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['state-legislation', 1],
    ]);
    expect(powerRowsOf(slugOf('Lieutenant Governor of Maryland'))).toEqual(
      asRows(entry('lieutenant-governor').powers),
    );
    // The Comptroller's default public-fund-investment is not carried: art. VI gives the deposit
    // of State money to the Treasurer, whom the General Assembly chooses.
    expect(entry('comptroller').powers.map((p) => p.power)).toEqual(['pension-investment']);
    // Both chambers carry their constitutional lawmaking powers with quotes.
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
    // Const. art. III, § 9 (State and district residence, citizenship, age), § 10 and § 11 (no
    // federal office, no State office of profit or trust) and art. I, § 12 (a registered voter).
    const rest = [
      ['residency', 'a resident of Maryland for at least the year before the election'],
      [
        'residency',
        'a resident of the district for the six months before the election and, from 1 January 2024, keeping a primary place of abode there for those six months, where the district has existed that long',
      ],
      [
        'residency',
        'where the district has existed less than six months, a resident of it, keeping a primary place of abode there from 1 January 2024, for as long as it has existed',
      ],
      [
        'registered_voter',
        'a registered voter in Maryland on the date of election or appointment and through the term',
      ],
      [
        'outside_employment_ban',
        'may not be a member of Congress or hold a civil or military office under the United States, other than in a reserve component of the armed forces or the militia',
      ],
      [
        'outside_employment_ban',
        'may not hold a civil office of profit or trust under Maryland, other than as a nonelected law enforcement officer or a fire or rescue squad worker',
      ],
      ['other', 'a citizen of Maryland on the date of the election'],
    ];
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      const items = chamberEligibility(merged.template, type, `${STATE}|${type}`);
      expect(
        items?.map((e) => [e.kind, e.value]),
        type,
      ).toEqual([['min_age', age], ...rest]);
      expect(
        items?.filter((e) => e.kind === 'outside_employment_ban').map((e) => e.source_url),
        type,
      ).toEqual([SECTION('c3', '10'), SECTION('c3', '11')]);
    }
  });

  it('terms start as the law says', () => {
    // Art. II, §§ 1 and 3: the third Wednesday of January after the election, so 20 January 2027
    // for the 2026 winners; art. III, § 6: the second Wednesday, 13 January 2027.
    for (const key of ['governor', 'lieutenant-governor']) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 3, weekday: 'wed' },
        year_offset: 1,
      });
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-20');
    }
    expect(entry('lieutenant-governor').term_start?.citation).toBe('Md. Const. art. II, § 3');
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      expect(rule?.citation, chamber.office_type).toBe('Md. Const. art. III, § 6');
      expect(rule === null ? null : termStartDate(rule.value, 2026), chamber.office_type).toBe(
        '2027-01-13',
      );
    }
    // Md. Const. art. VI, § 5: Comptroller qualifies on the third Monday of January (2027-01-18).
    // Attorney General and retirement trustees stay unset.
    const comptrollerStart = entry('comptroller').term_start;
    expect(comptrollerStart?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 3, weekday: 'mon' },
      year_offset: 1,
    });
    expect(comptrollerStart?.citation).toBe('Md. Const. art. VI, sec. 5');
    expect(comptrollerStart === null ? null : termStartDate(comptrollerStart.value, 2026)).toBe(
      '2027-01-18',
    );
    expect(['attorney-general', ...TRUSTEE_KEYS].map((key) => entry(key).term_start)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
