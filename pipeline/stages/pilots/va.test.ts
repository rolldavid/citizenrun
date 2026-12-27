// Virginia's template expanded in process over Henrico County and the City of Richmond, with the
// state's own rules module (PIPE-state-unit item 1, PIPE-expand, PIPE-deadlines). The expected
// values are written by hand from the template, the capture's listing rows and the published
// fixtures of the rules package.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vaRules } from '@citizenrun/rules/states/va';
import { parse } from 'yaml';
import { beforeAll, describe, expect, it } from 'vitest';
import { validateTemplateText } from '../../templates/validate.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { officeContests } from '../shared/contests.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { district, knownInput } from '../s02-known.fixtures.ts';
import type { BOffice } from '@citizenrun/shared';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE_PATH = join(repoRoot(), 'data', 'templates', 'va.yaml');
const FIXTURE_DIR = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'va');

const HENRICO = 'census:202737';
const RICHMOND = 'census:194178';

/**
 * The capture's stage 2 refs were written before Virginia had a template, so their schedule, track
 * set and partisan flag are null. Stage 2 copies them from the template's legislature and federal
 * entries (PIPE-known-bodies); the test does the same before the run.
 */
function withTemplateEntries(
  refs: readonly OfficeRefRow[],
  template: StateTemplate,
): OfficeRefRow[] {
  const entryOf = (typeId: string) => {
    if (typeId === 'us-house') return template.federal.us_house;
    if (typeId === 'us-senate') return template.federal.us_senate;
    return template.legislature.find((entry) => entry.office_type === typeId) ?? null;
  };
  return refs.map((ref) => {
    const entry = entryOf(ref.office_type_id);
    if (entry === null) return ref;
    return {
      ...ref,
      schedule: entry.schedule,
      track_set: entry.track_set,
      partisan: entry.partisan?.value ?? null,
    };
  });
}

let run: PilotRun;
let units: PilotUnits;
let templateText: string;

beforeAll(async () => {
  templateText = await readFile(TEMPLATE_PATH, 'utf8');
  const template = parse(templateText) as StateTemplate;
  const captured = await loadPilotUnits(FIXTURE_DIR);
  units = { ...captured, knownRefs: withTemplateEntries(captured.knownRefs, template) };
  run = await runPilotExpansion({
    templatePath: TEMPLATE_PATH,
    rules: vaRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

const officeLines = (jurisdictionKey: string) =>
  officesOf(run, jurisdictionKey)
    .map((o) => [o.office_type_id, o.title, o.placeholder])
    .sort(byTitle);

const electionLines = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function slugOf(jurisdictionKey: string, officeTypeId: string): string {
  const office = officesOf(run, jurisdictionKey).find((o) => o.office_type_id === officeTypeId);
  if (office === undefined) throw new Error(`no ${officeTypeId} office in ${jurisdictionKey}`);
  return office.slug;
}

function knownSlug(identity: string): string {
  const ref = units.knownRefs.find((r) => r.identity === identity);
  if (ref === undefined) throw new Error(`no known ref ${identity}`);
  return ref.slug;
}

describe('VA pilot expansion', () => {
  it('the template validates with the state module', async () => {
    const ids = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(templateText, {
      state: 'VA',
      officeTypeIds: ids.officeTypeIds,
      powerIds: ids.powerIds,
      rules: vaRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(run.expand.checks.find((c) => c.name === 'slug_unique')?.passed).toBe(true);
  });

  it('Henrico and Richmond get their constitutional officers', () => {
    // Henrico's county manager form has no elected treasurer or commissioner of the revenue.
    expect(officeLines(HENRICO)).toEqual(
      [
        ['sheriff', 'Henrico County Sheriff', false],
        ['district-attorney', "Henrico County Commonwealth's Attorney", false],
        ['county-row-other', 'Henrico County Clerk of the Circuit Court', false],
        // The board of supervisors, one office per magisterial district (D-894).
        ['county-commission', 'Henrico County Supervisor, Brookland', false],
        ['county-commission', 'Henrico County Supervisor, Fairfield', false],
        ['county-commission', 'Henrico County Supervisor, Three Chopt', false],
        ['county-commission', 'Henrico County Supervisor, Tuckahoe', false],
        ['county-commission', 'Henrico County Supervisor, Varina', false],
      ].sort(byTitle),
    );
    expect(officeLines(RICHMOND)).toEqual(
      [
        ['sheriff', 'Richmond city Sheriff', false],
        ['district-attorney', "Richmond city Commonwealth's Attorney", false],
        ['county-treasurer', 'Richmond city Treasurer', false],
        ['county-assessor', 'Richmond city Commissioner of the Revenue', false],
        ['county-row-other', 'Richmond city Clerk of the Circuit Court', false],
        // The ward city's mayor and its nine district council members.
        ['mayor', 'Richmond city Mayor', false],
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
          'city-council',
          `Richmond city Council Member, District ${String(n)}`,
          false,
        ]),
      ].sort(byTitle),
    );
    // A city's officers are offices of the city, never of a county.
    const officers = new Set([
      'sheriff',
      'district-attorney',
      'county-treasurer',
      'county-assessor',
      'county-row-other',
    ]);
    expect(
      run.expand.offices
        .filter((o) => officers.has(o.office_type_id) && o.jurisdiction_key !== HENRICO)
        .map((o) => o.jurisdiction_key),
    ).toEqual([RICHMOND, RICHMOND, RICHMOND, RICHMOND, RICHMOND]);
  });

  it('counties and cities elect their officers in alternate odd years', () => {
    expect(electionLines(slugOf(HENRICO, 'sheriff'))).toEqual([
      ['2027-06-15', 'primary', 'democratic'],
      ['2027-06-15', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);
    expect(electionLines(slugOf(RICHMOND, 'sheriff'))).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-06-19', 'primary', 'democratic'],
      ['2029-06-19', 'primary', 'republican'],
      ['2029-11-06', 'general', null],
    ]);
    // Clerks serve eight years: the cities' clerks stand in 2027, the counties' in 2023 and 2031.
    expect(electionLines(slugOf(RICHMOND, 'county-row-other'))).toEqual([
      ['2027-06-15', 'primary', 'democratic'],
      ['2027-06-15', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);
    expect(electionLines(slugOf(HENRICO, 'county-row-other'))).toEqual([
      ['2031-06-17', 'primary', 'democratic'],
      ['2031-06-17', 'primary', 'republican'],
      ['2031-11-04', 'general', null],
    ]);
  });

  it('the 2025 statewide general is in the window', () => {
    const delegate = knownSlug('state:VA|state-house|tiger:sldl:51001');
    expect(electionLines(delegate)).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-06-15', 'primary', 'democratic'],
      ['2027-06-15', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
      ['2029-06-19', 'primary', 'democratic'],
      ['2029-06-19', 'primary', 'republican'],
      ['2029-11-06', 'general', null],
    ]);
    const governor = slugOf('state:VA', 'governor');
    expect(electionLines(governor)).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-06-19', 'primary', 'democratic'],
      ['2029-06-19', 'primary', 'republican'],
      ['2029-11-06', 'general', null],
    ]);
    expect(officeLines('state:VA')).toEqual(
      [
        ['governor', 'Governor', false],
        ['statewide-executive-other', 'Lieutenant Governor', false],
        ['attorney-general', 'Attorney General', false],
      ].sort(byTitle),
    );
    const senator = knownSlug('state:VA|state-senate|tiger:sldu:51001');
    expect(electionLines(senator)).toEqual([
      ['2027-06-15', 'primary', 'democratic'],
      ['2027-06-15', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);
  });

  it('the published 2026 primary window', () => {
    // The 2026 US Senate primary moved to 4 August; its filing window is the published one of
    // packages/rules/src/__fixtures__/va/2026-us-senate.fixtures.ts, copied by hand.
    const senator = knownSlug('state:VA|us-senate:class-2|tiger:state:51');
    const primaries = electionsOf(run, senator).filter((e) => e.kind === 'primary');
    expect(primaries.map((e) => [e.election_date, e.party])).toEqual([
      ['2026-08-04', 'democratic'],
      ['2026-08-04', 'republican'],
      ['2032-06-15', 'democratic'],
      ['2032-06-15', 'republican'],
    ]);
    for (const primary of primaries.filter((e) => e.election_date.startsWith('2026-'))) {
      expect(
        tracksOf(run, primary.source_key).map((t) => [
          t.track,
          t.opens_on,
          t.closes_on,
          t.closes_time,
        ]),
      ).toEqual([['party_primary', '2026-03-16', '2026-04-02', '17:00']]);
    }
    const general = electionsOf(run, senator).find((e) => e.kind === 'general');
    expect(general?.election_date).toBe('2026-11-03');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2026-06-16', '19:00']]);
  });

  it('partisan offices get a party-primary and an independent track', () => {
    const sheriff = slugOf(HENRICO, 'sheriff');
    for (const election of electionsOf(run, sheriff)) {
      const tracks = tracksOf(run, election.source_key).map((t) => t.track);
      expect(tracks).toEqual([election.kind === 'primary' ? 'party_primary' : 'independent']);
    }
  });

  it('keeps separate filing, petition and authority evidence for the 2027 sheriff', () => {
    const sheriff = slugOf(HENRICO, 'sheriff');
    const upcoming = electionsOf(run, sheriff).filter((e) => e.election_date.startsWith('2027-'));
    expect(upcoming).toHaveLength(3);
    for (const election of upcoming) {
      const [track] = tracksOf(run, election.source_key);
      const primary = election.kind === 'primary';
      expect(track).toMatchObject({
        opens_on: primary ? '2027-03-15' : '2027-01-04',
        petition_opens: '2027-01-01',
        petition_due: primary ? '2027-04-01' : '2027-06-15',
        signatures: 125,
        fee_cents: primary ? null : 0,
      });
      expect(track?.field_meta.signatures?.source_url).toContain(
        primary ? 'section24.2-521/' : 'section24.2-506/',
      );
      expect(track?.field_meta.where_to_file?.source_url).toContain(
        primary ? 'section24.2-522/' : 'section24.2-505/',
      );
    }
  });

  it('every active unit of an elected type is an office holder or a placeholder', () => {
    // From the capture's listing: Henrico County and Richmond city hold offices; the two school
    // divisions hold their elected boards (the Department of Elections' school board schedules); the
    // Henricopolis district holds its directors; the Central Virginia Transportation Authority
    // (public mass transit) has no block and is a placeholder. The waste management authority, the
    // toll highway authority, the hospital authority, the jail authority and the airport commission
    // have appointed boards and get no office.
    const appointed = [
      'census:114595', // Central Virginia Waste Management Authority
      'census:136088', // Richmond Metropolitan Transportation Authority
      'census:158754', // Richmond Eye and Ear Hospital Authority
      'census:195485', // Peumansend Creek Regional Jail Authority
      'census:207308', // Capital Region Airport Commission
      'census:251599', // Central Virginia Transportation Authority
    ];
    for (const key of appointed) {
      expect(officesOf(run, key)).toEqual([]);
    }
    const census = units.jurisdictions.filter((j) => j.source_key.startsWith('census:'));
    expect(census).toHaveLength(11);
    for (const unit of census) {
      if (appointed.includes(unit.source_key)) continue;
      const offices = officesOf(run, unit.source_key);
      const placeholders = offices.filter((o) => o.placeholder);
      expect(offices.length > 0 && (placeholders.length === 0 || offices.length === 1)).toBe(true);
    }
    expect(placeholderCount(run, 'school_district')).toBe(0);
    expect(placeholderCount(run, 'special_district')).toBe(0);
    expect(placeholderCount(run, 'county')).toBe(0);
    expect(placeholderCount(run, 'city')).toBe(0);
    expect(officesOf(run, 'census:251599')).toEqual([]);
  });

  it('by-district boards are elected only in their schedule years (D-894)', () => {
    // Written by hand from the Department of Elections' schedules: Richmond's council and school
    // board in 2028, Henrico's supervisors and school board in 2027; the window runs from
    // 2025-10-12 to 2029-11-15.
    const generals = (jurisdictionKey: string, title: string): string[] => {
      const office = officesOf(run, jurisdictionKey).find((o) => o.title === title);
      expect(office).toBeDefined();
      return electionsOf(run, office?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date);
    };
    for (const n of [1, 5, 9]) {
      expect(generals(RICHMOND, `Richmond city Council Member, District ${String(n)}`)).toEqual([
        '2028-11-07',
      ]);
      expect(
        generals(
          'census:119002',
          `Richmond City Public Schools School Board Member, District ${String(n)}`,
        ),
      ).toEqual(['2028-11-07']);
    }
    expect(generals(RICHMOND, 'Richmond city Mayor')).toEqual(['2028-11-07']);
    for (const label of ['Brookland', 'Three Chopt', 'Varina']) {
      expect(generals(HENRICO, `Henrico County Supervisor, ${label}`)).toEqual(['2027-11-02']);
      expect(
        generals('census:118992', `Henrico County Public Schools School Board Member, ${label}`),
      ).toEqual(['2027-11-02']);
    }
    // Henrico's supervisors are nominated at the June primary of their year.
    const supervisor = officesOf(run, HENRICO).find(
      (o) => o.title === 'Henrico County Supervisor, Varina',
    );
    expect(
      electionsOf(run, supervisor?.slug ?? '')
        .filter((e) => e.kind === 'primary')
        .map((e) => [e.election_date, e.party]),
    ).toEqual([
      ['2027-06-15', 'democratic'],
      ['2027-06-15', 'republican'],
    ]);
  });

  it('a board whose key no schedule gives has no contest and is counted (D-923)', () => {
    // Every board key of Henrico and Richmond is in the Department of Elections' schedules, so none
    // is counted here.
    expect(run.expand.counts['election_years_unknown']).toBe(0);
    const supervisor = officesOf(run, HENRICO).find(
      (o) => o.title === 'Henrico County Supervisor, Varina',
    );
    const ref = run.expand.officeRefs.find((r) => r.slug === supervisor?.slug);
    if (ref === undefined) {
      throw new Error('no office ref for the supervisor');
    }
    // The same supervisor under a key no schedule names has no contest in any year.
    expect(
      officeContests(
        { ...ref, template_key: 'henrico-board-of-supervisors' },
        'VA',
        vaRules,
        TODAY,
      ),
    ).toEqual({ contests: [], yearsUnknown: true });
    // The four-year constitutional officers keep their statewide cycle: counties 2027, cities 2029.
    const years = (key: string, title: string) =>
      electionsOf(run, officesOf(run, key).find((o) => o.title === title)?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date);
    expect(years(HENRICO, 'Henrico County Sheriff')).toEqual(['2027-11-02']);
    expect(years(RICHMOND, 'Richmond city Sheriff')).toEqual(['2025-11-04', '2029-11-06']);
  });

  it('soil and water directors are elected in 2027', () => {
    const directors = officesOf(run, 'census:158713');
    expect(directors.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder])).toEqual([
      [
        'soil-water-conservation-board',
        'Henricopolis Soil and Water Conservation District Director',
        3,
        false,
      ],
    ]);
    const elections = electionsOf(run, directors[0]?.slug ?? '');
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    expect(tracksOf(run, elections[0]?.source_key ?? '').map((t) => t.track)).toEqual([
      'nonpartisan',
    ]);
  });

  it('party chairs per county and party, chosen by the parties', () => {
    const party = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key);
    expect([...party].sort()).toEqual([
      'party:VA:51087:democratic',
      'party:VA:51087:republican',
      'party:VA:51760:democratic',
      'party:VA:51760:republican',
    ]);
    for (const key of party) {
      const offices = officesOf(run, key);
      expect(offices.map((o) => [o.office_type_id, o.party_selection])).toEqual([
        ['party-committee', 'party_meeting'],
      ]);
      expect(electionsOf(run, offices[0]?.slug ?? '')).toEqual([]);
    }
  });

  it('statute pay where the record has it', async () => {
    // The Appropriation Act, 2026 Special Session I, chapter 1: Item 1 B.1 for the members of the
    // General Assembly (the figures in force through January 12, 2028), Items 44 A, 49 and 50 A.1
    // for the Governor, the Lieutenant Governor and the Attorney General; in cents a year.
    const actUrl = 'https://budget.lis.virginia.gov/get/budget/5311/HB30/';
    const statewideExpected: Record<string, number> = {
      governor: 17_500_000,
      'lieutenant-governor': 3_632_100,
      'attorney-general': 15_000_000,
    };
    const statewide = run.expand.officeRefs.filter(
      (ref) => ref.jurisdiction_key === 'state:VA' && ref.origin === 's04-expand',
    );
    expect(statewide.map((ref) => ref.template_key).sort()).toEqual(
      Object.keys(statewideExpected).sort(),
    );
    const payOf = (office: BOffice | undefined) => [
      office?.pay_kind,
      office?.pay_amount_cents,
      office?.pay_period,
      office?.pay_annual_cents,
      office?.field_meta['pay_annual_cents']?.source_url,
    ];
    for (const ref of statewide) {
      const cents = statewideExpected[ref.template_key ?? ''];
      expect(payOf(run.expand.offices.find((o) => o.slug === ref.slug)), ref.slug).toEqual([
        'salary',
        cents,
        'year',
        cents,
        actUrl,
      ]);
    }

    // Stage 2 builds the legislative offices from the same template output.
    const known = buildKnownBodies(
      await knownInput({
        state: 'VA',
        stateFips: '51',
        stateName: 'Virginia',
        districts: [
          district('VA', 'tiger:sldu:51001', 'State Senate District 1'),
          district('VA', 'tiger:sldl:51001', 'State Legislative District 1'),
        ],
        template: run.template,
        rules: vaRules,
      }),
    );
    const chamber = (typeId: string) => known.offices.find((o) => o.office_type_id === typeId);
    expect(payOf(chamber('state-senate'))).toEqual([
      'salary',
      1_800_000,
      'year',
      1_800_000,
      actUrl,
    ]);
    expect(payOf(chamber('state-house'))).toEqual(['salary', 1_764_000, 'year', 1_764_000, actUrl]);
  });

  it('the rules are plausible', () => {
    const check = (name: string) => run.deadlines.checks.find((c) => c.name === name);
    expect(check('rules_plausible')?.passed).toBe(true);
    expect(check('ref_missing')?.passed ?? true).toBe(true);
    expect(run.expand.checks.find((c) => c.name === 'template_pattern')?.passed).toBe(true);
  });

  it('statute powers carry quotes', async () => {
    // Each core office's powers as the Constitution of Virginia or the Code of Virginia grants
    // them (D-319): [power, relevance], sorted by power.
    const localGoverningBody: [string, number][] = [
      ['police-jail-budget', 2], // Va. Code § 15.2-2503
      ['property-tax-levy', 3], // Va. Code § 15.2-2503
      ['public-employee-bargaining', 2], // Va. Code § 40.1-57.2
      ['zoning-land-use', 3], // Va. Code § 15.2-2280
    ];
    const expected: Record<string, [string, number][]> = {
      governor: [['state-legislation', 2]], // Va. Const. art. V, § 6
      'statewide-executive-other': [['state-legislation', 1]], // Va. Const. art. V, § 14
      'attorney-general': [
        ['labor-law-enforcement', 2], // Va. Code § 40.1-29
        ['utility-rates', 1], // Va. Code § 2.2-517
      ],
      sheriff: [['jail-and-patrol', 3]], // Va. Code § 15.2-1609
      'district-attorney': [['charging-decisions', 3]], // Va. Code § 15.2-1627
      'county-treasurer': [['public-fund-investment', 2]], // Va. Code § 58.1-3158
      'county-assessor': [['property-assessment', 2]], // Va. Code § 58.1-3103
      'county-row-other': [['election-administration', 1]], // Va. Code § 24.2-668(A)
      'county-commission': localGoverningBody,
      'city-council': localGoverningBody,
      'school-board': [
        ['public-employee-bargaining', 2], // Va. Code § 40.1-57.2
        ['school-governance', 3], // Va. Code § 22.1-79
      ],
      'soil-water-conservation-board': [['soil-water-conservation', 3]], // Va. Code § 10.1-546
    };
    const powersOf = (slug: string) =>
      run.expand.officePowers.filter((row) => row.office_key === slug);
    const typesSeen = new Set<string>();
    for (const office of run.expand.offices) {
      const want = expected[office.office_type_id];
      if (office.placeholder || want === undefined) continue;
      typesSeen.add(office.office_type_id);
      const rows = powersOf(office.slug);
      expect(rows.map((row) => [row.power_id, row.relevance]).sort(byFirst), office.slug).toEqual(
        want,
      );
      for (const row of rows) {
        expect(row.quote?.trim().length ?? 0, `${office.slug} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url, `${office.slug} ${row.power_id}`).toMatch(LAW_LIS);
      }
    }
    // Every core type is exercised by the two pilot units and the statewide offices.
    expect([...typesSeen].sort()).toEqual(Object.keys(expected).sort());

    // Richmond's mayor carries quoted charter powers under §§ 5.05 and 6.02.
    for (const office of run.expand.offices) {
      if (office.office_type_id !== 'mayor') {
        continue;
      }
      const rows = powersOf(office.slug);
      expect(rows.map((row) => [row.power_id, row.relevance]).sort(byFirst), office.slug).toEqual([
        ['police-jail-budget', 2],
        ['property-tax-levy', 2],
        ['zoning-land-use', 2],
      ]);
      for (const row of rows) {
        expect(row.quote?.trim().length ?? 0, `${office.slug} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url, `${office.slug} ${row.power_id}`).toBe(
          'https://law.lis.virginia.gov/charters/richmond/',
        );
      }
    }

    // Both chambers: the legislative power of art. IV, § 1, through stage 2.
    const known = await knownBodies();
    for (const typeId of ['state-senate', 'state-house']) {
      const office = known.offices.find((o) => o.office_type_id === typeId);
      const rows = known.officePowers.filter((row) => row.office_key === office?.slug);
      expect(
        rows.map((row) => [row.power_id, row.relevance, row.source_url]).sort(byFirst),
        typeId,
      ).toEqual([
        ['state-health-law', 2, `${CONSTITUTION}/article4/section1/`],
        ['state-legislation', 2, `${CONSTITUTION}/article4/section1/`],
      ]);
      for (const row of rows) {
        expect(row.quote).toContain('The legislative power of the Commonwealth shall be vested');
      }
    }
  });

  it('chambers carry constitutional eligibility', async () => {
    // Va. Const. art. IV, § 4 (age, district residence, qualified to vote) and art. II, § 5 (a
    // year's residence in the Commonwealth), each with its quote.
    const known = await knownBodies();
    const districtWord = { 'state-senate': 'senatorial', 'state-house': 'house' } as const;
    for (const typeId of ['state-senate', 'state-house'] as const) {
      const office = known.offices.find((o) => o.office_type_id === typeId);
      const items = (office?.eligibility ?? []).filter((item) =>
        ['min_age', 'residency', 'registered_voter'].includes(item.kind),
      );
      expect(
        items.map((item) => [item.kind, item.value, item.source_url]),
        typeId,
      ).toEqual([
        ['min_age', '21', `${CONSTITUTION}/article4/section4/`],
        [
          'residency',
          `resident of the ${districtWord[typeId]} district`,
          `${CONSTITUTION}/article4/section4/`,
        ],
        [
          'residency',
          'resident of Virginia for the year before the election',
          `${CONSTITUTION}/article2/section5/`,
        ],
        [
          'registered_voter',
          'qualified to vote for members of the General Assembly',
          `${CONSTITUTION}/article4/section4/`,
        ],
      ]);
      for (const item of items) {
        expect(item.quote?.trim().length ?? 0, `${typeId} ${item.kind}`).toBeGreaterThan(0);
      }
    }
  });
});

const CONSTITUTION = 'https://law.lis.virginia.gov/constitution';
const LAW_LIS = /^https:\/\/law\.lis\.virginia\.gov\/(constitution|vacode)\//;

/** Stage 2's legislative offices from the expanded template, as `statute pay` builds them. */
async function knownBodies() {
  return buildKnownBodies(
    await knownInput({
      state: 'VA',
      stateFips: '51',
      stateName: 'Virginia',
      districts: [
        district('VA', 'tiger:sldu:51001', 'State Senate District 1'),
        district('VA', 'tiger:sldl:51001', 'State Legislative District 1'),
      ],
      template: run.template,
      rules: vaRules,
    }),
  );
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[1]) < String(b[1]) ? -1 : String(a[1]) > String(b[1]) ? 1 : 0;
}
