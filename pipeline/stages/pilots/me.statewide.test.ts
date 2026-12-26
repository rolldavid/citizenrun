// Maine's statewide family (D-950, D-951): its fragment checked alone, and expanded over the saved
// state unit and stage 2's office refs with the family's rules part on Maine's legal holidays.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { meHolidays } from '@citizenrun/rules/states/me/holidays';
import { meStatewidePart } from '@citizenrun/rules/states/me/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { district, knownInput } from '../s02-known.fixtures.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'statewide');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const STATE = 'state:ME';
const STATE_DISTRICT = 'tiger:state:23';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['me_local_odd', 'me_state_general', 'me_state_primary'],
  trackSets: ['me_nonpartisan', 'me_partisan', 'me_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'ME',
  holidays: meHolidays,
  parts: [meStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'me-statewide-'));
  const templatePath = join(dir, 'me.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function governor() {
  const found = officesOf(run, STATE).filter((o) => o.title === 'Governor of Maine');
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error('no Governor');
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('ME statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'ME' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'ME',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    // One statewide entry: the Governor. The Secretary of State, the Treasurer, the Attorney
    // General and the State Auditor are chosen by the Legislature and have no entry.
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.map((entry) => [entry.key, entry.office_type])).toEqual([
      ['governor', 'governor'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(meStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(meStatewidePart.trackSets));
    for (const id of [...meStatewidePart.schedules, ...meStatewidePart.trackSets]) {
      expect(id).toMatch(/^me_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    const gov = governor();
    expect([gov.office_type_id, gov.district_key, gov.seats]).toEqual([
      'governor',
      STATE_DISTRICT,
      1,
    ]);
    // The pilot marks all quotes unverified, including both annual schedules.
    expect(gov.pay_annual_cents).toBeNull();
    // Me. Const. art. V, pt. 1, §§ 4 and 5; no common item.
    expect(gov.eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      [
        'residency',
        'a resident of Maine for 5 years, and at the time of election and during the term',
      ],
      [
        'outside_employment_ban',
        'no person holding an office or place under the United States, Maine or any other power may assume the office of Governor',
      ],
      ['other', 'a citizen of the United States for at least 15 years'],
    ]);
    // Stage 2's offices: one per SLDU and SLDL district, and the two congressional seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 151, 2, 2]);
  });

  it('changes the governor salary on the first Wednesday in January with its own evidence', () => {
    const current = 'https://legislature.maine.gov/statutes/2/title2sec1.pdf';
    const future = 'https://legislature.maine.gov/statutes/2/title2sec1.html';
    const verified = {
      grounded: true,
      checked_at: NOW.toISOString(),
      text_sha256: '0'.repeat(64),
      reason: 'grounded',
    } as const;
    for (const [today, mark, amount, source] of [
      ['2027-01-05', 'pay', 7_000_000, current],
      ['2027-01-06', 'next_pay', 12_500_000, future],
      ['2027-01-05', 'next_pay', null, undefined],
      ['2027-01-06', 'pay', null, undefined],
    ] as const) {
      const grounded = { ...run.template.grounded, ['statewide.0.' + mark]: verified };
      const { drafts } = statewideOffices({
        stateFips: '23',
        stateName: 'Maine',
        statePopulation: null,
        template: run.template.template,
        ctx: {
          out: { ...run.template, grounded },
          rules,
          state: 'ME',
          today,
          now: new Date(today),
          newestRetrievedOn: null,
          relevanceDefaults: new Map(),
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      });
      expect(drafts).toHaveLength(1);
      expect(drafts[0]?.office.pay_annual_cents).toBe(amount);
      expect(drafts[0]?.office.field_meta['pay_annual_cents']?.source_url).toBe(source);
      expect(drafts[0]?.ref.pay_annual_cents).toBeNull();
    }
  });

  it('rejects a later pay schedule belonging to another office', async () => {
    const text = fragment.text.replace(
      'https://legislature.maine.gov/statutes/2/title2sec1.html',
      'https://www.cga.ct.gov/hr/legislators/salary.asp',
    );
    const result = validateTemplateText(text, {
      state: 'ME',
      ...(await loadReferenceIds(repoRoot())),
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual(['statewide.0.next_pay']);
  });

  it('uses only the first-year legislative base, excluding the estimate and payroll options', async () => {
    const districts = units.knownRefs
      .filter((r) => r.office_type_id === 'state-house' || r.office_type_id === 'state-senate')
      .map((r) => district('ME', r.district_key, r.district_key));
    const input = await knownInput({
      state: 'ME',
      stateFips: '23',
      stateName: 'Maine',
      districts,
      template: run.template,
      rules: meRules,
    });
    const source = 'https://legislature.maine.gov/doc/12758';
    for (const [today, amount] of [
      ['2026-12-01', null],
      ['2026-12-02', 2_652_252],
      ['2027-11-30', 2_652_252],
      ['2027-12-01', null],
    ] as const) {
      const known = buildKnownBodies({ ...input, today, now: new Date(today) });
      const offices = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(offices).toHaveLength(186);
      for (const office of offices) {
        expect(office.pay_annual_cents, today).toBe(amount);
        expect(office.field_meta['pay_annual_cents']?.source_url).toBe(
          amount === null ? undefined : source,
        );
      }
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('legislative offices take their chamber eligibility', () => {
    expect(
      chamberEligibility(run.template, 'state-senate', 'state:ME|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '25'],
      [
        'residency',
        'a resident of Maine for one year, and of the district for the 3 months before the election and during the term',
      ],
      [
        'outside_employment_ban',
        'a justice or judge, the Attorney General, a district attorney, the Treasurer, the Adjutant General, a judge or register of probate, a register of deeds, a sheriff or deputy or a clerk of the judicial courts may not be a member of the Legislature',
      ],
      // Me. Const. art. IV, pt. 3, §§ 10 and 11 (the statute pass).
      [
        'outside_employment_ban',
        "may not, during the term, be appointed to a civil office of profit under Maine that needs the Legislature's approval for appointment or that was created, or whose pay was increased, during the term, except an office filled by election by the people",
      ],
      [
        'outside_employment_ban',
        'a member of Congress, or a person holding an office under the United States (post officers excepted) or an office of profit under Maine (justices of the peace, notaries public, coroners and militia officers excepted), may not have a seat in either House',
      ],
      ['other', 'a citizen of the United States for 5 years'],
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:ME|state-house')?.map((e) => e.kind),
    ).toEqual([
      'min_age',
      'residency',
      'residency',
      'outside_employment_ban',
      'outside_employment_ban',
      'outside_employment_ban',
      'other',
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 4 December 2026 to 1,095 days after it. The Governor is
    // elected every 4 years from 2022, so only the 2026 elections fall in it: the primary on 9 June
    // (the 2nd Tuesday of June), one per party the 2026 candidate's guide lists as qualified, and
    // the general on 3 November (the Tuesday following the first Monday of November). The saved
    // stage 2 refs of the chambers were built before Maine had a template, so they name no
    // schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    expect(dates(governor().slug)).toEqual([
      '2026-06-09 primary democratic',
      '2026-06-09 primary green_independent',
      '2026-06-09 primary libertarian',
      '2026-06-09 primary republican',
      '2026-11-03 general',
      '2030-06-11 primary democratic',
      '2030-06-11 primary green_independent',
      '2030-06-11 primary libertarian',
      '2030-06-11 primary republican',
      '2030-11-05 general',
    ]);
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(186);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the non-party and write-in tracks', () => {
    // 2026: the petitions reach the registrar on 25 May, Memorial Day, so on Tuesday 26 May; they
    // are filed on Monday 1 June; the 70th day before 3 November is Tuesday 25 August.
    const election = electionsOf(run, governor().slug).find((e) => e.kind === 'general');
    expect(election?.election_date).toBe('2026-11-03');
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.petition_due, t.closes_on])).toEqual([
      ['independent', '2026-05-26', '2026-06-01'],
      ['write_in', null, '2026-08-25'],
    ]);
  });

  it('a primary carries the party petition and write-in tracks', () => {
    // 2026: 15 March is a Sunday, so the primary petition is filed by Monday 16 March; the 70th
    // day before 9 June is Tuesday 31 March. The Republican primary is one of the four.
    const election = electionsOf(run, governor().slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(election?.election_date).toBe('2026-06-09');
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.petition_due, t.closes_on])).toEqual([
      ['party_primary', '2026-03-16', '2026-03-16'],
      ['write_in', null, '2026-03-31'],
    ]);
  });
});

describe('Maine statute pass, statewide', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'me');
  const CONSTITUTION = 'https://legislature.maine.gov/doc/10674';
  const STATUTES = 'https://legislature.maine.gov/statutes/';
  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder, read as the pipeline reads it.
    expect((await readTemplateFile(MERGED)).length).toBeGreaterThan(0);
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: meRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedGovernor() {
    const found = officesOf(merged, STATE).filter((o) => o.title === 'Governor of Maine');
    expect(found).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error('no Governor');
    }
    return only;
  }

  function chamber(type: 'state-senate' | 'state-house') {
    const found = merged.template.template.legislature.find((c) => c.office_type === type);
    if (found === undefined) {
      throw new Error(`no chamber ${type}`);
    }
    return found;
  }

  // Written by hand from the fragment: the veto (Me. Const. art. IV, pt. 3, § 2), the judicial
  // nominations (art. V, pt. 1, § 8; 4 M.R.S. § 157), the commissioners and boards the Governor
  // appoints (35-A § 105, 24-A § 201, 26 § 1401-A, 20-A § 401, 5 § 17102) and the Governor as the
  // executive branch's public employer (26 § 979-A(5)), ordered by power id.
  const GOVERNOR: readonly (readonly [string, number, string])[] = [
    ['bail-and-sentencing', 1, CONSTITUTION],
    ['housing-court', 1, `${STATUTES}4/title4sec157.html`],
    ['insurance-rate-review', 1, `${STATUTES}24-A/title24-Asec201.html`],
    ['labor-law-enforcement', 1, `${STATUTES}26/title26sec1401-A.html`],
    ['pension-investment', 1, `${STATUTES}5/title5sec17102.html`],
    ['public-employee-bargaining', 2, `${STATUTES}26/title26sec979-A.html`],
    ['state-education-policy', 1, `${STATUTES}20-A/title20-Asec401.html`],
    ['state-legislation', 2, CONSTITUTION],
    ['utility-rates', 1, `${STATUTES}35-A/title35-Asec105.html`],
  ];

  it('statute powers carry their quotes', () => {
    const slug = mergedGovernor().slug;
    // The expansion's rows come ordered by power id.
    const rows = merged.expand.officePowers.filter((p) => p.office_key === slug);
    expect(rows.map((p) => [p.power_id, p.relevance, p.source_url])).toEqual(GOVERNOR);
    const written = new Map(
      merged.template.template.statewide
        .find((e) => e.key === 'governor')
        ?.powers.map((p) => [p.power, p]) ?? [],
    );
    expect(written.size).toBe(GOVERNOR.length);
    for (const row of rows) {
      expect(row.quote, row.power_id).toBe(written.get(row.power_id)?.quote);
      expect(row.quote?.length ?? 0, row.power_id).toBeGreaterThan(0);
    }
    expect(rows.find((p) => p.power_id === 'state-legislation')?.quote).toBe(
      'Every bill or resolution, having the force of law, to which the concurrence of both Houses may be necessary, except on a question of adjournment, which shall have passed both Houses, shall be presented to the Governor, and if the Governor approves, the Governor shall sign it; if not, the Governor shall return it with objections to the House in which it shall have originated',
    );
    expect(rows.find((p) => p.power_id === 'utility-rates')?.quote).toBe(
      'The Governor shall appoint 3 members to the Public Utilities Commission.',
    );
  });

  it('the chambers carry the powers the constitution gives them beyond lawmaking', () => {
    // Art. IV, pt. 3, § 1 (lawmaking), and the officers the Senators and Representatives choose
    // in convention: the Secretary of State (art. V, pt. 2, § 1), the Treasurer (art. V, pt. 3,
    // § 1) and the Attorney General (art. IX, § 11). The Senate also confirms the Governor's
    // judicial nominations (art. V, pt. 1, § 8).
    const common = [
      ['state-legislation', 2],
      ['state-health-law', 2],
      ['election-administration', 1],
      ['public-fund-investment', 1],
      ['charging-decisions', 1],
    ];
    const senate = chamber('state-senate');
    const house = chamber('state-house');
    expect(senate.powers.map((p) => [p.power, p.relevance])).toEqual([
      ...common,
      ['bail-and-sentencing', 1],
    ]);
    expect(house.powers.map((p) => [p.power, p.relevance])).toEqual(common);
    for (const power of [...senate.powers, ...house.powers]) {
      expect(power.source_url, power.power).toBe(CONSTITUTION);
    }
    expect(house.powers.find((p) => p.power === 'public-fund-investment')?.quote).toBe(
      'The Treasurer shall be chosen biennially, at the first session of the Legislature, by joint ballot of the Senators, and Representatives in convention.',
    );
    expect(senate.powers.find((p) => p.power === 'bail-and-sentencing')?.citation).toBe(
      'Me. Const. art. V, pt. 1, § 8',
    );
  });

  it("legislators carry the constitution's qualifications", () => {
    const shared = [
      // Me. Const. art. IX, § 2 and art. IV, pt. 3, §§ 10 and 11.
      [
        'outside_employment_ban',
        'a justice or judge, the Attorney General, a district attorney, the Treasurer, the Adjutant General, a judge or register of probate, a register of deeds, a sheriff or deputy or a clerk of the judicial courts may not be a member of the Legislature',
      ],
      [
        'outside_employment_ban',
        "may not, during the term, be appointed to a civil office of profit under Maine that needs the Legislature's approval for appointment or that was created, or whose pay was increased, during the term, except an office filled by election by the people",
      ],
      [
        'outside_employment_ban',
        'a member of Congress, or a person holding an office under the United States (post officers excepted) or an office of profit under Maine (justices of the peace, notaries public, coroners and militia officers excepted), may not have a seat in either House',
      ],
      ['other', 'a citizen of the United States for 5 years'],
    ];
    const residence =
      'a resident of Maine for one year, and of the district for the 3 months before the election and during the term';
    expect(
      chamberEligibility(merged.template, 'state-senate', `${STATE}|state-senate`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([['min_age', '25'], ['residency', residence], ...shared]);
    // Art. IV, pt. 1, § 4: the House also requires residence in the district at nomination.
    expect(
      chamberEligibility(merged.template, 'state-house', `${STATE}|state-house`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '21'],
      ['residency', residence],
      [
        'residency',
        'a resident of the district at the time of nomination for a primary, general or special election ballot',
      ],
      ...shared,
    ]);
  });

  it('governor term start follows the constitution and legislative starts stay unset', () => {
    const governor = merged.template.template.statewide.find((e) => e.key === 'governor');
    expect(governor?.term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'wed',
      year_offset: 1,
    });
    expect(governor?.roster_url).toBe('https://www.maine.gov/governor/');
    for (const type of ['state-senate', 'state-house'] as const) {
      const start = chamber(type).term_start;
      expect(start?.value, type).toEqual({
        kind: 'on_or_after',
        month: 11,
        from_day: 30,
        weekday: 'tue',
        year_offset: 0,
      });
      expect(start ? termStartDate(start.value, 2026) : null, type).toBe('2026-12-01');
    }
  });
});
