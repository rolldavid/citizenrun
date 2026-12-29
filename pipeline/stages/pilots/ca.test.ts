// California's expansion test (PIPE-state-unit item 1, PIPE-expand): the template, the folder
// data/templates/ca/ merged from its family fragments (D-950), expanded with the state's own module
// composed from its family parts (not through rulesFor): first over saved units of Colusa, Los
// Angeles and Kern counties, then over each family's own saved units. Every expected value below is
// written by hand from the fragments, the saved units and the published fixtures, never computed
// by the code under test.
import { join } from 'node:path';
import { caRules } from '@citizenrun/rules/states/ca';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ca');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const COLUSA = 'census:100617';
const LOS_ANGELES = 'census:123085';

let units: PilotUnits;
let run: PilotRun;

beforeAll(async () => {
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: caRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

function byName(name: string) {
  const unit = units.jurisdictions.find((j) => j.name === name);
  if (unit === undefined) {
    throw new Error(`no saved unit named ${name}`);
  }
  return officesOf(run, unit.source_key);
}

function summary(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function dates(slug: string): readonly string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

const SUPERVISORS = (county: string) =>
  [1, 2, 3, 4, 5].map(
    (n) => ['county-commission', `${county} Supervisor, District ${String(n)}`, 1, false] as const,
  );

/**
 * A general-law county: the officers of Gov. Code § 24009(a) and Cal. Const. art. XI, § 1(b), five
 * supervisors by district (§§ 25000, 25040), the county board of education's placeholder (Educ.
 * Code § 1000: five or seven members), the county superintendent of schools' placeholder (elected
 * in Colusa, as in 53 of the 58 counties: Humboldt County Office of Education) and the superior
 * court with the Judicial Council's count of its judgeships ("Colusa Colusa J 2").
 */
const COLUSA_OFFICES = [
  ['county-assessor', 'Colusa County Assessor', 1, false],
  ['county-row-other', 'Colusa County Auditor', 1, false],
  ['school-board', 'Colusa County Board of Education Member', 1, true],
  ['county-clerk', 'Colusa County Clerk', 1, false],
  ['county-row-other', 'Colusa County Coroner', 1, false],
  ['district-attorney', 'Colusa County District Attorney', 1, false],
  ['county-row-other', 'Colusa County Public Administrator', 1, false],
  ['county-row-other', 'Colusa County Recorder', 1, false],
  ['sheriff', 'Colusa County Sheriff', 1, false],
  ['school-superintendent', 'Colusa County Superintendent of Schools', 1, false],
  ['trial-judge', 'Colusa County Superior Court Judge', 2, false],
  ...SUPERVISORS('Colusa County'),
  ['county-row-other', 'Colusa County Tax Collector', 1, false],
  ['county-treasurer', 'Colusa County Treasurer', 1, false],
] as const;

/**
 * Los Angeles County: the charter's elective officers (art. IV, § 12) and County Executive (art.
 * III-B, § 11.2), five supervisors, the member-elected trustees of its 1937 Act retirement system
 * (a placeholder), the board of education's placeholder (no superintendent of schools: the Board
 * of Supervisors appoints one, so no contest is written), and the superior court with the
 * Judicial Council's count of its judgeships ("Los Angeles Los Angeles J 510").
 */
const LOS_ANGELES_OFFICES = [
  ['county-assessor', 'Los Angeles County Assessor', 1, false],
  ['school-board', 'Los Angeles County Board of Education Member', 1, true],
  ['pension-board', 'Los Angeles County Board of Retirement, member-elected trustees', 1, true],
  ['district-attorney', 'Los Angeles County District Attorney', 1, false],
  ['county-executive', 'Los Angeles County Executive', 1, false],
  ['sheriff', 'Los Angeles County Sheriff', 1, false],
  ['trial-judge', 'Los Angeles County Superior Court Judge', 510, false],
  ...SUPERVISORS('Los Angeles County'),
] as const;

describe('CA expansion', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'CA',
      officeTypeIds,
      powerIds,
      rules: caRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    if (result.ok) {
      // Every schedule and track set an entry names is one the composed module exports.
      const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
        entries.flatMap((e) => [e.schedule, e.track_set]);
      const named = new Set([
        ...ids(result.template.government_types.flatMap((t) => t.offices)),
        ...ids(result.template.statewide),
        ...ids(result.template.legislature),
        ...ids(result.template.special_districts.flatMap((b) => b.offices)),
        ...ids(result.template.party_committee.offices),
      ]);
      const exported = new Set([...caRules.schedules, ...caRules.trackSets]);
      for (const id of named) {
        expect(exported.has(id), id).toBe(true);
      }
    }
  });

  it('expands every government type', () => {
    expect(summary(COLUSA)).toEqual(COLUSA_OFFICES);
    expect(summary(LOS_ANGELES)).toEqual(LOS_ANGELES_OFFICES);
    // Cities: no default council size (§ 36501: "at least five members"), so each gets the council
    // placeholder entry's office.
    expect(byName('Colusa city').map((o) => [o.office_type_id, o.title, o.placeholder])).toEqual([
      ['city-council', 'Colusa city Council Member', false],
    ]);
    expect(byName('Cerritos city').map((o) => [o.office_type_id, o.placeholder])).toEqual([
      ['city-council', false],
    ]);
    // A unified school district: five members at large (Educ. Code § 35012(a)).
    expect(
      byName('Colusa Unified School District').map((o) => [o.office_type_id, o.title, o.seats]),
    ).toEqual([['school-board', 'Colusa Unified School District Governing Board Member', 5]]);
    // A community college district: five or seven members (§ 72023), so the board's placeholder.
    expect(
      byName('Cerritos Community College District').map((o) => [o.office_type_id, o.placeholder]),
    ).toEqual([['community-college-board', true]]);
  });

  it('a by-district county board gets one seat per district', () => {
    const supervisors = officesOf(run, COLUSA).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(supervisors.map((o) => [o.seats, o.district_key])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [1, `parent_fallback:${COLUSA}:district-${String(n)}`]),
    );
  });

  it('a special district of each block gets its board', () => {
    expect(byName('Pico County Water District').map((o) => [o.office_type_id, o.seats])).toEqual([
      ['water-district-board', 5],
    ]);
    expect(byName('West Basin Municipal Water Dist').map((o) => [o.title, o.seats])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        `West Basin Municipal Water Dist Director, Division ${String(n)}`,
        1,
      ]),
    );
    expect(byName('Maxwell Irrigation District').map((o) => o.district_key)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `parent_fallback:census:192381:division-${String(n)}`),
    );
    expect(
      byName('Beach Cities Health District').map((o) => [
        o.office_type_id,
        o.seats,
        o.district_key,
      ]),
    ).toEqual([['hospital-district-board', 5, 'county_approx:census:204019']]);
    expect(
      byName('Cortina Community Services District').map((o) => [
        o.office_type_id,
        o.title,
        o.seats,
      ]),
    ).toEqual([['special-district-other', 'Cortina Community Services District Director', 5]]);
    // A one-county public utility district: unsized default (3 or 5 directors, Public Utilities Code §§ 15951, 15972).
    expect(
      byName('Arbuckle Public Utility Dist').map((o) => [
        o.office_type_id,
        o.title,
        o.seats,
        o.placeholder,
      ]),
    ).toEqual([['public-power-board', 'Arbuckle Public Utility Dist Director', 1, false]]);
  });

  it('a landowner-voter district gets no office', () => {
    // Water storage (Water Code § 41001) and reclamation (§ 50704) districts vote by land; cemetery
    // (Health & Safety Code § 9021), mosquito abatement (§ 2022), and county- or city-governed
    // fire protection (Health & Safety Code §§ 13835-13848) boards are appointed.
    for (const name of [
      'Buena Vista Water Storage Dist',
      'Reclamation District 2047',
      'Colusa Cemetery District',
      'Colusa Mosquito Abatement District',
      'Princeton Fire Protec Dist',
    ]) {
      expect(byName(name), name).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const name of [
      'Colusa Co Resource Conservation Dist',
      'Colusa County Transportation Commission',
    ]) {
      const offices = byName(name);
      expect(
        offices.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
        name,
      ).toEqual([['special-district-other', name, 1, true]]);
      expect(electionsOf(run, offices[0]?.slug ?? '')).toEqual([]);
    }
  });

  it('county central committees per county and party', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party' && j.source_key.startsWith('party:CA:06011:'))
      .map((j) => j.source_key)
      .sort();
    expect(parties).toEqual(
      [
        'american_independent',
        'democratic',
        'green',
        'libertarian',
        'peace_and_freedom',
        'republican',
      ].map((party) => `party:CA:06011:${party}`),
    );
    for (const key of parties) {
      const party = key.split(':')[3] ?? '';
      const [member] = officesOf(run, key);
      expect(member?.office_type_id).toBe('party-committee');
      expect(member?.party_selection).toBe('primary_ballot');
      // The presidential primary, 7 March 2028 (Elections Code §§ 1000(a), 7225).
      expect(dates(member?.slug ?? '')).toEqual([`2028-03-07 primary ${party}`]);
    }
  });

  it('elections follow the schedules', () => {
    const office = (title: string) => {
      const found = run.expand.offices.find((o) => o.title === title);
      if (found === undefined) {
        throw new Error(`no office ${title}`);
      }
      return found;
    };
    // The window runs from 2025-10-27 to 2029-11-30. Gubernatorial-year county officers (Elections
    // Code § 1300(b)) and the constitutional officers (Cal. Const. art. V, §§ 2, 11).
    expect(dates(office('Colusa County Assessor').slug)).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    expect(dates(office('Governor').slug)).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    // General-law sheriffs and district attorneys and the Los Angeles County District Attorney
    // serve until the 2028 presidential primary (§ 1300(a), (d); Charter art. IV, § 13), while
    // Los Angeles County Sheriff follows the gubernatorial cycle (Charter art. IV, § 13).
    expect(dates(office('Colusa County Sheriff').slug)).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    expect(dates(office('Los Angeles County District Attorney').slug)).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    expect(dates(office('Los Angeles County Sheriff').slug)).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    // A county officer's primary elects a majority winner (§ 8140); the voter-nominated one does not.
    const assessor = electionsOf(run, office('Colusa County Assessor').slug);
    expect(assessor.map((e) => e.kind)).toEqual(['primary', 'general', 'primary', 'general']);
    // Board members of four-year terms on a two-year cycle, and the placeholders: no source gives
    // their years, so they have no election (D-923).
    for (const title of [
      'Colusa County Supervisor, District 1',
      'Colusa Unified School District Governing Board Member',
      'Beach Cities Health District Director',
      'Colusa County Superior Court Judge',
    ]) {
      expect(dates(office(title).slug), title).toEqual([]);
    }
  });

  it('the 2026 constitutional officers carry the published filing window', () => {
    const governor = run.expand.offices.find((o) => o.title === 'Governor');
    const primary = electionsOf(run, governor?.slug ?? '').find((e) => e.kind === 'primary');
    // packages/rules/src/__fixtures__/ca/2026-primary.fixtures.ts: 2/9/26 to 3/6/26 (E-113 to E-88),
    // no later than 5:00 p.m.; write-ins 4/6/26 to 5/19/26.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['nonpartisan', '2026-02-09', '2026-03-06', '17:00'],
      ['write_in', '2026-04-06', '2026-05-19', null],
    ]);
  });

  it('no party-primary track outside the committees, and the rules are plausible', () => {
    const committeeElections = new Set(
      run.expand.elections.filter((e) => e.party !== null).map((e) => e.source_key),
    );
    expect(
      run.deadlines.tracks.filter(
        (t) => t.track === 'party_primary' && !committeeElections.has(t.election_key),
      ),
    ).toEqual([]);
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    expect(run.deadlines.counts['ref_missing'] ?? 0).toBe(0);
  });
});

describe('California, every family', () => {
  const runs = new Map<string, PilotRun>();
  const family = (name: string): PilotRun => {
    const found = runs.get(name);
    if (found === undefined) {
      throw new Error(`no run for ${name}`);
    }
    return found;
  };
  const rowsOf = (r: PilotRun, key: string) =>
    officesOf(r, key)
      .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
      .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const titled = (r: PilotRun, title: string) => {
    const found = r.expand.offices.filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return office;
  };
  const datesIn = (r: PilotRun, title: string) =>
    electionsOf(r, titled(r, title).slug).map(
      (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
    );
  const saved = new Map<PilotRun, PilotUnits>();
  const unitNamed = (r: PilotRun, name: string) => {
    const unit = saved.get(r)?.jurisdictions.find((j) => j.name === name);
    if (unit === undefined) {
      throw new Error(`no unit named ${name}`);
    }
    return unit.source_key;
  };

  beforeAll(async () => {
    for (const [name, dir] of [
      ['statewide', 'statewide'],
      ['counties', 'counties'],
      ['municipal', 'municipal'],
      ['schools', 'schools'],
      ['special-districts first', join('special-districts', 'first')],
      ['special-districts second', join('special-districts', 'second')],
      ['courts', 'courts'],
      ['party', 'party'],
    ] as const) {
      const familyUnits = await loadPilotUnits(join(FIXTURE, dir));
      const familyRun = await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: caRules,
        units: familyUnits,
        today: TODAY,
        now: NOW,
      });
      runs.set(name, familyRun);
      saved.set(familyRun, familyUnits);
    }
  }, 120_000);

  it('statewide: the Insurance Commissioner, the Board of Equalization and the pension seats', () => {
    const r = family('statewide');
    // Ins. Code § 12900(a): elected with the Governor; Cal. Const. art. XIII, § 17: four Board of
    // Equalization districts, at the gubernatorial elections (the part's ca_equalization).
    expect(datesIn(r, 'Insurance Commissioner')).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    for (const n of [1, 2, 3, 4]) {
      const title = `Member, State Board of Equalization, District ${String(n)}`;
      expect(
        [titled(r, title).office_type_id, titled(r, title).seats, titled(r, title).district_key],
        title,
      ).toEqual(['statewide-executive-other', 1, `parent_fallback:state:CA:district-${String(n)}`]);
      expect(datesIn(r, title), title).toEqual([
        '2026-06-02 primary',
        '2026-11-03 general',
        '2030-06-04 primary',
        '2030-11-05 general',
      ]);
    }
    // Gov. Code § 20090: two members elected by all members; the boards run their own elections.
    const allMembers =
      "Public Employees' Retirement System Board of Administration, members elected by all members";
    expect([titled(r, allMembers).office_type_id, titled(r, allMembers).seats]).toEqual([
      'pension-board',
      2,
    ]);
    expect(datesIn(r, allMembers)).toEqual([]);
  });

  it("counties: Los Angeles County's charter officers and their years", () => {
    const r = family('counties');
    expect(rowsOf(r, COLUSA)).toEqual(COLUSA_OFFICES);
    expect(rowsOf(r, LOS_ANGELES)).toEqual(LOS_ANGELES_OFFICES);
    // Elections Code § 1300(b) for the assessor; the County Executive at the 2028 presidential
    // primary (§ 8140) and general (Charter art. III-B, § 11.2).
    expect(datesIn(r, 'Colusa County Assessor')).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    expect(datesIn(r, 'Los Angeles County Executive')).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    expect(datesIn(r, 'Los Angeles County Board of Retirement, member-elected trustees')).toEqual(
      [],
    );
  });

  it('municipal: by-district councils and the council placeholder', () => {
    const r = family('municipal');
    const council = (title: string, n: number) =>
      Array.from({ length: n }, (_, i) => ['city-council', `${title}, District ${String(i + 1)}`]);
    const losAngeles = rowsOf(r, unitNamed(r, 'Los Angeles city'));
    expect(losAngeles.map(([type, title]) => [type, title])).toEqual(
      [
        ['city-officer', 'Los Angeles City Attorney'],
        ['city-officer', 'Los Angeles City Controller'],
        ['mayor', 'Mayor of Los Angeles'],
        ...council('Los Angeles City Council Member', 15),
      ].sort((a, b) => ((a[1] ?? '') < (b[1] ?? '') ? -1 : 1)),
    );
    expect(rowsOf(r, unitNamed(r, 'Isleton city'))).toEqual([
      ['city-council', 'Isleton city Council Member', 1, false],
    ]);
    // Elections Code § 1301 leaves each city its election date (D-330).
    expect(datesIn(r, 'Mayor of Los Angeles')).toEqual([]);
  });

  it('schools: the Superintendent of Public Instruction and the boards', () => {
    const r = family('schools');
    // Cal. Const. art. IX, § 2: elected with the Governor.
    expect(datesIn(r, 'Superintendent of Public Instruction')).toEqual([
      '2026-06-02 primary',
      '2026-11-03 general',
      '2030-06-04 primary',
      '2030-11-05 general',
    ]);
    expect(rowsOf(r, unitNamed(r, 'Kern Community College District'))).toEqual([
      [
        'community-college-board',
        'Kern Community College District Governing Board Member',
        1,
        true,
      ],
    ]);
    expect(rowsOf(r, unitNamed(r, 'Kern High School District'))).toEqual([
      ['school-board', 'Kern High School District Governing Board Member', 5, false],
    ]);
  });

  it('special districts: the moved and the new blocks', () => {
    const board = (name: string) => {
      for (const capture of ['special-districts first', 'special-districts second']) {
        const r = family(capture);
        const unit = saved.get(r)?.jurisdictions.find((j) => j.name === name);
        if (unit !== undefined) {
          return rowsOf(r, unit.source_key);
        }
      }
      throw new Error(`no unit named ${name}`);
    };
    // Water Code § 30500; Public Utilities Code § 15951; §§ 28745, 28745.4.
    expect(board('Alameda County Water District')).toEqual([
      ['water-district-board', 'Alameda County Water District Director', 5, false],
    ]);
    expect(board('Mojave Public Utility District')).toEqual([
      ['public-power-board', 'Mojave Public Utility District Director', 1, false],
    ]);
    expect(board('San Francisco Bay Area Rapid Transit District')).toHaveLength(9);
  });

  it('courts: the reviewing courts on their unions and the counted superior courts', () => {
    const r = family('courts');
    expect(
      rowsOf(r, 'state:CA').filter(
        ([type]) => type === 'state-appellate-judge' || type === 'trial-judge',
      ),
    ).toEqual([
      [
        'state-appellate-judge',
        'Justice of the Court of Appeal, First Appellate District',
        20,
        false,
      ],
      [
        'state-appellate-judge',
        'Justice of the Court of Appeal, Second Appellate District',
        32,
        false,
      ],
      [
        'state-appellate-judge',
        'Justice of the Court of Appeal, Sixth Appellate District',
        7,
        false,
      ],
      [
        'state-appellate-judge',
        'Justice of the Court of Appeal, Third Appellate District',
        11,
        false,
      ],
      ['state-appellate-judge', 'Justice of the Supreme Court of California', 7, false],
      ['trial-judge', 'San Francisco County Superior Court Judge', 52, false],
    ]);
    expect(
      rowsOf(r, unitNamed(r, 'Alpine County')).filter(([type]) => type === 'trial-judge'),
    ).toEqual([['trial-judge', 'Alpine County Superior Court Judge', 2, false]]);
    // No stagger and no key table gives a judgeship's year (D-923).
    expect(datesIn(r, 'Justice of the Supreme Court of California')).toEqual([]);
  });

  it('party: a committee per county and party at the presidential primary', () => {
    const r = family('party');
    for (const [geoid, county] of [
      ['06011', 'Colusa County'],
      ['06037', 'Los Angeles County'],
    ] as const) {
      const key = `party:CA:${geoid}:green`;
      expect(
        rowsOf(r, key).map(([type, title]) => [type, title]),
        key,
      ).toEqual([['party-committee', `${county} Green Party County Central Committee Member`]]);
      // Elections Code §§ 1000(a), 7225: 7 March 2028.
      expect(datesIn(r, `${county} Green Party County Central Committee Member`)).toEqual([
        '2028-03-07 primary green',
      ]);
    }
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});

describe('California statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module: over the
  // state's own saved units (Colusa, Los Angeles and the state) and, where a family's office is
  // only in its own capture, over that capture. One value each family's pass wrote, worked by hand
  // from its fragment.
  const LEGINFO = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml';
  let municipal: PilotRun;
  let districts: PilotRun;

  beforeAll(async () => {
    for (const [dir, assign] of [
      ['municipal', (r: PilotRun) => (municipal = r)],
      [join('special-districts', 'first'), (r: PilotRun) => (districts = r)],
    ] as const) {
      assign(
        await runPilotExpansion({
          templatePath: TEMPLATE,
          rules: caRules,
          units: await loadPilotUnits(join(FIXTURE, dir)),
          today: TODAY,
          now: NOW,
        }),
      );
    }
  }, 120_000);

  function office(r: PilotRun, title: string) {
    const found = r.expand.offices.filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powers(r: PilotRun, title: string) {
    const slug = office(r, title).slug;
    return r.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statewide: the Insurance Commissioner approves rates and legislators start in December', () => {
    // Ins. Code § 1861.01(c): the commissioner decides (3), in place of the type's default 2.
    expect(powers(run, 'Insurance Commissioner')).toEqual([
      [
        'insurance-rate-review',
        3,
        `${LEGINFO}?lawCode=INS&sectionNum=1861.01`,
        'Commencing November 8, 1989, insurance rates subject to this chapter must be approved by the commissioner prior to their use.',
      ],
    ]);
    // Cal. Const. art. IV, § 2(a)(3): the first Monday in December of the election year.
    for (const chamber of run.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 12,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 0,
      });
    }
  });

  it('counties: the sheriff keeps the jail', () => {
    // Gov. Code § 26605, for every county's sheriff.
    for (const title of ['Colusa County Sheriff', 'Los Angeles County Sheriff']) {
      expect(powers(run, title), title).toEqual([
        [
          'jail-and-patrol',
          3,
          `${LEGINFO}?lawCode=GOV&sectionNum=26605`,
          'the sheriff shall take charge of and be the sole and exclusive authority to keep the county jail and the prisoners in it',
        ],
      ]);
    }
  });

  it("municipal: San Diego's mayor holds a veto, not the decision", () => {
    // San Diego City Charter art. XV, §§ 280(a) and 290(a): relevance 2 on each of the type's three
    // defaults.
    const charter = 'https://docs.sandiego.gov/citycharter/Article%20XV.pdf';
    const veto =
      'The Mayor shall have veto power over all resolutions and ordinances passed by Council with the following exceptions:';
    expect(powers(municipal, 'Mayor of San Diego')).toEqual([
      [
        'public-employee-bargaining',
        2,
        charter,
        '(a) The Mayor shall, within five business days of receipt of the Salary Ordinance introduced by Council, either approve the ordinance as introduced or veto all or any specific provision within the ordinance.',
      ],
      ['rent-tenant-rules', 2, charter, veto],
      ['zoning-land-use', 2, charter, veto],
    ]);
    // The council's eight statute powers reach a by-district council member (Gov. Code § 65300 the
    // first of them).
    expect(
      powers(municipal, 'Los Angeles City Council Member, District 1').map(([id, rel]) => [
        id,
        rel,
      ]),
    ).toEqual([
      ['building-energy-codes', 2],
      ['local-campaign-finance', 3],
      ['local-wage-labor-standards', 3],
      ['public-employee-bargaining', 2],
      ['public-health-programs', 2],
      ['rent-tenant-rules', 3],
      ['tax-abatements', 3],
      ['zoning-land-use', 3],
    ]);
  });

  it('schools: a school board governs its district', () => {
    // Educ. Code § 35160; Gov. Code §§ 50079(a), 3543.3. Its pay stays the board's own (§ 35120).
    const board = 'Colusa Unified School District Governing Board Member';
    expect(powers(run, board).map(([id, rel, url]) => [id, rel, url])).toEqual([
      ['property-tax-levy', 2, `${LEGINFO}?lawCode=GOV&sectionNum=50079`],
      ['public-employee-bargaining', 2, `${LEGINFO}?lawCode=GOV&sectionNum=3543.3`],
      ['school-governance', 3, `${LEGINFO}?lawCode=EDC&sectionNum=35160`],
    ]);
    expect(powers(run, board)[2]?.[3]).toBe(
      'the governing board of any school district may initiate and carry on any program, activity, or may otherwise act in any manner which is not in conflict with or inconsistent with, or preempted by, any law and which is not in conflict with the purposes for which school districts are established.',
    );
    expect([office(run, board).pay_kind, office(run, board).pay_max_cents]).toEqual([null, null]);
  });

  it('special districts: a county water district fixes its rates and memorial directors are unpaid', () => {
    // Water Code § 31025.
    expect(powers(run, 'Pico County Water District Director')).toEqual([
      [
        'water-supply-rates',
        3,
        `${LEGINFO}?lawCode=WAT&sectionNum=31025`,
        'The district shall fix and through the general manager collect the water rates.',
      ],
    ]);
    // Military and Veterans Code § 1197: "Members shall serve without compensation".
    const memorial = office(districts, 'Fillmore Piru Memorial District Director');
    expect([
      memorial.pay_kind,
      memorial.pay_amount_cents,
      memorial.pay_period,
      memorial.pay_max_cents,
    ]).toEqual(['none', 0, 'year', null]);
  });

  it('courts: superior court judges set bail and appellate justices stand for retention', () => {
    // Pen. Code § 1269b(c) (3) and Code Civ. Proc. § 1174(a) (2), the type's two defaults, quoted.
    expect(
      powers(run, 'Colusa County Superior Court Judge').map(([id, rel, url]) => [id, rel, url]),
    ).toEqual([
      ['bail-and-sentencing', 3, `${LEGINFO}?lawCode=PEN&sectionNum=1269b`],
      ['housing-court', 2, `${LEGINFO}?lawCode=CCP&sectionNum=1174`],
    ]);
    // Cal. Const. art. VI, § 16(d)(1): "elected upon receiving a majority of the votes on the
    // question". The Supreme Court reviews capital appeals and PUC decisions.
    const supreme = run.template.template.statewide.find((e) => e.key === 'supreme-court');
    expect([supreme?.retention?.threshold_pct.value, supreme?.retention?.comparison]).toEqual([
      50,
      'more_than',
    ]);
    expect(
      powers(run, 'Justice of the Supreme Court of California').map(([id, rel, url]) => [
        id,
        rel,
        url,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        2,
        'https://supreme.courts.ca.gov/about-court/court-and-judicial-branch',
      ],
      ['utility-rates', 1, 'https://supreme.courts.ca.gov/about-court/court-and-judicial-branch'],
    ]);
    // The composed module gives the question at the gubernatorial general, without party.
    const justice = office(run, 'Justice of the Supreme Court of California');
    expect(
      caRules
        .contests({
          office: {
            state: 'CA',
            templateKey: 'supreme-court',
            officeTypeId: justice.office_type_id,
            jurisdictionKind: 'state',
            countyGeoid: null,
            partisan: false,
            schedule: supreme?.schedule ?? '',
            trackSet: supreme?.track_set ?? '',
            staggerGroup: null,
            termYears: 12,
            payAnnualCents: null,
            population: null,
            derivedCycle: null,
          },
          year: 2026,
        })
        .map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2026-11-03', 'retention', null]]);
  });

  it("party: a committee member shows the party's registration", () => {
    // Elections Code § 8001, after the wave's § 7227 row.
    const member = office(run, 'Colusa County Green Party County Central Committee Member');
    expect(member.eligibility?.map((e) => [e.kind, e.source_url])).toEqual([
      ['min_age', `${LEGINFO}?lawCode=GOV&sectionNum=1020.`],
      ['registered_voter', `${LEGINFO}?lawCode=ELEC&sectionNum=201.`],
      ['party_member', `${LEGINFO}?lawCode=ELEC&sectionNum=8001`],
      ['other', `${LEGINFO}?lawCode=ELEC&sectionNum=7227`],
    ]);
  });

  it('every merged run passes the expansion checks', () => {
    for (const [name, r] of [
      ['state', run],
      ['municipal', municipal],
      ['special districts', districts],
    ] as const) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});
