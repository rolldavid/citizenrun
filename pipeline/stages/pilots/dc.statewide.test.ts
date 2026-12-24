// The District of Columbia's statewide family (D-950, D-951; 08 section 5.6 rule 11): its fragment
// checked alone and validated, merged with the fixture sections, and expanded over the saved state
// unit and stage 2's office refs with the family's rules part on the District's legal holidays.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. The test asserts only on this family's entries.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcRules } from '@citizenrun/rules/states/dc';
import { dcHolidays } from '@citizenrun/rules/states/dc/holidays';
import { dcStatewidePart } from '@citizenrun/rules/states/dc/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { cachedPayInForce, followsPaySchedule, payInForce } from '../../pay/appropriations.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { STATES_WITHOUT_SLDL, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'dc', 'statewide');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const STATE = 'state:DC';
const STATE_DISTRICT = 'tiger:state:11';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a county and a
 * township type, a court and the party committee) that the part does not export, answered with no
 * contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: [
    'dc_county_general',
    'dc_local_odd',
    'dc_retention',
    'dc_state_general',
    'dc_state_primary',
  ],
  trackSets: ['dc_nonpartisan', 'dc_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'DC',
  holidays: dcHolidays,
  parts: [dcStatewidePart, stubSections],
});

/**
 * The schedules the part exports for held `statewide` entries: the shadow delegation, held under
 * 08 section 5.6 rule 4 (Wikidata has no position item for it or its body); the held entries in the
 * family records name them.
 */
const HELD_SCHEDULES = ['dc_shadow', 'dc_shadow_representative'];

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'dc-statewide-'));
  const templatePath = join(dir, 'dc.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

const CHAIR = 'Chairman of the Council of the District of Columbia';
const AT_LARGE = 'At-large Member of the Council of the District of Columbia';
const ATTORNEY_GENERAL = 'Attorney General for the District of Columbia';
const MAYOR = 'Mayor of the District of Columbia';
const TRUSTEES =
  'District of Columbia Retirement Board, trustees elected by the police, fire and teachers plans';

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('DC statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'DC' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DC',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    // The District has no lower chamber in TIGER (validator rule 9): one state-senate chamber, the
    // Council's eight ward seats, whose district groups name only the wards 1 to 8 that stage 2
    // labels from the SLDU layer.
    expect(STATES_WITHOUT_SLDL).toContain('DC');
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    expect(legislature.map((chamber) => [chamber.office_type, chamber.title])).toEqual([
      ['state-senate', 'Council member, Ward {label}'],
    ]);
    const wards = legislature.flatMap((chamber) =>
      chamber.district_groups.flatMap((group) =>
        Array.isArray(group.districts) ? group.districts : [],
      ),
    );
    expect([...wards].sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    // The Chairman and the at-large members (state-senate), the Mayor (`mayor`, 08 section 5.6 rule
    // 11), the Attorney General and the Retirement Board's member-elected trustees. The at-large
    // State Board of Education member is the schools family's.
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(
      statewide.map((entry) => [entry.key, entry.office_type, entry.seats.count?.value]),
    ).toEqual([
      ['council-chair', 'state-senate', 1],
      ['council-at-large', 'state-senate', 4],
      ['dc-mayor', 'mayor', 1],
      ['attorney-general', 'attorney-general', 1],
      ['retirement-board-elected-trustees', 'pension-board', 6],
    ]);
    // The at-large seats: two each even year (D.C. Code § 1-204.01(b)(1); validator rule 4).
    const atLarge = statewide.find((entry) => entry.key === 'council-at-large');
    expect(atLarge?.stagger.map((g) => [g.group, g.seats, g.first, g.every])).toEqual([
      ['A', 2, 2024, 4],
      ['B', 2, 2026, 4],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set([...entries.map((e) => e.schedule), ...HELD_SCHEDULES])).toEqual(
      new Set(dcStatewidePart.schedules),
    );
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(dcStatewidePart.trackSets));
    for (const id of [...dcStatewidePart.schedules, ...dcStatewidePart.trackSets]) {
      expect(id).toMatch(/^dc_/);
    }
  });

  it('no Senate contest', async () => {
    const own = await ownFragment();
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const senate = {
      state: 'DC',
      templateKey: 'us-senate',
      officeTypeId: 'us-senate',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: null,
      schedule: federal.us_senate.schedule,
      trackSet: federal.us_senate.track_set,
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    for (const year of [2024, 2026, 2030]) {
      expect(rules.contests({ office: senate, year })).toEqual([]);
    }
    expect(
      rules.filingTracks({
        office: senate,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // The saved state unit: the five statewide entries, each on the District's own district.
    expect(units.jurisdictions.map((j) => [j.source_key, j.kind])).toEqual([[STATE, 'state']]);
    expect(
      officesOf(run, STATE).map((o) => [o.title, o.office_type_id, o.seats, o.district_key]),
    ).toEqual(
      [
        [AT_LARGE, 'state-senate', 4, STATE_DISTRICT],
        [ATTORNEY_GENERAL, 'attorney-general', 1, STATE_DISTRICT],
        [CHAIR, 'state-senate', 1, STATE_DISTRICT],
        [MAYOR, 'mayor', 1, STATE_DISTRICT],
        [TRUSTEES, 'pension-board', 6, STATE_DISTRICT],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    // Stage 2's refs: the Delegate on the District's congressional district and one Council
    // member per SLDU ward. Stage 2 labels a ward by its GEOID's last three digits with leading
    // zeros dropped, so tiger:sldu:11001 to 11008 are the wards 1 to 8 the district groups name.
    expect(units.knownRefs.map((ref) => [ref.office_type_id, ref.district_key])).toEqual([
      ['us-house', 'tiger:cd:1198'],
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((ward) => ['state-senate', `tiger:sldu:1100${String(ward)}`]),
    ]);
  });

  it('statewide entries create offices in state:DC', () => {
    // Two at-large seats are up at each even-year general (stagger A from 2024, B from 2026, each
    // of two seats every 4 years), so the next election elects 2 of the 4.
    expect(office(AT_LARGE).seats_up_next).toBe(2);
    expect(office(CHAIR).seats_up_next).toBe(1);
    expect(office(ATTORNEY_GENERAL).seats_up_next).toBe(1);
    expect(office(MAYOR).seats_up_next).toBe(1);
    // D.C. Code § 1-711(b): the Retirement Board runs the trustees' elections on dates it sets.
    expect(office(TRUSTEES).seats_up_next).toBeNull();
    for (const title of [AT_LARGE, CHAIR, MAYOR, ATTORNEY_GENERAL, TRUSTEES]) {
      expect(office(title).placeholder, title).toBe(false);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 January 2026 to 1,095 days after it. The regular
    // primary is the 3rd Tuesday of June in a year with no presidential election (16 June 2026)
    // and the 1st Tuesday of June in a presidential year (6 June 2028), one per party the Board
    // lists as eligible; the general is the Tuesday after the first Monday of November.
    const partisan = (year: string, primary: string, general: string) => [
      `${year}-${primary} primary d_c_statehood_green`,
      `${year}-${primary} primary democratic`,
      `${year}-${primary} primary republican`,
      `${year}-${general} general`,
    ];
    // The Chairman, the Mayor and the Attorney General are elected every 4 years from 2022 (D.C.
    // Code § 1-1001.10(a)(3)(C)): 2026 only.
    expect(dates(office(CHAIR).slug)).toEqual(partisan('2026', '06-16', '11-03'));
    expect(dates(office(MAYOR).slug)).toEqual(partisan('2026', '06-16', '11-03'));
    expect(dates(office(ATTORNEY_GENERAL).slug)).toEqual(partisan('2026', '06-16', '11-03'));
    // Two at-large seats in 2026 (group B) and two in 2028 (group A).
    expect(dates(office(AT_LARGE).slug)).toEqual([
      ...partisan('2026', '06-16', '11-03'),
      ...partisan('2028', '06-06', '11-07'),
    ]);
    expect(dates(office(TRUSTEES).slug)).toEqual([]);
    // The saved stage 2 refs were built before the District had a template, so the wards name no
    // schedule and get no election here; the Delegate gets the next federal general.
    const wards = units.knownRefs.filter((ref) => ref.office_type_id === 'state-senate');
    expect(wards.every((ref) => ref.schedule === null)).toBe(true);
    expect(wards.flatMap((ref) => dates(ref.slug))).toEqual([]);
    const delegate = units.knownRefs.find((ref) => ref.office_type_id === 'us-house');
    expect(dates(delegate?.slug ?? '')).toEqual(['2026-11-03 general']);
  });

  it('a 2026 primary carries the party petition and the general the independent petition', () => {
    // 2026 primary calendar: petitions from Friday 23 January; the first filing day, Saturday
    // 21 February, moves to Monday 23 February; filed by 5:00 p.m. on Wednesday 18 March; 2,000
    // signatures for an at-large office. 2026 general calendar: petitions from Friday 12 June,
    // filed by 5:00 p.m. on Wednesday 5 August; 3,000 signatures. The write-in papers are filed
    // after election day, so no write-in track is a deadline before the contest.
    const elections = electionsOf(run, office(AT_LARGE).slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.signatures,
        t.where_to_file,
      ]);
    expect(shape(primary?.source_key ?? '')).toEqual([
      [
        'party_primary',
        '2026-01-23',
        '2026-02-23',
        '2026-03-18',
        '17:00',
        2000,
        'District of Columbia Board of Elections',
      ],
    ]);
    expect(shape(general?.source_key ?? '')).toEqual([
      [
        'independent',
        '2026-06-12',
        null,
        '2026-08-05',
        '17:00',
        3000,
        'District of Columbia Board of Elections',
      ],
    ]);
  });
});

const CODE = 'https://code.dccouncil.gov/us/dc/council/code/sections/';
const MERGED = join(repoRoot(), 'data', 'templates', 'dc');

/** The Council's powers (D.C. Code §§ 1-204.04(a), 1-204.46(a), 47-812(a)), on each of its entries. */
const COUNCIL_POWERS = [
  ['state-legislation', 2, `${CODE}1-204.04`],
  ['state-health-law', 2, `${CODE}1-204.04`],
  ['police-jail-budget', 2, `${CODE}1-204.46`],
  ['property-tax-levy', 2, `${CODE}47-812`],
];

describe('District of Columbia statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder, validated and expanded with the registered module over this family's
    // saved state unit.
    const text = await readTemplateFile(MERGED);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'DC',
      ...reference,
      rules: dcRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: dcRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  const mergedOffice = (title: string) => {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  };

  const entry = (key: string) => {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  };

  it('statute powers carry their quotes', () => {
    const rows = (title: string) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === mergedOffice(title).slug)
        .map((p) => [p.power_id, p.relevance, p.source_url]);
    const cases: readonly (readonly [string, string, readonly (readonly unknown[])[]])[] = [
      [CHAIR, 'council-chair', COUNCIL_POWERS],
      [AT_LARGE, 'council-at-large', COUNCIL_POWERS],
      [
        MAYOR,
        'dc-mayor',
        [
          // § 1-204.04(e): the Mayor approves or disapproves each act.
          ['state-legislation', 2, `${CODE}1-204.04`],
          // § 1-204.42(a): the Mayor prepares the annual budget the Council adopts.
          ['police-jail-budget', 2, `${CODE}1-204.42`],
          // § 1-617.17(b): the Mayor is one of the managements that bargain compensation.
          ['public-employee-bargaining', 2, `${CODE}1-617.17`],
          // § 6-621.01(a): the Mayor appoints 3 of the Zoning Commission's 5 members.
          ['zoning-land-use', 1, `${CODE}6-621.01`],
        ],
      ],
      [
        ATTORNEY_GENERAL,
        'attorney-general',
        [
          // § 32-1306(a)(2)(A): the Attorney General sues for wage violations, beside the Mayor.
          ['labor-law-enforcement', 2, `${CODE}32-1306`],
          // § 23-101(a): the Attorney General prosecutes the District's own offences; the United
          // States Attorney prosecutes the rest (§ 23-101(c)).
          ['charging-decisions', 2, `${CODE}23-101`],
        ],
      ],
      [TRUSTEES, 'retirement-board-elected-trustees', [['pension-investment', 3, `${CODE}1-711`]]],
    ];
    // Stage 4 writes an office's rows in source-key order, that is by power id.
    const byPower = (list: readonly (readonly unknown[])[]) =>
      [...list].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    for (const [title, key, expected] of cases) {
      expect(byPower(rows(title)), title).toEqual(byPower(expected));
      // Each row carries its entry's quote, not a national default with none.
      const quotes = merged.expand.officePowers
        .filter((p) => p.office_key === mergedOffice(title).slug)
        .map((p) => [p.power_id, p.quote]);
      expect(byPower(quotes), title).toEqual(
        byPower(entry(key).powers.map((p) => [p.power, p.quote])),
      );
      expect(
        quotes.every(([, q]) => typeof q === 'string' && q.length > 0),
        title,
      ).toBe(true);
    }
    // The chamber's list is the Council's, so stage 2's ward offices take the same powers.
    expect(
      merged.template.template.legislature[0]?.powers.map((p) => [
        p.power,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual(COUNCIL_POWERS);
    // The quotes are the granting sentences.
    expect(entry('council-chair').powers[0]?.quote).toBe(
      'the legislative power granted to the District by this chapter is vested in and shall be exercised by the Council in accordance with this chapter.',
    );
    expect(entry('retirement-board-elected-trustees').powers[0]?.quote).toContain(
      'which shall have exclusive authority and discretion (subject to the requirements of this chapter) to manage and control the Funds',
    );
  });

  it("legislators carry the constitution's qualifications", () => {
    // § 1-204.02: a qualified elector (18 by the next general election, § 1-1001.02(2)(A)),
    // domiciled in the District and resident in the ward, 1 year's residence and domicile, no
    // felony conviction while in office, and no other paid public office.
    const ward = chamberEligibility(merged.template, 'state-senate', 'state:DC|state-senate');
    expect(ward?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '18 by the next general election (a qualified elector)'],
      [
        'residency',
        'domiciled in the District and resident in the ward, and resided and domiciled in the District for 1 year before the election',
      ],
      ['registered_voter', 'a qualified elector registered in the District'],
      [
        'outside_employment_ban',
        'a member may hold no other public office paid beyond its expenses',
      ],
      ['other', 'not convicted of a felony while holding the office'],
    ]);
    expect(ward?.find((e) => e.kind === 'other')?.source_url).toBe(`${CODE}1-204.02`);
    expect(ward?.find((e) => e.kind === 'min_age')?.source_url).toBe(`${CODE}1-1001.02`);
    // The Chairman and the at-large members are Council members under the same section.
    expect(mergedOffice(CHAIR).eligibility?.map((e) => e.kind)).toEqual([
      'min_age',
      'residency',
      'registered_voter',
      'outside_employment_ban',
      'other',
    ]);
    expect(mergedOffice(AT_LARGE).eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '18 by the next general election (a qualified elector)'],
      ['residency', 'resided and been domiciled in the District for 1 year before the election'],
      ['registered_voter', 'a qualified elector registered in the District'],
      [
        'outside_employment_ban',
        'a member may hold no other public office paid beyond its expenses',
      ],
      [
        'other',
        'no more than 3 members serving at large (the Chairman included) may be affiliated with the same party',
      ],
      ['other', 'not convicted of a felony while holding the office'],
    ]);
    // § 1-204.21(c)(1): the Mayor's own qualifications.
    expect(mergedOffice(MAYOR).eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['residency', 'resident and domiciled in the District for 1 year before the election'],
      ['registered_voter', 'a qualified elector'],
      ['outside_employment_ban', 'no other compensated employment, public office or position'],
      ['other', 'not convicted of a felony while holding the office'],
    ]);
  });

  it('terms start as the law says', () => {
    // Noon on January 2nd of the year after the election: the Council (§ 1-204.01(b)(1)), the
    // Mayor (§ 1-204.21(b)) and the Attorney General (§ 1-204.35(c)).
    const january2 = { month: 1, day: 2, nth_weekday: null, year_offset: 1 };
    const chamber = merged.template.template.legislature[0]?.term_start;
    expect(chamber?.value).toEqual(january2);
    expect(chamber?.source_url).toBe(`${CODE}1-204.01`);
    for (const [key, section] of [
      ['council-chair', '1-204.01'],
      ['council-at-large', '1-204.01'],
      ['dc-mayor', '1-204.21'],
      ['attorney-general', '1-204.35'],
    ] as const) {
      expect(entry(key).term_start?.value, key).toEqual(january2);
      expect(entry(key).term_start?.source_url, key).toBe(`${CODE}${section}`);
    }
    const rule = entry('dc-mayor').term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2026)).toBe('2027-01-02');
    // § 1-711(b)(3)(A) fixes the trustees' 4-year term but not the day it begins.
    expect(entry('retirement-board-elected-trustees').term_start).toBeNull();
  });

  it('switches Mayor, Chairman and Attorney General pay on 2027-01-02 and repairs the Chairman quote', () => {
    const chair = entry('council-chair');
    if (!chair.pay || !('quote' in chair.pay)) throw new Error('Missing council-chair pay');
    expect(chair.pay.quote).toContain('equal to $10,000 less than the annual compensation');
    expect(chair.pay.citation).toContain("$10,000 less than the Mayor's $250,000");

    for (const [key, currentCents, nextCents] of [
      ['dc-mayor', 25_000_000, 28_800_000],
      ['council-chair', 24_000_000, 27_800_000],
      ['attorney-general', 24_000_000, 27_800_000],
    ] as const) {
      const officeEntry = entry(key);
      if (!officeEntry.pay || !('amount_cents' in officeEntry.pay) || !officeEntry.next_pay) {
        throw new Error(`Missing pay schedule for ${key}`);
      }
      expect(officeEntry.pay.amount_cents).toBe(currentCents);
      expect(officeEntry.next_pay.amount_cents).toBe(nextCents);
      expect(followsPaySchedule(officeEntry.pay.source_url, officeEntry.next_pay.source_url)).toBe(
        true,
      );
      expect(payInForce(officeEntry.pay.source_url, '2027-01-01')).toBe(true);
      expect(payInForce(officeEntry.pay.source_url, '2027-01-02')).toBe(false);
      expect(payInForce(officeEntry.next_pay.source_url, '2027-01-01')).toBe(false);
      expect(payInForce(officeEntry.next_pay.source_url, '2027-01-02')).toBe(true);
      expect(payInForce(officeEntry.next_pay.source_url, '2027-03-16')).toBe(true);
      expect(payInForce(officeEntry.next_pay.source_url, '2027-03-17')).toBe(false);
      expect(cachedPayInForce(officeEntry.next_pay, '2027-01-02', nextCents)).toBe(true);
    }
  });
});
