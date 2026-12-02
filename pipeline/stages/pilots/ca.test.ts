// California's expansion test (PIPE-state-unit item 1, PIPE-expand): the template expanded over
// saved units of Colusa, Los Angeles and Kern counties with the state's own module (not through
// rulesFor). Every expected value below is written by hand from the template, the saved units and
// the published fixtures, never computed by the code under test.
import { join } from 'node:path';
import { caRules } from '@citizenrun/rules/states/ca';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ca.yaml');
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

const COUNTY_OFFICES = (county: string) =>
  [
    ['county-assessor', `${county} Assessor`, 1, false],
    ['county-row-other', `${county} Auditor`, 1, false],
    ['county-clerk', `${county} Clerk`, 1, false],
    ['county-row-other', `${county} Coroner`, 1, false],
    ['district-attorney', `${county} District Attorney`, 1, false],
    ['county-row-other', `${county} Public Administrator`, 1, false],
    ['county-row-other', `${county} Recorder`, 1, false],
    ['sheriff', `${county} Sheriff`, 1, false],
    ['trial-judge', `${county} Superior Court Judge`, 1, true],
    ['county-commission', `${county} Supervisor, District 1`, 1, false],
    ['county-commission', `${county} Supervisor, District 2`, 1, false],
    ['county-commission', `${county} Supervisor, District 3`, 1, false],
    ['county-commission', `${county} Supervisor, District 4`, 1, false],
    ['county-commission', `${county} Supervisor, District 5`, 1, false],
    ['county-row-other', `${county} Tax Collector`, 1, false],
    ['county-treasurer', `${county} Treasurer`, 1, false],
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
  });

  it('expands every government type', () => {
    // Counties: the officers of Gov. Code § 24009(a) and Cal. Const. art. XI, § 1(b), five
    // supervisors by district (§§ 25000, 25040), and the superior court's placeholder office.
    expect(summary(COLUSA)).toEqual(COUNTY_OFFICES('Colusa County'));
    expect(summary(LOS_ANGELES)).toEqual(COUNTY_OFFICES('Los Angeles County'));
    // Cities: no default council size (§ 36501: "at least five members"), so each gets the placeholder.
    expect(byName('Colusa city').map((o) => [o.office_type_id, o.title, o.placeholder])).toEqual([
      ['city-council', 'Colusa city', true],
    ]);
    expect(byName('Cerritos city').map((o) => [o.office_type_id, o.placeholder])).toEqual([
      ['city-council', true],
    ]);
    // A unified school district: five members at large (Educ. Code § 35012(a)).
    expect(
      byName('Colusa Unified School District').map((o) => [o.office_type_id, o.title, o.seats]),
    ).toEqual([['school-board', 'Colusa Unified School District Governing Board Member', 5]]);
    // A community college district: five or seven members (§ 72023), so the placeholder.
    expect(
      byName('Cerritos Community College District').map((o) => [o.office_type_id, o.placeholder]),
    ).toEqual([['school-board', true]]);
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
  });

  it('a landowner-voter district gets no office', () => {
    // Water storage (Water Code § 41001) and reclamation (§ 50704) districts vote by land; cemetery
    // (Health & Safety Code § 9021) and mosquito abatement (§ 2022) boards are appointed.
    for (const name of [
      'Buena Vista Water Storage Dist',
      'Reclamation District 2047',
      'Colusa Cemetery District',
      'Colusa Mosquito Abatement District',
    ]) {
      expect(byName(name), name).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const name of [
      'Arbuckle Public Utility Dist',
      'Princeton Fire Protec Dist',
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
    ]);
    expect(dates(office('Governor').slug)).toEqual(['2026-06-02 primary', '2026-11-03 general']);
    // The sheriff and district attorney elected in 2022 serve until the 2028 presidential primary (§ 1300(d)).
    expect(dates(office('Los Angeles County Sheriff').slug)).toEqual([
      '2028-03-07 primary',
      '2028-11-07 general',
    ]);
    // A county officer's primary elects a majority winner (§ 8140); the voter-nominated one does not.
    const assessor = electionsOf(run, office('Colusa County Assessor').slug);
    expect(assessor.map((e) => e.kind)).toEqual(['primary', 'general']);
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
