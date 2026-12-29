// West Virginia's template, the folder data/templates/wv/ merged from its family fragments, expanded
// in process with the module composed from its family parts (PIPE-state-unit; D-950), over each
// family's own saved units. Every expected value below is written by hand from the fragments, the
// captures' listing rows, the cited sections and the published calendars.
import { join } from 'node:path';
import { wvRules } from '@citizenrun/rules/states/wv';
import { beforeAll, describe, expect, it } from 'vitest';
import { readStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayRow } from '../../pay/schema.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { officePay } from '../expand/pay.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

// The window runs from 400 days before 15 January 2026 (11 December 2024) to 1,095 days after it
// (14 January 2029).
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wv');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts/c',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:WV';
const WIRT_COUNTY = 'census:205630';
const JEFFERSON_COUNTY = 'census:176936';
const CHARLESTON = 'census:176983';
const KANAWHA_SCHOOLS = 'census:203861';
const MONONGAHELA_CONSERVATION = 'census:193023';
const MARSHALL_SEWERAGE = 'census:207385';
const KANAWHA_DEMOCRATIC = 'party:WV:54039:democratic';

type Row = [string, string, number, boolean];
type ElectionRow = [string, string, string | null];

/**
 * What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand: stage
 * 2 ran before the state had a template, so its refs carry no schedule.
 */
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
};

const runs = new Map<Capture, PilotRun>();
let statewideRefs: readonly OfficeRefRow[] = [];

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

function both(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// The primaries on the second Tuesday in May (W. Va. Code § 3-5-1) and the general on the Tuesday
// after the first Monday in November (Const. art. IV, § 7).
const PARTISAN_2026 = both('2026-05-12', '2026-11-03');
const PARTISAN_2028 = both('2028-05-09', '2028-11-07');

beforeAll(async () => {
  for (const name of CAPTURES) {
    const saved = await loadPilotUnits(join(FIXTURE, name));
    const units: PilotUnits =
      name === 'statewide'
        ? {
            ...saved,
            knownRefs: saved.knownRefs.map((ref) => ({
              ...ref,
              ...(FROM_FRAGMENT[ref.district_key] ?? {}),
            })),
          }
        : saved;
    if (name === 'statewide') {
      statewideRefs = units.knownRefs;
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: wvRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('West Virginia, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'WV',
      officeTypeIds,
      powerIds,
      rules: wvRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'WV',
      'West Virginia',
      'wv',
    ]);
    // The six executive officers (Const. art. VII, § 1), the two appellate courts, 30 circuits and
    // 27 family court circuits (§§ 51-2-1(b), 51-2A-3(b)).
    expect(template.statewide).toHaveLength(6 + 2 + 30 + 27);
    expect(template.legislature.map((c) => [c.office_type, c.schedule])).toEqual([
      ['state-senate', 'wv_senate'],
      ['state-house', 'wv_general'],
    ]);
    // The county type: the commission's three entries, six officers and 55 magistrate entries.
    expect(
      template.government_types.map((t) => [t.key, t.kind, t.elected.value, t.offices.length]),
    ).toEqual([
      ['county', 'county', true, 9 + 55],
      ['municipality', 'city', true, 7 + 1],
      ['school-district', 'school_district', true, 1],
    ]);
    expect(template.special_districts).toHaveLength(23);
    expect(template.party_committee.offices.map((o) => o.key)).toEqual([
      'county-executive-committee-member',
      'state-executive-committee-member',
    ]);
  });

  it('the merged template expands each family unit', () => {
    // Counties: the commission and six officers (counties family) and the county's magistrates
    // (courts family, § 50-1-2(c)(53): Wirt has two).
    expect(rows(capture('counties'), WIRT_COUNTY)).toEqual([
      ['Wirt County Assessor', 'county-assessor', 1, false],
      ['Wirt County Circuit Clerk', 'county-row-other', 1, false],
      ['Wirt County Clerk', 'county-clerk', 1, false],
      ['Wirt County Commission', 'county-commission', 3, false],
      ['Wirt County Magistrate', 'trial-judge', 2, false],
      ['Wirt County Prosecuting Attorney', 'district-attorney', 1, false],
      ['Wirt County Sheriff', 'sheriff', 1, false],
      ['Wirt County Surveyor', 'county-row-other', 1, false],
    ]);
    // Jefferson's five commissioners on their own entry.
    expect(
      officeByTitle(capture('counties'), JEFFERSON_COUNTY, 'Jefferson County Commission').seats,
    ).toBe(5);
    // Municipal: Charleston's charter (§ 35) elects a mayor, treasurer, municipal judge (courts
    // family), 6 council members at-large, and 20 ward council members (29 seats total).
    const charlestonRows = rows(capture('municipal'), CHARLESTON);
    expect(charlestonRows).toHaveLength(24);
    expect(charlestonRows.reduce((sum, row) => sum + row[2], 0)).toBe(29);
    expect(charlestonRows).toContainEqual(['Charleston city Mayor', 'mayor', 1, false]);
    expect(charlestonRows).toContainEqual(['Charleston city Treasurer', 'city-officer', 1, false]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Municipal Judge',
      'trial-judge',
      1,
      false,
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Council At-Large',
      'city-council',
      6,
      false,
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Council, Ward 1',
      'city-council',
      1,
      false,
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Council, Ward 20',
      'city-council',
      1,
      false,
    ]);
    // Schools: five members at large (§ 18-5-1).
    expect(rows(capture('schools'), KANAWHA_SCHOOLS)).toEqual([
      ['Kanawha County School District Board of Education', 'school-board', 5, false],
    ]);
    // Special districts: two supervisors per county of the conservation district (§ 19-21A-6(a)),
    // and a district no block classifies gets the placeholder of PIPE-expand step 3.
    expect(rows(capture('special-districts/c'), MONONGAHELA_CONSERVATION)).toEqual(
      ['Marion', 'Monongalia', 'Preston'].map((county): Row => [
        `Monongahela Conservation District Supervisors, ${county} County`,
        'soil-water-conservation-board',
        2,
        false,
      ]),
    );
    const sewerage = rows(capture('special-districts/c'), MARSHALL_SEWERAGE);
    expect(sewerage.map(([, type, seats, placeholder]) => [type, seats, placeholder])).toEqual([
      ['special-district-other', 1, true],
    ]);
    // Courts: the Eighth circuit (Kanawha, eight judges) on its county union, and Kanawha's
    // thirteen magistrates.
    const eighth = officeByTitle(
      capture('courts'),
      STATE,
      'Judge of the Circuit Court, Eighth Judicial Circuit',
    );
    expect([eighth.office_type_id, eighth.seats, eighth.district_key]).toEqual([
      'trial-judge',
      8,
      'county_union:WV:court-circuit-8',
    ]);
    expect(rows(capture('courts'), 'census:176937')).toContainEqual([
      'Kanawha County Magistrate',
      'trial-judge',
      13,
      false,
    ]);
    // Party: each county party's two committee offices, chosen on the primary ballot.
    expect(
      officesOf(capture('party'), KANAWHA_DEMOCRATIC).map((o) => [
        o.title,
        o.seats,
        o.party_selection,
      ]),
    ).toEqual([
      ['Kanawha County Democratic Party Executive Committee Member', 1, 'primary_ballot'],
      ['Kanawha County Democratic Party State Executive Committee Member', 1, 'primary_ballot'],
    ]);
    // Statewide: the six executive officers on the state's district.
    expect(
      officesOf(capture('statewide'), STATE)
        .filter(
          (o) => o.office_type_id !== 'state-appellate-judge' && o.office_type_id !== 'trial-judge',
        )
        .map((o) => o.title)
        .sort(),
    ).toEqual([
      'Attorney General of West Virginia',
      'Governor of West Virginia',
      'West Virginia Commissioner of Agriculture',
      'West Virginia Secretary of State',
      'West Virginia State Auditor',
      'West Virginia State Treasurer',
    ]);
  });

  it('elections follow the schedules', () => {
    // County officers: one commissioner every even year (art. IX, § 10; § 3-1-17(b)); the sheriff
    // from 1992 and every fourth year (2028); the magistrates from 2016 and every fourth year, on
    // the primary day on a nonpartisan ballot (§ 3-1-17(a), (c)).
    const counties = capture('counties');
    expect(datesOf(counties, WIRT_COUNTY, 'Wirt County Commission')).toEqual([
      ...PARTISAN_2026,
      ...PARTISAN_2028,
    ]);
    expect(datesOf(counties, WIRT_COUNTY, 'Wirt County Sheriff')).toEqual(PARTISAN_2028);
    expect(datesOf(counties, WIRT_COUNTY, 'Wirt County Magistrate')).toEqual([
      ['2028-05-09', 'general', null],
    ]);
    // Charleston's charter (§ 35) holds quadrennial elections with the November general election.
    expect(datesOf(capture('municipal'), CHARLESTON, 'Charleston city Mayor')).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    // A board of education elected in turn with no cited split: elected at each regular primary
    // (W. Va. Code 18-5-1b), its seats up not known (D-993 item 1).
    expect(
      datesOf(
        capture('schools'),
        KANAWHA_SCHOOLS,
        'Kanawha County School District Board of Education',
      ),
    ).toEqual([
      ['2026-05-12', 'general', null],
      ['2028-05-09', 'general', null],
    ]);
    // A county's supervisors: one at each primary day (groups 2024 and 2026, every four years).
    expect(
      datesOf(
        capture('special-districts/c'),
        MONONGAHELA_CONSERVATION,
        'Monongahela Conservation District Supervisors, Monongalia County',
      ),
    ).toEqual([
      ['2026-05-12', 'general', null],
      ['2028-05-09', 'general', null],
    ]);
    // The committees every fourth year from 2010 (§ 3-1-9): the 2026 primary of each party.
    expect(
      datesOf(
        capture('party'),
        KANAWHA_DEMOCRATIC,
        'Kanawha County Democratic Party Executive Committee Member',
      ),
    ).toEqual([['2026-05-12', 'primary', 'democratic']]);
    // The executive officers in 1968 and every fourth year (§ 3-1-16(a)); a Senate district elects
    // one of its two seats every even year (§ 1-2-1(d)).
    const statewide = capture('statewide');
    expect(datesOf(statewide, STATE, 'Governor of West Virginia')).toEqual(PARTISAN_2028);
    const senator = statewideRefs.find((r) => r.district_key === 'tiger:sldu:54008');
    expect(
      electionsOf(statewide, senator?.slug ?? '').map((e): ElectionRow => [
        e.election_date,
        e.kind,
        e.party,
      ]),
    ).toEqual([...PARTISAN_2026, ...PARTISAN_2028]);
  });

  it('the 2026 papers of a county commissioner', () => {
    // § 3-5-7(c): the second Monday to the last Saturday in January, before midnight; § 3-5-24(a):
    // the certificate of no party by 1 August, a Saturday in 2026, moved to Monday 3 August
    // (§ 2-2-1(e)); § 3-6-4a(c)(1): the write-in certificate 49 days before the general.
    const counties = capture('counties');
    const office = officeByTitle(counties, WIRT_COUNTY, 'Wirt County Commission');
    const elections = electionsOf(counties, office.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-05-12',
    );
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    const shape = (key: string | undefined) =>
      tracksOf(counties, key ?? '').map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(primary?.source_key)).toEqual([
      ['party_primary', '2026-01-12', '2026-01-31', '23:59'],
    ]);
    expect(shape(general?.source_key)).toEqual([
      ['independent', null, '2026-08-03', null],
      ['write_in', null, '2026-09-15', null],
    ]);
  });
});

describe('West Virginia statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections of the West Virginia Code and Constitution.
  const CODE = 'https://code.wvlegislature.gov/';
  const CON = 'https://www.wvlegislature.gov/WVCODE/WV_CON.cfm';

  type PowerRow = [string, number, string | null];

  function powers(run: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  const ids = (found: ReturnType<typeof powers>): PowerRow[] =>
    found.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]);

  function entry(run: PilotRun, key: string) {
    const { template } = run.template;
    const found = [
      ...template.government_types.flatMap((t) => t.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
      ...template.party_committee.offices,
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function startIn(run: PilotRun, key: string, electionYear: number): string | null {
    const start = entry(run, key).term_start;
    return start === null ? null : termStartDate(start.value, electionYear);
  }

  it('statewide: the chief election official, and members seated on 1 December', () => {
    const r = capture('statewide');
    // W. Va. Code § 3-1A-6(a): the Secretary of State is the chief election official.
    expect(ids(powers(r, STATE, 'West Virginia Secretary of State'))).toEqual([
      ['election-administration', 3, `${CODE}3-1A-6/`],
      ['election-rules-enforcement', 2, `${CODE}3-1A-6/`],
    ]);
    // Const. art. IV, § 7: members of the Legislature from 1 December after their election.
    for (const chamber of r.template.template.legislature) {
      const rule = chamber.term_start;
      expect(rule === null ? null : termStartDate(rule.value, 2026), chamber.office_type).toBe(
        '2026-12-01',
      );
    }
    // Const. art. IV, § 4 and art. VI, § 14, added to each chamber's qualifications.
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(r.template, chamber, `${STATE}|${chamber}`)
          ?.filter((e) => e.kind === 'registered_voter' || e.kind === 'other')
          .map((e) => [e.kind, e.source_url]),
        chamber,
      ).toEqual([
        ['registered_voter', CON],
        ['other', CON],
        ['other', CON],
        ['other', CON],
      ]);
    }
  });

  it('counties: the sheriff keeps the jail; officers take office on 1 January', () => {
    const r = capture('counties');
    // W. Va. Code §§ 7-8-2 and 7-7-7.
    expect(ids(powers(r, WIRT_COUNTY, 'Wirt County Sheriff'))).toEqual([
      ['jail-and-patrol', 3, `${CODE}7-8-2/`],
      ['public-employee-bargaining', 2, `${CODE}7-7-7/`],
    ]);
    // § 6-5-1: "on January 1, next after their election": elected 3 November 2026, in office
    // from 1 January 2027.
    expect(startIn(r, 'sheriff', 2026)).toBe('2027-01-01');
    expect(startIn(r, 'county-commission', 2026)).toBe('2027-01-01');
  });

  it("municipal: the mayor's quoted powers replace the type's defaults", () => {
    const r = capture('municipal');
    // §§ 8A-7-1, 8-12-13, 11-8-6d, 8-5-12, 24-2-4b, 8-12-5, 8-10-1, 8-11-1 and 8-5-17; the mayor
    // sits on the governing body (§ 8-5-7(a)).
    expect(ids(powers(r, CHARLESTON, 'Charleston city Mayor'))).toEqual([
      ['bail-and-sentencing', 2, `${CODE}8-11-1/`],
      ['building-energy-codes', 2, `${CODE}8-12-13/`],
      ['election-administration', 2, `${CODE}8-5-17/`],
      ['local-transport-funding', 2, `${CODE}8-12-5/`],
      ['police-jail-budget', 2, `${CODE}8-10-1/`],
      ['property-tax-levy', 2, `${CODE}11-8-6d/`],
      ['public-employee-bargaining', 3, `${CODE}8-5-12/`],
      ['public-health-programs', 2, `${CODE}8-12-5/`],
      ['public-hospital-governance', 2, `${CODE}8-12-5/`],
      ['water-supply-rates', 2, `${CODE}24-2-4b/`],
      ['zoning-land-use', 3, `${CODE}8A-7-1/`],
    ]);
    // The municipality fixes its own election day, so no term start is written (§ 8-5-9).
    expect(entry(r, 'municipal-mayor').term_start).toBeNull();
  });

  it('schools: county boards may lower the meeting rate, with a separate statutory ceiling', async () => {
    const r = capture('schools');
    const title = 'Kanawha County School District Board of Education';
    // §§ 18-5-13(a), 11-8-16 and 18A-4-5a(a).
    expect(ids(powers(r, KANAWHA_SCHOOLS, title))).toEqual([
      ['property-tax-levy', 2, `${CODE}11-8-16/`],
      ['public-employee-bargaining', 2, `${CODE}18A-4-5a/`],
      ['school-governance', 3, `${CODE}18-5-13/`],
    ]);
    // § 18-5-1b: from 1 July after the May primary.
    expect(startIn(r, 'board-of-education', 2026)).toBe('2026-07-01');
    const board = officeByTitle(r, KANAWHA_SCHOOLS, title);
    expect([board.pay_kind, board.pay_amount_cents, board.pay_period, board.pay_max_cents]).toEqual(
      [null, null, null, null],
    );
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const file = await readStatutePayFile(
      join(repoRoot(), 'data', 'pay', 'statutes', 'wv.yaml'),
      officeTypeIds,
    );
    const joined = (key: string, checked: boolean) => {
      const statute: StatutePayRow[] = file.entries.map((row) => ({
        ...row,
        state: 'WV',
        grounded: checked
          ? {
              pay_max: {
                grounded: true,
                checked_at: NOW.toISOString(),
                reason: 'grounded' as const,
              },
            }
          : {},
      }));
      return officePay({
        office: {
          source_key: board.source_key,
          template_key: key,
          jurisdiction_key: KANAWHA_SCHOOLS,
          jurisdiction_kind: 'school_district',
          special_district_function: null,
          unit_name: 'Kanawha County School District',
          population: null,
          office_type_id: board.office_type_id,
          title,
          placeholder: board.placeholder,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: NOW,
      });
    };
    const result = joined('board-of-education', true);
    expect(result.columns).toMatchObject({
      pay_max_cents: 26_000,
      pay_max_period: 'meeting',
      pay_max_annual_cents: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_kind: null,
    });
    expect(result.meta['pay_max_cents']).toMatchObject({
      source_url: CODE + '18-5-4/',
      quote: expect.stringContaining('unless the Board votes to approve a lower rate'),
    });
    expect(result.years).toEqual([]);
    expect(joined('board-of-education', false).columns.pay_max_cents).toBeNull();
    expect(joined('vocational-center', true).columns.pay_max_cents).toBeNull();
  });

  it("special districts: the supervisors' powers, July term and $150 a day cap", async () => {
    const r = capture('special-districts/c');
    const title = 'Monongahela Conservation District Supervisors, Monongalia County';
    // §§ 19-21A-8 and 19-21A-7(d).
    expect(ids(powers(r, MONONGAHELA_CONSERVATION, title))).toEqual([
      ['public-employee-bargaining', 2, `${CODE}19-21A-7/`],
      ['soil-water-conservation', 3, `${CODE}19-21A-8/`],
    ]);
    // § 19-21A-6(b): from 1 July after the primary at which they were elected.
    expect(startIn(r, 'monongahela-conservation-monongalia-supervisors', 2026)).toBe('2026-07-01');
    // § 19-21A-7(c): the statute pay file's per diem maximum, joined as stage 4 joins it; the
    // template gives no pay, so the office has the cap and no pay.
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const file = await readStatutePayFile(
      join(repoRoot(), 'data', 'pay', 'statutes', 'wv.yaml'),
      officeTypeIds,
    );
    expect(
      file.entries.map((e) => [e.key, e.pay, e.pay_max?.amount_cents, e.pay_max?.period]),
    ).toEqual([
      ['wv-conservation-supervisors', null, 15000, 'day'],
      ['wv-school-board-meeting-limit', null, 26000, 'meeting'],
      ['wv-county-officers-full-time-class-1-5', null, undefined, undefined],
      ['wv-county-officers-full-time-class-6-9', null, undefined, undefined],
    ]);
    const statute: StatutePayRow[] = file.entries.map((row) => ({
      ...row,
      state: 'WV',
      grounded: {
        pay_max: { grounded: true, checked_at: NOW.toISOString(), reason: 'grounded' as const },
      },
    }));
    const supervisors = officeByTitle(r, MONONGAHELA_CONSERVATION, title);
    const joined = (fn: string) => {
      const pay = officePay({
        office: {
          source_key: supervisors.source_key,
          jurisdiction_key: MONONGAHELA_CONSERVATION,
          jurisdiction_kind: 'special_district',
          special_district_function: fn,
          unit_name: 'Monongahela Conservation District',
          population: null,
          office_type_id: supervisors.office_type_id,
          title,
          placeholder: supervisors.placeholder,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: NOW,
      });
      return [
        pay.columns.pay_kind,
        pay.columns.pay_max_cents,
        pay.columns.pay_max_period,
        pay.meta['pay_max_cents']?.source_url ?? null,
      ];
    };
    expect(joined('88 - SOIL AND WATER CONSERVATION')).toEqual([
      null,
      15000,
      'day',
      `${CODE}19-21A-7/`,
    ]);
    // A district of another function takes no maximum.
    expect(joined('80 - SEWERAGE')).toEqual([null, null, null, null]);
  });

  it("courts: a circuit's felony jurisdiction, magistrates seated on 1 January", () => {
    const r = capture('courts');
    // §§ 51-2-2 and 55-3A-1(a).
    expect(ids(powers(r, STATE, 'Judge of the Circuit Court, Eighth Judicial Circuit'))).toEqual([
      ['bail-and-sentencing', 3, `${CODE}51-2-2/`],
      ['housing-court', 2, `${CODE}55-3A-1/`],
    ]);
    // §§ 50-2-3 and 50-2-1.
    expect(ids(powers(r, 'census:176937', 'Kanawha County Magistrate'))).toEqual([
      ['bail-and-sentencing', 3, `${CODE}50-2-3/`],
      ['housing-court', 2, `${CODE}50-2-1/`],
    ]);
    // § 50-1-1: "January 1, of the year following the year of election": the 2028 magistrates
    // take office on 1 January 2029.
    expect(startIn(r, 'magistrate-kanawha', 2028)).toBe('2029-01-01');
    // Family court judges carry civil-contempt incarceration alternatives (§ 51-2A-9(c),
    // relevance 2) and domestic-violence protective orders granting possession of the residence
    // (§ 48-27-503(1) via § 51-2A-2(a)(12), relevance 1).
    const family = powers(r, STATE, 'Family Court Judge, Eleventh Family Court Circuit');
    expect(family.map((p) => [p.power_id, p.relevance, p.quote])).toEqual([
      [
        'bail-and-sentencing',
        2,
        'Upon a finding that a person is in civil contempt, the court, when otherwise appropriate and in its discretion, and as an alternative to incarceration, may place the person on work release, in a weekend jail program, in an existing community service program, in an existing day-reporting center program, in any other existing community corrections program or on home confinement until the person has purged himself or herself of the contempt.',
      ],
      [
        'housing-court',
        1,
        'The terms of a protective order may include: (1) Granting possession to the petitioner of the residence or household jointly resided in at the time the abuse occurred;',
      ],
    ]);
  });

  it("party: committee members' qualifications and their 1 July term", () => {
    const r = capture('party');
    // § 3-1-9(f): terms begin on 1 July after the primary; § 3-5-7(d)(4) and (6): the
    // certificate's voter and party qualifications.
    for (const key of ['county-executive-committee-member', 'state-executive-committee-member']) {
      expect(startIn(r, key, 2026), key).toBe('2026-07-01');
      expect(
        entry(r, key).eligibility.map((e) => [e.kind, e.source_url]),
        key,
      ).toEqual([
        ['residency', `${CODE}3-1-9/`],
        ['other', `${CODE}3-1-9/`],
        ['registered_voter', `${CODE}3-5-7/`],
        ['party_member', `${CODE}3-5-7/`],
      ]);
    }
  });
});
