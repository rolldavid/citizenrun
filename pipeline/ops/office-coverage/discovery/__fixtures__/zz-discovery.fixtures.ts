// Hand-written fixtures for the seat reconciliation: units, expected-seat rows and contest rows of
// the fixture state ZZ, read against the fixture template. Every name starts with "Fixture"; no
// row describes a real place, office or person.
import { zzTemplate } from '../../../../__fixtures__/s04/zz-template-output.ts';
import type { ExpandUnit } from '../../../../stages/expand/units.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../../../templates/schema.ts';
import type { ContestEvidence, ExpectedSeat, UnitLine } from '../schema.ts';

export const ZZ = 'ZZ';
export const AS_OF = '2026-12-01';

/** A unit of ZZ; a county with type code 1 unless `fields` says otherwise. */
export function fixtureUnit(fields: Partial<UnitLine> & { readonly key: string }): UnitLine {
  return {
    state: ZZ,
    kind: 'county',
    name: 'Fixture Unit',
    population: 5_000,
    censusActive: true,
    timezone: null,
    unitTypeCode: 1,
    functionName: null,
    schoolLevel: null,
    countyGeoid: '99001',
    placeGeoid: null,
    ownDistrictKey: `tiger:${fields.key}`,
    exactViaKeys: [`tiger:${fields.key}`],
    ...fields,
  };
}

/** The same unit as the expansion reads it, without its state and area. */
export function fixtureExpandUnit(
  fields: Partial<UnitLine> & { readonly key: string },
): ExpandUnit {
  const line = fixtureUnit(fields);
  return {
    key: line.key,
    kind: line.kind,
    name: line.name,
    population: line.population,
    censusActive: line.censusActive,
    timezone: line.timezone,
    unitTypeCode: line.unitTypeCode,
    functionName: line.functionName,
    schoolLevel: line.schoolLevel,
    countyGeoid: line.countyGeoid,
    placeGeoid: line.placeGeoid,
    ownDistrictKey: line.ownDistrictKey,
    exactViaKeys: line.exactViaKeys,
  };
}

/** An expected-seat row of the authority list, elected by the general electorate. */
export function expectedRow(
  fields: Partial<ExpectedSeat> & { readonly source_id: string },
): ExpectedSeat {
  return {
    list: 'authority',
    publisher: 'fixture-code',
    state: ZZ,
    unit_key: null,
    unit_kind: 'county',
    unit_name: 'Fixture Unit',
    office_type: null,
    pool: null,
    seats: null,
    selection: 'elected',
    electorate: 'general',
    effective_from: null,
    effective_to: null,
    change: null,
    observed_on: '2026-11-01',
    ...fields,
  };
}

export function contestRow(
  fields: Partial<ContestEvidence> & { readonly source_id: string },
): ContestEvidence {
  return {
    publisher: 'fixture-canvass',
    state: ZZ,
    unit_key: null,
    unit_name: 'Fixture Unit',
    office_type: null,
    year: 2025,
    status: 'held',
    ...fields,
  };
}

/** A copy of the fixture template, changed by `edit`. */
export async function fixtureTemplate(edit?: (t: StateTemplate) => void): Promise<StateTemplate> {
  const t = structuredClone(await zzTemplate());
  edit?.(t);
  return t;
}

/** The fixture template's township type (elected false, no offices) under other fields. */
export function typeLike(t: StateTemplate, fields: Partial<GovernmentType>): GovernmentType {
  const township = t.government_types.find((type) => type.key === 'township');
  if (township === undefined) {
    throw new Error('the fixture template has no township type');
  }
  return { ...structuredClone(township), ...fields };
}

/** The fixture template's county commissioner entry under other fields. */
export function entryLike(t: StateTemplate, fields: Partial<OfficeEntry>): OfficeEntry {
  const entry = t.government_types[0]?.offices.find((item) => item.key === 'county-commissioner');
  if (entry === undefined) {
    throw new Error('the fixture template has no county commissioner entry');
  }
  return { ...structuredClone(entry), ...fields };
}

/** A county type that elects, with the given entries, for the county units of code 1. */
export function electedCounty(t: StateTemplate, offices: OfficeEntry[]): GovernmentType {
  const county = t.government_types[0];
  if (county === undefined) {
    throw new Error('the fixture template has no county type');
  }
  return { ...structuredClone(county), offices };
}
