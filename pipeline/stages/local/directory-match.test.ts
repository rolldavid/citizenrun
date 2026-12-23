// Synthetic unit tests for local officeholder unit normalization, canonical row-officer matching,
// governing-body role classification, party precinct normalization, seat placement, and zero-PII
// per-directory match telemetry.
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  jurisdiction as rowJurisdiction,
  office as rowOffice,
  officeRef,
} from '../../bundle/testing/rows.ts';
import { seatKey, seatLabelOf } from '../../crawlers/parsers/bodies/index.ts';
import { directoryRow as makeDirectoryRow } from '../../sources/state-local-rosters/types.ts';
import { TX_DALLAS_DEMOCRATIC_CHAIRS } from '../../sources/state-local-rosters/tx-party-batch5.ts';
import { TX_OCA_ATTORNEYS } from '../../sources/state-local-rosters/tx-oca-attorneys.ts';
import {
  directoryHolderOf,
  directoryRole,
  directoryUnit,
  placeDirectoryRows,
} from '../s09-local.ts';
import { bodyOfficeOf, officeSeatLabel, placeMember } from './bodies.ts';
import {
  actionableDirectoryTelemetry,
  canonicalRowOfficerFamily,
  classifyDirectoryRole,
  directoryPlaceKey,
  matchCanonicalRowOfficer,
  matchDirectoryUnit,
  matchesCombinedPartyOfficeTitle,
  normalizeExactTitle,
  normalizePartyTitle,
  schoolDistrictFallbackKey,
  schoolDistrictKey,
} from './directory-match.ts';
import { seatLabel } from './match.ts';

const CHECKED_AT = '2026-12-23T10:00:00.000Z';
const TODAY = '2026-12-23';

function holderFrom(
  overrides: Parameters<typeof makeDirectoryRow>[0],
): NonNullable<ReturnType<typeof directoryHolderOf>> {
  const row = directoryHolderOf(makeDirectoryRow(overrides));
  if (row === null) throw new Error('expected valid directory holder');
  return row;
}

function syntheticHolder(full: string, first: string, last: string) {
  return { full, first, middle: null, last, suffix: null, nickname: null };
}

describe('unit-name and jurisdiction normalization', () => {
  it('folds Saint/St, Sainte/Ste, Mount/Mt, Fort/Ft, spaced prefixes, apostrophes, and locality qualifiers', () => {
    expect(directoryPlaceKey('Saint Clair County')).toBe(directoryPlaceKey('St. Clair County'));
    expect(directoryPlaceKey('St.Clair County')).toBe(directoryPlaceKey('St Clair County'));
    expect(directoryPlaceKey('Sainte Genevieve County')).toBe(
      directoryPlaceKey('Ste.Genevieve County'),
    );
    expect(directoryPlaceKey('Mount Pleasant')).toBe(directoryPlaceKey('Mt.Pleasant'));
    expect(directoryPlaceKey('Fort Bend County')).toBe(directoryPlaceKey('Ft.Bend County'));
    expect(directoryPlaceKey('De Kalb County')).toBe(directoryPlaceKey('DeKalb County'));
    expect(directoryPlaceKey('La Porte County')).toBe(directoryPlaceKey('LaPorte County'));
    expect(directoryPlaceKey('Du Page County')).toBe(directoryPlaceKey('DuPage County'));
    expect(directoryPlaceKey("Prince George's County")).toBe(
      directoryPlaceKey('Prince Georges County'),
    );
    expect(directoryPlaceKey("Queen Anne's County")).toBe(directoryPlaceKey('Queen Annes County'));
    expect(directoryPlaceKey("St. Mary's County")).toBe(directoryPlaceKey('Saint Marys County'));
    expect(directoryPlaceKey("O'Brien County")).toBe(directoryPlaceKey('OBrien County'));
    expect(directoryPlaceKey('Mc Lean County')).toBe(directoryPlaceKey('McLean County'));
    expect(directoryPlaceKey('Mc Henry County')).toBe(directoryPlaceKey('McHenry County'));
    expect(directoryPlaceKey('Parish of Orleans')).toBe(directoryPlaceKey('Orleans Parish'));
    expect(directoryPlaceKey('Charter Township of Canton')).toBe(
      directoryPlaceKey('Canton Charter Township'),
    );
    expect(directoryPlaceKey('Civil Township of Maple')).toBe(
      directoryPlaceKey('Maple Civil Township'),
    );
    expect(directoryPlaceKey('Oakridge Twp.')).toBe(directoryPlaceKey('Oakridge Township'));
    expect(directoryPlaceKey('Harbor Boro.')).toBe(directoryPlaceKey('Harbor Borough'));
    expect(directoryPlaceKey('Meadow Vlg.')).toBe(directoryPlaceKey('Meadow Village'));
    expect(directoryPlaceKey('Carroll Plantation')).toBe(
      directoryPlaceKey('Plantation of Carroll'),
    );
    expect(directoryPlaceKey('Baltimore (Independent City)')).toBe(
      directoryPlaceKey('Baltimore city'),
    );
  });

  it('resolves independent cities in VA, MD, MO, and NV without colliding with same-name counties or Charles City County', () => {
    const units = [
      {
        source_key: 'census:240001',
        kind: 'county' as const,
        name: 'Baltimore County',
        state: 'MD',
      },
      { source_key: 'census:240002', kind: 'city' as const, name: 'Baltimore city', state: 'MD' },
      {
        source_key: 'census:510001',
        kind: 'county' as const,
        name: 'Richmond County',
        state: 'VA',
      },
      { source_key: 'census:510002', kind: 'city' as const, name: 'Richmond city', state: 'VA' },
      {
        source_key: 'census:510003',
        kind: 'county' as const,
        name: 'Charles City County',
        state: 'VA',
      },
      { source_key: 'census:510004', kind: 'city' as const, name: 'Alexandria city', state: 'VA' },
      {
        source_key: 'census:290001',
        kind: 'county' as const,
        name: 'St. Louis County',
        state: 'MO',
      },
      { source_key: 'census:290002', kind: 'city' as const, name: 'St. Louis city', state: 'MO' },
      { source_key: 'census:320001', kind: 'city' as const, name: 'Carson City', state: 'NV' },
      {
        source_key: 'census:020001',
        kind: 'county' as const,
        name: 'Juneau city and borough',
        state: 'AK',
      },
      {
        source_key: 'census:060001',
        kind: 'city' as const,
        name: 'San Francisco city',
        state: 'CA',
      },
      { source_key: 'census:360001', kind: 'city' as const, name: 'Ithaca city', state: 'NY' },
      { source_key: 'census:360002', kind: 'township' as const, name: 'Ithaca town', state: 'NY' },
    ];

    expect(matchDirectoryUnit({ unit_name: 'Baltimore City', unit_kind: 'county' }, units)).toBe(
      'census:240002',
    );
    expect(
      matchDirectoryUnit({ unit_name: 'Baltimore (Independent City)', unit_kind: null }, units),
    ).toBe('census:240002');
    expect(matchDirectoryUnit({ unit_name: 'Baltimore County', unit_kind: null }, units)).toBe(
      'census:240001',
    );
    expect(matchDirectoryUnit({ unit_name: 'Richmond City', unit_kind: 'county' }, units)).toBe(
      'census:510002',
    );
    expect(matchDirectoryUnit({ unit_name: 'Richmond County', unit_kind: 'county' }, units)).toBe(
      'census:510001',
    );
    // Charles City County has "City" in its proper county name and must stay bound to the county.
    expect(matchDirectoryUnit({ unit_name: 'Charles City', unit_kind: 'county' }, units)).toBe(
      'census:510003',
    );
    // Independent city listed in a VA county directory without "City" suffix resolves uniquely.
    expect(matchDirectoryUnit({ unit_name: 'Alexandria', unit_kind: 'county' }, units)).toBe(
      'census:510004',
    );
    expect(matchDirectoryUnit({ unit_name: 'Saint Louis City', unit_kind: 'county' }, units)).toBe(
      'census:290002',
    );
    expect(matchDirectoryUnit({ unit_name: 'Carson City', unit_kind: 'county' }, units)).toBe(
      'census:320001',
    );
    // Consolidated city-and-borough and city-and-county resolutions.
    expect(matchDirectoryUnit({ unit_name: 'Juneau', unit_kind: 'municipality' }, units)).toBe(
      'census:020001',
    );
    expect(matchDirectoryUnit({ unit_name: 'San Francisco', unit_kind: 'county' }, units)).toBe(
      'census:060001',
    );
    // Explicit township qualifier disambiguates city/township collision; bare town remains null.
    expect(matchDirectoryUnit({ unit_name: 'Ithaca Township', unit_kind: null }, units)).toBe(
      'census:360002',
    );
    expect(matchDirectoryUnit({ unit_name: 'Ithaca', unit_kind: null }, units)).toBeNull();
    expect(directoryUnit({ unit_name: 'Baltimore', unit_kind: null }, units)).toBeNull();
  });

  it('normalizes school districts and special districts while refusing ambiguous stems', () => {
    expect(schoolDistrictKey('Seattle SD 001')).toBe('seattle school district 1');
    expect(schoolDistrictKey('De Kalb CUSD No. 428')).toBe(
      'dekalb community unit school district 428',
    );
    expect(schoolDistrictKey('Weld County RE-01J')).toBe('weld county re1j');
    expect(schoolDistrictFallbackKey('Seattle Public Schools')).toBe('seattle');

    const schoolUnits = [
      {
        source_key: 'census:530101',
        kind: 'school_district' as const,
        name: 'Seattle Public Schools',
      },
      {
        source_key: 'census:170101',
        kind: 'school_district' as const,
        name: 'DeKalb Community Unit School District 428',
      },
      {
        source_key: 'census:080101',
        kind: 'school_district' as const,
        name: 'Weld County School District RE-1J',
      },
      {
        source_key: 'census:480101',
        kind: 'school_district' as const,
        name: 'Oak Creek Elementary School District 1',
      },
      {
        source_key: 'census:480102',
        kind: 'school_district' as const,
        name: 'Oak Creek High School District 2',
      },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Seattle SD 001', unit_kind: 'school_district' },
        schoolUnits,
      ),
    ).toBe('census:530101');
    expect(
      matchDirectoryUnit(
        { unit_name: 'De Kalb CUSD 428', unit_kind: 'school_district' },
        schoolUnits,
      ),
    ).toBe('census:170101');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Weld Co. SD RE-01J', unit_kind: 'school_district' },
        schoolUnits,
      ),
    ).toBe('census:080101');
    // Ambiguous numbered stem must not guess.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Oak Creek SD 99', unit_kind: 'school_district' },
        schoolUnits,
      ),
    ).toBeNull();

    const specialUnits = [
      {
        source_key: 'census:390501',
        kind: 'special_district' as const,
        name: 'Franklin Soil and Water Conservation District',
      },
      {
        source_key: 'census:530501',
        kind: 'special_district' as const,
        name: 'Snohomish County Public Utility District No. 1',
      },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Franklin County SWCD', unit_kind: 'special_district' },
        specialUnits,
      ),
    ).toBe('census:390501');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Snohomish Co. PUD 01', unit_kind: 'special_district' },
        specialUnits,
      ),
    ).toBe('census:530501');
  });
});

describe('governing-body role classification and canonical row-officer matching', () => {
  it('classifies governing body titles across all states while guarding against non-governing boards and County Trustee', () => {
    expect(
      classifyDirectoryRole({
        office_title: 'County Judge-Executive',
        body_name: null,
        role: null,
      }),
    ).toBe('executive');
    expect(
      classifyDirectoryRole({
        office_title: 'County Board President',
        body_name: null,
        role: null,
      }),
    ).toBe('executive');
    expect(
      classifyDirectoryRole({ office_title: 'Borough Mayor', body_name: null, role: null }),
    ).toBe('executive');

    for (const title of [
      'Assembly Member',
      'Police Juror',
      'Quorum Court Justice',
      'School Director',
      'County Legislator',
      'Freeholder',
      'Board of Education Member',
      'School Board Trustee',
      'Soil and Water Conservation District Supervisor',
      'Conservation District Director',
      'City Representative',
      'Prudential Committee Member',
    ]) {
      expect(classifyDirectoryRole({ office_title: title, body_name: null, role: null })).toBe(
        'member',
      );
    }

    expect(
      classifyDirectoryRole({ office_title: 'Magistrate', body_name: null, role: null }, 'county'),
    ).toBe('member');
    expect(
      classifyDirectoryRole({ office_title: 'Magistrate', body_name: null, role: null }, 'city'),
    ).toBeNull();
    // County Trustee is Tennessee's county treasurer, not a board trustee.
    expect(
      classifyDirectoryRole(
        { office_title: 'County Trustee', body_name: null, role: null },
        'county',
      ),
    ).toBeNull();
    // Library district board is a governing body on a special_district, not on a general city/county.
    expect(
      classifyDirectoryRole(
        { office_title: 'Trustee', body_name: 'Library District Board of Trustees', role: null },
        'special_district',
      ),
    ).toBe('member');
    expect(
      directoryRole(
        { office_title: 'Trustee', body_name: 'Library Board of Trustees', role: null },
        'city',
      ),
    ).toBeNull();
    // Board of Review and Board of Elections are never general governing boards.
    expect(
      directoryRole({ office_title: 'Commissioner', body_name: 'Board of Review', role: null }),
    ).toBeNull();
    expect(
      directoryRole({ office_title: 'Commissioner', body_name: 'Board of Elections', role: null }),
    ).toBeNull();
  });

  it('classifies canonical county and municipal row-officer families and rejects deputies/assistants', () => {
    const expected: readonly (readonly [string, string])[] = [
      ['County Attorney', 'prosecutor'],
      ["State's Attorney", 'prosecutor'],
      ['Prosecuting Attorney', 'prosecutor'],
      ['District Attorney', 'prosecutor'],
      ['District Attorney General', 'prosecutor'],
      ["Commonwealth's Attorney", 'prosecutor'],
      ['Solicitor', 'prosecutor'],
      ['Circuit Solicitor', 'prosecutor'],
      ['Register of Deeds', 'register_of_deeds'],
      ['Register of Deeds and Mortgages', 'register_of_deeds'],
      ['Recorder of Deeds', 'register_of_deeds'],
      ['County Recorder', 'register_of_deeds'],
      ['Clerk & Recorder', 'clerk_recorder'],
      ['Clerk-Recorder', 'clerk_recorder'],
      ['Clerk of Circuit Court', 'circuit_court_clerk'],
      ['Clerk of Superior Court', 'superior_court_clerk'],
      ['Clerk of Court', 'court_clerk'],
      ['Chancery Clerk', 'chancery_clerk'],
      ['Prothonotary', 'prothonotary'],
      ['Probate Judge', 'probate_judge'],
      ['Judge of Probate', 'probate_judge'],
      ["Orphans' Court Judge", 'probate_judge'],
      ['Surrogate', 'surrogate'],
      ['Register of Wills', 'register_of_wills'],
      ['Register of Probate', 'register_of_probate'],
      ['Tax Collector', 'tax_collector'],
      ['Tax Commissioner', 'tax_collector'],
      ['Tax Assessor-Collector', 'tax_assessor_collector'],
      ['Property Appraiser', 'assessor'],
      ['Property Valuation Administrator', 'assessor'],
      ['Supervisor of Assessments', 'assessor'],
      ['County Assessor', 'assessor'],
      ['County Auditor', 'auditor'],
      ['County Treasurer', 'treasurer'],
      ['County Comptroller', 'comptroller'],
      ['Supervisor of Elections', 'elections_supervisor'],
      ['Sheriff', 'sheriff'],
      ['Coroner', 'coroner'],
      ['City Attorney', 'city_attorney'],
    ];
    for (const [title, family] of expected) {
      expect(canonicalRowOfficerFamily(title), title).toBe(family);
    }

    for (const nonPrincipal of [
      'Deputy Sheriff',
      'Assistant District Attorney',
      'Chief Deputy Assessor',
      'Acting County Clerk',
      'Interim Treasurer',
      'Former Sheriff',
    ]) {
      expect(canonicalRowOfficerFamily(nonPrincipal), nonPrincipal).toBeNull();
    }
  });

  it('matches canonical row officers safely with strict anti-collision and placeholder guards', () => {
    const unitKey = 'census:230001';
    const rawOffices: readonly BOffice[] = [
      rowOffice('me-county-sheriff', {
        jurisdiction_key: unitKey,
        office_type_id: 'sheriff',
        title: 'Aroostook County Sheriff',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-da', {
        jurisdiction_key: unitKey,
        office_type_id: 'district-attorney',
        title: 'Aroostook County District Attorney',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-probate-judge', {
        jurisdiction_key: unitKey,
        office_type_id: 'trial-judge',
        title: 'Aroostook County Judge of Probate',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-deeds-north', {
        jurisdiction_key: unitKey,
        office_type_id: 'county-row-other',
        title: 'Aroostook County Register of Deeds, Northern District',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-deeds-south', {
        jurisdiction_key: unitKey,
        office_type_id: 'county-row-other',
        title: 'Aroostook County Register of Deeds, Southern District',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-assessor', {
        jurisdiction_key: unitKey,
        office_type_id: 'county-assessor',
        title: 'Aroostook County Property Appraiser',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-tax-collector', {
        jurisdiction_key: unitKey,
        office_type_id: 'county-treasurer',
        title: 'Aroostook County Tax Collector',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('me-county-placeholder-coroner', {
        jurisdiction_key: unitKey,
        office_type_id: 'county-row-other',
        title: 'Aroostook County Coroner',
        seats: 1,
        placeholder: true,
      }),
    ];
    const bodyOffices = rawOffices.map(bodyOfficeOf);
    const records = new Map(
      rawOffices.map((o) => [o.slug, { title: o.title, placeholder: o.placeholder }]),
    );

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'County Sheriff',
        seat: null,
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toEqual({ slug: 'me-county-sheriff', seat: null });

    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Probate Judge',
        seat: null,
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toEqual({ slug: 'me-county-probate-judge', seat: null });

    // Directional split offices resolve uniquely by seat and refuse seatless guessing.
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Register of Deeds',
        seat: 'North',
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toEqual({ slug: 'me-county-deeds-north', seat: 'North' });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Register of Deeds',
        seat: null,
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toEqual({ listed: 'seat_unknown' });

    // Assessor vs Tax Collector never conflate.
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'County Assessor',
        seat: null,
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toEqual({ slug: 'me-county-assessor', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Tax Commissioner',
        seat: null,
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toEqual({ slug: 'me-county-tax-collector', seat: null });

    // Placeholder office is strictly ignored.
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Coroner',
        seat: null,
        unitName: 'Aroostook County',
        unitOffices: bodyOffices,
        records,
      }),
    ).toBeNull();
  });

  it('normalizes exact titles and party precinct/ward variants without mixing gendered seats', () => {
    expect(normalizeExactTitle("Prince George's County State's Attorney")).toBe(
      normalizeExactTitle('Prince Georges County States Attorney'),
    );
    expect(normalizeExactTitle('De Kalb Co. Dist. 02')).toBe(
      normalizeExactTitle('DeKalb County District 2'),
    );
    expect(normalizeExactTitle('St. Clair Twp. Pct. 004')).toBe(
      normalizeExactTitle('Saint Clair Township Precinct 4'),
    );
    expect(normalizeExactTitle('Maricopa LD 07 Chair')).toBe(
      normalizeExactTitle('Maricopa Legislative District 7 Chair'),
    );

    expect(normalizePartyTitle('Ward 01, Precinct 02 PCO')).toBe(
      'ward 1 precinct 2 precinct committee officer',
    );
    expect(
      matchesCombinedPartyOfficeTitle(
        'Fixture County Democratic Precinct Committeeman, Ward 1 Precinct 2',
        'Fixture County Democratic Precinct Committeeman or Committeewoman, 01-02',
      ),
    ).toBe(true);
    expect(
      matchesCombinedPartyOfficeTitle(
        'Fixture County Democratic Precinct Committeeperson, Precinct 001',
        'Fixture County Democratic Precinct Committeeman and Committeewoman, Precinct 1',
      ),
    ).toBe(true);
    // Separate gendered seats must NEVER cross-match.
    expect(
      matchesCombinedPartyOfficeTitle(
        'Fixture County Democratic Precinct Committeeman, Precinct 1',
        'Fixture County Democratic Precinct Committeewoman, Precinct 1',
      ),
    ).toBe(false);
  });
});

describe('seat normalization and multi-seat placement', () => {
  const UNIT = 'census:999001';
  const makeOffice = (
    slug: string,
    officeTypeId: string,
    title: string,
    seats = 1,
    districtKey = 'all',
  ) =>
    bodyOfficeOf({
      slug,
      jurisdiction_key: UNIT,
      office_type_id: officeTypeId,
      seats,
      title,
      district_key: districtKey,
    });

  it('normalizes Roman numerals I-XX, ordinals up to 20th, compound At-Large seats, and Areawide', () => {
    expect(seatLabelOf('Circuit Judge, Division XIV')).toBe('Division XIV');
    expect(seatKey('Division XIV')).toBe('14');
    expect(seatKey('Division XX')).toBe('20');
    expect(seatLabelOf('15th District Commissioner')).toBe('District 15');
    expect(seatLabelOf('Twentieth Ward Alderman')).toBe('Ward 20');
    expect(seatLabel({ title: 'Judicial Division XVIII', memberType: null })).toBe(
      'Division XVIII',
    );
    expect(seatLabel({ title: '14th Ward Alderperson', memberType: null })).toBe('Ward 14');

    // Compound At-Large seats stay distinct instead of collapsing to generic `at-large`.
    expect(seatKey('At-Large Position 1')).toBe('1');
    expect(seatKey('Post 2 At Large')).toBe('2');
    expect(seatKey('At-Large Seat A')).toBe('a');
    expect(seatKey('At-Large')).toBe('at-large');
    expect(seatKey('Areawide')).toBe('at-large');
    expect(seatKey('Countywide')).toBe('at-large');
  });

  it('places Roman-numeral I/V/X seats safely without colliding with lettered seats, and distinguishes compound At-Large offices', () => {
    const numericDivisions = [
      makeOffice('zz-div-1', 'county-commission', 'Fixture Board, Division 1'),
      makeOffice('zz-div-5', 'county-commission', 'Fixture Board, Division 5'),
      makeOffice('zz-div-10', 'county-commission', 'Fixture Board, Division 10'),
      makeOffice('zz-div-14', 'county-commission', 'Fixture Board, Division 14'),
    ];
    expect(
      placeMember({ role: 'member', seat: 'Division I' }, numericDivisions, numericDivisions),
    ).toEqual({ slug: 'zz-div-1', seat: 'Division I' });
    expect(
      placeMember({ role: 'member', seat: 'Division V' }, numericDivisions, numericDivisions),
    ).toEqual({ slug: 'zz-div-5', seat: 'Division V' });
    expect(
      placeMember({ role: 'member', seat: 'Division X' }, numericDivisions, numericDivisions),
    ).toEqual({ slug: 'zz-div-10', seat: 'Division X' });
    expect(
      placeMember({ role: 'member', seat: 'Division XIV' }, numericDivisions, numericDivisions),
    ).toEqual({ slug: 'zz-div-14', seat: 'Division XIV' });

    // Lettered districts must never be mis-mapped by Roman numeral folding.
    const letteredDistricts = [
      makeOffice('zz-dist-a', 'city-council', 'Fixture Council, District A'),
      makeOffice('zz-dist-i', 'city-council', 'Fixture Council, District I'),
      makeOffice('zz-dist-1', 'city-council', 'Fixture Council, District 1'),
    ];
    expect(
      placeMember({ role: 'member', seat: 'District I' }, letteredDistricts, letteredDistricts),
    ).toEqual({ slug: 'zz-dist-i', seat: 'District I' });

    // Distinct numbered At-Large offices resolve unambiguously instead of colliding on `at-large`.
    const numberedAtLarge = [
      makeOffice('zz-al-1', 'city-council', 'Fixture Council Member, At-Large Position 1'),
      makeOffice('zz-al-2', 'city-council', 'Fixture Council Member, At-Large Position 2'),
      makeOffice('zz-al-3', 'city-council', 'Fixture Council Member, At-Large Position 3'),
    ];
    expect(
      placeMember(
        { role: 'member', seat: 'At-Large Position 2' },
        numberedAtLarge,
        numberedAtLarge,
      ),
    ).toEqual({ slug: 'zz-al-2', seat: 'At-Large Position 2' });
    expect(
      placeMember({ role: 'member', seat: 'Post 3 At Large' }, numberedAtLarge, numberedAtLarge),
    ).toEqual({ slug: 'zz-al-3', seat: 'Post 3 At Large' });

    // Single multi-seat At-Large office still accepts `Areawide` and numbered `At-Large Position 1`.
    const multiAtLarge = [makeOffice('zz-multi-al', 'city-council', 'Fixture City Council', 5)];
    expect(placeMember({ role: 'member', seat: 'Areawide' }, multiAtLarge, multiAtLarge)).toEqual({
      slug: 'zz-multi-al',
      seat: 'Areawide',
    });
    expect(
      placeMember({ role: 'member', seat: 'At-Large Position 1' }, multiAtLarge, multiAtLarge),
    ).toEqual({ slug: 'zz-multi-al', seat: 'At-Large Position 1' });

    // Numbered jurisdiction names (`School District 1`) do not become seat labels.
    expect(officeSeatLabel('Fixture School District 1 Board Member', 'all')).toBeNull();
    const sd1 = makeOffice('zz-sd-1', 'school-board', 'Fixture School District 1 Director', 5);
    expect(sd1.jurisdictionDistrictLabel).toBe(true);
    expect(placeMember({ role: 'member', seat: null }, [sd1], [sd1])).toEqual({
      slug: 'zz-sd-1',
      seat: null,
    });
  });
});

describe('placeDirectoryRows end-to-end integration and zero-PII telemetry', () => {
  it('places canonical county officers, consolidated Juneau mayor/assembly, normalized exact titles, and emits zero-PII telemetry', () => {
    const njCounty: BJurisdiction = rowJurisdiction('census:340001', {
      state: 'NJ',
      kind: 'county',
      name: 'Mercer County',
    });
    const akJuneau: BJurisdiction = rowJurisdiction('census:020110', {
      state: 'AK',
      kind: 'county',
      name: 'Juneau city and borough',
    });
    const txDeWitt: BJurisdiction = rowJurisdiction('census:480123', {
      state: 'TX',
      kind: 'county',
      name: 'DeWitt County',
    });
    const txDallasParty: BJurisdiction = rowJurisdiction('party:TX:48113:democratic', {
      state: 'TX',
      kind: 'party',
      name: 'Dallas County Democratic Party',
    });
    const waSchool: BJurisdiction = rowJurisdiction('census:530201', {
      state: 'WA',
      kind: 'school_district',
      name: 'Seattle Public Schools',
    });

    const rawOffices: readonly BOffice[] = [
      rowOffice('nj-mercer-sheriff', {
        jurisdiction_key: njCounty.source_key,
        office_type_id: 'sheriff',
        title: 'Mercer County Sheriff',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('nj-mercer-surrogate', {
        jurisdiction_key: njCounty.source_key,
        office_type_id: 'county-row-other',
        title: 'Mercer County Surrogate',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('nj-mercer-register', {
        jurisdiction_key: njCounty.source_key,
        office_type_id: 'county-row-other',
        title: 'Mercer County Register of Deeds',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ak-juneau-mayor', {
        jurisdiction_key: akJuneau.source_key,
        office_type_id: 'county-executive',
        title: 'Mayor of Juneau',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('ak-juneau-assembly', {
        jurisdiction_key: akJuneau.source_key,
        office_type_id: 'county-commission',
        title: 'Juneau Assembly',
        seats: 8,
        placeholder: false,
      }),
      rowOffice('tx-dewitt-attorney', {
        jurisdiction_key: txDeWitt.source_key,
        office_type_id: 'district-attorney',
        title: 'DeWitt County Attorney',
        seats: 1,
        placeholder: false,
      }),
      rowOffice('tx-dallas-dem-pct-1001', {
        jurisdiction_key: txDallasParty.source_key,
        office_type_id: 'party-precinct-committee',
        district_key: 'tiger:vtd:48113:001001',
        title: 'Dallas County Democratic Party Precinct Chair, Precinct 001001',
        seats: 1,
        partisan: true,
        placeholder: false,
      }),
      rowOffice('wa-seattle-school-board', {
        jurisdiction_key: waSchool.source_key,
        office_type_id: 'school-board',
        title: 'Seattle School District 1 Board of Directors',
        seats: 7,
        placeholder: false,
      }),
    ];
    const bodyOffices = rawOffices.map(bodyOfficeOf);
    const records = new Map(
      rawOffices.map((o) => [
        o.slug,
        {
          title: o.title,
          placeholder: o.placeholder,
          district_key: o.district_key,
          partisan: o.partisan,
        },
      ]),
    );

    const placed = placeDirectoryRows({
      units: [njCounty, akJuneau, txDeWitt, txDallasParty, waSchool],
      offices: bodyOffices,
      records,
      refs: rawOffices.map((o) =>
        officeRef(o.slug, {
          template_key: o.slug,
          jurisdiction_key: o.jurisdiction_key,
          jurisdiction_kind:
            o.jurisdiction_key === waSchool.source_key
              ? 'school_district'
              : o.jurisdiction_key === txDallasParty.source_key
                ? 'party'
                : 'county',
          office_type_id: o.office_type_id,
          district_key: o.district_key,
          seats: o.seats,
          partisan: o.partisan,
        }),
      ),
      outcomes: {
        'nj-coanj-officers': 'ok',
        'ak-juneau-assembly': 'ok',
        [TX_OCA_ATTORNEYS.key]: 'ok',
        [TX_DALLAS_DEMOCRATIC_CHAIRS.key]: 'ok',
        'wa-pdc-officials': 'ok',
      },
      rows: [
        holderFrom({
          directory: 'nj-coanj-officers',
          unit: { state: 'NJ', name: 'Mercer County', kind: 'county', county: null },
          officeTitle: 'Sheriff',
          holder: syntheticHolder('Avery Mercer', 'Avery', 'Mercer'),
          sourceUrl: 'https://coanj.example.org/sheriffs',
          quote: 'Avery Mercer | Mercer County Sheriff',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'nj-coanj-officers',
          unit: { state: 'NJ', name: 'Mercer County', kind: 'county', county: null },
          officeTitle: 'Surrogate',
          holder: syntheticHolder('Jordan Mercer', 'Jordan', 'Mercer'),
          sourceUrl: 'https://coanj.example.org/surrogates',
          quote: 'Jordan Mercer | Mercer County Surrogate',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'nj-coanj-officers',
          unit: { state: 'NJ', name: 'Mercer County', kind: 'county', county: null },
          officeTitle: 'Register of Deeds and Mortgages',
          holder: syntheticHolder('Morgan Mercer', 'Morgan', 'Mercer'),
          sourceUrl: 'https://coanj.example.org/registers',
          quote: 'Morgan Mercer | Mercer County Register of Deeds and Mortgages',
          readOn: TODAY,
        }),
        // Unmatched row in same directory to verify zero-PII telemetry reporting.
        holderFrom({
          directory: 'nj-coanj-officers',
          unit: { state: 'NJ', name: 'Nonexistent County', kind: 'county', county: null },
          officeTitle: 'Sheriff',
          holder: syntheticHolder('Private Person Name', 'Private', 'Name'),
          sourceUrl: 'https://coanj.example.org/sheriffs',
          quote: 'Private Person Name | Nonexistent County Sheriff',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ak-juneau-assembly',
          unit: { state: 'AK', name: 'Juneau', kind: 'municipality', county: null },
          officeTitle: 'Mayor',
          holder: syntheticHolder('Taylor Juneau', 'Taylor', 'Juneau'),
          sourceUrl: 'https://juneau.example.gov/assembly',
          quote: 'Mayor | Taylor Juneau',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'ak-juneau-assembly',
          unit: { state: 'AK', name: 'Juneau', kind: 'municipality', county: null },
          officeTitle: 'Assembly Member',
          bodyName: 'Assembly',
          seat: 'Areawide',
          holder: syntheticHolder('Casey Juneau', 'Casey', 'Juneau'),
          sourceUrl: 'https://juneau.example.gov/assembly',
          quote: 'Areawide Assembly Member | Casey Juneau',
          readOn: TODAY,
        }),
        holderFrom({
          directory: TX_OCA_ATTORNEYS.key,
          unit: { state: 'TX', name: 'Dewitt County', kind: 'county', county: null },
          officeTitle: 'County Attorney',
          holder: syntheticHolder('Riley Ellis', 'Riley', 'Ellis'),
          sourceUrl: 'https://txcourts.example.gov/attorneys.pdf',
          quote: 'Ellis, Riley | Co Atty, Dewitt',
          readOn: TODAY,
        }),
        holderFrom({
          directory: TX_DALLAS_DEMOCRATIC_CHAIRS.key,
          unit: { state: 'TX', name: 'Dallas County Democratic Party', kind: null, county: null },
          officeTitle: 'Precinct Chair, Precinct 1001',
          seat: '1001',
          party: 'democratic',
          holder: syntheticHolder('Sam Brooks', 'Sam', 'Brooks'),
          sourceUrl: 'https://docs.google.com/spreadsheets/d/12345678901234567890/edit',
          quote: 'Dallas County Democrats | Precinct Chairs … Precinct 1001 … Sam Brooks',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'wa-pdc-officials',
          unit: { state: 'WA', name: 'Seattle SD 001', kind: 'school_district', county: null },
          officeTitle: 'School Director',
          bodyName: 'School Board',
          seat: 'District 3',
          holder: syntheticHolder('Quinn Seattle', 'Quinn', 'Seattle'),
          sourceUrl: 'https://pdc.example.gov/f1#3',
          quote: 'School Director | Seattle SD 001 | District 3 | Quinn Seattle',
          readOn: TODAY,
        }),
        holderFrom({
          directory: 'wa-pdc-officials',
          unit: { state: 'WA', name: 'Seattle SD 001', kind: 'school_district', county: null },
          officeTitle: 'School Director',
          bodyName: 'School Board',
          seat: 'District 9',
          holder: syntheticHolder('Robin Outbound', 'Robin', 'Outbound'),
          sourceUrl: 'https://pdc.example.gov/f1#9',
          quote: 'School Director | Seattle SD 001 | District 9 | Robin Outbound',
          readOn: TODAY,
        }),
      ],
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      ['nj-mercer-sheriff', 'Avery Mercer', null],
      ['nj-mercer-surrogate', 'Jordan Mercer', null],
      ['nj-mercer-register', 'Morgan Mercer', null],
      ['ak-juneau-mayor', 'Taylor Juneau', null],
      ['ak-juneau-assembly', 'Casey Juneau', 'Areawide'],
      ['tx-dewitt-attorney', 'Riley Ellis', null],
      ['tx-dallas-dem-pct-1001', 'Sam Brooks', '1001'],
      ['wa-seattle-school-board', 'Quinn Seattle', 'District 3'],
    ]);
    expect(placed.counts['canonical_row_placed']).toBe(3);

    // Telemetry reports per-directory match rate, drop reasons, and structural samples with zero PII.
    const njTelemetry = placed.telemetry.find((t) => t.directory === 'nj-coanj-officers');
    expect(njTelemetry).toEqual({
      directory: 'nj-coanj-officers',
      rows: 4,
      holders: 3,
      placed: 3,
      canonicalRowPlaced: 3,
      unmatchedHolders: 0,
      matchRate: 1,
      dropReasons: { unit_unmatched: 1 },
      topUnmatchedTitles: [],
      topUnmatchedUnits: [{ value: 'Nonexistent County', count: 1 }],
      topUnmatchedSeats: [],
    });

    const waTelemetry = placed.telemetry.find((t) => t.directory === 'wa-pdc-officials');
    expect(waTelemetry).toEqual({
      directory: 'wa-pdc-officials',
      rows: 2,
      holders: 2,
      placed: 1,
      canonicalRowPlaced: 0,
      unmatchedHolders: 1,
      matchRate: 0.5,
      dropReasons: { seat_unknown: 1 },
      topUnmatchedTitles: [],
      topUnmatchedUnits: [],
      topUnmatchedSeats: [{ value: 'District 9', count: 1 }],
    });

    const actionable = actionableDirectoryTelemetry(placed.telemetry);
    expect(actionable.map((a) => a.directory)).toEqual(['wa-pdc-officials', 'nj-coanj-officers']);
    // Strictly zero PII (person names never appear anywhere in serialized telemetry).
    const serialized = JSON.stringify(placed.telemetry);
    expect(serialized).not.toContain('Private Person Name');
    expect(serialized).not.toContain('Robin Outbound');
    expect(serialized).not.toContain('Avery Mercer');
  });
});
