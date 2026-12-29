// West Virginia's statewide family (D-950): its fragment checked alone, the fragment expanded over
// the saved state unit and stage 2's office refs with the family's part, and stage 2's Senate
// offices over two saved Senate districts. Stage 2 ran before the state had a template, so its refs
// carry no schedule; the test gives four of them what stage 2 gives a ref from the fragment's
// legislature and federal entries, written by hand. Every expected value below is worked by hand
// from the fragment, the saved units and the cited sections, never computed by the code under
// test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wvRules } from '@citizenrun/rules/states/wv';
import { wvHolidays } from '@citizenrun/rules/states/wv/holidays';
import { wvStatewidePart } from '@citizenrun/rules/states/wv/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'statewide');
const SENATE_DISTRICTS = join(UNITS, 'senate-districts.ndjson');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:WV';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template, answered with
 * no contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['wv_state_primary'],
  trackSets: ['wv_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'WV',
  holidays: wvHolidays,
  parts: [wvStatewidePart, stubSections],
});

/** What stage 2 gives a ref from the fragment (PIPE-known-bodies), by district, written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // One of the two senators of every district is elected at each even-year general from 2022.
  'tiger:sldu:54008': {
    schedule: 'wv_senate',
    track_set: 'wv_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  'tiger:sldl:54001': {
    schedule: 'wv_general',
    track_set: 'wv_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:5401': { schedule: 'wv_general', track_set: 'wv_partisan', partisan: true },
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;
let refs: readonly OfficeRefRow[];

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'wv-statewide-'));
  const templatePath = join(dir, 'wv.yaml');
  await writeFile(templatePath, fragment.text);
  const units = await loadPilotUnits(UNITS);
  refs = units.knownRefs.map((ref) => {
    const own = FROM_FRAGMENT[ref.district_key];
    if (own !== undefined) {
      return { ...ref, ...own };
    }
    // The U.S. Senate seat of the class elected in 2026.
    if (ref.office_type_id === 'us-senate' && ref.stagger[0]?.first === 2026) {
      return { ...ref, schedule: 'wv_general', track_set: 'wv_partisan', partisan: true };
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
  '2026-05-12 primary democratic',
  '2026-05-12 primary republican',
  '2026-11-03 general',
];
const Y2028 = [
  '2028-05-09 primary democratic',
  '2028-05-09 primary republican',
  '2028-11-07 general',
];

const EXECUTIVES = [
  ['governor', 'Governor of West Virginia'],
  ['secretary-of-state', 'West Virginia Secretary of State'],
  ['attorney-general', 'Attorney General of West Virginia'],
  ['state-treasurer', 'West Virginia State Treasurer'],
  ['statewide-executive-other', 'West Virginia State Auditor'],
  ['statewide-executive-other', 'West Virginia Commissioner of Agriculture'],
] as const;

describe('WV statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'WV' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'WV',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.statewide.map((entry) => entry.key)).toEqual([
      'governor',
      'secretary-of-state',
      'attorney-general',
      'state-treasurer',
      'state-auditor',
      'commissioner-of-agriculture',
    ]);
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it('every id the part exports is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of wvStatewidePart.schedules) {
      expect(text).toContain(`schedule: '${id}'`);
    }
    for (const id of wvStatewidePart.trackSets) {
      expect(text).toContain(`track_set: '${id}'`);
    }
    expect(text).toMatch(/seats_up: 1$/m);
  });

  it('each saved unit expands to its offices', () => {
    const state = officesOf(run, STATE).filter((o) =>
      EXECUTIVES.some(([, title]) => title === o.title),
    );
    expect(state.map((o) => [o.office_type_id, o.title, o.seats, o.district_key])).toEqual(
      EXECUTIVES.map(([type, title]) => [type, title, 1, 'tiger:state:54']).sort((a, b) =>
        String(a[1]) < String(b[1]) ? -1 : 1,
      ),
    );
    // Stage 2's refs: 17 Senate districts, 100 House districts, 2 congressional districts and the
    // two U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([17, 100, 2, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The executive officers are elected in 1968
    // and every fourth year (W. Va. Code § 3-1-16(a)): the primaries of the second Tuesday in May
    // 2028 and the general of 7 November 2028.
    for (const [, title] of EXECUTIVES) {
      const office = officesOf(run, STATE).find((o) => o.title === title);
      expect(dates(office?.slug ?? ''), title).toEqual(Y2028);
    }
    // Every House district, Senate district and congressional district is elected every even
    // year: one of a Senate district's two seats at each even-year general (W. Va. Code
    // § 1-2-1(d)).
    expect(dates(refOf((r) => r.district_key === 'tiger:sldu:54008').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:sldl:54001').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(dates(refOf((r) => r.district_key === 'tiger:cd:5401').slug)).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    // The seat elected in 2026 also shows its next regular general, 2 November 2032 (D-940).
    expect(
      dates(refOf((r) => r.office_type_id === 'us-senate' && r.stagger[0]?.first === 2026).slug),
    ).toEqual([
      ...Y2026,
      '2032-05-11 primary democratic',
      '2032-05-11 primary republican',
      '2032-11-02 general',
    ]);
  });

  it('the 2026 papers of a member of the House of Delegates', () => {
    // The 2026 calendar: the certificate of announcement from 12 January to 11:59 p.m. on
    // 31 January, a fee of one-half percent of the salary; the nomination certificates of no
    // party by 3 August (1 August is a Saturday); the write-in certificate by 15 September.
    const delegate = refOf((r) => r.district_key === 'tiger:sldl:54001');
    const elections = electionsOf(run, delegate.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const shape = (key: string | undefined) =>
      tracksOf(run, key ?? '').map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-01-12', '2026-01-31', '23:59'],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-08-03', null],
      ['write_in', null, '2026-09-15', null],
    ]);
  });

  it('a Senate district has two seats and one up', async () => {
    const text = await readFile(SENATE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect(districts.map((d) => d.source_key)).toEqual(['tiger:sldu:54008', 'tiger:sldu:54017']);
    const known = buildKnownBodies(
      await knownInput({
        state: 'WV',
        stateFips: '54',
        stateName: 'West Virginia',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    // One of the two seats is up at the 2026 general (08 section 5.6 rule 7(b); PIPE-known-bodies
    // step 3).
    const senate = known.offices.filter((o) => o.office_type_id === 'state-senate');
    expect(senate.map((o) => [o.district_key, o.title, o.seats, o.seats_up_next]).sort()).toEqual([
      ['tiger:sldu:54008', 'State Senator, District 8', 2, 1],
      ['tiger:sldu:54017', 'State Senator, District 17', 2, 1],
    ]);
    // The ref carries the group's one seat up every second year (PIPE-known-bodies step 3).
    const senateRefs = known.officeRefs.filter((r) => r.office_type_id === 'state-senate');
    expect(senateRefs.map((r) => [r.district_key, r.seats, r.stagger, r.schedule]).sort()).toEqual([
      ['tiger:sldu:54008', 2, [{ group: 'A', seats: 1, every: 2, first: 2022 }], 'wv_senate'],
      ['tiger:sldu:54017', 2, [{ group: 'A', seats: 1, every: 2, first: 2022 }], 'wv_senate'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/wv, expanded with the
// registered module over this family's saved state unit. Every expected value is written by hand
// from the fragment's entries and the sections they quote.
describe('West Virginia statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'wv');
  const CON = 'https://www.wvlegislature.gov/WVCODE/WV_CON.cfm';
  const CODE = 'https://code.wvlegislature.gov/';
  const IMB = `${CODE}12-6-3/`;
  const BTI = `${CODE}12-6C-4/`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: wvRules,
      units: await loadPilotUnits(UNITS),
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
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return office.slug;
  }

  function powerRows(title: string): (readonly [string, number, string | null, string | null])[] {
    const slug = slugOf(title);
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
    expect(text).toContain('W. Va. Code § 12-6C-4(c)');
  });

  it('statute powers carry their quotes', () => {
    // The veto (Const. art. VII, § 14), the seats on the Investment Management Board
    // (§ 12-6-3(b)(3)) and the Board of Treasury Investments (§ 12-6C-4(c)), and the appointment
    // of the Public Service Commission (§ 24-1-3(b)), the Insurance Commissioner (§ 33-2-1), the
    // Commissioner of Labor (§ 21-1-2) and the Board of Education (Const. art. XII, § 2).
    expect(powerRows('Governor of West Virginia').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['insurance-rate-review', 1, `${CODE}33-2-1/`],
      ['labor-law-enforcement', 1, `${CODE}21-1-2/`],
      ['pension-investment', 2, IMB],
      ['public-fund-investment', 2, BTI],
      ['state-education-policy', 1, CON],
      ['state-legislation', 2, CON],
      ['utility-rates', 1, `${CODE}24-1-3/`],
    ]);
    // The chief election official, whose rules share the field with the State Election
    // Commission's (§ 3-1A-6(a)).
    expect(powerRows('West Virginia Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 3, `${CODE}3-1A-6/`],
      ['election-rules-enforcement', 2, `${CODE}3-1A-6/`],
    ]);
    // The Treasurer alone designates the depositories of state money (§ 12-1-2(a)).
    expect(powerRows('West Virginia State Treasurer').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, IMB],
      ['public-fund-investment', 3, `${CODE}12-1-2/`],
    ]);
    expect(powerRows('West Virginia State Auditor').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, IMB],
      ['public-fund-investment', 2, BTI],
    ]);
    // The Commissioner chairs the State Conservation Committee (§ 19-21A-4(a)(2)(D)).
    expect(
      powerRows('West Virginia Commissioner of Agriculture').map((r) => [r[0], r[1], r[2]]),
    ).toEqual([['soil-water-conservation', 2, `${CODE}19-21A-4/`]]);
    // Each row carries its entry's quote and source.
    for (const [title, key] of [
      ['Governor of West Virginia', 'governor'],
      ['West Virginia Secretary of State', 'secretary-of-state'],
      ['West Virginia State Treasurer', 'state-treasurer'],
      ['West Virginia State Auditor', 'state-auditor'],
      ['West Virginia Commissioner of Agriculture', 'commissioner-of-agriculture'],
    ] as const) {
      expect(powerRows(title), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRows('West Virginia Secretary of State').find(
        (r) => r[0] === 'election-administration',
      )?.[3],
    ).toBe('The Secretary of State shall be the chief election official of the state.');
  });

  it('defaults are replaced only where the statute speaks', () => {
    // W. Va. Code § 5-3-2 empowers the Attorney General to provide special prosecuting attorneys
    // for state correctional institution criminal prosecutions when requested.
    expect(entry('attorney-general').powers.map((p) => [p.power, p.relevance, p.citation])).toEqual(
      [['charging-decisions', 1, 'W. Va. Code § 5-3-2']],
    );
    const ag = slugOf('Attorney General of West Virginia');
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === ag)
        .map((p) => [p.power_id, p.relevance, p.quote !== null, p.source_url]),
    ).toEqual([['charging-decisions', 1, true, 'https://code.wvlegislature.gov/5-3-2/']]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Const. art. IV, § 4 (age, five years a citizen of the state, a citizen entitled to vote),
    // art. VI, § 12 (a year in the district), § 13 (no other lucrative office) and § 14 (the
    // bribery and public-money bars). The House's age is the Secretary of State's guide's.
    const shared = [
      ['registered_voter', 'a citizen entitled to vote'],
      [
        'outside_employment_ban',
        'may hold no other lucrative office or employment under the state or the United States, and may not be a member of Congress, a sheriff, a constable or a clerk of a court of record',
      ],
      ['other', 'not convicted of bribery, perjury or another infamous crime'],
      [
        'other',
        'has accounted for and paid over any public money collected or entrusted to the person',
      ],
      ['other', 'a citizen entitled to vote'],
    ];
    const district = [
      'residency',
      'resident of the district or county for the year before the election',
    ];
    const kinds = (type: string) =>
      chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [e.kind, e.value]);
    expect(kinds('state-senate')).toEqual([
      ['min_age', '25'],
      ['residency', 'citizen of West Virginia for the five years before the election'],
      district,
      ...shared,
    ]);
    expect(kinds('state-house')).toEqual([['min_age', '18'], district, ...shared]);
  });

  it('terms start as the law says', () => {
    // Const. art. IV, § 7: members of the Legislature on the first day of December after their
    // election. The 2026 winners take their seats on 1 December 2026.
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      expect(rule?.value, chamber.office_type).toEqual({
        month: 12,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect(rule?.citation, chamber.office_type).toBe('W. Va. Const. art. IV, § 7');
      expect(rule === null ? null : termStartDate(rule.value, 2026), chamber.office_type).toBe(
        '2026-12-01',
      );
    }
    // Art. VII, § 1 starts the executives' terms on "the first Monday after the second Wednesday
    // of January", which is the second or the third Monday as the year falls; a term-start rule
    // holds a fixed day or one nth weekday, so no executive entry has one.
    expect(
      [
        'governor',
        'secretary-of-state',
        'attorney-general',
        'state-treasurer',
        'state-auditor',
        'commissioner-of-agriculture',
      ].map((key) => entry(key).term_start),
    ).toEqual([null, null, null, null, null, null]);
  });
});
