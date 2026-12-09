// West Virginia's template, the folder data/templates/wv/ merged from its family fragments, expanded
// in process with the module composed from its family parts (PIPE-state-unit; D-950), over each
// family's own saved units. Every expected value below is written by hand from the fragments, the
// captures' listing rows, the cited sections and the published calendars.
import { join } from 'node:path';
import { wvRules } from '@citizenrun/rules/states/wv';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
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
      ['municipality', 'city', true, 3 + 1],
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
    // Municipal: a mayor and a recorder (§ 8-5-7(a)), the council's placeholder and Charleston's
    // elected municipal judge (courts family, charter § 35).
    expect(rows(capture('municipal'), CHARLESTON)).toEqual([
      ['Charleston city Council', 'city-council', 1, true],
      ['Charleston city Mayor', 'mayor', 1, false],
      ['Charleston city Municipal Judge', 'trial-judge', 1, false],
      ['Charleston city Recorder', 'city-officer', 1, false],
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
    // A municipality's election day is its own (§§ 8-5-5, 3-1-31(a)): none.
    expect(datesOf(capture('municipal'), CHARLESTON, 'Charleston city Mayor')).toEqual([]);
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
