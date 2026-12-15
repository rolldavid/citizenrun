import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IceAgency } from '../sources/ice-287g.ts';
import { parseAgencies } from '../sources/ice-287g.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  EXECUTIVE_FULL_VERSION,
  SHERIFF_COLLIER_OFFICE,
  SHERIFF_LAFOURCHE,
  SHERIFF_LAFOURCHE_OFFICE,
  executiveFullRows,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import {
  agencyTypeCounter,
  buildSheriffAgreements,
  iceScopes,
  isSheriffAgency,
  matchSheriffOffice,
  sheriffPlace,
} from './executive-287g.ts';
import {
  HolderJurisdictionRowSchema,
  HolderOfficeRowSchema,
  HolderOfficeholderRowSchema,
  HolderPersonRowSchema,
  buildHolderIndex,
} from './executive-holders.ts';

const PAGE = 'https://www.ice.gov/287g';
const NOW = new Date('2026-12-14T06:17:00.000Z');
const index = fixtureHolderIndex();

function agency(over: Partial<IceAgency> = {}): IceAgency {
  return {
    state: 'FLORIDA',
    agency: "Collier County Sheriff's Office",
    agencyType: 'County',
    supportType: 'Task Force Model',
    signed: '2025-02-26',
    agreementUrl: 'https://www.ice.gov/doclib/287gMOA/zz-fixture-collier-tfm.pdf',
    ...over,
  };
}

function build(agencies: readonly IceAgency[], scope = 'FL', holders = index) {
  return buildSheriffAgreements({ scope, agencies, holders, sourceUrl: PAGE, now: NOW });
}

/** The fixture bundle with a second sheriff office on Collier County: a data error. */
function indexWithTwoCollierSheriffs() {
  const offices = [
    ...executiveFullRows('offices'),
    {
      source_key: 'collier-county-sheriff-2',
      office_type_id: 'sheriff',
      jurisdiction_key: 'census:990001',
    },
  ];
  return buildHolderIndex({
    fullVersion: EXECUTIVE_FULL_VERSION,
    people: executiveFullRows('people').map((row) => HolderPersonRowSchema.parse(row)),
    officeholders: executiveFullRows('officeholders').map((row) =>
      HolderOfficeholderRowSchema.parse(row),
    ),
    offices: offices.map((row) => HolderOfficeRowSchema.parse(row)),
    jurisdictions: executiveFullRows('jurisdictions').map((row) =>
      HolderJurisdictionRowSchema.parse(row),
    ),
  });
}

describe('which agencies are sheriffs and where', () => {
  it('a sheriff is known by its name, with a straight or curly apostrophe or none', () => {
    expect(isSheriffAgency("Collier County Sheriff's Office")).toBe(true);
    expect(isSheriffAgency('Walker County Sheriff’s Department')).toBe(true);
    expect(isSheriffAgency('Wright County Sheriffs Office')).toBe(true);
    expect(isSheriffAgency('Ashford Police Department')).toBe(false);
    expect(isSheriffAgency('Florida Sheriffs Task Force')).toBe(false);
  });

  it('the place is the words before its kind word, or after "City of"', () => {
    expect(sheriffPlace("Collier County Sheriff's Office")).toBe('Collier County');
    expect(sheriffPlace("Lafourche Parish Sheriff's Office")).toBe('Lafourche Parish');
    expect(sheriffPlace("Charles City County Sheriff's Office")).toBe('Charles City County');
    expect(sheriffPlace("Richmond City Sheriff's Office")).toBe('Richmond City');
    expect(sheriffPlace("City of St. Louis Sheriff's Office")).toBe('City of St. Louis');
    expect(sheriffPlace("Jacksonville Sheriff's Office")).toBeNull();
    expect(sheriffPlace("Miami-Dade Sheriff's Office")).toBeNull();
  });

  it('an agency type is a report counter', () => {
    expect(agencyTypeCounter('Municipality ')).toBe('agency_type:municipality');
    expect(agencyTypeCounter('State Agency')).toBe('agency_type:state_agency');
    expect(agencyTypeCounter('')).toBe('agency_type:unknown');
  });

  it('the scopes are the states the list names; a territory belongs to none', () => {
    expect(
      iceScopes([
        agency({ state: 'TEXAS ' }),
        agency({ state: 'FLORIDA' }),
        agency({ state: 'GUAM' }),
        agency({ state: 'TEXAS' }),
      ]),
    ).toEqual({ scopes: ['FL', 'TX'], unlisted: 1 });
  });
});

describe('buildSheriffAgreements', () => {
  it('"Collier County Sheriff\'s Office" in FL matches one office and is written', () => {
    expect(matchSheriffOffice(index, 'FL', "Collier County Sheriff's Office")).toEqual({
      kind: 'one',
      officeKey: SHERIFF_COLLIER_OFFICE,
    });
    const out = build([agency()]);
    expect(out.rows).toEqual([
      {
        key: `exec:FL:agreement_287g:${SHERIFF_COLLIER_OFFICE}@2025-02-26`,
        kind: 'agreement_287g',
        scope: 'FL',
        office_key: SHERIFF_COLLIER_OFFICE,
        // The sheriff's officeholder row has no `since`: R1 leaves the person unset.
        person_key: null,
        holder_basis: null,
        holder_conflict: false,
        measure_key: null,
        identifier: null,
        title: "Collier County Sheriff's Office",
        action_date: '2025-02-26',
        action_text: 'Task Force Model',
        number: null,
        agreement_model: 'task_force',
        source_url: PAGE,
        document_url: 'https://www.ice.gov/doclib/287gMOA/zz-fixture-collier-tfm.pdf',
        checked_at: NOW.toISOString(),
      },
    ]);
    expect(out.report.holder.since_unknown).toBe(1);
    expect(out.report.single_source).toBe(1);
    expect(out.queues.agenciesUnmatched).toEqual([]);
  });

  it('"Lafourche Parish Sheriff\'s Office" in LA matches, with its sheriff on the date', () => {
    const out = build(
      [
        agency({
          state: 'LOUISIANA ',
          agency: 'Lafourche Parish Sheriff’s Office',
          supportType: 'Warrant Service Officer ',
          signed: '2025-06-10',
        }),
      ],
      'LA',
    );
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({
      key: `exec:LA:agreement_287g:${SHERIFF_LAFOURCHE_OFFICE}@2025-06-10`,
      office_key: SHERIFF_LAFOURCHE_OFFICE,
      person_key: SHERIFF_LAFOURCHE,
      holder_basis: 'term_dates',
      agreement_model: 'warrant_service_officer',
      action_text: 'Warrant Service Officer',
      title: 'Lafourche Parish Sheriff’s Office',
    });
  });

  it('a police department is counted by its type and not written', () => {
    const out = build([
      agency({ agency: 'Naples Police Department', agencyType: 'Municipality ' }),
      agency({ agency: 'Florida Highway Patrol', agencyType: 'State Agency' }),
      agency({ agency: 'Marco Island Police Department', agencyType: 'Municipality' }),
    ]);
    expect(out.rows).toEqual([]);
    expect(out.queues.agenciesUnmatched).toEqual([]);
    expect(out.report.dropped).toEqual({
      'agency_type:municipality': 2,
      'agency_type:state_agency': 1,
    });
  });

  it('an agency whose county has two sheriff offices is queued several_offices', () => {
    const out = build(
      [agency(), agency({ supportType: 'Jail Enforcement Model' })],
      'FL',
      indexWithTwoCollierSheriffs(),
    );
    expect(out.rows).toEqual([]);
    // One entry per agency, however many agreements it signed.
    expect(out.queues.agenciesUnmatched).toEqual([
      { state: 'FL', agency: "Collier County Sheriff's Office", reason: 'several_offices' },
    ]);
    expect(out.report.agencies_unmatched).toBe(1);
  });

  it('an agency with no place, or no office, is queued and never guessed', () => {
    const out = build([
      agency({ agency: "Jacksonville Sheriff's Office" }),
      agency({ agency: "Lee County Sheriff's Office" }),
    ]);
    expect(out.rows).toEqual([]);
    expect(out.queues.agenciesUnmatched).toEqual([
      { state: 'FL', agency: "Jacksonville Sheriff's Office", reason: 'no_place' },
      { state: 'FL', agency: "Lee County Sheriff's Office", reason: 'no_office' },
    ]);
  });

  it('a missing signing date and an unknown support type are counted and not written', () => {
    const out = build([
      agency({ signed: null }),
      agency({ supportType: 'Outreach', signed: '2025-03-01' }),
    ]);
    expect(out.rows).toEqual([]);
    expect(out.report.dropped).toEqual({ no_date: 1, support_type_unknown: 1 });
  });

  it('a second agreement of one office on one day is counted, the first model kept', () => {
    const out = build([
      agency({ supportType: 'Warrant Service Officer' }),
      agency({ supportType: 'Jail Enforcement Model' }),
      agency({ supportType: 'Task Force Model', signed: '2025-09-01' }),
    ]);
    expect(out.rows.map((row) => [row.action_date, row.agreement_model])).toEqual([
      ['2025-02-26', 'jail_enforcement'],
      ['2025-09-01', 'task_force'],
    ]);
    expect(out.report.dropped).toEqual({ same_day_agreement: 1 });
  });

  it('an agreement link that is not https is left out and counted', () => {
    const out = build([
      agency({ agreementUrl: 'https:/www.ice.gov/doclib/287gMOA/zz-fixture.pdf' }),
      agency({ agreementUrl: 'http://www.ice.gov/doclib/zz-fixture.pdf', signed: '2025-03-02' }),
      agency({ agreementUrl: null, signed: '2025-03-03' }),
    ]);
    expect(out.rows.map((row) => row.document_url)).toEqual([null, null, null]);
    expect(out.report.dropped).toEqual({ agreement_link_invalid: 2 });
  });

  it('agencies of another state are not read', () => {
    const out = build([
      agency({ state: 'LOUISIANA', agency: "Lafourche Parish Sheriff's Office" }),
    ]);
    expect(out.rows).toEqual([]);
    expect(out.report.dropped).toEqual({});
  });

  it('the rows do not depend on the order of the list', () => {
    const list = [
      agency({ supportType: 'Warrant Service Officer' }),
      agency({ signed: '2024-11-30' }),
      agency({ supportType: 'Jail Enforcement Model' }),
      agency({ agency: 'Naples Police Department', agencyType: 'Municipality' }),
    ];
    expect(JSON.stringify(build([...list].reverse()))).toBe(JSON.stringify(build(list)));
  });
});

describe('the saved list', { timeout: 30_000 }, () => {
  it('gives Collier County and Lafourche Parish their rows and queues the rest of FL and LA', async () => {
    const { bytes } = await readSavedSample(
      join(
        import.meta.dirname,
        '..',
        'sources',
        '__fixtures__',
        'ice-287g',
        'participatingAgencies.xlsx',
      ),
    );
    const agencies = await parseAgencies(bytes);
    const fl = build(agencies, 'FL');
    expect(fl.rows.length).toBeGreaterThan(0);
    expect(fl.rows.every((row) => row.office_key === SHERIFF_COLLIER_OFFICE)).toBe(true);
    expect(fl.queues.agenciesUnmatched).toContainEqual({
      state: 'FL',
      agency: "Jacksonville Sheriff's Office",
      reason: 'no_place',
    });
    expect(fl.report.dropped['agency_type:municipality']).toBeGreaterThan(0);
    const la = build(agencies, 'LA');
    expect(la.rows.length).toBeGreaterThan(0);
    expect(la.rows.every((row) => row.person_key === SHERIFF_LAFOURCHE)).toBe(true);
  });
});
