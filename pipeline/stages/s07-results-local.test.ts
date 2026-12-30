import { describe, expect, it } from 'vitest';
import type { MedslLocalRow } from '../sources/medsl-local.ts';
import { foldUnitName, placeGroup } from './contests/resolve.ts';
import type { InventoryOfficeRef, UnitIndexEntry } from './contests/resolve.ts';
import { loadLocalContestRules } from './contests/rules.ts';
import type { LocalContestRule } from './contests/rules.ts';
import { ContestTally, buildResult } from './s07-results-aggregate.ts';
import {
  IndianaTrusteeReturns,
  inventoryOffices,
  localGroup,
  localOfficeLookup,
  localOfficeOf,
} from './s07-results-local.ts';
import type { LocalMapContext } from './s07-results-local.ts';

const COUNTY_KEY = 'census:900001';

const RULE: LocalContestRule = {
  state: 'ZZ',
  source: 'medsl',
  office_pattern: '^(?<unit>.+) COUNTY BOARD OF COMMISSIONERS$',
  office_type_id: 'county-commission',
  unit_kind: 'county',
  unit_from: 'unit',
  strip_words: ['county'],
  district_from: 'district',
  title: 'Board of Commissioners',
};

function unit(key: string, name: string): UnitIndexEntry {
  return {
    key,
    kind: 'county',
    name,
    folded: foldUnitName(name, []),
    countyGeoids: [],
    active: true,
  };
}

/** A LOCAL row of a made-up contest; only the fields the lookup reads differ between cases. */
function row(office: string, district: string): MedslLocalRow {
  return {
    year: 2024,
    stage: 'GEN',
    special: false,
    statePo: 'ZZ',
    office,
    district,
    candidate: 'Fixture Candidate',
    partyDetailed: null,
    partySimplified: 'NONPARTISAN',
    writein: false,
    votes: 10,
    magnitude: 1,
    date: '2024-11-05',
    dataverse: 'LOCAL',
    mode: 'TOTAL',
    precinctKey: '99001|9900100000|P1',
    countyFips: '99001',
    countyName: 'FIXTURE',
    jurisdictionFips: '9900100000',
    jurisdictionName: 'FIXTURE',
  };
}

function office(over: Partial<InventoryOfficeRef> & { slug: string }): InventoryOfficeRef {
  return {
    identity: `${COUNTY_KEY}|county-commission|${over.slug}`,
    jurisdiction_key: COUNTY_KEY,
    office_type_id: 'county-commission',
    district_key: 'tiger:county:99001',
    title: null,
    ...over,
  };
}

function context(offices: readonly InventoryOfficeRef[]): LocalMapContext {
  return {
    state: 'ZZ',
    rules: [RULE],
    units: [unit(COUNTY_KEY, 'Fixture County')],
    offices,
  };
}

describe('localOfficeOf', () => {
  it('a placed LOCAL row maps to the inventory office', () => {
    const ctx = context([
      office({
        slug: 'zz-fixture-county-board-of-commissioners-3',
        identity: `contest:ZZ|${COUNTY_KEY}|county-commission|3`,
        district_key: `parent_fallback:${COUNTY_KEY}:3`,
      }),
    ]);
    expect(localOfficeOf(row('FIXTURE COUNTY BOARD OF COMMISSIONERS', '3'), ctx)).toEqual({
      slug: 'zz-fixture-county-board-of-commissioners-3',
    });
  });

  it('a LOCAL row of a template office maps to it', () => {
    // A template seat whose district is the county's own carries its label in its title.
    const ctx = context([
      office({
        slug: 'zz-fixture-county-commissioner-district-2',
        title: 'Fixture County Commissioner, District 2',
      }),
      office({
        slug: 'zz-fixture-county-commissioner-district-4',
        title: 'Fixture County Commissioner, District 4',
      }),
    ]);
    expect(localOfficeOf(row('FIXTURE COUNTY BOARD OF COMMISSIONERS', '002'), ctx)).toEqual({
      slug: 'zz-fixture-county-commissioner-district-2',
    });
  });

  it('an unplaced row is counted local_unplaced', () => {
    const ctx = context([office({ slug: 'zz-fixture-county-commissioner' })]);
    // No rule of the state matches the string.
    expect(localOfficeOf(row('FIXTURE SOIL AND WATER SUPERVISOR', ''), ctx)).toEqual({
      unmapped: 'local_unplaced',
    });
    // A rule matches but names a county the state does not have.
    expect(localOfficeOf(row('NOWHERE COUNTY BOARD OF COMMISSIONERS', '1'), ctx)).toEqual({
      unmapped: 'local_unplaced',
    });
    // A seat label the inventory cannot read.
    expect(
      localOfficeOf(row('FIXTURE COUNTY BOARD OF COMMISSIONERS', 'NORTHEAST QUADRANT'), ctx),
    ).toEqual({ unmapped: 'local_unplaced' });
  });

  it('a placed row with no office of its seat is no_office', () => {
    const ctx = context([
      office({ slug: 'zz-fixture-county-commissioner-district-2', title: 'District 2 seat, 2' }),
    ]);
    expect(localOfficeOf(row('FIXTURE COUNTY BOARD OF COMMISSIONERS', '5'), ctx)).toEqual({
      unmapped: 'no_office',
    });
  });

  it('the lookup resolves a contest once and gives every row of it the same office', () => {
    const ctx = context([
      office({
        slug: 'zz-fixture-county-board-of-commissioners-3',
        identity: `contest:ZZ|${COUNTY_KEY}|county-commission|3`,
      }),
    ]);
    const lookup = localOfficeLookup(ctx);
    const first = lookup(row('FIXTURE COUNTY BOARD OF COMMISSIONERS', '3'));
    expect(first).toEqual({ slug: 'zz-fixture-county-board-of-commissioners-3' });
    expect(
      lookup({ ...row('FIXTURE COUNTY BOARD OF COMMISSIONERS', '3'), candidate: 'Other' }),
    ).toBe(first);
    expect(lookup(row('FIXTURE COUNTY BOARD OF COMMISSIONERS', '4'))).toEqual({
      unmapped: 'no_office',
    });
  });

  it('the group is the inventory stage group of the row', () => {
    expect(localGroup({ ...row('X', '  WARD   1 '), jurisdictionName: null })).toEqual({
      source: 'medsl',
      officeText: 'X',
      districtText: 'WARD 1',
      jurisdictionText: null,
      countyFips: '99001',
    });
  });

  it('inventoryOffices keeps each slug once with its title and forwards placeholder/size/selection metadata', () => {
    const ref = {
      slug: 'zz-a',
      identity: 'x|y|z',
      jurisdiction_key: COUNTY_KEY,
      office_type_id: 'county-commission',
      district_key: 'd',
    };
    expect(inventoryOffices([ref, ref], new Map([['zz-a', 'Title A']]))).toEqual([
      { ...ref, title: 'Title A' },
    ]);

    const meta = new Map([
      ['zz-a', { placeholder: true, seat_count_known: true, chosen_by: 'elected' }],
    ]);
    expect(inventoryOffices([ref], new Map([['zz-a', 'Title A']]), meta)).toEqual([
      { ...ref, title: 'Title A', placeholder: true, seat_count_known: true, chosen_by: 'elected' },
    ]);
  });
});

describe("the export sources' placing rules", () => {
  it('the Colorado statewide export places a town council seat by its district', async () => {
    const rules = (await loadLocalContestRules()).filter(
      (rule) => rule.source === 'co-sos-results',
    );
    expect(rules.length).toBeGreaterThan(0);
    const units: UnitIndexEntry[] = [
      { ...unit('census:161425', 'Erie town'), kind: 'city' },
      { ...unit('census:143592', 'Regional Transportation District'), kind: 'special_district' },
    ];
    const group = (officeText: string) => ({
      source: 'co-sos-results',
      officeText,
      districtText: null,
      jurisdictionText: null,
      countyFips: null,
    });
    // The contest names of the saved 2024-11-05 export.
    expect(
      placeGroup(group('Town of Erie Council Member - District 2'), rules, units, 'CO'),
    ).toEqual(expect.objectContaining({ key: 'CO|census:161425|city-council|2', label: '2' }));
    for (const text of [
      'State Representative - District 2',
      'Regional Transportation District Director - District A',
      'Adams County Court Judge - Ivey',
    ]) {
      expect(placeGroup(group(text), rules, units, 'CO'), text).toEqual(
        expect.objectContaining({ reason: 'no_rule' }),
      );
    }
    // A MEDSL string is never placed by an export source's rule.
    expect(
      placeGroup(
        { ...group('Town of Erie Council Member - District 2'), source: 'medsl' },
        rules,
        units,
        'CO',
      ),
    ).toEqual(expect.objectContaining({ reason: 'no_rule' }));
  });
});

describe('Indiana township trustee general elections', () => {
  const county = { ...unit(COUNTY_KEY, 'Example County'), countyGeoids: ['18001'] };
  const town: UnitIndexEntry = {
    ...unit('census:900002', 'Sample township'),
    kind: 'township',
    countyGeoids: ['18001'],
  };
  const other = { ...town, key: 'census:900003', countyGeoids: ['18003'] };
  const office: InventoryOfficeRef = {
    slug: 'in-sample-township-trustee',
    identity: 'census:900002|township-trustee|tiger:cousub:1800100001',
    jurisdiction_key: town.key,
    office_type_id: 'township-officer',
    district_key: 'tiger:cousub:1800100001',
    title: 'Sample township Trustee',
  };
  const trustee = {
    ...row('SAMPLE TOWNSHIP TRUSTEE, EXAMPLE COUNTY', ''),
    statePo: 'IN',
    year: 2022,
    date: '2022-11-08',
    countyName: 'EXAMPLE',
    countyFips: '18001',
    jurisdictionName: 'EXAMPLE',
    jurisdictionFips: '18001',
  };
  const context = async (): Promise<LocalMapContext> => ({
    state: 'IN',
    rules: await loadLocalContestRules(),
    units: [county, other, town],
    offices: [office],
  });
  it('matches the reporting county even for a shared name and rejects conflicting labels and election inputs on a cached lookup', async () => {
    const lookup = localOfficeLookup(await context());
    expect(lookup(trustee)).toEqual({ slug: office.slug });
    expect(lookup({ ...trustee, office: 'SAMPLE TOWNSHIP TRUSTEE' })).toEqual({
      slug: office.slug,
    });
    for (const patch of [
      { year: 2026 },
      { date: '2022-05-03' },
      { special: true },
      { stage: 'PRI' },
      { magnitude: 3 },
      { magnitude: null },
      { statePo: 'OH' },
      { countyName: 'OTHER' },
      { jurisdictionName: 'OTHER' },
      { countyFips: '18003' },
      { jurisdictionFips: null },
      { district: '1' },
      { office: 'SAMPLE TOWNSHIP TRUSTEE, OTHER COUNTY' },
      { office: 'SAMPLE TOWNSHIP BOARD' },
      { office: 'SAMPLE TRUSTEE' },
      { office: 'SAMPLE TOWNSHIP SCHOOL TRUSTEE' },
    ])
      expect(lookup({ ...trustee, ...patch })).toEqual({ unmapped: 'local_unplaced' });
    expect(lookup(trustee)).toEqual({ slug: office.slug });
  });
  it('requires a unique active township inside the named county and an exact template office', async () => {
    const ctx = await context();
    for (const units of [
      [town],
      [county, other],
      [county, { ...town, active: false }],
      [county, town, { ...town, key: other.key }],
      [county, { ...town, countyGeoids: ['18001', '18003'] }],
    ]) {
      expect(localOfficeOf(trustee, { ...ctx, units })).toHaveProperty('unmapped');
    }
    for (const patch of [
      { title: 'Sample township Deputy Trustee' },
      { identity: 'contest:IN|census:900002|township-officer|all' },
      { identity: 'census:900002|township-clerk|tiger:cousub:1800100001' },
      {
        district_key: 'tiger:cousub:1800300001',
        identity: 'census:900002|township-trustee|tiger:cousub:1800300001',
      },
    ]) {
      expect(localOfficeOf(trustee, { ...ctx, offices: [{ ...office, ...patch }] })).toEqual({
        unmapped: 'no_office',
      });
    }
  });
  it('withholds incomplete and zero-vote returns and keeps a positive unopposed result without a margin', () => {
    const guard = new IndianaTrusteeReturns();
    const tally = new ContestTally(office.slug, trustee.date, 'general', null);
    expect(guard.hold(trustee.office, tally)).toBe('no_trustee_votes');
    const line = {
      candidate: 'Sample Candidate',
      votes: 0,
      party: null,
      writein: false,
      magnitude: 1,
    };
    tally.add(line);
    expect(guard.hold(trustee.office, tally)).toBe('no_trustee_votes');
    expect(guard.hold('COUNTY TREASURER', tally)).toBeNull();
    tally.add({ ...line, votes: 34 });
    expect(guard.hold(trustee.office, tally)).toBeNull();
    expect(
      buildResult(tally.input(), {
        turnoutClass: 'midterm_general',
        sourceUrl: 'https://example.org/results',
        checkedAt: '2026-12-21T00:00:00.000Z',
        electionKeys: new Set(),
      }),
    ).toMatchObject({ row: { winner_votes: 34, contested: false, margin_votes: null } });
    guard.reject({ ...trustee, magnitude: 2 });
    expect(guard.hold(trustee.office, tally)).toBe('incomplete_trustee');
  });
});
