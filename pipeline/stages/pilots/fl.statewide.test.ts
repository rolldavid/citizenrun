// Florida's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's part, and stage 2's Senate and House
// offices over every saved Senate district and three House districts. Stage 2 ran before the state
// had a template, so its refs carry no schedule; the test gives five of them what stage 2 gives a
// ref from the fragment's legislature and federal entries, written by hand. Every expected value
// below is worked by hand from the fragment, the saved units and the cited sections, never computed
// by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flHolidays } from '@citizenrun/rules/states/fl/holidays';
import { flStatewidePart } from '@citizenrun/rules/states/fl/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cachedPayInForce } from '../../pay/appropriations.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const STATE = 'state:FL';
const STATE_DISTRICT = 'tiger:state:12';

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
    schedules: [...schedules].filter((id) => !flStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !flStatewidePart.trackSets.includes(id)),
  };
}

const PARTISAN: Partial<OfficeRefRow> = { partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'fl_biennial',
  track_set: 'fl_federal',
};
/** A legislative district of a group (Art. III, s. 15): A odd Senate districts, B even ones. */
function legislator(
  schedule: 'fl_senate' | 'fl_house',
  group: 'A' | 'B',
  every: number,
  first: number,
): Partial<OfficeRefRow> {
  return {
    ...PARTISAN,
    schedule,
    track_set: 'fl_state',
    stagger: [{ group, seats: 1, every, first }],
    stagger_group: group,
    term_years: every,
  };
}
/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:12001': legislator('fl_senate', 'A', 4, 2024),
  'tiger:sldu:12002': legislator('fl_senate', 'B', 4, 2022),
  'tiger:sldl:12001': legislator('fl_house', 'A', 2, 2022),
  'tiger:cd:1201': BIENNIAL,
};

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'FL',
    holidays: flHolidays,
    parts: [flStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'fl-statewide-'));
  const templatePath = join(dir, 'fl.yaml');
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

/** An even year's contests as the window lists them: each major party's primary, then the general. */
const cycle = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general`,
];
// The window runs from 2025-11-09 (400 days back) to 2029-12-13.
// 2026: the general is 3 November and the primary eleven weeks before, 18 August (s. 100.061).
const Y2026 = cycle('2026-08-18', '2026-11-03');
// 2028: November's first Monday is the 6th, so the general is the 7th and the primary 22 August.
const Y2028 = cycle('2028-08-22', '2028-11-07');

const EXECUTIVES = [
  ['attorney-general', 'Attorney General of Florida', 13_998_800],
  ['governor', 'Governor of Florida', 14_140_000],
  ['state-treasurer', 'Chief Financial Officer of Florida', 13_998_800],
  ['statewide-executive-other', 'Commissioner of Agriculture of Florida', 13_998_800],
  ['statewide-executive-other', 'Lieutenant Governor of Florida', 13_551_600],
] as const;

describe('FL statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'FL' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'FL',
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
      'chief-financial-officer',
      'commissioner-of-agriculture',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
    // The Chief Financial Officer and the Commissioner of Agriculture have their own Wikidata
    // positions and official rosters; the others are exempt by type (validator rule 6).
    const cfo = fragment.template.statewide.find((e) => e.key === 'chief-financial-officer');
    expect([cfo?.wikidata_position, cfo?.roster_url]).toEqual([
      'Q5096742',
      'https://www.myfloridacfo.com/about/meet-the-cfo',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of flStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of flStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
  });

  it('resign-to-run is a cited restriction', () => {
    // s. 99.012(3) and (4): every officer of the family resigns to qualify for an overlapping
    // state, district, county, municipal or federal office.
    const restrictions = [
      ...fragment.template.statewide.map((entry) => [entry.key, entry.job_restrictions] as const),
      ...fragment.template.legislature.map(
        (chamber) => [chamber.office_type, chamber.job_restrictions] as const,
      ),
    ];
    expect(restrictions).toHaveLength(7);
    for (const [key, list] of restrictions) {
      expect(
        list.map((r) => [r.kind, r.citation]),
        key,
      ).toEqual([
        ['resign_to_run', 's. 99.012(3), F.S.'],
        ['resign_to_run', 's. 99.012(4), F.S.'],
      ]);
      expect(list[0]?.quote, key).toContain('No officer may qualify as a candidate');
    }
  });

  it('each saved unit expands to its offices', () => {
    const executives = officesOf(run, STATE)
      .filter((o) => EXECUTIVES.some(([, title]) => title === o.title))
      .map((o) => [o.office_type_id, o.title, o.seats, o.district_key, o.pay_annual_cents])
      .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    // Ch. 2026-232, § 8(1) sets annual salaries effective July 1, 2026.
    expect(executives).toEqual(
      EXECUTIVES.map(([type, title, salary]) => [type, title, 1, STATE_DISTRICT, salary]).sort(
        (a, b) => (String(a[1]) < String(b[1]) ? -1 : 1),
      ),
    );
    // Stage 2's refs: 40 Senate and 120 House districts, 28 congressional districts and the two
    // U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([40, 120, 28, 2]);
  });

  it('elections follow the schedules', () => {
    // Art. IV, s. 5(a): the Governor and Cabinet in 2026 (2030 is past the window).
    for (const [, title] of EXECUTIVES) {
      expect(dates(stateOffice(title)), title).toEqual(Y2026);
    }
    // Art. III, s. 15: odd Senate districts in 2028, even ones in 2026; the House every even year.
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:12001').slug)).toEqual(Y2028);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:12002').slug)).toEqual(Y2026);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:12001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:1201').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The U.S. Senate seat of the class elected in 2028; the class elected in 2024 shows only its
    // next regular general, 5 November 2030 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2028).slug),
    ).toEqual(Y2028);
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2024).slug),
    ).toEqual(['2030-11-05 general']);
  });

  it('the 2026 papers of a representative and of a congressional candidate', () => {
    // The 2026 calendar: noon Monday 8 June to noon Friday 12 June, petitions due 11 May, for the
    // state offices and, in this year of apportionment, the U.S. House.
    const shape = (slug: string, kind: 'primary' | 'general') => {
      const election = electionsOf(run, slug).find(
        (e) =>
          e.election_date.startsWith('2026') &&
          e.kind === kind &&
          (kind === 'general' || e.party === 'republican'),
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]);
    };
    for (const key of ['tiger:sldl:12001', 'tiger:cd:1201']) {
      const slug = refOf((r) => r.district_key === key).slug;
      expect(shape(slug, 'primary'), key).toEqual([
        ['party_primary', '2026-06-08', '2026-06-12', '12:00', '2026-05-11'],
      ]);
      expect(shape(slug, 'general'), key).toEqual([
        ['independent', '2026-06-08', '2026-06-12', '12:00', '2026-05-11'],
        ['write_in', '2026-06-08', '2026-06-12', '12:00', null],
      ]);
    }
    // The Lieutenant Governor takes the Governor's ballot position and files nothing (s. 99.063).
    const lieutenant = electionsOf(run, stateOffice('Lieutenant Governor of Florida'));
    expect(lieutenant.flatMap((e) => tracksOf(run, e.source_key))).toEqual([]);
  });

  it('uses verified ordinary member pay only for the state fiscal year, never for qualifying fees', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'FL',
      stateFips: '12',
      stateName: 'Florida',
      districts,
      rules,
    });
    const source = 'https://edr.state.fl.us/Content/local-government/reports/finsal26.pdf';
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
      expect(chambers).toHaveLength(43);
      for (const office of chambers) {
        expect(
          [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
          today,
        ).toEqual(expected ? ['salary', 2_969_700, 'year', 2_969_700] : [null, null, null, null]);
        expect(office.field_meta['pay_amount_cents']?.source_url).toBe(
          expected ? source : undefined,
        );
        expect(office.field_meta['pay_annual_cents']?.rule_citation).toBe(
          expected
            ? 'Florida Legislature, EDR, FY 2026–27, p. 8 n. 33, ch. 2026-233 § 137, Laws of Florida. Ordinary member salary excluding Senate President and House Speaker, July 1, 2026 through June 30, 2027.'
            : undefined,
        );
      }
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
      for (const type of ['state-senate', 'state-house']) {
        expect(cachedPayInForce({ source_url: source, quote: null }, today, 2_969_700, type)).toBe(
          today >= '2026-07-01' && today <= '2027-06-30',
        );
      }
    }
    expect(
      cachedPayInForce({ source_url: source, quote: null }, '2027-07-01', 8_500_000, 'sheriff'),
    ).toBe(true);
  });

  it('Senate districts follow their groups', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.filter((d) => d.source_key.startsWith('tiger:sldu:'))).toHaveLength(40);
    const known = buildKnownBodies(
      await knownInput({
        state: 'FL',
        stateFips: '12',
        stateName: 'Florida',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    // Art. III, s. 1: one senator from each senatorial district, one member from each
    // representative district.
    const senate = known.offices.filter((o) => o.office_type_id === 'state-senate');
    expect(senate).toHaveLength(40);
    expect(senate.every((o) => o.seats === 1)).toBe(true);
    expect(senate.find((o) => o.district_key === 'tiger:sldu:12021')?.title).toBe(
      'State Senator, District 21',
    );
    const house = known.offices
      .filter((o) => o.office_type_id === 'state-house')
      .map((o) => [o.district_key, o.title, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(house).toEqual([
      ['tiger:sldl:12001', 'State Representative, District 1', 1],
      ['tiger:sldl:12002', 'State Representative, District 2', 1],
      ['tiger:sldl:12003', 'State Representative, District 3', 1],
    ]);
    // The groups: odd Senate districts A (2024), even B (2022); every House district A.
    const groupOf = (key: string) =>
      known.officeRefs.find((r) => r.district_key === key)?.stagger_group ?? null;
    expect(
      ['tiger:sldu:12001', 'tiger:sldu:12002', 'tiger:sldu:12039', 'tiger:sldu:12040'].map(groupOf),
    ).toEqual(['A', 'B', 'A', 'B']);
    expect(groupOf('tiger:sldl:12002')).toBe('A');
  });
});
