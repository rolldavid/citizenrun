// North Dakota's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's House and Senate
// offices over every saved House district and three Senate districts. Stage 2 ran before the state
// had a template, so its refs carry no schedule; the test gives six of them what stage 2 gives a
// ref from the fragment's legislature and federal entries, written by hand. Every expected value
// below is worked by hand from the fragment, the saved units and the cited sections, never computed
// by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ndRules } from '@citizenrun/rules/states/nd';
import { ndHolidays } from '@citizenrun/rules/states/nd/holidays';
import { ndStatewidePart } from '@citizenrun/rules/states/nd/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:ND';
const STATE_DISTRICT = 'tiger:state:38';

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
    schedules: [...schedules].filter((id) => !ndStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !ndStatewidePart.trackSets.includes(id)),
  };
}

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'nd_partisan', partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'nd_biennial' };
/** A legislative district of a group (§ 54-03-01.15): four-year terms, A from 2022, B and C from 2024. */
function legislator(
  schedule: 'nd_senate' | 'nd_house',
  group: 'A' | 'B' | 'C',
  seats: number,
): Partial<OfficeRefRow> {
  return {
    ...PARTISAN,
    schedule,
    stagger: [{ group, seats, every: 4, first: group === 'A' ? 2022 : 2024 }],
    stagger_group: group,
    term_years: 4,
  };
}
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:38001': legislator('nd_senate', 'A', 1),
  'tiger:sldu:38002': legislator('nd_senate', 'B', 1),
  'tiger:sldl:38001': legislator('nd_house', 'A', 2),
  'tiger:sldl:3804A': legislator('nd_house', 'C', 1),
  'tiger:cd:3800': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'ND',
    holidays: ndHolidays,
    parts: [ndStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'nd-statewide-'));
  const templatePath = join(dir, 'nd.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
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

/** An even year's contests as the window lists them: each party's primary, then the general. */
const cycle = (primary: string, general: string) => [
  `${primary} primary democratic_nonpartisan_league`,
  `${primary} primary republican`,
  `${general} general`,
];
// The window runs from 2025-11-09 (400 days back) to 2029-12-13.
// 2026: the second Tuesday in June is the 9th (§ 16.1-11-01); the general is November 3.
const Y2026 = cycle('2026-06-09', '2026-11-03');
// 2028: June's first Tuesday is the 6th, so the primary is the 13th; November's first Monday is
// the 6th, so the general is the 7th.
const Y2028 = cycle('2028-06-13', '2028-11-07');

const EXECUTIVES = [
  [
    'agriculture-commissioner',
    'statewide-executive-other',
    'Agriculture Commissioner of North Dakota',
    1,
  ],
  ['attorney-general', 'attorney-general', 'Attorney General of North Dakota', 1],
  ['governor', 'governor', 'Governor of North Dakota', 1],
  ['insurance-commissioner', 'insurance-commissioner', 'Insurance Commissioner of North Dakota', 1],
  ['lieutenant-governor', 'statewide-executive-other', 'Lieutenant Governor of North Dakota', 1],
  [
    'public-service-commission',
    'utility-commission',
    'Public Service Commissioner of North Dakota',
    3,
  ],
  ['secretary-of-state', 'secretary-of-state', 'Secretary of State of North Dakota', 1],
  ['state-auditor', 'statewide-executive-other', 'State Auditor of North Dakota', 1],
  ['state-treasurer', 'state-treasurer', 'State Treasurer of North Dakota', 1],
  ['tax-commissioner', 'statewide-executive-other', 'Tax Commissioner of North Dakota', 1],
] as const;
const NDPERS =
  'North Dakota Public Employees Retirement System Board, members elected by the active participating members';

describe('ND statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'ND' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'ND',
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
      'state-auditor',
      'state-treasurer',
      'tax-commissioner',
      'insurance-commissioner',
      'agriculture-commissioner',
      'public-service-commission',
      'public-employees-retirement-board-elected-members',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(fragment.template.parties_with_primaries).toEqual([
      'democratic_nonpartisan_league',
      'republican',
    ]);
  });

  it('no eligibility says registered voter', async () => {
    // North Dakota has no voter registration: eligibility is the qualified elector of the
    // constitution (art. II, § 1; art. IV, § 5; art. V, § 4).
    const text = await readFile(FRAGMENT, 'utf8');
    expect(text).not.toContain('registered_voter');
    const kinds = [
      ...fragment.template.eligibility_common,
      ...fragment.template.statewide.flatMap((entry) => entry.eligibility),
      ...fragment.template.legislature.flatMap((chamber) => chamber.eligibility),
    ].map((item) => item.kind);
    expect(kinds).not.toContain('registered_voter');
    expect(kinds).toContain('other');
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of ndStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of ndStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('each saved unit expands to its offices', () => {
    const executives = officesOf(run, STATE)
      .filter((o) => EXECUTIVES.some(([, , title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    expect(executives).toEqual(
      EXECUTIVES.map(([, type, title, seats]) => [type, title, seats, STATE_DISTRICT]).sort(
        (a, b) => (String(a[1]) < String(b[1]) ? -1 : 1),
      ),
    );
    // Statewide pay from the Century Code: the Governor's $168,000 (§ 54-07-04) and the Attorney
    // General's $197,841 (§ 54-12-11), in force after June 30, 2026.
    const pay = (title: string) =>
      officesOf(run, STATE).find((o) => o.title === title)?.pay_annual_cents ?? null;
    expect(pay('Governor of North Dakota')).toBe(16_800_000);
    expect(pay('Attorney General of North Dakota')).toBe(19_784_100);
    // Stage 2's refs: 47 Senate districts and 48 House districts (46 whole, 4A and 4B), the
    // at-large congressional district and the two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([47, 48, 1, 2]);
  });

  it('retirement-system trustees have their seats and no election', () => {
    // § 54-52-03: three members elected by the active members, of a board of eleven, for five
    // years, at an election the board calls.
    const trustees = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'pension-board')
      .map((o) => [o.title, o.seats, o.body_size, o.term_years, o.district_key]);
    expect(trustees).toEqual([[NDPERS, 3, 11, 5, STATE_DISTRICT]]);
    expect(dates(stateOffice(NDPERS))).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Const. art. V, § 5: the Governor's cycle from 2024 (2028 in the window), the Secretary of
    // State's from 2022 (2026); one Public Service Commission seat every even year.
    expect(dates(stateOffice('Governor of North Dakota'))).toEqual(Y2028);
    expect(dates(stateOffice('Lieutenant Governor of North Dakota'))).toEqual(Y2028);
    expect(dates(stateOffice('State Auditor of North Dakota'))).toEqual(Y2028);
    expect(dates(stateOffice('Secretary of State of North Dakota'))).toEqual([
      ...Y2026,
      '2030-11-05 general',
    ]);
    expect(dates(stateOffice('Tax Commissioner of North Dakota'))).toEqual([
      ...Y2026,
      '2030-11-05 general',
    ]);
    expect(dates(stateOffice('Public Service Commissioner of North Dakota'))).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The Legislative Assembly: odd districts in 2026, even districts and 4A in 2028.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:38001').slug)).toEqual([
      ...Y2026,
      '2030-11-05 general',
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:38002').slug)).toEqual(Y2028);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:38001').slug)).toEqual([
      ...Y2026,
      '2030-11-05 general',
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:3804A').slug)).toEqual(Y2028);
    // The seat in Congress every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:3800').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The U.S. Senate seat of the class elected in 2028; the class elected in 2024 shows only its
    // next regular general, 5 November 2030 (D-940): November 2030's first Monday is the 4th.
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2024).slug),
    ).toEqual(['2030-11-05 general']);
  });

  it('the 2026 papers of a representative', () => {
    // The 2026 guide: filing from Friday, January 2, to 4 p.m., Monday, April 6, circulation from
    // January 1; the independent's certificate by 4 p.m., Monday, August 31, circulation from
    // Friday, April 3; write-in certificates by 4 p.m. on Tuesday, May 19 and October 13.
    const representative = refOf((r) => r.district_key === 'tiger:sldl:38001');
    const elections = electionsOf(run, representative.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
      ]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-01-02', '2026-04-06', '16:00', '2026-01-01'],
      ['write_in', null, '2026-05-19', '16:00', null],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-08-31', '16:00', '2026-04-03'],
      ['write_in', null, '2026-10-13', '16:00', null],
    ]);
  });

  it('counts only the verified monthly stipend, once per member even for two-seat districts', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'ND',
      stateFips: '38',
      stateName: 'North Dakota',
      districts,
      rules,
    });
    const source = 'https://ndlegis.gov/cencode/t54c03.pdf';
    const proof = {
      grounded: true,
      checked_at: NOW.toISOString(),
      text_sha256: '0'.repeat(64),
      reason: 'grounded',
    } as const;
    for (const [today, verified, expected] of [
      ['2026-06-30', true, false],
      ['2026-07-01', true, true],
      ['2026-12-20', false, false],
      ['2027-06-30', true, true],
      ['2027-07-01', true, false],
    ] as const) {
      const grounded = verified ? { 'legislature.0.pay': proof, 'legislature.1.pay': proof } : {};
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const chambers = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(chambers).toHaveLength(51);
      for (const office of chambers) {
        expect(
          [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
          today,
        ).toEqual(expected ? ['stipend', 62_800, 'month', 753_600] : [null, null, null, null]);
        expect(office.field_meta['pay_amount_cents']?.source_url).toBe(
          expected ? source : undefined,
        );
        expect(office.field_meta['pay_annual_cents']?.rule_citation).toBe(
          expected
            ? 'N.D.C.C. § 54-03-20(7)(a), fixed monthly compensation from July 1, 2026, excluding attendance and leadership payments'
            : undefined,
        );
      }
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
      expect(cachedPayInForce({ source_url: source, quote: null }, today, 753_600)).toBe(
        today >= '2026-07-01' && today <= '2027-06-30',
      );
    }
  });

  it('House seats follow the apportionment', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.filter((d) => d.source_key.startsWith('tiger:sldl:'))).toHaveLength(48);
    const known = buildKnownBodies(
      await knownInput({
        state: 'ND',
        stateFips: '38',
        stateName: 'North Dakota',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const house = known.offices.filter((o) => o.office_type_id === 'state-house');
    const seatsOf = (key: string) =>
      house.filter((o) => o.district_key === key).reduce((sum, o) => sum + o.seats, 0);
    // § 54-03-01.14: two representatives per district; one from each of subdistricts 4A and 4B.
    // District 9 is whole under the plan in force (the Legislative Assembly's 2025-2032 district
    // page lists two representatives for it), so it takes the chamber's count.
    expect(seatsOf('tiger:sldl:38001')).toBe(2);
    expect(seatsOf('tiger:sldl:38009')).toBe(2);
    expect(seatsOf('tiger:sldl:3804A')).toBe(1);
    expect(seatsOf('tiger:sldl:3804B')).toBe(1);
    // 46 whole districts of two and two subdistricts of one: 94 representatives, two for each of
    // the 47 districts.
    expect(house.reduce((sum, o) => sum + o.seats, 0)).toBe(94);
    expect(house.find((o) => o.district_key === 'tiger:sldl:3804A')?.title).toBe(
      'State Representative, District 4A',
    );
    const senate = known.offices
      .filter((o) => o.office_type_id === 'state-senate')
      .map((o) => [o.district_key, o.title, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(senate).toEqual([
      ['tiger:sldu:38001', 'State Senator, District 1', 1],
      ['tiger:sldu:38002', 'State Senator, District 2', 1],
      ['tiger:sldu:38004', 'State Senator, District 4', 1],
    ]);
    // The groups: odd districts A (2022), even B (2024), subdistricts C (2024).
    const groupOf = (key: string) =>
      known.officeRefs.find((r) => r.district_key === key)?.stagger_group ?? null;
    expect(
      [
        'tiger:sldl:38001',
        'tiger:sldl:38002',
        'tiger:sldl:3804A',
        'tiger:sldl:3804B',
        'tiger:sldu:38004',
      ].map(groupOf),
    ).toEqual(['A', 'B', 'C', 'C', 'B']);
  });
});

describe('North Dakota statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'nd');
  const CODE = (chapter: string) => `https://ndlegis.gov/cencode/${chapter}.pdf`;
  const ARTICLE = (n: string) => `https://ndlegis.gov/constit/a${n}.pdf`;
  const NDPERS_KEY = 'public-employees-retirement-board-elected-members';

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder over the family's saved units, with the refs the family's own run uses.
    const units = await loadPilotUnits(UNITS);
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ndRules,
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
    // The Governor signs or vetoes every bill (N.D. Const. art. V, § 9); chairs the State Board of
    // Equalization, which assesses centrally assessed property and equalizes values between
    // counties (N.D.C.C. §§ 57-13-01, 57-13-02, 57-13-04); sits on the Industrial Commission,
    // which issues drilling permits (§§ 54-17-02, 38-08-05(1)), on the Board of University and
    // School Lands (art. IX, § 3) and on the State Investment Board (§§ 21-10-01, 21-10-02,
    // 21-10-06); and agrees with the Senate's two leaders on the Ethics Commission's members
    // (art. XIV, § 3(3)).
    expect(summary('governor')).toEqual([
      ['assessment-appeals', 2, CODE('t57c13')],
      ['election-rules-enforcement', 1, ARTICLE('14')],
      ['oil-gas-permits', 2, CODE('t38c08')],
      ['pension-investment', 2, CODE('t21c10')],
      ['property-assessment', 2, CODE('t57c13')],
      ['public-fund-investment', 2, CODE('t21c10')],
      ['state-land-leasing', 2, ARTICLE('09')],
      ['state-legislation', 2, ARTICLE('05')],
    ]);
    // The Lieutenant Governor presides over the Senate and votes only to break a tie (art. V, § 12).
    expect(powerRows('lieutenant-governor')).toEqual([
      [
        'state-legislation',
        1,
        ARTICLE('05'),
        "The lieutenant governor shall serve as president of the senate. If the senate is equally divided on a question, the lieutenant governor may vote on procedural matters and on substantive matters if the lieutenant governor's vote would be decisive.",
      ],
    ]);
    expect(summary('secretary-of-state')).toEqual([
      ['election-administration', 3, CODE('t16-1c01')],
      ['election-rules-enforcement', 2, CODE('t16-1c08-1')],
      ['public-fund-investment', 2, CODE('t15c03')],
      ['state-land-leasing', 2, ARTICLE('09')],
    ]);
    expect(summary('attorney-general')).toEqual([
      ['charging-decisions', 2, CODE('t54c12')],
      ['oil-gas-permits', 2, CODE('t38c08')],
      ['public-fund-investment', 2, CODE('t06c09')],
      ['state-land-leasing', 2, ARTICLE('09')],
    ]);
    expect(summary('state-auditor')).toEqual([
      ['assessment-appeals', 2, CODE('t57c13')],
      ['property-assessment', 2, CODE('t57c13')],
    ]);
    expect(summary('state-treasurer')).toEqual([
      ['assessment-appeals', 2, CODE('t57c13')],
      ['pension-investment', 2, CODE('t21c10')],
      ['property-assessment', 2, CODE('t57c13')],
      ['public-fund-investment', 2, CODE('t21c10')],
      ['state-land-leasing', 2, ARTICLE('09')],
    ]);
    // The Tax Commissioner supervises every assessor and local board of equalization
    // (§ 57-01-02(2)) and sits on the State Board of Equalization.
    expect(summary('tax-commissioner')).toEqual([
      ['assessment-appeals', 2, CODE('t57c13')],
      ['property-assessment', 2, CODE('t57c01')],
    ]);
    // The Insurance Commissioner alone disapproves a rate filing (§ 26.1-25-05(1)).
    expect(summary('insurance-commissioner')).toEqual([
      ['insurance-rate-review', 3, CODE('t26-1c25')],
    ]);
    expect(summary('agriculture-commissioner')).toEqual([
      ['assessment-appeals', 2, CODE('t57c13')],
      ['oil-gas-permits', 2, CODE('t38c08')],
      ['property-assessment', 2, CODE('t57c13')],
      ['public-fund-investment', 2, CODE('t06c09')],
    ]);
    // The Public Service Commission fixes utility rates (§ 49-02-03) and certifies the sites of
    // new generating plants (§§ 49-22-07(1), 49-22-08(6)).
    expect(summary('public-service-commission')).toEqual([
      ['utility-rates', 3, CODE('t49c02')],
      ['utility-resource-plans', 3, CODE('t49c22')],
    ]);
    // The retirement board sets the fund's investment policy and asset allocation; the State
    // Investment Board invests it (§§ 21-10-02.1(1), 54-52-14.1).
    expect(summary(NDPERS_KEY)).toEqual([['pension-investment', 2, CODE('t21c10')]]);
    // Every row of every entry carries its entry's quote and page.
    const withPowers = fragment.template.statewide.filter((e) => e.powers.length > 0);
    for (const entry of withPowers) {
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
    expect(withPowers).toHaveLength(fragment.template.statewide.length);
    expect(withPowers).toHaveLength(11);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Attorney General's wage-law default is not carried: chapter 54-12 grants none, and the
    // wage collection chapter (34-14) names the labor commissioner, not the Attorney General.
    expect([...(defaults.get('attorney-general') ?? [])]).toEqual([['labor-law-enforcement', 2]]);
    expect(summary('attorney-general').map((r) => r[0])).not.toContain('labor-law-enforcement');
    // The Treasurer's investment default of 3 is 2: state funds are deposited in the Bank of
    // North Dakota (§ 6-09-07), and the Treasurer invests only as one member of the State
    // Investment Board.
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    // No large-load section in chapters 49-02, 49-05 or 49-22: that default is not carried.
    expect([...(defaults.get('utility-commission') ?? [])]).toContainEqual([
      'large-load-contracts',
      3,
    ]);
    expect(summary('public-service-commission').map((r) => r[0])).not.toContain(
      'large-load-contracts',
    );
    // The retirement board shares the fund's investment with the State Investment Board.
    expect([...(defaults.get('pension-board') ?? [])]).toEqual([['pension-investment', 3]]);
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
    // Art. IV, § 5 (a qualified elector of the district on the day of the election, a resident
    // of the state for the year before it, living in the district while serving); § 6 (no
    // full-time appointive state office while serving; no appointment during the term to a
    // full-time office the Assembly created or whose pay it raised above the general rate);
    // § 10 (no member expelled for corruption, no one convicted of bribery, perjury or another
    // infamous crime). The House adds the subdistrict rule of N.D.C.C. § 54-03-01.14.
    const article4 = ARTICLE('04');
    const before = [
      ['residency', 'resident of North Dakota for the year before the election', article4],
      ['residency', 'lives in the district while serving', article4],
    ];
    const after = [
      [
        'outside_employment_ban',
        'may hold no full-time appointive state office established by the constitution or designated by law while serving',
        article4,
      ],
      [
        'outside_employment_ban',
        'during the term may not be appointed to a full-time office the legislative assembly created, or whose pay it raised by more than the general rate of increase for full-time state employees',
        article4,
      ],
      ['other', 'a qualified elector in the district on the day of the election', article4],
      [
        'other',
        'not expelled from the legislative assembly for corruption, nor convicted of bribery, perjury or another infamous crime',
        article4,
      ],
    ];
    const shape = (type: string) =>
      chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
    expect(shape('state-senate')).toEqual([...before, ...after]);
    expect(shape('state-house')).toEqual([
      ...before,
      [
        'residency',
        'a representative elected from a subdistrict is a qualified elector of the subdistrict on the day of the election',
        CODE('t54c03'),
      ],
      ...after,
    ]);
    // North Dakota has no voter registration and no age beyond the elector's: no such kind.
    const kinds = shape('state-senate')?.map((row) => row[0]) ?? [];
    expect(kinds).not.toContain('registered_voter');
    expect(kinds).not.toContain('min_age');
  });

  it('terms start as the law says', () => {
    // Art. IV, § 7: legislators' terms begin on the first day of December after the election.
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      expect([rule?.citation, rule?.source_url], chamber.office_type).toEqual([
        'N.D. Const. art. IV, § 7',
        ARTICLE('04'),
      ]);
      expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2026-12-01');
    }
    // Art. V, § 5: the Governor's term begins on December fifteenth after the election.
    const governor = mergedEntry('governor').term_start;
    expect(governor === null ? null : termStartDate(governor.value, 2028)).toBe('2028-12-15');
    // § 44-01-03.1: the other elected state officers qualify on the first day of December.
    const commission = mergedEntry('public-service-commission').term_start;
    expect([commission?.citation, commission?.source_url]).toEqual([
      'N.D.C.C. § 44-01-03.1',
      CODE('t44c01'),
    ]);
    expect(commission === null ? null : termStartDate(commission.value, 2026)).toBe('2026-12-01');
    // The retirement board's elected members take office on no day a section fixes.
    expect(mergedEntry(NDPERS_KEY).term_start).toBeNull();
  });
});
